import type { WASocket } from '@whiskeysockets/baileys';
import type { DeepFetchToken } from '../types.js';
import {
    chatStore,
    checkpoint,
} from '../state.js';
import {
    DEEP_FETCH_BATCH_SIZE,
    DEEP_FETCH_SETTLE_MS,
    SEEDLESS_FETCH_SETTLE_MS,
    ON_DEMAND_BATCH_SIZE,
    MAX_ATTEMPTS,
} from '../config.js';
import { saveExport } from '../export/writer.js';
import { saveCheckpoint } from '../checkpoint/checkpoint.js';
import {
    getNextBatch,
    updateChatStatus,
} from '../checkpoint/status.js';
import { getOldestTimestamp } from '../checkpoint/checkpoint.js';
import { downloadChatMedia } from '../media/download.js';
import { gracefulShutdown } from '../shutdown.js';
import { printProgress } from '../ui/progress.js';

function sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

/**
 * Attempt to fetch recent messages for a chat that has zero seed messages.
 * Uses a synthetic cursor (current timestamp, empty message ID) so the server
 * returns the most recent messages for the chat.
 */
async function fetchInitialHistory(
    sock: WASocket,
    chatId: string,
): Promise<boolean> {
    try {
        await (sock as any).fetchMessageHistory(
            ON_DEMAND_BATCH_SIZE,
            {
                remoteJid: chatId,
                fromMe:    false,
                id:        '\xff\xff\xff\xff',
            },
            BigInt(Math.floor(Date.now() / 1000)) * 1000n,
        );
        console.log(`      ⏳ Initial fetch requested, waiting ${SEEDLESS_FETCH_SETTLE_MS / 1000}s...`);
        await sleep(SEEDLESS_FETCH_SETTLE_MS);
        const count = chatStore[chatId]?.messages?.size || 0;
        if (count > 0) {
            console.log(`      ✅ Got ${count} initial messages`);
        } else {
            console.log(`      ℹ️  No messages received — chat may be empty or unreachable`);
        }
        return false;
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown';
        console.log(`      ⚠️  Initial fetch error: ${msg}`);
        return true;
    }
}

// Per-chat paginated history fetch

export async function fetchAllHistoryForChat(
    sock: WASocket,
    chatId: string,
    label: string,
): Promise<{ totalNew: number; hadError: boolean }> {
    const MAX_EMPTY_ROUNDS = 2;
    let totalNew    = 0;
    let emptyRounds = 0;
    let page        = 1;
    let hadError    = false;

    while (true) {
        const chat = chatStore[chatId];
        if (!chat || chat.messages.size === 0) break;

        const sorted = Array.from(chat.messages.values())
            .sort((a, b) => (a._ts || 0) - (b._ts || 0));
        const oldest = sorted[0];

        if (!oldest?.id || !oldest?._ts) break;

        const countBefore = chat.messages.size;

        try {
            await (sock as any).fetchMessageHistory(
                ON_DEMAND_BATCH_SIZE,
                {
                    remoteJid: chatId,
                    fromMe:    !!oldest._fromMe,
                    id:        oldest.id,
                },
                BigInt(oldest._ts) * 1000n,
            );
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            console.log(`      ⚠️  Fetch page ${page} error: ${msg}`);
            hadError = true;
            break;
        }

        console.log(`      ⏳ Page ${page} requested, waiting ${DEEP_FETCH_SETTLE_MS / 1000}s...`);
        await sleep(DEEP_FETCH_SETTLE_MS);

        const countAfter  = chatStore[chatId]?.messages?.size || 0;
        const newInRound  = countAfter - countBefore;
        totalNew += newInRound;

        if (newInRound === 0) {
            emptyRounds++;
            console.log(`      ↩️  No new msgs on page ${page} (${emptyRounds}/${MAX_EMPTY_ROUNDS} empty rounds)`);
            if (emptyRounds >= MAX_EMPTY_ROUNDS) {
                console.log(`      🏁 ${label}: history exhausted at ${countAfter} msgs`);
                break;
            }
        } else {
            emptyRounds = 0;
            console.log(`      ↩️  +${newInRound} msgs on page ${page} (total: ${countAfter}) — fetching earlier...`);
            page++;
        }
    }

    return { totalNew, hadError };
}

// Batched deep fetch loop

export async function fetchBatchedHistories(
    sock: WASocket,
    token: DeepFetchToken,
): Promise<void> {
    if (!checkpoint) return;

    while (true) {
        if (token?.aborted) {
            console.log('  ↩️  Deep fetch loop aborted (reconnecting).');
            return;
        }

        const batch = getNextBatch(DEEP_FETCH_BATCH_SIZE);

        if (batch.length === 0) {
            checkpoint.phase = 'complete';
            saveCheckpoint();
            console.log('\n🎉 All chats have been processed! Export is complete.');
            saveExport();
            gracefulShutdown('complete');
            return;
        }

        console.log(`   Processing batch of ${batch.length} chats...`);
        printProgress();

        let processed = 0;

        for (const chatId of batch) {
            const chat          = chatStore[chatId];
            const msgCountBefore = chat?.messages?.size || 0;
            const chatName      = (checkpoint.chats[chatId]?.name || chatId).substring(0, 30);

            updateChatStatus(chatId, 'in_progress', { lastFetchedAt: new Date().toISOString() });
            saveCheckpoint();

            console.log(`\n   🔍 [${processed + 1}/${batch.length}] ${chatName} (${msgCountBefore} msgs so far)`);

            let hadFetchError = false;
            if (chat && chat.messages.size > 0) {
                const result = await fetchAllHistoryForChat(sock, chatId, chatName);
                hadFetchError = result.hadError;
            } else {
                console.log(`      ℹ️  No seed messages — requesting recent history...`);
                hadFetchError = await fetchInitialHistory(sock, chatId);

                // If we got seed messages, proceed with full paginated history fetch
                if (chatStore[chatId]?.messages?.size > 0 && !hadFetchError) {
                    const result = await fetchAllHistoryForChat(sock, chatId, chatName);
                    hadFetchError = result.hadError;
                }
            }

            // Abort check: if connection dropped mid-fetch
            if (token?.aborted) {
                updateChatStatus(chatId, 'pending');
                saveCheckpoint();
                return;
            }

            const msgCountAfter = chatStore[chatId]?.messages?.size || 0;
            const newMsgs       = msgCountAfter - msgCountBefore;

            if (hadFetchError && newMsgs === 0) {
                const attempts = (checkpoint.chats[chatId]?.attempts || 0) + 1;
                if (attempts >= MAX_ATTEMPTS) {
                    updateChatStatus(chatId, 'skipped', { attempts, messageCount: msgCountAfter });
                    console.log(`   ⏭️  ${chatName}: skipped after ${MAX_ATTEMPTS} failed attempts`);
                } else {
                    updateChatStatus(chatId, 'pending', { attempts, messageCount: msgCountAfter });
                    console.log(`   ⚠️  ${chatName}: fetch error, will retry (attempt ${attempts}/${MAX_ATTEMPTS})`);
                }
            } else {
                updateChatStatus(chatId, 'done', {
                    messageCount:    msgCountAfter,
                    oldestMessageTs: getOldestTimestamp(chatId),
                });
            }

            await downloadChatMedia(sock, chatId);

            console.log(`   ✅ ${chatName}: ${msgCountAfter} msgs total (+${newMsgs} new)`);
            processed++;

            if (processed % 5 === 0) {
                saveExport();
                saveCheckpoint();
                printProgress();
            }
        }

        saveExport();
        saveCheckpoint();
        printProgress();
    }
}
