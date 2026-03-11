import fs from 'fs';
import path from 'path';
import { EXPORT_DIR } from '../config.js';
import { chatStore, contactStore, historySyncCount } from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';

/**
 * Flush the entire in-memory store to disk.
 * Called periodically and after each deep-fetch batch.
 * Strips internal `_ts` and `_fromMe` fields before writing.
 */
export function saveExport(): void {
    const chatIds = Object.keys(chatStore);
    if (chatIds.length === 0) {
        console.log('   ⚠️  Nothing to save yet.');
        return;
    }

    for (const chatId of chatIds) {
        if (shouldExcludeChat(chatId)) continue;
        const chat = chatStore[chatId];

        const messages = Array.from(chat.messages.values())
            .sort((a, b) => (a._ts || 0) - (b._ts || 0))
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            .map(({ _fromMe, _ts, ...rest }) => rest);

        const safeName = sanitizeFilenameLocal(chatId);
        const filePath = path.join(EXPORT_DIR, `${safeName}.json`);
        fs.writeFileSync(filePath, JSON.stringify({ id: chat.id, name: chat.name, messages }, null, 2));
    }

    fs.writeFileSync(
        path.join(EXPORT_DIR, '_contacts.json'),
        JSON.stringify(contactStore, null, 2),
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

    console.log(`   💾 Saved: ${chatIds.length} chats, ${totalMsgs} msgs`);
}

// Local copy to avoid a circular dep with media/download.ts
function sanitizeFilenameLocal(name: string): string {
    return (name || 'unknown').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').substring(0, 100);
}
