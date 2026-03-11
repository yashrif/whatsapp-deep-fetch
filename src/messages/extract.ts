/**
 * Pure message field extractors — no state, no I/O.
 * All functions take a raw Baileys WAMessage and return typed data.
 */
import type { proto } from '@whiskeysockets/baileys';
import type {
    MediaInfo,
    LocationPayload,
    ContactEntry,
    PollPayload,
    ReactionPayload,
    InteractivePayload,
    ContextInfo,
    LinkPreview,
    SystemPayload,
} from '../types.js';

type WAMessage = proto.IWebMessageInfo;
type MessageContent = proto.IMessage;

// ─── Unwrap wrapper message types ─────────────────────────────────────────

export function unwrapMessage(raw: WAMessage): WAMessage {
    if (!raw) return raw;
    const c = raw.message;
    if (!c) return raw;
    const inner =
        c.viewOnceMessage?.message        ||
        c.viewOnceMessageV2?.message      ||
        c.ephemeralMessage?.message       ||
        c.documentWithCaptionMessage?.message;
    if (inner) return { ...raw, message: inner };
    return raw;
}

// ─── Get inner content object ─────────────────────────────────────────────

export function getContent(message: WAMessage): MessageContent | null {
    const c = message?.message;
    if (!c) return null;
    // Edited messages: unwrap the edit wrapper
    if (c.protocolMessage?.editedMessage) {
        const edited = (c.protocolMessage.editedMessage as any).message;
        if (edited) return edited as MessageContent;
    }
    return c as MessageContent;
}

// ─── Text ─────────────────────────────────────────────────────────────────

export function getMessageText(message: WAMessage): string | null {
    const c = getContent(message);
    if (!c) return null;
    return (
        (c as any).conversation                                    ||
        (c as any).extendedTextMessage?.text                      ||
        (c as any).imageMessage?.caption                          ||
        (c as any).videoMessage?.caption                          ||
        (c as any).documentMessage?.caption                       ||
        (c as any).buttonsResponseMessage?.selectedDisplayText    ||
        (c as any).listResponseMessage?.title                     ||
        (c as any).templateButtonReplyMessage?.selectedDisplayText ||
        null
    );
}

// ─── Media ────────────────────────────────────────────────────────────────

export function getMediaInfo(message: WAMessage): MediaInfo | null {
    const c = getContent(message) as any;
    if (!c) return null;

    const mediaTypes: Array<[string, MediaInfo['type']]> = [
        ['imageMessage',    'image'],
        ['videoMessage',    'video'],
        ['audioMessage',    'audio'],
        ['documentMessage', 'document'],
        ['stickerMessage',  'sticker'],
    ];

    for (const [key, type] of mediaTypes) {
        if (!c[key]) continue;
        const m = c[key];
        const info: MediaInfo = {
            type,
            mime_type: m.mimetype   ?? null,
            sha256:    m.fileSha256 ? Buffer.from(m.fileSha256).toString('base64') : null,
        };
        if (m.fileName)   info.filename         = m.fileName;
        if (m.fileLength) info.file_size         = Number(m.fileLength);
        if (m.caption)    info.caption           = m.caption;
        if (type === 'audio') {
            if (m.seconds) info.duration_seconds = m.seconds;
            if (m.ptt)     info.voice            = true;
        }
        if (type === 'video') {
            if (m.seconds)      info.duration_seconds = m.seconds;
            if (m.gifPlayback)  info.gif_playback      = true;
        }
        if (type === 'sticker' && m.isAnimated) info.animated = true;
        return info;
    }
    return null;
}

// ─── Location ─────────────────────────────────────────────────────────────

export function getLocationInfo(message: WAMessage): LocationPayload | null {
    const c = getContent(message) as any;
    if (!c) return null;
    const loc = c.locationMessage || c.liveLocationMessage;
    if (!loc) return null;
    const info: LocationPayload = {
        latitude:  loc.degreesLatitude,
        longitude: loc.degreesLongitude,
    };
    if (loc.name)    info.name    = loc.name;
    if (loc.address) info.address = loc.address;
    if (loc.url)     info.url     = loc.url;
    if (c.liveLocationMessage) info.live = true;
    return info;
}

// ─── Contacts ─────────────────────────────────────────────────────────────

export function getContactsInfo(message: WAMessage): ContactEntry[] | null {
    const c = getContent(message) as any;
    if (!c) return null;
    if (c.contactMessage) {
        return [{ name: { formatted_name: c.contactMessage.displayName || '' }, vcard: c.contactMessage.vcard || null }];
    }
    if (c.contactsArrayMessage?.contacts) {
        return (c.contactsArrayMessage.contacts as any[]).map(ct => ({
            name: { formatted_name: ct.displayName || '' },
            vcard: ct.vcard || null,
        }));
    }
    return null;
}

// ─── Poll ─────────────────────────────────────────────────────────────────

export function getPollInfo(message: WAMessage): PollPayload | null {
    const c = getContent(message) as any;
    if (!c) return null;
    const poll = c.pollCreationMessage || c.pollCreationMessageV2 || c.pollCreationMessageV3;
    if (!poll) return null;
    return {
        question:          poll.name,
        options:           (poll.options || []).map((o: any) => o.optionName),
        selectable_count:  poll.selectableOptionsCount || 1,
    };
}

// ─── Reaction ─────────────────────────────────────────────────────────────

export function getReactionInfo(message: WAMessage): ReactionPayload | null {
    const c = getContent(message) as any;
    if (!c?.reactionMessage) return null;
    return {
        emoji:      c.reactionMessage.text || '',
        message_id: c.reactionMessage.key?.id || null,
    };
}

// ─── Interactive (button / list replies) ─────────────────────────────────

export function getInteractiveInfo(message: WAMessage): InteractivePayload | null {
    const c = getContent(message) as any;
    if (!c) return null;
    if (c.buttonsResponseMessage) {
        return {
            type: 'button_reply',
            button_reply: {
                id:    c.buttonsResponseMessage.selectedButtonId       || null,
                title: c.buttonsResponseMessage.selectedDisplayText    || null,
            },
        };
    }
    if (c.listResponseMessage) {
        return {
            type: 'list_reply',
            list_reply: {
                id:          c.listResponseMessage.singleSelectReply?.selectedRowId || null,
                title:       c.listResponseMessage.title       || null,
                description: c.listResponseMessage.description || null,
            },
        };
    }
    if (c.templateButtonReplyMessage) {
        return {
            type: 'button_reply',
            button_reply: {
                id:    c.templateButtonReplyMessage.selectedId           || null,
                title: c.templateButtonReplyMessage.selectedDisplayText  || null,
            },
        };
    }
    return null;
}

// ─── Context info (replies, forwarding, mentions) ─────────────────────────

export function getContextInfo(message: WAMessage): ContextInfo | null {
    const c = getContent(message) as any;
    if (!c) return null;

    const ci =
        c.extendedTextMessage?.contextInfo  ||
        c.imageMessage?.contextInfo         ||
        c.videoMessage?.contextInfo         ||
        c.audioMessage?.contextInfo         ||
        c.documentMessage?.contextInfo      ||
        c.stickerMessage?.contextInfo       ||
        c.locationMessage?.contextInfo      ||
        c.contactMessage?.contextInfo       ||
        c.contactsArrayMessage?.contextInfo ||
        c.pollCreationMessage?.contextInfo  ||
        c.pollCreationMessageV2?.contextInfo ||
        c.pollCreationMessageV3?.contextInfo ||
        null;

    if (!ci) return null;
    const ctx: ContextInfo = {};
    if (ci.stanzaId)               ctx.message_id          = ci.stanzaId;
    if (ci.participant)            ctx.from                 = ci.participant;
    if (ci.isForwarded)            ctx.forwarded            = true;
    if (ci.forwardingScore > 1)    ctx.frequently_forwarded = true;
    if (ci.mentionedJid?.length)   ctx.mentions             = ci.mentionedJid;
    if (ci.expiration)             ctx.expiration           = ci.expiration;
    if (ci.quotedMessage) {
        ctx.quoted_body =
            ci.quotedMessage.conversation             ||
            ci.quotedMessage.extendedTextMessage?.text ||
            ci.quotedMessage.imageMessage?.caption    ||
            ci.quotedMessage.videoMessage?.caption    ||
            null;
    }
    return Object.keys(ctx).length > 0 ? ctx : null;
}

// ─── System / stub messages ───────────────────────────────────────────────

export function getSystemInfo(msg: WAMessage): SystemPayload | null {
    const m = msg as any;
    if (!m.messageStubType) return null;
    const info: SystemPayload = { type: m.messageStubType };
    if (m.messageStubParameters?.length) info.parameters = m.messageStubParameters;
    return info;
}

// ─── Link preview ─────────────────────────────────────────────────────────

export function getLinkPreview(message: WAMessage): LinkPreview | null {
    const c = getContent(message) as any;
    const ext = c?.extendedTextMessage;
    if (!ext) return null;
    const info: LinkPreview = {};
    if (ext.matchedText)   info.url           = ext.matchedText;
    if (ext.canonicalUrl)  info.canonical_url = ext.canonicalUrl;
    if (ext.title)         info.title         = ext.title;
    if (ext.description)   info.description   = ext.description;
    return Object.keys(info).length > 0 ? info : null;
}
