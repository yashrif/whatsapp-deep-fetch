import type { proto } from '@whiskeysockets/baileys';
import {
    chatStore,
    contactStore,
    rawMediaMessages,
    incrementTotalMessages,
} from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';
import { getMediaInfo, unwrapMessage } from './extract.js';
import { simplifyMessage } from './simplify.js';
import { DOWNLOAD_MEDIA } from '../config.js';

type WAMessage = proto.IWebMessageInfo;

/**
 * Add a single message to the in-memory store.
 * Deduplicates by message ID.
 * Queues the raw message for media download if applicable.
 * @returns true if the message was new and was added.
 */
export function addMessage(chatId: string, msg: WAMessage): boolean {
    if (!chatId || !msg.key?.id) return false;
    if (shouldExcludeChat(chatId)) return false;

    if (!chatStore[chatId]) {
        chatStore[chatId] = {
            id:       chatId,
            name:     contactStore[chatId]?.name || chatId,
            messages: new Map(),
        };
    }

    const msgId = msg.key.id;
    if (chatStore[chatId].messages.has(msgId)) return false;

    chatStore[chatId].messages.set(msgId, simplifyMessage(msg));
    incrementTotalMessages();

    // Queue raw message for deferred media download
    if (DOWNLOAD_MEDIA && getMediaInfo(unwrapMessage(msg))) {
        rawMediaMessages.set(`${chatId}::${msgId}`, msg as object);
    }

    return true;
}
