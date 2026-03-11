import fs from 'fs';
import type {
    ChatEntry,
    StoredContactEntry,
    CheckpointData,
    DeepFetchToken,
    SimplifiedMessage,
} from './types.js';
import type { WASocket } from '@whiskeysockets/baileys';
import { AUTH_DIR } from './config.js';

// ─── In-memory stores ─────────────────────────────────────────────────────
export const chatStore: Record<string, ChatEntry> = {};
export const contactStore: Record<string, StoredContactEntry> = {};
/** `chatId::msgId` → raw WAMessage for deferred media downloads */
export const rawMediaMessages: Map<string, object> = new Map();

// ─── Stats + lifecycle flags ──────────────────────────────────────────────
export let totalMessagesReceived = 0;
export let historySyncCount = 0;
export let reconnectAttempts = 0;
export let initialSyncDone = false;
export let deepFetchStarted = false;
export let historySyncReceived = false;
export let isShuttingDown = false;

// ─── Session timing ───────────────────────────────────────────────────────
export let sessionStartTime: number | null = null;
export let deepFetchStartTime: number | null = null;

// ─── Socket reference ─────────────────────────────────────────────────────
export let activeSock: WASocket | null = null;

// ─── Checkpoint ───────────────────────────────────────────────────────────
export let checkpoint: CheckpointData | null = null;

// ─── CLI flags (set by cli/args.ts) ──────────────────────────────────────
export let excludeLid = false;
export let excludeGroup = false;

// ─── Auth state ───────────────────────────────────────────────────────────
export let authExistedOnStart: boolean = fs.existsSync(AUTH_DIR);

// ─── Timer handles ────────────────────────────────────────────────────────
export let idleTimer: ReturnType<typeof setTimeout> | null = null;
export let saveTimer: ReturnType<typeof setInterval> | null = null;
export let resumeTriggerTimer: ReturnType<typeof setTimeout> | null = null;
export let noSyncFallbackTimer: ReturnType<typeof setTimeout> | null = null;
export let groupDiscoveryTimer: ReturnType<typeof setTimeout> | null = null;
export let currentDeepFetchToken: DeepFetchToken | null = null;

// ─── Setters (TypeScript can't reassign named imports directly) ───────────
export function setTotalMessagesReceived(n: number) { totalMessagesReceived = n; }
export function setHistorySyncCount(n: number) { historySyncCount = n; }
export function setReconnectAttempts(n: number) { reconnectAttempts = n; }
export function setInitialSyncDone(v: boolean) { initialSyncDone = v; }
export function setDeepFetchStarted(v: boolean) { deepFetchStarted = v; }
export function setHistorySyncReceived(v: boolean) { historySyncReceived = v; }
export function setIsShuttingDown(v: boolean) { isShuttingDown = v; }
export function setSessionStartTime(v: number | null) { sessionStartTime = v; }
export function setDeepFetchStartTime(v: number | null) { deepFetchStartTime = v; }
export function setActiveSock(s: WASocket | null) { activeSock = s as WASocket | null; }
export function setCheckpoint(cp: CheckpointData | null) { checkpoint = cp; }
export function setExcludeLid(v: boolean) { excludeLid = v; }
export function setExcludeGroup(v: boolean) { excludeGroup = v; }
export function setAuthExistedOnStart(v: boolean) { authExistedOnStart = v; }
export function setIdleTimer(t: ReturnType<typeof setTimeout> | null) { idleTimer = t; }
export function setSaveTimer(t: ReturnType<typeof setInterval> | null) { saveTimer = t; }
export function setResumeTriggerTimer(t: ReturnType<typeof setTimeout> | null) { resumeTriggerTimer = t; }
export function setNoSyncFallbackTimer(t: ReturnType<typeof setTimeout> | null) { noSyncFallbackTimer = t; }
export function setGroupDiscoveryTimer(t: ReturnType<typeof setTimeout> | null) { groupDiscoveryTimer = t; }
export function setCurrentDeepFetchToken(t: DeepFetchToken | null) { currentDeepFetchToken = t; }

export function incrementTotalMessages() { totalMessagesReceived++; }
export function incrementHistorySyncCount() { historySyncCount++; }
export function incrementReconnectAttempts() { reconnectAttempts++; }
