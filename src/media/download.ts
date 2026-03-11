import fs from 'fs';
import path from 'path';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import type { WASocket } from '@whiskeysockets/baileys';
import { MEDIA_DIR, MAX_MEDIA_SIZE_BYTES, DOWNLOAD_MEDIA, EXPORT_DIR } from '../config.js';
import { chatStore, rawMediaMessages } from '../state.js';
import { getMediaInfo, unwrapMessage } from '../messages/extract.js';

// ─── Silent logger (required by downloadMediaMessage) ────────────────────
export const SILENT_LOGGER = {
    level: 'silent' as const,
    trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
    child() { return this; },
};

// ─── Filename helpers ─────────────────────────────────────────────────────

export function sanitizeFilename(name: string): string {
    return (name || 'unknown')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .substring(0, 100);
}

export function getMediaExtension(mimetype: string | null | undefined, type: string): string {
    if (!mimetype) {
        const defaults: Record<string, string> = {
            image: 'jpg', video: 'mp4', audio: 'ogg', document: 'bin', sticker: 'webp',
        };
        return defaults[type] || 'bin';
    }
    const map: Record<string, string> = {
        'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
        'image/gif': 'gif',  'image/webp': 'webp',
        'video/mp4': 'mp4',  'video/3gpp': '3gp', 'video/quicktime': 'mov',
        'audio/ogg; codecs=opus': 'ogg', 'audio/ogg': 'ogg',
        'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
        'application/pdf': 'pdf',
    };
    return map[mimetype] || mimetype.split('/')[1]?.split(';')[0]?.trim() || 'bin';
}

// ─── Chat media downloader ────────────────────────────────────────────────

export async function downloadChatMedia(sock: WASocket, chatId: string): Promise<number> {
    if (!DOWNLOAD_MEDIA) return 0;

    const prefix = chatId + '::';
    const keys   = [...rawMediaMessages.keys()].filter(k => k.startsWith(prefix));
    if (keys.length === 0) return 0;

    const chatMediaDir = path.join(MEDIA_DIR, sanitizeFilename(chatId));
    fs.mkdirSync(chatMediaDir, { recursive: true });

    let downloaded = 0;
    let skipped    = 0;
    let failed     = 0;

    for (const key of keys) {
        const rawMsg  = rawMediaMessages.get(key) as any;
        const msgId   = key.slice(prefix.length);
        rawMediaMessages.delete(key);

        const storedMsg = chatStore[chatId]?.messages?.get(msgId);
        if (storedMsg?.mediaPath) { skipped++; continue; } // already downloaded

        const media = getMediaInfo(unwrapMessage(rawMsg));
        if (!media) continue;

        // Skip files exceeding size limit
        if (media.file_size && media.file_size > MAX_MEDIA_SIZE_BYTES) {
            const mb = (media.file_size / 1024 / 1024).toFixed(1);
            if (storedMsg) storedMsg.mediaSkipped = `too_large_${mb}mb`;
            skipped++;
            continue;
        }

        const ext      = getMediaExtension(media.mime_type, media.type);
        const safeName = media.filename
            ? `${msgId}_${sanitizeFilename(media.filename)}`
            : `${msgId}.${ext}`;
        const filePath = path.join(chatMediaDir, safeName);
        const relPath  = path.relative(EXPORT_DIR, filePath).replace(/\\/g, '/');

        if (fs.existsSync(filePath)) {
            if (storedMsg) storedMsg.mediaPath = relPath;
            skipped++;
            continue;
        }

        try {
            const buffer = await downloadMediaMessage(
                rawMsg,
                'buffer',
                {},
                { logger: SILENT_LOGGER, reuploadRequest: sock.updateMediaMessage },
            );
            fs.writeFileSync(filePath, buffer as Buffer);
            if (storedMsg) storedMsg.mediaPath = relPath;
            downloaded++;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'failed';
            if (storedMsg) storedMsg.mediaDownloadError = msg;
            failed++;
        }
    }

    if (downloaded > 0 || failed > 0) {
        console.log(`      📎 Media: ${downloaded} downloaded, ${skipped} skipped, ${failed} failed`);
    }
    return downloaded;
}
