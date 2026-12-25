import { readdirSync, statSync } from 'node:fs';
import { basename, dirname } from 'node:path';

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
