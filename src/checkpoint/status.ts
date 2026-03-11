import {
    checkpoint,
    deepFetchStartTime,
} from '../state.js';
import { SESSION_TIME_BUDGET_MS, DEEP_FETCH_BATCH_SIZE, MAX_ATTEMPTS } from '../config.js';
import type { ChatStatus } from '../types.js';

// ─── Status helpers ───────────────────────────────────────────────────────

export function updateChatStatus(
    chatId: string,
    status: ChatStatus,
    extras: Partial<{ attempts: number; lastFetchedAt: string; messageCount: number; oldestMessageTs: number }> = {},
): void {
    if (!checkpoint || !checkpoint.chats[chatId]) return;
    checkpoint.chats[chatId].status = status;
    Object.assign(checkpoint.chats[chatId], extras);
}

/**
 * Get the next batch of pending chats to deep-fetch.
 * Sorted by fewest attempts first so retries are fairly distributed.
 */
export function getNextBatch(batchSize: number = DEEP_FETCH_BATCH_SIZE): string[] {
    if (!checkpoint) return [];
    return Object.entries(checkpoint.chats)
        .filter(([id, c]) =>
            c.status === 'pending' &&
            (id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us'))
        )
        .sort((a, b) => a[1].attempts - b[1].attempts)
        .slice(0, batchSize)
        .map(([id]) => id);
}

// ─── Budget helpers ───────────────────────────────────────────────────────

export function isDeepFetchBudgetExpired(): boolean {
    if (!deepFetchStartTime) return false;
    return (Date.now() - deepFetchStartTime) >= SESSION_TIME_BUDGET_MS;
}

export function getDeepFetchTimeLeft(): number {
    if (!deepFetchStartTime) return SESSION_TIME_BUDGET_MS;
    return Math.max(0, SESSION_TIME_BUDGET_MS - (Date.now() - deepFetchStartTime));
}

export function formatTime(ms: number): string {
    const mins = Math.floor(ms / 60_000);
    const secs = Math.floor((ms % 60_000) / 1000);
    return `${mins}m ${secs}s`;
}
