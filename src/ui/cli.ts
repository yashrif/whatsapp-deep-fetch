import ora, { Ora } from 'ora';
import pc from 'picocolors';
import cliProgress from 'cli-progress';

// --- Shared Spinners ---
let currentSpinner: Ora | null = null;

export function startSpinner(text: string): Ora {
    if (currentSpinner) {
        currentSpinner.stop();
    }
    currentSpinner = ora({
        text,
        color: 'cyan',
        spinner: 'dots'
    }).start();
    return currentSpinner;
}

export function updateSpinner(text: string): void {
    if (currentSpinner) {
        currentSpinner.text = text;
    } else {
        startSpinner(text);
    }
}

export function succeedSpinner(text?: string): void {
    if (currentSpinner) {
        currentSpinner.succeed(text);
        currentSpinner = null;
    } else if (text) {
        console.log(success(text));
    }
}

export function failSpinner(text?: string): void {
    if (currentSpinner) {
        currentSpinner.fail(text);
        currentSpinner = null;
    } else if (text) {
        console.log(error(text));
    }
}

export function stopSpinner(): void {
    if (currentSpinner) {
        currentSpinner.stop();
        currentSpinner = null;
    }
}

// --- Colored Console Output ---

export function info(msg: string): string {
    return pc.blue(pc.bold('ℹ ')) + pc.dim(msg);
}

export function success(msg: string): string {
    return pc.green(pc.bold('✔ ')) + msg;
}

export function warn(msg: string): string {
    return pc.yellow(pc.bold('⚠ ')) + pc.yellow(msg);
}

export function error(msg: string): string {
    return pc.red(pc.bold('✖ ')) + pc.red(msg);
}

export function highlight(msg: string): string {
    return pc.cyan(pc.bold(msg));
}

export function muted(msg: string): string {
    return pc.dim(msg);
}

// --- Progress Bars ---

export function createProgressBar(): cliProgress.SingleBar {
    return new cliProgress.SingleBar({
        format: pc.cyan('{bar}') + ' {percentage}% | {value}/{total} Chats | ETA: {eta_formatted} | {chatName}',
        barCompleteChar: '\u2588',
        barIncompleteChar: '\u2591',
        hideCursor: true,
        clearOnComplete: false
    });
}

export function createMultiBar(): cliProgress.MultiBar {
    return new cliProgress.MultiBar({
        format: pc.cyan('{bar}') + ' {percentage}% | {value}/{total} | {type} | {msg}',
        barCompleteChar: '\u2588',
        barIncompleteChar: '\u2591',
        hideCursor: true,
        clearOnComplete: false
    });
}
