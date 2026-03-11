// ─── Paths ────────────────────────────────────────────────────────────────
export const AUTH_DIR = './auth';
export const EXPORT_DIR = './exports';
export const MEDIA_DIR = `${EXPORT_DIR}/media`;

// ─── Timers ───────────────────────────────────────────────────────────────
/** No new data for this long → initial sync is considered done. */
export const IDLE_TIMEOUT_MS = 5 * 60_000;       // 5 min
/** Hard wall-clock cap on the deep fetch phase. */
export const SESSION_TIME_BUDGET_MS = 20 * 60_000; // 20 min
/** Flush message store to disk this often during active sync. */
export const SAVE_INTERVAL_MS = 30_000;            // 30 s
/** Wait after isLatest before kicking off deep fetch. */
export const INITIAL_SYNC_WAIT_MS = 15_000;        // 15 s
/** If a checkpoint exists but no sync arrives, start deep fetch after this. */
export const RESUME_TRIGGER_DELAY_MS = 30_000;     // 30 s
/** If auth exists but no checkpoint/exports and no sync arrives, fallback trigger. */
export const NO_SYNC_FALLBACK_MS = 60_000;         // 60 s
/** How long after connect to run group discovery. */
export const GROUP_DISCOVERY_DELAY_MS = 5_000;     // 5 s

// ─── Deep fetch ───────────────────────────────────────────────────────────
/** Number of chats to process per session batch. */
export const DEEP_FETCH_BATCH_SIZE = 30;
/** Settle time after each fetchMessageHistory call. */
export const DEEP_FETCH_SETTLE_MS = 10_000;        // 10 s
/** Messages requested per on-demand history page. */
export const ON_DEMAND_BATCH_SIZE = 500;
/** Max fetch retries before a chat is skipped. */
export const MAX_ATTEMPTS = 3;

// ─── Media ────────────────────────────────────────────────────────────────
/** Set false to skip all media downloads. */
export const DOWNLOAD_MEDIA = true;
/** Files larger than this are skipped. */
export const MAX_MEDIA_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
