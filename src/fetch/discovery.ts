import type { WASocket } from '@whiskeysockets/baileys';
import { chatStore, contactStore } from '../state.js';
import { shouldExcludeChat } from '../cli/args.js';
import { startSpinner, succeedSpinner, failSpinner, success } from '../ui/cli.js';

/**
 * Fetch all groups the connected account participates in
 * and merge them into the in-memory chatStore.
 * Also discovers individual chats from known contacts.
 */
export async function discoverChats(sock: WASocket): Promise<void> {
    try {
        startSpinner('Discovering groups...');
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
        succeedSpinner(`Found ${Object.keys(groups).length} groups (${newGroups} new)`);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown';
        failSpinner(`Could not fetch groups: ${msg}`);
    }

    // Removed discoverIndividualChats() to prevent adding all contacts as chats
}

