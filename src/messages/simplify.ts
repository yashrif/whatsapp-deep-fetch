import type { proto } from '@whiskeysockets/baileys';
import type { SimplifiedMessage, MessageType } from '../types.js';
import {
    unwrapMessage,
    getMessageText,
    getMediaInfo,
    getLocationInfo,
    getContactsInfo,
    getPollInfo,
    getReactionInfo,
    getInteractiveInfo,
    getContextInfo,
    getSystemInfo,
    getLinkPreview,
} from './extract.js';

type WAMessage = proto.IWebMessageInfo;

// ─── Timestamp helpers ────────────────────────────────────────────────────

export function getRawTimestamp(ts: unknown): number {
    if (!ts) return 0;
    if (typeof ts === 'object') {
        const obj = ts as Record<string, unknown>;
        return Number(obj.low ?? ts);
    }
    return Number(ts);
}

export function formatTimestamp(ts: unknown): string {
    const num = getRawTimestamp(ts);
    if (num === 0) return 'unknown';
    return new Date(num * 1000).toISOString();
}

// ─── Core simplifier ─────────────────────────────────────────────────────

/**
 * Convert a raw Baileys WAMessage into a WhatsApp Cloud API-style JSON object.
 * Internally keeps `_ts` and `_fromMe` (stripped on disk write).
 */
export function simplifyMessage(rawMsg: WAMessage): SimplifiedMessage {
    const msg = unwrapMessage(rawMsg);
    const ts      = msg.messageTimestamp;
    const fromJid = msg.key?.fromMe
        ? 'me'
        : (msg.key?.participant || msg.key?.remoteJid || 'unknown');

    let type: MessageType = 'unknown';
    const payload: Partial<SimplifiedMessage> = {};

    const reaction = getReactionInfo(msg);
    const media    = getMediaInfo(msg);
    const location = getLocationInfo(msg);
    const contacts = getContactsInfo(msg);
    const poll     = getPollInfo(msg);
    const interact = getInteractiveInfo(msg);
    const system   = getSystemInfo(msg);
    const text     = getMessageText(msg);

    if (reaction) {
        type = 'reaction';
        payload.reaction = reaction;
    } else if (media) {
        type = media.type as MessageType;
        const { type: _, ...rest } = media;
        (payload as any)[type] = rest;
    } else if (location) {
        type = 'location';
        payload.location = location;
    } else if (contacts) {
        type = 'contacts';
        payload.contacts = contacts;
    } else if (poll) {
        type = 'poll';
        payload.poll = poll;
    } else if (interact) {
        type = 'interactive';
        payload.interactive = interact;
    } else if (system) {
        type = 'system';
        payload.system = system;
    } else if (text) {
        type = 'text';
        payload.text = { body: text };
    }

    // Non-text media may also carry a caption — surface it as text for non-media types
    if (type !== 'text' && type !== 'reaction' && type !== 'interactive' && text && !media) {
        payload.text = { body: text };
    }

    const context = getContextInfo(msg);
    const preview = getLinkPreview(msg);

    const extras: Partial<SimplifiedMessage> = {};
    const m = msg as any;
    if (m.pushName)     extras.push_name = m.pushName;
    if (m.status != null) extras.status  = m.status;
    if (m.starred)      extras.starred   = true;
    if (m.broadcast)    extras.broadcast = true;
    if (m.reactions?.length) {
        extras.reactions = (m.reactions as any[]).map(r => ({
            emoji: r.text || r.key?.id,
            from:  r.key?.participant || r.key?.remoteJid || 'unknown',
        }));
    }

    return {
        id:        msg.key?.id ?? '',
        from:      fromJid,
        timestamp: String(getRawTimestamp(ts)),
        type,
        ...payload,
        ...(context  && { context }),
        ...(preview  && { link_preview: preview }),
        ...extras,
        _fromMe: !!msg.key?.fromMe,
        _ts:      getRawTimestamp(ts),
    } as SimplifiedMessage;
}
