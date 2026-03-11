import type { WASocket } from '@whiskeysockets/baileys';
import { chatStore } from '../state.js';

/**
 * Fetch all groups the connected account participates in
 * and merge them into the in-memory chatStore.
 */
export async function discoverChats(sock: WASocket): Promise<void> {
    try {
        console.log('  🔍 Discovering groups...');
        const groups = await sock.groupFetchAllParticipating();
        let newGroups = 0;
        for (const [groupId, group] of Object.entries(groups)) {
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
}
