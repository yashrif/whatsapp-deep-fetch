/**
 * WhatsApp Full History Exporter — Checkpoint Pipeline v3
 *
 * Entry point. All logic lives under src/.
 *
 * Usage:
 *   npm start                    # Normal run
 *   npm start -- --reset         # Wipe exports + checkpoint (keep auth)
 *   npm start -- --reset-cp      # Wipe checkpoint only
 *   npm start -- --fresh         # Wipe everything + auth → new QR + full re-sync
 *   npm start -- --no-lid        # Exclude @lid broadcast account chats
 *   npm start -- --no-group      # Exclude @g.us group chats
 */

// ─── Imports ──────────────────────────────────────────────────────────────
import makeWASocket, {
    useMultiFileAuthState,
    Browsers,
    DisconnectReason,
    fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import fs from 'fs';
import qrcode from 'qrcode-terminal';

import { AUTH_DIR, EXPORT_DIR, MEDIA_DIR, DOWNLOAD_MEDIA, RESUME_TRIGGER_DELAY_MS, NO_SYNC_FALLBACK_MS, GROUP_DISCOVERY_DELAY_MS, INITIAL_SYNC_WAIT_MS } from './src/config.js';
import {
    chatStore,
    contactStore,
    authExistedOnStart,
    activeSock,
    checkpoint,
    reconnectAttempts,
    deepFetchStarted,
    historySyncReceived,
    isShuttingDown,
    setActiveSock,
    setSessionStartTime,
    setReconnectAttempts,
    setDeepFetchStarted,
    setHistorySyncReceived,
    setInitialSyncDone,
    setCheckpoint,
    setResumeTriggerTimer,
    setNoSyncFallbackTimer,
    setGroupDiscoveryTimer,
    setCurrentDeepFetchToken,
    resumeTriggerTimer,
    noSyncFallbackTimer,
    groupDiscoveryTimer,
    currentDeepFetchToken,
    initialSyncDone,
    incrementHistorySyncCount,
} from './src/state.js';
import { isNetworkError } from './src/errors.js';
import { processCliArgs, shouldExcludeChat, EXCLUDE_LID, EXCLUDE_GROUP } from './src/cli/args.js';
import { loadExistingExports } from './src/export/loader.js';
import { saveExport } from './src/export/writer.js';
import { addMessage } from './src/messages/store.js';
import { loadCheckpoint, saveCheckpoint, countByStatus } from './src/checkpoint/checkpoint.js';
import { gracefulShutdown } from './src/shutdown.js';
import { discoverChats } from './src/fetch/discovery.js';
import { resetIdleTimer, startPeriodicSave, stopPeriodicSave, triggerDeepFetch } from './src/fetch/trigger.js';
import { fetchBatchedHistories } from './src/fetch/history.js';

// ─── Global error handlers ─────────────────────────────────────────────────
process.on('uncaughtException', (err) => {
    if (isNetworkError(err)) {
        console.log(`  ⚠️  Network hiccup, continuing...`);
    } else {
        console.error('\n❌ Unexpected error:', (err as Error).message || err);
        gracefulShutdown('crash');
    }
});
process.on('unhandledRejection', (err) => {
    if (isNetworkError(err)) {
        console.log(`  ⚠️  Network hiccup, continuing...`);
    } else {
        console.error('  ⚠️  Rejection:', (err as Error)?.message || err);
    }
});

// ─── Ensure output dirs exist ──────────────────────────────────────────────
fs.mkdirSync(EXPORT_DIR, { recursive: true });
if (DOWNLOAD_MEDIA) fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ─── Banner ────────────────────────────────────────────────────────────────
console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║   WhatsApp Exporter - Checkpoint Pipeline v3.0       ║');
console.log('╠═══════════════════════════════════════════════════════╣');
console.log('║  Idle timer resets on data; runs until all chats done║');
console.log('║  Saves to disk every 30s + after each batch          ║');
console.log('║  Run again anytime to resume from checkpoint         ║');
console.log('╠═══════════════════════════════════════════════════════╣');
console.log('║  Flags (MUST use -- when running via npm):           ║');
console.log('║    --reset-cp   clear checkpoint, keep exports       ║');
console.log('║    --reset      clear exports + checkpoint (keep auth║');
console.log('║    --fresh      clear all + auth  →  new QR + full   ║');
console.log('║                 history re-sync from scratch         ║');
console.log('║    --no-lid     exclude @lid broadcast account chats ║');
console.log('║    --no-group   exclude @g.us group chats           ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

// ─── CLI + reset logic ─────────────────────────────────────────────────────
processCliArgs();

// ─── Pre-load existing exports ─────────────────────────────────────────────
loadExistingExports();

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// ═══════════════════════════════════════════════════════════════════════════
//  MAIN — socket setup + event handlers
// ═══════════════════════════════════════════════════════════════════════════

async function startExport(): Promise<void> {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        auth: state,
        syncFullHistory: true,
        browser: Browsers.macOS('Desktop'),
        markOnlineOnConnect: false,
        shouldSyncHistoryMessage: () => true,
        getMessage: async (key) => {
            const chat = chatStore[key.remoteJid!];
            if (chat) {
                const msg = chat.messages.get(key.id!);
                const body = msg?.text?.body ?? null;
                if (body) return { conversation: body };
            }
            return undefined;
        },
        logger: {
            level: 'silent' as any,
            trace() {}, debug() {}, info() {}, warn() {}, error() {},
            child() { return this; },
        } as any,
    });

    setActiveSock(sock);
    sock.ev.on('creds.update', saveCreds);

    // ─── Connection ───
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.log('\n📱 Scan this QR code with WhatsApp on your phone:');
            console.log('   (Settings → Linked Devices → Link a Device)\n');
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'open') {
            setSessionStartTime(Date.now());
            setReconnectAttempts(0);
            console.log('✅ Connected! Session started.');

            startPeriodicSave();
            resetIdleTimer();

            setGroupDiscoveryTimer(setTimeout(async () => {
                await discoverChats(sock);
            }, GROUP_DISCOVERY_DELAY_MS));

            const existing = loadCheckpoint();
            if (existing && countByStatus(existing, 'pending') > 0) {
                existing.stats.totalSessions = (existing.stats.totalSessions || 0) + 1;
                setCheckpoint(existing);

                const done    = countByStatus(existing, 'done');
                const total   = Object.keys(existing.chats).length;
                const pending = countByStatus(existing, 'pending');

                console.log(`\n🔄 RESUMING: ${done}/${total} chats done, ${pending} remaining`);
                console.log('   Waiting for initial sync data, then starting deep fetch...');
                console.log(`   (Will auto-start deep fetch in ${RESUME_TRIGGER_DELAY_MS / 1000}s if no sync arrives)\n`);

                setResumeTriggerTimer(setTimeout(() => {
                    if (!deepFetchStarted) {
                        console.log('\n📋 No history sync arrived. Resuming deep fetch from checkpoint...');
                        triggerDeepFetch(sock);
                    }
                }, RESUME_TRIGGER_DELAY_MS));

            } else if (existing && countByStatus(existing, 'pending') === 0) {
                setCheckpoint(existing);
                console.log('\n🎉 All chats already processed! Nothing to do.');
                console.log('   Use --reset to start fresh if needed.\n');

            } else {
                const preloadedChats = Object.keys(chatStore).filter(
                    id => id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us'),
                );

                if (preloadedChats.length > 0) {
                    console.log(`\n🔄 No checkpoint found but ${preloadedChats.length} chats loaded from exports.`);
                    console.log(`   Will start deep fetch in ${RESUME_TRIGGER_DELAY_MS / 1000}s (waiting for any new sync first)...\n`);
                    setResumeTriggerTimer(setTimeout(() => {
                        if (!deepFetchStarted) {
                            console.log('\n📋 Starting deep fetch from existing exports...');
                            triggerDeepFetch(sock);
                        }
                    }, RESUME_TRIGGER_DELAY_MS));

                } else {
                    if (authExistedOnStart) {
                        console.log('   ℹ️  Existing auth detected. History sync only fires on first QR link.');
                        console.log(`   ⏳ Waiting ${NO_SYNC_FALLBACK_MS / 1000}s for any sync data...`);
                        console.log('   💡 If nothing arrives, will discover chats and start deep fetch.');
                        console.log('   💡 For a full history re-sync, use: npm start -- --fresh\n');
                        setNoSyncFallbackTimer(setTimeout(() => {
                            if (!deepFetchStarted && !historySyncReceived) {
                                console.log('\n📋 No history sync arrived (expected for existing auth).');
                                console.log('   Starting deep fetch with discovered chats...');
                                triggerDeepFetch(sock);
                            }
                        }, NO_SYNC_FALLBACK_MS));
                    } else {
                        console.log('   Waiting for initial history sync...');
                        console.log('   Keep your phone online. This can take 5-30+ minutes.');
                        console.log('   Press Ctrl+C anytime to save and stop.\n');
                    }
                }
            }
        }

        if (connection === 'close') {
            stopPeriodicSave();
            if (resumeTriggerTimer)      clearTimeout(resumeTriggerTimer);
            if (noSyncFallbackTimer)     clearTimeout(noSyncFallbackTimer);
            if (groupDiscoveryTimer)     clearTimeout(groupDiscoveryTimer);
            if (currentDeepFetchToken) {
                currentDeepFetchToken.aborted = true;
                setCurrentDeepFetchToken(null);
            }
            setDeepFetchStarted(false);

            const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut
                && statusCode !== DisconnectReason.connectionReplaced;

            if (shouldReconnect && !isShuttingDown) {
                const attempts = reconnectAttempts + 1;
                setReconnectAttempts(attempts);
                const delay = Math.min(attempts * 3000, 30_000);
                console.log(`🔄 Reconnecting in ${delay / 1000}s... (attempt ${attempts})`);
                saveExport();
                saveCheckpoint();
                await sleep(delay);
                startExport();
            } else if (!isShuttingDown) {
                console.log('❌ Logged out or session replaced.');
                console.log('   Run with --fresh to re-register and get a fresh history sync.');
                gracefulShutdown('logged_out');
            }
        }
    });

    // ─── Contacts ───
    sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
            contactStore[c.id] = { name: c.name || c.notify || (c as any).verifiedName || c.id, id: c.id };
            if (chatStore[c.id] && (c.name || c.notify || (c as any).verifiedName)) {
                chatStore[c.id].name = c.name || c.notify || (c as any).verifiedName;
            }
        }
        console.log(`  📇 Contacts: ${Object.keys(contactStore).length}`);
        resetIdleTimer();
    });

    sock.ev.on('contacts.update', (updates) => {
        for (const u of updates) {
            const uid = u.id as string;
            if (!uid) continue;
            if (contactStore[uid]) Object.assign(contactStore[uid], u);
            else contactStore[uid] = { id: uid, name: (u as any).name || uid };
        }
    });

    // ─── History sync batches ───
    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, isLatest }) => {
        incrementHistorySyncCount();
        setHistorySyncReceived(true);
        resetIdleTimer();

        if (noSyncFallbackTimer) { clearTimeout(noSyncFallbackTimer); setNoSyncFallbackTimer(null); }

        let newMsgs = 0;

        if (chats?.length) {
            for (const chat of chats) {
                const id = chat.id!;
                if (!chatStore[id]) {
                    chatStore[id] = { id, name: chat.name || contactStore[id]?.name || id, messages: new Map() };
                }
                if (chat.name) chatStore[id].name = chat.name;
                if ((chat as any).messages?.length) {
                    for (const { message } of (chat as any).messages) {
                        if (message && addMessage(id, message)) newMsgs++;
                    }
                }
            }
        }

        if (messages?.length) {
            for (const msg of messages) {
                const chatId = msg.key?.remoteJid;
                if (chatId && addMessage(chatId, msg as any)) newMsgs++;
            }
        }

        if (contacts?.length) {
            for (const c of contacts) {
                contactStore[c.id!] = { name: (c as any).name || (c as any).notify || c.id!, id: c.id! };
                if (chatStore[c.id!]) chatStore[c.id!].name = (c as any).name || (c as any).notify || c.id!;
            }
        }

        const totalMsgs = Object.values(chatStore).reduce((s, c) => s + c.messages.size, 0);
        console.log(`\n📥 History batch: +${newMsgs} new messages`);
        console.log(`   📊 Total: ${Object.keys(chatStore).length} chats, ${totalMsgs} messages`);

        saveExport();

        if (isLatest && !initialSyncDone) {
            setInitialSyncDone(true);
            console.log('\n✅ Initial sync complete! Preparing to start deep fetch...');
            console.log(`   ⏳ Waiting ${INITIAL_SYNC_WAIT_MS / 1000}s for late-arriving data...\n`);
            if (resumeTriggerTimer) { clearTimeout(resumeTriggerTimer); setResumeTriggerTimer(null); }
            setTimeout(() => {
                saveExport();
                triggerDeepFetch(sock);
            }, INITIAL_SYNC_WAIT_MS);
        }
    });

    // ─── Real-time + retry messages ───
    sock.ev.on('messages.upsert', ({ messages: msgs, type }) => {
        let newMsgs = 0;
        for (const msg of msgs) {
            const chatId = msg.key?.remoteJid;
            if (chatId && addMessage(chatId, msg)) newMsgs++;
        }
        if (newMsgs > 0) {
            resetIdleTimer();
            const total = Object.values(chatStore).reduce((s, c) => s + c.messages.size, 0);
            console.log(`  📩 +${newMsgs} messages via ${type} (total: ${total})`);
        }
    });

    // ─── Message updates (edits, reactions, delivery status) ───
    sock.ev.on('messages.update', (updates) => {
        for (const { key, update } of updates) {
            if (!key?.remoteJid || !key?.id) continue;
            const chat = chatStore[key.remoteJid];
            if (!chat) continue;
            const existing = chat.messages.get(key.id);
            if (!existing) continue;
            if ((update as any)?.message) {
                const u = (update as any).message;
                const text = u.conversation || u.extendedTextMessage?.text || u.editedMessage?.message?.conversation;
                if (text) { existing.type = 'text'; existing.text = { body: text }; }
            }
            if ((update as any)?.status != null) existing.status = (update as any).status;
        }
    });

    // ─── Chat list ───
    sock.ev.on('chats.upsert', (chats) => {
        for (const chat of chats) {
            const id = chat.id as string;
            if (!id) continue;
            if (!chatStore[id]) {
                chatStore[id] = { id, name: chat.name || contactStore[id]?.name || id, messages: new Map() };
            }
            if (chat.name) chatStore[id].name = chat.name;
        }
        resetIdleTimer();
    });

    sock.ev.on('chats.update', (updates) => {
        for (const update of updates) {
            const id = update.id as string;
            if (!id) continue;
            if (chatStore[id] && update.name) chatStore[id].name = update.name;
        }
    });
}

// ─── Signal handlers ───────────────────────────────────────────────────────
process.on('SIGINT',  () => gracefulShutdown('user_interrupt').catch(() => process.exit(1)));
process.on('SIGTERM', () => gracefulShutdown('sigterm').catch(() => process.exit(0)));

// ─── Launch ────────────────────────────────────────────────────────────────
startExport();
