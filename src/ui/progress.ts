import path from 'path';
import { chatStore, checkpoint } from '../state.js';
import { EXPORT_DIR } from '../config.js';
import { countByStatus } from '../checkpoint/checkpoint.js';
import { getDeepFetchTimeLeft, formatTime } from '../checkpoint/status.js';

export function printProgress(): void {
    if (!checkpoint) return;

    const done    = countByStatus(checkpoint, 'done');
    const pending = countByStatus(checkpoint, 'pending');
    const skipped = countByStatus(checkpoint, 'skipped');
    const total   = Object.keys(checkpoint.chats).length;
    const pct     = total > 0 ? Math.round((done / total) * 100) : 0;
    const timeLeft = formatTime(getDeepFetchTimeLeft());

    console.log(`\n   ┌──────────────────────────────────────────┐`);
    console.log(`   │  📊 Progress: ${done}/${total} chats done (${pct}%)`.padEnd(47) + '│');
    console.log(`   │  ⏳ Pending: ${pending}  ⏭️ Skipped: ${skipped}`.padEnd(47) + '│');
    console.log(`   │  ⏱️  Deep fetch time left: ${timeLeft}`.padEnd(47) + '│');
    console.log(`   └──────────────────────────────────────────┘`);
}

export function printFinalSummary(): void {
    const totalMsgs = Object.values(chatStore).reduce((sum, c) => sum + c.messages.size, 0);
    const done      = checkpoint ? countByStatus(checkpoint, 'done')    : 0;
    const total     = checkpoint ? Object.keys(checkpoint.chats).length : Object.keys(chatStore).length;
    const pending   = checkpoint ? countByStatus(checkpoint, 'pending') : 0;

    console.log('\n═══════════════════════════════════════════════════════');
    console.log(`  📁 Output: ${path.resolve(EXPORT_DIR)}`);
    console.log(`  💬 ${Object.keys(chatStore).length} chats, ${totalMsgs} messages saved`);
    if (checkpoint) {
        console.log(`  📋 Checkpoint: ${done}/${total} done, ${pending} pending`);
    }
    if (pending > 0) {
        console.log(`  🔄 Run again to continue processing remaining chats`);
    } else if (checkpoint) {
        console.log(`  ✅ All chats processed!`);
    }
    console.log('═══════════════════════════════════════════════════════\n');
}
