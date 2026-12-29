import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workerWatchSource } from '../src/main/files-watch-worker.js';

/**
 * WHAT AN ERROR OF THE SYSTEM'S WATCH MEANS (Tynn #1490), the same on the watcher's own thread and on this one: a stand-in for
 * `fs.watch` raises it. The worker's own source text runs here, with that stand-in in place of the system's.
 */
type Watching = { root: string; change: (type: string, name: string) => void; error: (e: unknown) => void; closed: boolean };
const system = vi.hoisted(() => ({ watches: [] as unknown[], watch: (root: string, _options: unknown, change: unknown) => {
    const w: Record<string, unknown> = { root, change, error: () => {}, closed: false };
    system.watches.push(w);
    return { on: (event: string, does: unknown) => { if (event === 'error') w['error'] = does; }, close: () => { w['closed'] = true; } };
} }));
vi.mock('node:fs', async (original) => ({ ...(await original<typeof import('node:fs')>()), watch: system.watch }));

const real = createRequire(import.meta.url), watches = system.watches as Watching[];
/** The worker's text on this thread: its `require` gives the stand-in, its port is this pair of functions. */
const workerHere = (code: string, workerData: unknown) => {
    const heard = new Map<string, (value: unknown) => void>(), before = watches.length;
    const parentPort = { postMessage: (m: unknown) => heard.get('message')?.(structuredClone(m)), on: () => {} };
    new Function('require', code)((id: string) => (id === 'node:worker_threads' ? { parentPort, workerData } : id === 'node:fs' ? { ...real('node:fs'), watch: system.watch } : real(id)));
    const worker = { on: (event: string, does: (value: unknown) => void) => { heard.set(event, does); return worker; }, postMessage: (m: unknown) => { if (m === 'close') ended(); }, terminate: async () => { ended(); return 0; } };
    // A thread that ends takes its watch with it.
    const ended = () => { for (const w of watches.slice(before, before + 1)) w.closed = true; };
    return worker as never;
};
const noWorker = (): never => { throw new Error('no workers here'); };

let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-watch-errors-')); watches.length = 0; });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const looks = () => new Promise((r) => setTimeout(r, 300));

describe.each([['its own thread', workerHere, 0], ['this thread', noWorker, 1]] as const)('an error of the watch on %s', (_where, startWorker, said) => {
    const begin = async () => {
        const log = vi.fn<(line: string) => void>(), whole = vi.fn(), seen: string[] = [];
        const handle = workerWatchSource({ startWorker, againMs: 20, log })(root, (rel) => seen.push(rel), whole);
        await vi.waitFor(() => expect(watches).toHaveLength(1), { timeout: 2_000, interval: 10 });
        await looks();
        return { handle, whole, seen, lines: () => log.mock.calls.map(([line]) => line).slice(said) };
    };
    const raise = (code: string | undefined, path: string | undefined) => watches.at(-1)!.error(Object.assign(new Error(`${code}: it failed`), { code, path }));

    it.each(['ENOENT', 'ENOTDIR'])('%s INSIDE IT, something that is gone again: nothing happens', async (code) => {
        const w = await begin();
        for (let n = 0; n < 3; n += 1) raise(code, join(root, `short-${n}`));
        await looks();
        expect([watches.length, w.whole.mock.calls.length, w.lines()]).toEqual([1, 0, []]);
        w.handle.close();
    });

    it.each(['ENOSPC', 'EMFILE', 'EACCES'])('%s INSIDE IT, a part that is not watched: said once, begun no new watch, and the rest still reports', async (code) => {
        const w = await begin();
        for (const inner of ['inner', join('inner', 'deeper'), '..named']) raise(code, join(root, inner));
        await looks();
        expect([watches.length, w.whole.mock.calls.length]).toEqual([1, 0]);
        expect(w.lines()).toEqual([expect.stringContaining(code)]);
        expect(w.lines()[0]).not.toContain('inner');
        writeFileSync(join(root, 'still.txt'), 'a');
        watches[0]!.change('change', 'still.txt');
        await vi.waitFor(() => expect(w.seen).toContain('still.txt'), { timeout: 2_000, interval: 10 });
        w.handle.close();
    });

    it.each([['about the folder itself', 'EPERM', true], ['about the folder itself, gone', 'ENOENT', true], ['that names nothing', 'EPERM', false], ['with no code', undefined, false]] as const)('ONE %s: the watch is lost and begun again once', async (_what, code, names) => {
        const w = await begin();
        raise(code, names ? root : undefined);
        await looks();
        expect([watches.length, watches[0]!.closed, w.whole.mock.calls.length]).toEqual([2, true, 1]);
        w.handle.close();
    });
});
