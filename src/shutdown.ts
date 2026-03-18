import {
    activeSock,
    isShuttingDown,
    rawMediaMessages,
    setIsShuttingDown,
    idleTimer,
    saveTimer,
    resumeTriggerTimer,
    noSyncFallbackTimer,
    groupDiscoveryTimer,
} from './state.js';
import { saveExport } from './export/writer.js';
import { saveCheckpoint } from './checkpoint/checkpoint.js';
import { downloadChatMedia } from './media/download.js';
import { printFinalSummary } from './ui/progress.js';

export async function gracefulShutdown(reason = 'unknown'): Promise<void> {
    if (isShuttingDown) return;
    setIsShuttingDown(true);

    // Force-exit on second Ctrl+C
    process.on('SIGINT', () => {
        console.log('\n⚡ Force exiting...');
        process.exit(1);
    });

    // Clear all timers
    if (idleTimer)            clearTimeout(idleTimer);
    if (saveTimer)            clearInterval(saveTimer);
    if (resumeTriggerTimer)   clearTimeout(resumeTriggerTimer);
    if (noSyncFallbackTimer)  clearTimeout(noSyncFallbackTimer);
    if (groupDiscoveryTimer)  clearTimeout(groupDiscoveryTimer);

    console.log(`\n🛑 Shutting down (${reason})...`);
    console.log('   (Press Ctrl+C again to force exit)\n');

    // Skip media downloads on user interrupt — just save what we have
    if (reason !== 'user_interrupt' && activeSock && rawMediaMessages.size > 0) {
        const chatIds = [...new Set([...rawMediaMessages.keys()].map(k => k.split('::')[0]))];
        console.log(`  📎 Downloading remaining media for ${chatIds.length} chat(s)...`);
        for (const chatId of chatIds) {
            try { await downloadChatMedia(activeSock, chatId); } catch { /* ignore */ }
        }
    }

    saveExport();
    saveCheckpoint();
    printFinalSummary();
    process.exit(reason === 'crash' ? 1 : 0);
}
