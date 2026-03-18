import makeWASocket, {
    useMultiFileAuthState,
    Browsers,
    DisconnectReason,
    fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import fs from 'fs';
import qrcode from 'qrcode-terminal';

import { AUTH_DIR, EXPORT_DIR, DOWNLOAD_MEDIA, RESUME_TRIGGER_DELAY_MS, NO_SYNC_FALLBACK_MS, GROUP_DISCOVERY_DELAY_MS, INITIAL_SYNC_WAIT_MS } from './src/config.js';
import {
    chatStore,
    contactStore,
    authExistedOnStart,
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
import { processCliArgs, shouldExcludeChat } from './src/cli/args.js';
import { loadExistingExports } from './src/export/loader.js';
import { saveExport } from './src/export/writer.js';
import { addMessage } from './src/messages/store.js';
import { loadCheckpoint, saveCheckpoint, countByStatus } from './src/checkpoint/checkpoint.js';
import { gracefulShutdown } from './src/shutdown.js';
import { discoverChats } from './src/fetch/discovery.js';
import { resetIdleTimer, startPeriodicSave, stopPeriodicSave, triggerDeepFetch } from './src/fetch/trigger.js';
import { info, success, warn, error, highlight, muted, startSpinner, updateSpinner, succeedSpinner, stopSpinner } from './src/ui/cli.js';


process.on('uncaughtException', (err) => {
    if (isNetworkError(err)) {
        console.log(warn('Network hiccup, continuing...'));
    } else {
        console.error('\n' + error('Unexpected error: ' + ((err as Error).message || err)));
        gracefulShutdown('crash');
    }
});
process.on('unhandledRejection', (err) => {
    if (isNetworkError(err)) {
        console.log(warn('Network hiccup, continuing...'));
    } else {
        console.error(warn('Rejection: ' + ((err as Error)?.message || err)));
    }
});

processCliArgs();
fs.mkdirSync(EXPORT_DIR, { recursive: true });
loadExistingExports();

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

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

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.log('\n' + info(highlight('Scan this QR code with WhatsApp on your phone:')));
            console.log(muted('   (Settings → Linked Devices → Link a Device)\n'));
            qrcode.generate(qr, { small: true });
            startSpinner('Waiting for QR scan...');
        }

        if (connection === 'open') {
            setSessionStartTime(Date.now());
            setReconnectAttempts(0);
            succeedSpinner('Connected! Session started.');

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

                console.log('\n' + info(highlight(`RESUMING: ${done}/${total} chats done, ${pending} remaining`)));
                startSpinner(`Waiting for initial sync data (auto-start in ${RESUME_TRIGGER_DELAY_MS / 1000}s)...`);

                setResumeTriggerTimer(setTimeout(() => {
                    if (!deepFetchStarted) {
                        succeedSpinner('No history sync arrived. Resuming deep fetch from checkpoint.');
                        triggerDeepFetch(sock);
                    }
                }, RESUME_TRIGGER_DELAY_MS));

            } else if (existing && countByStatus(existing, 'pending') === 0) {
                setCheckpoint(existing);
                console.log('\n' + success(highlight('All chats already processed! Nothing to do.')));
                console.log(muted('   Use --reset to start fresh if needed.\n'));

            } else {
                const preloadedChats = Object.keys(chatStore).filter(
                    id => (id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us') || id.endsWith('@lid')) && !shouldExcludeChat(id),
                );

                if (preloadedChats.length > 0) {
                    console.log('\n' + info(`No checkpoint found but ${preloadedChats.length} chats loaded from exports.`));
                    startSpinner(`Waiting for new sync (auto-start in ${RESUME_TRIGGER_DELAY_MS / 1000}s)...`);
                    setResumeTriggerTimer(setTimeout(() => {
                        if (!deepFetchStarted) {
                            succeedSpinner('Starting deep fetch from existing exports.');
                            triggerDeepFetch(sock);
                        }
                    }, RESUME_TRIGGER_DELAY_MS));

                } else {
                    if (authExistedOnStart) {
                        console.log('\n' + info('Existing auth detected. History sync only fires on first QR link.'));
                        console.log(muted('   For a full history re-sync, use: npm start -- --reset-auth\n'));
                        startSpinner(`Waiting ${NO_SYNC_FALLBACK_MS / 1000}s for any sync data...`);
                        setNoSyncFallbackTimer(setTimeout(() => {
                            if (!deepFetchStarted && !historySyncReceived) {
                                succeedSpinner('No history sync arrived (expected for existing auth). Starting deep fetch.');
                                triggerDeepFetch(sock);
                            }
                        }, NO_SYNC_FALLBACK_MS));
                    } else {
                        console.log('\n' + info(highlight('Keep your phone online. Initial history sync can take 5-30+ minutes.')));
                        console.log(muted('   Press Ctrl+C anytime to save and stop.\n'));
                        startSpinner('Waiting for initial history sync...');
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
                console.log(warn(`Reconnecting in ${delay / 1000}s... (attempt ${attempts})`));
                saveExport();
                saveCheckpoint();
                await sleep(delay);
                startExport();
            } else if (!isShuttingDown) {
                stopSpinner();
                console.log('\n' + error('Logged out or session replaced.'));
                console.log(muted('   Run with --reset-auth to re-register and get a fresh history sync.'));
                gracefulShutdown('logged_out');
            }
        }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
            contactStore[c.id] = { name: c.name || c.notify || (c as any).verifiedName || c.id, id: c.id };
            if (chatStore[c.id] && (c.name || c.notify || (c as any).verifiedName)) {
                chatStore[c.id].name = c.name || c.notify || (c as any).verifiedName;
            }
        }
        // Use spinner logic elsewhere instead of spamming contacts on upsert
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

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, isLatest }) => {
        fs.appendFileSync('fetch_debug.log', `\nmessaging-history.set: chats=${chats?.length}, msgs=${messages?.length}, isLatest=${isLatest}`);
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
        if (!deepFetchStarted) {
            updateSpinner(`History sync: ${Object.keys(chatStore).length} chats, ${totalMsgs} msg total (+${newMsgs} new)`);
        }

        saveExport();

        if (isLatest && !initialSyncDone) {
            setInitialSyncDone(true);
            succeedSpinner('Initial sync complete!');
            startSpinner(`Waiting ${INITIAL_SYNC_WAIT_MS / 1000}s for late-arriving data...`);
            if (resumeTriggerTimer) { clearTimeout(resumeTriggerTimer); setResumeTriggerTimer(null); }
            setTimeout(() => {
                saveExport();
                triggerDeepFetch(sock);
            }, INITIAL_SYNC_WAIT_MS);
        }
    });

    sock.ev.on('messages.upsert', ({ messages: msgs, type }) => {
        let newMsgs = 0;
        for (const msg of msgs) {
            const chatId = msg.key?.remoteJid;
            if (chatId && addMessage(chatId, msg)) newMsgs++;
        }
        if (newMsgs > 0) {
            resetIdleTimer();
            const total = Object.values(chatStore).reduce((s, c) => s + c.messages.size, 0);
            if (!deepFetchStarted) {
                updateSpinner(`Live msgs arriving: +${newMsgs} via ${type} (total: ${total})`);
            }
        }
    });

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

process.on('SIGINT',  () => gracefulShutdown('user_interrupt').catch(() => process.exit(1)));
process.on('SIGTERM', () => gracefulShutdown('sigterm').catch(() => process.exit(0)));

startExport();
