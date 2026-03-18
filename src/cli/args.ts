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
 * Process reset flags. Must be called once at startup before the socket is created.
 *
 * --reset       Delete exports + checkpoint (keeps _contacts.json for chat discovery).
 * --reset-cp    Delete checkpoint only.
 * --reset-auth  Delete auth only (forces QR re-scan).
 * --reset-full  Delete everything (exports + checkpoint + auth).
 */
export function processCliArgs(): void {
    // Propagate exclusion flags into shared state
    setExcludeLid(EXCLUDE_LID);
    setExcludeGroup(EXCLUDE_GROUP);

    const resetExports     = args.includes('--reset') || args.includes('--reset-full');
    const resetCp          = args.includes('--reset') || args.includes('--reset-cp') || args.includes('--reset-full');
    const resetAuth        = args.includes('--reset-auth') || args.includes('--reset-full');
    const preserveContacts = args.includes('--reset') && !args.includes('--reset-full');

    if (!resetExports && !resetCp && !resetAuth) return;

    if (resetExports) {
        if (fs.existsSync(EXPORT_DIR)) {
            if (preserveContacts) {
                // Keep _contacts.json and _chats.json so individual chats can be discovered
                const contactsFile = path.join(EXPORT_DIR, '_contacts.json');
                const chatsFile = path.join(EXPORT_DIR, '_chats.json');
                
                let contactsBackup: Buffer | null = null;
                let chatsBackup: Buffer | null = null;
                
                if (fs.existsSync(contactsFile)) contactsBackup = fs.readFileSync(contactsFile);
                if (fs.existsSync(chatsFile)) chatsBackup = fs.readFileSync(chatsFile);
                
                fs.rmSync(EXPORT_DIR, { recursive: true, force: true });
                
                if (contactsBackup || chatsBackup) fs.mkdirSync(EXPORT_DIR, { recursive: true });
                if (contactsBackup) fs.writeFileSync(contactsFile, contactsBackup);
                if (chatsBackup) fs.writeFileSync(chatsFile, chatsBackup);
                
                console.log('🗑️  Export folder deleted (contacts and active chats preserved).');
            } else {
                fs.rmSync(EXPORT_DIR, { recursive: true, force: true });
                console.log('🗑️  Export folder deleted.');
            }
        }
    }

    if (resetCp) {
        if (fs.existsSync(CHECKPOINT_FILE)) {
            fs.unlinkSync(CHECKPOINT_FILE);
            console.log('🗑️  Checkpoint deleted.');
        }
    }

    if (resetAuth) {
        if (fs.existsSync(AUTH_DIR)) {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
            console.log('🗑️  Auth folder deleted. Scan the QR on next run to get a fresh full history sync.');
        }
        setAuthExistedOnStart(false);
    }

    if (EXCLUDE_LID)   console.log('🚫  @lid (broadcast account) chats will be excluded.');
    if (EXCLUDE_GROUP) console.log('🚫  @g.us (group) chats will be excluded.');
    if (EXCLUDE_LID || EXCLUDE_GROUP) console.log();
}
