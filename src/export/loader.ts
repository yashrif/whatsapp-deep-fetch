import fs from 'fs';
import path from 'path';
import { EXPORT_DIR } from '../config.js';
import { chatStore, contactStore, setTotalMessagesReceived } from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';
import type { SimplifiedMessage } from '../types.js';

const CONTACTS_FILE = path.join(EXPORT_DIR, '_contacts.json');
const CHATS_FILE = path.join(EXPORT_DIR, '_chats.json');

// Load existing per-chat JSON exports and _contacts.json into the in-memory store.
export function loadExistingExports(): void {
    if (!fs.existsSync(EXPORT_DIR)) return;

    // Load contacts
    if (fs.existsSync(CONTACTS_FILE)) {
        try {
            const data = JSON.parse(fs.readFileSync(CONTACTS_FILE, 'utf8'));
            Object.assign(contactStore, data);
            console.log(`  📂 Loaded ${Object.keys(data).length} existing contacts`);
        } catch { /* ignore corrupt file */ }
    }

    // Load known active chats (especially useful if checkpoint was deleted via reset-cp)
    if (fs.existsSync(CHATS_FILE)) {
        try {
            const data = JSON.parse(fs.readFileSync(CHATS_FILE, 'utf8'));
            let activeChatsCount = 0;
            for (const chatId of Object.keys(data)) {
                if (shouldExcludeChat(chatId)) continue;
                if (!chatStore[chatId]) {
                    chatStore[chatId] = { id: chatId, name: data[chatId].name || chatId, messages: new Map() };
                    activeChatsCount++;
                }
            }
            if (activeChatsCount > 0) {
                console.log(`  📂 Reloaded ${activeChatsCount} active chats into memory`);
            }
        } catch { /* ignore corrupt file */ }
    }

    // Load per-chat message files from subdirectories
    const entries = fs.readdirSync(EXPORT_DIR, { withFileTypes: true });
    const chatDirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('_'));
    let loadedMsgs = 0;

    for (const dirEntry of chatDirs) {
        const chatFile = path.join(EXPORT_DIR, dirEntry.name, `${dirEntry.name}.json`);
        if (!fs.existsSync(chatFile)) continue;
        try {
            const data = JSON.parse(fs.readFileSync(chatFile, 'utf8'));
            if (!data.id || !data.messages) continue;

            const chatId = data.id as string;
            if (shouldExcludeChat(chatId)) continue;

            if (!chatStore[chatId]) {
                chatStore[chatId] = { id: chatId, name: data.name || chatId, messages: new Map() };
            }

            for (const msg of data.messages as SimplifiedMessage[]) {
                if (!msg.id) continue;

                // Migrate old format: populate _ts / _fromMe if absent
                if (msg._ts == null)     msg._ts     = Number(msg.timestamp) || 0;
                if (msg._fromMe == null) msg._fromMe = (msg.from === 'me');

                // Migrate old plain text field to { body } shape
                if (typeof (msg as any).text === 'string') {
                    msg.text = { body: (msg as any).text as string };
                    if (!msg.type) msg.type = 'text';
                }
                if (!msg.type) msg.type = 'unknown';

                chatStore[chatId].messages.set(msg.id, msg);
                loadedMsgs++;
            }

            if (data.name && data.name !== chatId) {
                chatStore[chatId].name = data.name;
            }
        } catch { /* ignore corrupt files */ }
    }

    if (loadedMsgs > 0) {
        setTotalMessagesReceived(loadedMsgs);
        console.log(`  📂 Loaded ${loadedMsgs} existing messages from ${chatDirs.length} chats (will merge)`);
    }
}
