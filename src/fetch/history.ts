import fs from 'fs';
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
import { saveCheckpoint, countByStatus } from '../checkpoint/checkpoint.js';
import {
    getNextBatch,
    updateChatStatus,
} from '../checkpoint/status.js';
import { getOldestTimestamp } from '../checkpoint/checkpoint.js';
import { downloadChatMedia } from '../media/download.js';
import { gracefulShutdown } from '../shutdown.js';
import { printProgress } from '../ui/progress.js';
import { createMultiBar, info, highlight, success, warn } from '../ui/cli.js';

function sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

async function countdownSleep(ms: number, prefix: string, onProgress: (msg: string) => void): Promise<void> {
    let remaining = Math.ceil(ms / 1000);
    while (remaining > 0) {
        onProgress(`${prefix}wait ${remaining}s...`);
        const waitTime = Math.min(1000, ms);
        await sleep(waitTime);
        ms -= waitTime;
        remaining--;
    }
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
        await countdownSleep(SEEDLESS_FETCH_SETTLE_MS, '', onProgress);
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

        const reqOpts = {
            remoteJid: chatId,
            fromMe:    !!oldest._fromMe,
            id:        oldest.id,
        };
        fs.appendFileSync('fetch_debug.log', `\n[fetch] req: ${JSON.stringify(reqOpts)}, ts: ${oldest._ts}`);

        try {
            await (sock as any).fetchMessageHistory(
                ON_DEMAND_BATCH_SIZE,
                reqOpts,
                BigInt(oldest._ts) * 1000n,
            );
        } catch (err: any) {
            fs.appendFileSync('fetch_error.log', '\n[fetchAllHistoryForChat] Error (' + chatId + '): ' + (err.stack || err.message || err));
            hadError = true;
            break;
        }

        await countdownSleep(DEEP_FETCH_SETTLE_MS, `Page ${page}... `, onProgress);

        const newSorted = Array.from((chatStore[chatId]?.messages || new Map()).values())
            .sort((a, b) => (a._ts || 0) - (b._ts || 0));
        const newOldest = newSorted[0];

        const newlyFetchedOlder = newSorted.filter(m => (m._ts || 0) < oldest._ts!).length;
        totalNew += newlyFetchedOlder;

        if (!newOldest || newOldest.id === oldest.id) {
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

    let totalTargetChats = Object.keys(checkpoint.chats).filter(id => id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us') || id.endsWith('@lid')).length;

    console.log('\n' + info(highlight(`Starting Deep Fetch phase...`)));
    const multibar = createMultiBar();
    const getTotalMessages = () => Object.values(chatStore).reduce((sum, c) => sum + c.messages.size, 0);

    const overallBar = multibar.create(totalTargetChats, 0, { type: 'Overall', msg: `${getTotalMessages()} msgs` });
    const batchBar = multibar.create(100, 0, { type: 'Batch', msg: 'Waiting...' });

    const updateOverallProgress = () => {
        const overallProcessed = countByStatus(checkpoint!, 'done') + countByStatus(checkpoint!, 'skipped');
        overallBar.update(overallProcessed, { msg: `${getTotalMessages()} msgs` });
    };

    // initialize accurate count
    updateOverallProgress();

    while (true) {
        if (token?.aborted) {
            multibar.stop();
            console.log('  ↩️  Deep fetch loop aborted (reconnecting).');
            return;
        }

        const batch = getNextBatch(DEEP_FETCH_BATCH_SIZE);
        updateOverallProgress();

        if (batch.length === 0) {
            multibar.stop();
            checkpoint.phase = 'complete';
            saveCheckpoint();
            console.log('\n' + success(highlight('All chats have been processed! Export is complete.')));
            saveExport();
            gracefulShutdown('complete');
            return;
        }

        batchBar.setTotal(batch.length);
        batchBar.update(0, { msg: 'Initializing...' });

        let processed = 0;

        for (const chatId of batch) {
            const chat          = chatStore[chatId];

            let chatNameDisplay = chatId;
            const cpName = checkpoint.chats[chatId]?.name;
            if (cpName && cpName !== chatId) {
                chatNameDisplay = `${cpName.substring(0, 30)} (${chatId})`;
            }

            const onProgress = (msg: string) => {
                batchBar.update(processed, { msg: `${chatNameDisplay} | ${msg}` });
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
                multibar.stop();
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
            batchBar.update(processed, { msg: `${chatNameDisplay} | Done (${msgCountAfter} msgs)` });
            updateOverallProgress();

            if (processed % 5 === 0) {
                saveExport();
                saveCheckpoint();
            }
        }

        // Update overall before the next batch finishes its while loop setup
        updateOverallProgress();
        saveExport();
        saveCheckpoint();
    }
}
