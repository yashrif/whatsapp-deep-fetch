import fs from 'fs';
import path from 'path';
import { EXPORT_DIR, AUTH_DIR } from '../config.js';
import {
    setExcludeLid,
    setExcludeGroup,
    setAuthExistedOnStart,
} from '../state.js';

const args = process.argv.slice(2);

export const EXCLUDE_LID   = args.includes('--no-lid');
export const EXCLUDE_GROUP = args.includes('--no-group');
export const CHECKPOINT_FILE = path.join(EXPORT_DIR, '_checkpoint.json');

/** Returns true if chatId should be excluded based on CLI flags. */
export function shouldExcludeChat(chatId: string | undefined | null): boolean {
    if (!chatId) return false;
    if (EXCLUDE_LID   && chatId.endsWith('@lid'))  return true;
    if (EXCLUDE_GROUP && chatId.endsWith('@g.us')) return true;
    return false;
}

/**
 * Process --reset / --reset-cp / --fresh flags.
 * Must be called once at startup before the socket is created.
 */
export function processCliArgs(): void {
    // Propagate exclusion flags into shared state
    setExcludeLid(EXCLUDE_LID);
    setExcludeGroup(EXCLUDE_GROUP);

    const fullReset  = args.includes('--reset') || args.includes('--fresh');
    const resetCpOnly = args.includes('--reset-cp');
    const deleteAuth = args.includes('--fresh');

    if (!fullReset && !resetCpOnly && !deleteAuth) return;

    // Always delete checkpoint when any reset flag is used
    if (fs.existsSync(CHECKPOINT_FILE)) {
        fs.unlinkSync(CHECKPOINT_FILE);
        console.log('🗑️  Checkpoint deleted.');
    }

    if (fullReset) {
        if (fs.existsSync(EXPORT_DIR)) {
            const files = fs.readdirSync(EXPORT_DIR).filter(f => f.endsWith('.json'));
            for (const file of files) {
                fs.unlinkSync(path.join(EXPORT_DIR, file));
            }
            console.log(`🗑️  Deleted ${files.length} export file(s).`);
        }
    }

    if (deleteAuth) {
        if (fs.existsSync(AUTH_DIR)) {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
            console.log('🗑️  Auth folder deleted. Scan the QR on next run to get a fresh full history sync.');
        }
        setAuthExistedOnStart(false);
    } else if (fullReset) {
        console.log('✅ Exports cleared (auth kept). Run again to re-fetch using existing session.');
        console.log('   ℹ️  Note: already-registered devices won\'t re-receive old history.');
        console.log('   ℹ️  Use --fresh instead to also reset auth and get a full history re-sync.');
    } else {
        console.log('🗑️  Checkpoint cleared (exports kept). Re-running deep fetch.');
    }

    if (EXCLUDE_LID)   console.log('🚫  @lid (broadcast account) chats will be excluded.');
    if (EXCLUDE_GROUP) console.log('🚫  @g.us (group) chats will be excluded.');
    if (EXCLUDE_LID || EXCLUDE_GROUP) console.log();
}
