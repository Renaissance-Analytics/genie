import { Worker } from 'node:worker_threads';
import type { Reading } from '../core/council-uses.js';

type Port = Pick<Worker, 'on' | 'postMessage' | 'ref' | 'unref' | 'terminate'>;
interface Asked { readonly folder: string; readonly promise: Promise<Reading>; resolve(r: Reading): void; reject(error: Error): void; readonly timer: ReturnType<typeof setTimeout> }

/**
 * A WORKSPACE'S PACKAGE FILES, READ IN A WORKER (Tynn #1442): a real lockfile takes seconds to take apart, and genie-host's thread
 * answers every window and phone. The worker is started when it is needed, remembers what has not changed, and ends when nobody asks.
 * One that ends early or takes too long is an error, so its workspace is one that could not be read and its member is asked.
 */
export function readApart({ start = () => new Worker(new URL('../../dist/main/council-uses-worker.js', import.meta.url)) as Port, deadlineMs = 60_000, idleMs = 60_000 }: { start?: () => Port; deadlineMs?: number; idleMs?: number } = {}): (folder: string) => Promise<Reading> {
    let worker: Port | null = null, next = 0, idle: ReturnType<typeof setTimeout> | undefined;
    const asked = new Map<number, Asked>();
    const lose = (own: Port, why: string): void => {
        if (own !== worker) return;
        worker = null;
        clearTimeout(idle);
        for (const a of asked.values()) { clearTimeout(a.timer); a.reject(new Error(why)); }
        asked.clear();
        void own.terminate().catch(() => {});
    };
    const running = (): Port => {
        if (worker) return worker;
        const own = worker = start();
        own.on('message', ({ id, reading }: { id: number; reading: Reading | null }) => {
            const a = own === worker ? asked.get(id) : undefined;
            if (!a) return;
            asked.delete(id);
            clearTimeout(a.timer);
            if (reading) a.resolve(reading); else a.reject(new Error('it could not be read'));
            if (asked.size) return;
            own.unref();
            idle = setTimeout(() => lose(own, 'nobody asks'), idleMs);
            idle.unref();
        });
        own.on('error', (error: Error) => lose(own, error.message));
        own.on('exit', () => lose(own, 'its worker ended'));
        return own;
    };
    return (folder) => {
        const same = [...asked.values()].find((a) => a.folder === folder);
        if (same) return same.promise;
        let resolve!: Asked['resolve'], reject!: Asked['reject'];
        const promise = new Promise<Reading>((yes, no) => { resolve = yes; reject = no; });
        try {
            const own = running(), id = next += 1;
            clearTimeout(idle);
            own.ref();
            asked.set(id, { folder, promise, resolve, reject, timer: setTimeout(() => lose(own, 'it took too long'), deadlineMs) });
            own.postMessage({ id, folder });
        } catch (error) { reject(error as Error); }
        return promise;
    };
}
