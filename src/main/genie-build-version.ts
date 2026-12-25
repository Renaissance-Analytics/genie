import { readFileSync } from 'node:fs';

/**
 * THE GENIE A RUNNING HOST IS (PM GC-1, Tynn #1099). Tynn's /api/meta names the oldest Genie it serves (`min_genie`), and the
 * account holds this Genie to it. It is read where the host runs and never built in (Tynn #1318): a version inside host.js
 * makes every release another host.
 *
 * It is the host's OWN version: the package.json that lies beside its files, in the folder it runs from. Never first the
 * build it was started as (GENIE_HOST_BUILD), which names the app that started it, and a newer window may start an older
 * host. That is asked only when there is no such file. null when neither says one: then the API date alone decides.
 */
export function runningGenieVersion(packageJson: string, build: string): string | null {
    try {
        const read: unknown = JSON.parse(readFileSync(packageJson, 'utf8'));
        if (typeof read === 'object' && read !== null && 'version' in read && typeof read.version === 'string' && read.version !== '') return read.version;
    } catch { /* the build it was started as */ }
    return build.includes('+') ? build.slice(0, build.lastIndexOf('+')) : null;
}
