import type { WASocket } from '@whiskeysockets/baileys';

// ─── Message types ────────────────────────────────────────────────────────

export type MessageType =
    | 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker'
    | 'location' | 'contacts' | 'poll' | 'reaction' | 'interactive'
    | 'system' | 'unknown';

export interface TextPayload        { body: string }
export interface MediaPayload {
    mime_type: string | null;
    sha256: string | null;
    filename?: string;
    file_size?: number;
    caption?: string;
    duration_seconds?: number;
    voice?: boolean;
    gif_playback?: boolean;
    animated?: boolean;
}
export interface LocationPayload {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
    url?: string;
    live?: boolean;
}
export interface ContactEntry {
    name: { formatted_name: string };
    vcard: string | null;
}
export interface PollPayload {
    question: string;
    options: string[];
    selectable_count: number;
}
export interface ReactionPayload {
    emoji: string;
    message_id: string | null;
}
export interface InteractivePayload {
    type: 'button_reply' | 'list_reply';
    button_reply?: { id: string | null; title: string | null };
    list_reply?: { id: string | null; title: string | null; description: string | null };
}
export interface SystemPayload {
    type: number;
    parameters?: string[];
}
export interface ContextInfo {
    message_id?: string;
    from?: string;
    forwarded?: boolean;
    frequently_forwarded?: boolean;
    mentions?: string[];
    expiration?: number;
    quoted_body?: string | null;
}
export interface LinkPreview {
    url?: string;
    canonical_url?: string;
    title?: string;
    description?: string;
}

/** The simplified, Cloud-API-style message object written to disk. */
export interface SimplifiedMessage {
    id: string;
    from: string;
    timestamp: string;
    type: MessageType;
    text?: TextPayload;
    image?: MediaPayload;
    video?: MediaPayload;
    audio?: MediaPayload;
    document?: MediaPayload;
    sticker?: MediaPayload;
    location?: LocationPayload;
    contacts?: ContactEntry[];
    poll?: PollPayload;
    reaction?: ReactionPayload;
    interactive?: InteractivePayload;
    system?: SystemPayload;
    context?: ContextInfo;
    link_preview?: LinkPreview;
    push_name?: string;
    status?: number;
    starred?: boolean;
    broadcast?: boolean;
    reactions?: Array<{ emoji: string; from: string }>;
    mediaPath?: string;
    mediaSkipped?: string;
    mediaDownloadError?: string;
    /** @internal unix epoch seconds — used for sorting, stripped on disk write */
    _ts: number;
    /** @internal used by on-demand history fetch anchor */
    _fromMe: boolean;
}

// ─── Chat / contact store types ───────────────────────────────────────────

export interface ChatEntry {
    id: string;
    name: string;
    messages: Map<string, SimplifiedMessage>;
}

export interface StoredContactEntry {
    id: string;
    name: string;
}

// ─── Media info (intermediate type from extract.ts) ───────────────────────

export interface MediaInfo {
    type: 'image' | 'video' | 'audio' | 'document' | 'sticker';
    mime_type: string | null;
    sha256: string | null;
    filename?: string;
    file_size?: number;
    caption?: string;
    duration_seconds?: number;
    voice?: boolean;
    gif_playback?: boolean;
    animated?: boolean;
}

// ─── Checkpoint types ─────────────────────────────────────────────────────

export type ChatStatus = 'pending' | 'in_progress' | 'done' | 'skipped';

export interface CheckpointChatEntry {
    status: ChatStatus;
    name: string;
    messageCount: number;
    attempts: number;
    lastFetchedAt: string | null;
    oldestMessageTs: number;
}

export interface CheckpointStats {
    totalSessions: number;
    totalChats: number;
    totalPending: number;
    totalInProgress: number;
    totalDone: number;
    totalSkipped: number;
}

export interface CheckpointData {
    version: 1;
    createdAt: string;
    updatedAt: string;
    phase: 'deep_fetch' | 'complete';
    chats: Record<string, CheckpointChatEntry>;
    stats: Partial<CheckpointStats>;
}

// ─── Miscellaneous ────────────────────────────────────────────────────────

export interface DeepFetchToken {
    aborted: boolean;
}

export type ActiveSocket = ReturnType<typeof import('@whiskeysockets/baileys').default>;

// Re-export WASocket for convenience
export type { WASocket };
