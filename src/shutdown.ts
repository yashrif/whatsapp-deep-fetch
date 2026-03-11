import path from 'path';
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
import { EXPORT_DIR } from './config.js';
import { saveExport } from './export/writer.js';
import { saveCheckpoint } from './checkpoint/checkpoint.js';
import { downloadChatMedia } from './media/download.js';
import { printFinalSummary } from './ui/progress.js';

export async function gracefulShutdown(reason = 'unknown'): Promise<void> {
    if (isShuttingDown) return;
    setIsShuttingDown(true);

    // Clear all timers
    if (idleTimer)            clearTimeout(idleTimer);
    if (saveTimer)            clearInterval(saveTimer);
    if (resumeTriggerTimer)   clearTimeout(resumeTriggerTimer);
    if (noSyncFallbackTimer)  clearTimeout(noSyncFallbackTimer);
    if (groupDiscoveryTimer)  clearTimeout(groupDiscoveryTimer);

    console.log(`\n🛑 Shutting down (${reason})...`);

    // Final media download pass for any messages not yet processed by deep fetch
    if (activeSock && rawMediaMessages.size > 0) {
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
