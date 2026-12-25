import { readdirSync, statSync } from 'node:fs';
import { basename, dirname } from 'node:path';

/** The usual ones in plain words; one that is not here is said without a reason, never as its code. */
const PLAIN: Readonly<Record<string, string>> = { EACCES: 'you have no permission to open it', EPERM: 'you have no permission to open it', ELOOP: 'it is a link that leads to itself', EIO: 'the disk reported an error' };

/** What the person is told of a file that is there and cannot be opened. The code is the error's `cause`, for the log. */
export const barredError = (path: string, code: string): Error => new Error(`This computer did not let Genie open ${path}${PLAIN[code] === undefined ? '' : `: ${PLAIN[code]}`}.`, { cause: code });

/**
 * Why this computer would not say what a path is, though its folder names it: a permission, a link that leads to itself, a disk that
 * fails. `null` when it can be looked at, or is just not there. A folder that cannot be read names nothing, so nothing is claimed of it.
 */
export function barredFile(path: string): string | null {
    try { statSync(path); return null; } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        const same = (name: string) => (process.platform === 'win32' ? name.toLowerCase() === basename(path).toLowerCase() : name === basename(path));
        try { return readdirSync(dirname(path)).some(same) ? (typeof code === 'string' ? code : 'no reason given') : null; } catch { return null; }
    }
}
