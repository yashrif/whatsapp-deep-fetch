import fs from 'fs';
import {
    chatStore,
    contactStore,
    checkpoint,
    setCheckpoint,
} from '../state.js';
import { EXPORT_DIR, MAX_ATTEMPTS } from '../config.js';
import { CHECKPOINT_FILE } from '../cli/args.js';
import type { CheckpointData, CheckpointChatEntry, ChatStatus } from '../types.js';

// ─── Helpers ──────────────────────────────────────────────────────────────

export function countByStatus(cp: CheckpointData, status: ChatStatus): number {
    return Object.values(cp.chats).filter(c => c.status === status).length;
}

export function getOldestTimestamp(chatId: string): number {
    const chat = chatStore[chatId];
    if (!chat || chat.messages.size === 0) return 0;
    let oldest = Infinity;
    for (const msg of chat.messages.values()) {
        const ts = msg._ts || Number(msg.timestamp) || 0;
        if (ts && ts < oldest) oldest = ts;
    }
    return oldest === Infinity ? 0 : oldest;
}

export function createChatEntry(chatId: string): CheckpointChatEntry {
    return {
        status:          'pending',
        name:            contactStore[chatId]?.name || chatStore[chatId]?.name || chatId,
        messageCount:    chatStore[chatId]?.messages?.size || 0,
        attempts:        0,
        lastFetchedAt:   null,
        oldestMessageTs: getOldestTimestamp(chatId),
    };
}

// ─── Load ─────────────────────────────────────────────────────────────────

export function loadCheckpoint(): CheckpointData | null {
    if (!fs.existsSync(CHECKPOINT_FILE)) return null;
    try {
        const data: CheckpointData = JSON.parse(fs.readFileSync(CHECKPOINT_FILE, 'utf8'));
        if (data.version !== 1) return null;

        const doneCount     = countByStatus(data, 'done');
        const pendingCount  = countByStatus(data, 'pending');
        const progressCount = countByStatus(data, 'in_progress');
        console.log(`  📋 Loaded checkpoint: ${doneCount} done, ${pendingCount} pending, ${progressCount} in_progress`);

        // Reset any interrupted in_progress chats
        for (const chatId of Object.keys(data.chats)) {
            if (data.chats[chatId].status === 'in_progress') {
                data.chats[chatId].attempts = (data.chats[chatId].attempts || 0) + 1;
                if (data.chats[chatId].attempts >= MAX_ATTEMPTS) {
                    data.chats[chatId].status = 'skipped';
                    console.log(`  ⏭️  Skipping ${chatId} after ${MAX_ATTEMPTS} failed attempts`);
                } else {
                    data.chats[chatId].status = 'pending';
                }
            }
        }
        return data;
    } catch {
        console.warn('  ⚠️  Corrupt checkpoint file, ignoring.');
        return null;
    }
}

// ─── Save ─────────────────────────────────────────────────────────────────

export function saveCheckpoint(): void {
    const cp = checkpoint;
    if (!cp) return;
    cp.updatedAt = new Date().toISOString();
    cp.stats = {
        totalSessions:    cp.stats?.totalSessions    || 1,
        totalChats:       Object.keys(cp.chats).length,
        totalPending:     countByStatus(cp, 'pending'),
        totalInProgress:  countByStatus(cp, 'in_progress'),
        totalDone:        countByStatus(cp, 'done'),
        totalSkipped:     countByStatus(cp, 'skipped'),
    };
    fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ─── Init (first run or merge) ────────────────────────────────────────────

export function initCheckpoint(chatIds: string[]): void {
    const existing = checkpoint || loadCheckpoint();

    if (existing && Object.keys(existing.chats).length > 0) {
        let newCount = 0;
        for (const chatId of chatIds) {
            if (!existing.chats[chatId]) {
                existing.chats[chatId] = createChatEntry(chatId);
                newCount++;
            }
        }
        if (newCount > 0) console.log(`  ➕ Added ${newCount} new chats to checkpoint`);
        existing.phase = 'deep_fetch';
        setCheckpoint(existing);
    } else {
        const newCp: CheckpointData = {
            version:   1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            phase:     'deep_fetch',
            chats:     {},
            stats:     {},
        };
        for (const chatId of chatIds) {
            newCp.chats[chatId] = createChatEntry(chatId);
        }
        console.log(`  📋 Created checkpoint with ${chatIds.length} chats`);
        setCheckpoint(newCp);
    }
    saveCheckpoint();
}
