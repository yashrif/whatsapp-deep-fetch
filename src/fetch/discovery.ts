import type { WASocket } from '@whiskeysockets/baileys';
import { chatStore, contactStore } from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';

/**
 * Fetch all groups the connected account participates in
 * and merge them into the in-memory chatStore.
 * Also discovers individual chats from known contacts.
 */
export async function discoverChats(sock: WASocket): Promise<void> {
    try {
        console.log('  🔍 Discovering groups...');
        const groups = await sock.groupFetchAllParticipating();
        let newGroups = 0;
        for (const [groupId, group] of Object.entries(groups)) {
            if (shouldExcludeChat(groupId)) continue;
            if (!chatStore[groupId]) {
                chatStore[groupId] = {
                    id:       groupId,
                    name:     group.subject || groupId,
                    messages: new Map(),
                };
                newGroups++;
            }
            if (group.subject) chatStore[groupId].name = group.subject;
        }
        console.log(`  📂 Found ${Object.keys(groups).length} groups (${newGroups} new)`);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown';
        console.log(`  ⚠️  Could not fetch groups: ${msg}`);
    }

    discoverIndividualChats();
}

/**
 * Create chatStore entries for individual contacts (@s.whatsapp.net)
 * that don't already have a chat entry. This ensures individual chats
 * are discoverable even when no history sync fires (existing auth).
 */
export function discoverIndividualChats(): number {
    let newIndividual = 0;
    for (const [contactId, contact] of Object.entries(contactStore)) {
        if (shouldExcludeChat(contactId)) continue;
        if (contactId.endsWith('@s.whatsapp.net') && !chatStore[contactId]) {
            chatStore[contactId] = {
                id:       contactId,
                name:     contact.name || contactId,
                messages: new Map(),
            };
            newIndividual++;
        }
    }
    if (newIndividual > 0) {
        console.log(`  👤 Discovered ${newIndividual} individual chats from contacts`);
    }
    return newIndividual;
}
