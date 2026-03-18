import fs from 'fs';
import path from 'path';
import { EXPORT_DIR } from '../config.js';
import { chatStore, contactStore, historySyncCount } from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';
import { sanitizeFilename } from '../media/download.js';

/**
 * Flush the entire in-memory store to disk.
 * Called periodically and after each deep-fetch batch.
 * Strips internal _ts and _fromMe fields before writing.
 */
export function saveExport(): void {
    const allChatIds = Object.keys(chatStore);
    if (allChatIds.length === 0) {
        console.log('   ⚠️  Nothing to save yet.');
        return;
    }
    const chatIds = allChatIds.filter(id => !shouldExcludeChat(id));

    for (const chatId of chatIds) {
        const chat = chatStore[chatId];

        const messages = Array.from(chat.messages.values())
            .sort((a, b) => (a._ts || 0) - (b._ts || 0))
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            .map(({ _fromMe, _ts, ...rest }) => rest);

        const safeName = sanitizeFilename(chatId);
        const chatDir = path.join(EXPORT_DIR, safeName);
        fs.mkdirSync(chatDir, { recursive: true });
        const filePath = path.join(chatDir, `${safeName}.json`);
        fs.writeFileSync(filePath, JSON.stringify({ id: chat.id, name: chat.name, messages }, null, 2));
    }

    fs.writeFileSync(
        path.join(EXPORT_DIR, '_contacts.json'),
        JSON.stringify(contactStore, null, 2),
    );

    const activeChatsRecord = chatIds.reduce((acc, id) => {
        acc[id] = { id, name: chatStore[id].name || id };
        return acc;
    }, {} as Record<string, { id: string, name: string }>);

    fs.writeFileSync(
        path.join(EXPORT_DIR, '_chats.json'),
        JSON.stringify(activeChatsRecord, null, 2),
    );

    const totalMsgs = Object.values(chatStore).reduce((sum, c) => sum + c.messages.size, 0);
    const summary = {
        exportDate:          new Date().toISOString(),
        totalChats:          chatIds.length,
        totalMessages:       totalMsgs,
        historySyncBatches:  historySyncCount,
        chats: chatIds
            .map(id => ({ id, name: chatStore[id].name || id, messageCount: chatStore[id].messages.size }))
            .sort((a, b) => b.messageCount - a.messageCount),
    };
    fs.writeFileSync(
        path.join(EXPORT_DIR, '_summary.json'),
        JSON.stringify(summary, null, 2),
    );

    // console.log(   💾 Saved:  chats,  msgs);
}
