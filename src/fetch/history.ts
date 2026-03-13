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
import { createProgressBar, info, highlight, success, warn } from '../ui/cli.js';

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
    onProgress: (msg: string) => void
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
        onProgress(`Waiting ${SEEDLESS_FETCH_SETTLE_MS / 1000}s...`);
        await sleep(SEEDLESS_FETCH_SETTLE_MS);
        return false;
    } catch (err) {
        return true;
    }
}

// Per-chat paginated history fetch

export async function fetchAllHistoryForChat(
    sock: WASocket,
    chatId: string,
    onProgress: (msg: string) => void,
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
            hadError = true;
            break;
        }

        onProgress(`Page ${page}... wait ${DEEP_FETCH_SETTLE_MS / 1000}s`);
        await sleep(DEEP_FETCH_SETTLE_MS);

        const countAfter  = chatStore[chatId]?.messages?.size || 0;
        const newInRound  = countAfter - countBefore;
        totalNew += newInRound;

        if (newInRound === 0) {
            emptyRounds++;
            onProgress(`Page ${page} empty (${emptyRounds}/${MAX_EMPTY_ROUNDS})`);
            if (emptyRounds >= MAX_EMPTY_ROUNDS) {
                break;
            }
        } else {
            emptyRounds = 0;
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
            console.log('\n' + success(highlight('All chats have been processed! Export is complete.')));
            saveExport();
            gracefulShutdown('complete');
            return;
        }

        console.log('\n' + info(highlight(`Processing batch of ${batch.length} chats...`)));
        const batchBar = createProgressBar();
        batchBar.start(batch.length, 0, { chatName: 'Initializing...' });

        let processed = 0;

        for (const chatId of batch) {
            const chat          = chatStore[chatId];
            const chatName      = (checkpoint.chats[chatId]?.name || chatId).substring(0, 30);
            
            const onProgress = (msg: string) => {
                batchBar.update(processed, { chatName: `${chatName} | ${msg}` });
            };

            updateChatStatus(chatId, 'in_progress', { lastFetchedAt: new Date().toISOString() });
            saveCheckpoint();

            onProgress('Starting...');

            let hadFetchError = false;
            if (chat && chat.messages.size > 0) {
                const result = await fetchAllHistoryForChat(sock, chatId, onProgress);
                hadFetchError = result.hadError;
            } else {
                onProgress('Initial Fetch...');
                hadFetchError = await fetchInitialHistory(sock, chatId, onProgress);

                // If we got seed messages, proceed with full paginated history fetch
                if (chatStore[chatId]?.messages?.size > 0 && !hadFetchError) {
                    const result = await fetchAllHistoryForChat(sock, chatId, onProgress);
                    hadFetchError = result.hadError;
                }
            }

            // Abort check: if connection dropped mid-fetch
            if (token?.aborted) {
                updateChatStatus(chatId, 'pending');
                saveCheckpoint();
                batchBar.stop();
                return;
            }

            const msgCountAfter = chatStore[chatId]?.messages?.size || 0;

            if (hadFetchError) { // Relax the strict condition
                const attempts = (checkpoint.chats[chatId]?.attempts || 0) + 1;
                if (attempts >= MAX_ATTEMPTS) {
                    updateChatStatus(chatId, 'skipped', { attempts, messageCount: msgCountAfter });
                } else {
                    updateChatStatus(chatId, 'pending', { attempts, messageCount: msgCountAfter });
                }
            } else {
                updateChatStatus(chatId, 'done', {
                    messageCount:    msgCountAfter,
                    oldestMessageTs: getOldestTimestamp(chatId),
                });
            }

            onProgress('Media download...');
            await downloadChatMedia(sock, chatId);

            processed++;
            batchBar.update(processed, { chatName: `${chatName} | Done (${msgCountAfter} msgs)` });

            if (processed % 5 === 0) {
                saveExport();
                saveCheckpoint();
            }
        }

        batchBar.stop();
        saveExport();
        saveCheckpoint();
    }
}
