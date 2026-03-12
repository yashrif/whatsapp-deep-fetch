/* ---------------------------------- Paths --------------------------------- */
export const AUTH_DIR = './auth';
export const EXPORT_DIR = './exports';

/* --------------------------------- Timers --------------------------------- */
export const IDLE_TIMEOUT_MS = 5 * 60_000;       // 5 min - initial sync timeout
export const SESSION_TIME_BUDGET_MS = 20 * 60_000; // 20 min - deep fetch session cap
export const SAVE_INTERVAL_MS = 30_000;            // 30 s - disk sync interval
export const INITIAL_SYNC_WAIT_MS = 15_000;        // 15 s - delay before deep fetch
export const RESUME_TRIGGER_DELAY_MS = 30_000;     // 30 s - resume trigger if idle
export const NO_SYNC_FALLBACK_MS = 60_000;         // 60 s - fallback if no sync activity
export const GROUP_DISCOVERY_DELAY_MS = 5_000;     // 5 s - group discovery delay

/* ------------------------------- Deep fetch ------------------------------- */
export const DEEP_FETCH_BATCH_SIZE = 30;           // chats per deep fetch batch
export const DEEP_FETCH_SETTLE_MS = 10_000;        // 10 s - fetch history settle time
export const SEEDLESS_FETCH_SETTLE_MS = 8_000;     // 8 s - settle time for initial seedless fetch
export const ON_DEMAND_BATCH_SIZE = 500;           // messages per on-demand page
export const MAX_ATTEMPTS = 3;                       // max history fetch retries

/* ---------------------------------- Media --------------------------------- */
export const DOWNLOAD_MEDIA = true;                 // toggle media downloads
export const MAX_MEDIA_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB - max media file size
