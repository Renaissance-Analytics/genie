import { readFile, rename } from 'node:fs/promises';
import type { SyncFile } from './agent-sync-queue.js';
import { preparePrivateCredential, writePrivateCredential } from './private-credentials.js';

/**
 * WHERE THE CHANGES FOR TYNN ARE KEPT (Tynn #1005): one private file in Genie's own home, replaced whole. It holds settings
 * and no key. One that is there and cannot be read is never written over: only the person's click puts it aside.
 */
export function agentSyncFile(path: string, now: () => number = Date.now): SyncFile {
    let prepared = false;
    return {
        async read() {
            if (!prepared) { await preparePrivateCredential(path); prepared = true; }
            try { return await readFile(path, 'utf8'); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
        },
        write: (text) => writePrivateCredential(path, text),
        async setAside() { await rename(path, `${path}.unreadable-${now()}`); },
    };
}
