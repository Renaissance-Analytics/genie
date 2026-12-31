import { isMainThread, parentPort } from 'node:worker_threads';
import { readUses, type Kept } from './council-uses-host.js';

/** Takes the package files of a workspace apart away from the thread that answers every window (council-uses-apart.ts, Tynn #1442). */
if (isMainThread || !parentPort) throw new Error('This is a worker of genie-host.');
const port = parentPort, kept: Kept = new Map();
let last = Promise.resolve();
port.on('message', ({ id, folder }: { id: number; folder: string }) => {
    last = last.then(async () => {
        try { port.postMessage({ id, reading: await readUses(folder, {}, kept) }); } catch { port.postMessage({ id, reading: null }); }
    });
});
