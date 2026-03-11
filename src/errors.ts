/**
 * Network / connection error detection.
 * Pure utility — no state or config imports.
 */
export function isNetworkError(err: unknown): boolean {
    const e = err as Record<string, unknown> | null;
    if (!e) return false;
    const cause = e.cause as Record<string, unknown> | undefined;
    const code = (e.code ?? cause?.code) as string | undefined;
    const msg  = ((e.message ?? cause?.message ?? '') as string);
    return (
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT'  ||
        code === 'EPIPE'      ||
        msg  === 'terminated' ||
        msg.includes('ECONNRESET')
    );
}
