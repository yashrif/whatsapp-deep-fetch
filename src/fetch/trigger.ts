import type { WASocket } from '@whiskeysockets/baileys';
import {
    deepFetchStarted,
    setDeepFetchStarted,
    setDeepFetchStartTime,
    setCurrentDeepFetchToken,
    setIdleTimer,
    setSaveTimer,
    idleTimer,
    saveTimer,
    resumeTriggerTimer,
    setResumeTriggerTimer,
    chatStore,
    checkpoint,
    contactStore,
    activeSock,
} from '../state.js';
import {
    IDLE_TIMEOUT_MS,
    SAVE_INTERVAL_MS,
} from '../config.js';
import { saveExport } from '../export/writer.js';
import { initCheckpoint, saveCheckpoint, countByStatus } from '../checkpoint/checkpoint.js';
import { gracefulShutdown } from '../shutdown.js';
import { fetchBatchedHistories } from './history.js';
import { discoverIndividualChats } from './discovery.js';
import { shouldExcludeChat } from '../cli/args.js';
import { info, success, warn, error, highlight, muted } from '../ui/cli.js';

// Idle timer

export function resetIdleTimer(): void {
    if (deepFetchStarted) return;
    if (idleTimer) clearTimeout(idleTimer);
    setIdleTimer(setTimeout(() => {
        if (deepFetchStarted) return;
        console.log('\n' + info(`No new data for ${IDLE_TIMEOUT_MS / 60_000} minutes. Initial sync phase done.`));
        triggerDeepFetch();
    }, IDLE_TIMEOUT_MS));
}

// Periodic save

export function startPeriodicSave(): void {
    if (saveTimer) return;
    setSaveTimer(setInterval(() => {
        const total = Object.values(chatStore).reduce((s, c) => s + c.messages.size, 0);
        if (total > 0) saveExport();
    }, SAVE_INTERVAL_MS));
}

export function stopPeriodicSave(): void {
    if (saveTimer) {
        clearInterval(saveTimer);
        setSaveTimer(null);
    }
}

// Deep fetch trigger

export function triggerDeepFetch(sock?: WASocket): void {
    if (deepFetchStarted) return;
    setDeepFetchStarted(true);

    if (idleTimer)          { clearTimeout(idleTimer);          setIdleTimer(null); }
    if (resumeTriggerTimer) { clearTimeout(resumeTriggerTimer); setResumeTriggerTimer(null); }

    // Discover individual chats from contacts that arrived after initial discovery
    discoverIndividualChats();

    const allChatIds = Object.keys(chatStore).filter(
        id => (id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us')) && !shouldExcludeChat(id),
    );

    if (allChatIds.length === 0) {
        console.log('\n' + warn('No chats discovered yet — history sync sent nothing usable.'));
        console.log(muted('   This usually means the device is already registered and WhatsApp'));
        console.log(muted('   will not re-send history to it. Options:'));
        console.log(muted('     • node index.ts --reset-auth   re-register (new QR scan, gets full history)'));
        console.log(muted('     • Keep running — new messages will still be captured in real-time.\n'));
        return;
    }

    initCheckpoint(allChatIds);

    // Update names / counts in checkpoint
    const cp = checkpoint;
    if (cp) {
        for (const chatId of allChatIds) {
            if (cp.chats[chatId]) {
                cp.chats[chatId].name         = contactStore[chatId]?.name || chatStore[chatId]?.name || chatId;
                cp.chats[chatId].messageCount = chatStore[chatId]?.messages?.size || 0;
            }
        }
        saveCheckpoint();

        const pending = countByStatus(cp, 'pending');
        if (pending === 0) {
            console.log('\n' + success(highlight('All chats already processed from previous sessions!')));
            gracefulShutdown('complete');
            return;
        }

        console.log('\n' + info(highlight(`Starting deep fetch: ${pending} chats remaining...`)));
    }

    setDeepFetchStartTime(Date.now());
    const token = { aborted: false };
    setCurrentDeepFetchToken(token);

    const effectiveSock = sock || activeSock;
    if (effectiveSock) {
        fetchBatchedHistories(effectiveSock, token);
    } else {
        console.log('  ⚠️  No active socket — cannot start deep fetch.');
    }
}
