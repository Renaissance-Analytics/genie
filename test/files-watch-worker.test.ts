import { chmod, mkdir, mkdtemp, rename, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { mkdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeWatchSource, type WatchSource } from '../src/main/files-watch-hub.js';
import { folderMark, workerWatchSource } from '../src/main/files-watch-worker.js';

/*
 * THE WATCHER OFF genie-host's THREAD (Tynn #524). genie-host was late up to 399 ms on the Windows runner during a
 * write-heavy build, idle in its profile, its few JS samples in the recursive watcher's change events. The watch and the
 * stat behind each change now run on a worker thread; what counts as a change is still decided on the host's thread.
 */

let root = '';
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ''; });

describe('workerWatchSource', () => {
    it('reports a written file from the worker thread, never a file in an ignored folder, and nothing after close', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        await mkdir(join(root, 'src'), { recursive: true });
        await mkdir(join(root, 'node_modules', 'x'), { recursive: true });
        const fromWorker = vi.fn(), ready = vi.fn();
        // The real worker, with its batches counted: a watch that ran on this thread instead would report with none. And NO
        // watch on this thread at all (Tynn #539): on Linux starting one scans the whole workspace on genie-host's thread.
        const fallback = vi.fn(() => ({ close: () => {} }));
        const source = workerWatchSource({ fallback, startWorker: (code, data) => { const w = new Worker(code, { eval: true, workerData: data }); w.on('message', (m) => { if (Array.isArray(m)) fromWorker(m); else if (m === 'ready') ready(); }); return w; } });
        const seen: string[] = [];
        const handle = source(root, (rel) => seen.push(rel));
        await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce(), { timeout: 5_000, interval: 20 }); // the worker's watch is up
        await writeFile(join(root, 'node_modules', 'x', 'index.js'), 'ignored');
        await writeFile(join(root, 'src', 'a.ts'), 'seen');
        await vi.waitFor(() => expect(seen).toContain('src/a.ts'), { timeout: 5_000, interval: 50 });
        // From the worker's batches, and never a watch on this thread.
        expect(fromWorker).toHaveBeenCalled();
        expect(fallback).not.toHaveBeenCalled();
        expect(seen.some((p) => p.startsWith('node_modules/'))).toBe(false);
        handle.close();
        await new Promise((r) => setTimeout(r, 200));
        const before = seen.length;
        await writeFile(join(root, 'src', 'after.ts'), 'not seen');
        await new Promise((r) => setTimeout(r, 500));
        expect(seen.length).toBe(before);
    });

    it('a write the moment the watch is asked for is seen, with no watch on this thread: the worker catches up on its start', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        await mkdir(join(root, 'deep', 'er'), { recursive: true });
        const seen: string[] = [];
        const fallback = vi.fn(() => ({ close: () => {} }));
        const handle = workerWatchSource({ fallback })(root, (rel) => seen.push(rel));
        // Before the worker's own watch can be up.
        await writeFile(join(root, 'at-once.txt'), 'seen');
        await writeFile(join(root, 'deep', 'er', 'nested.txt'), 'seen');
        await vi.waitFor(() => { expect(seen).toContain('at-once.txt'); expect(seen).toContain('deep/er/nested.txt'); }, { timeout: 5_000, interval: 50 });
        expect(fallback).not.toHaveBeenCalled();
        handle.close();
    });

    it('the catch-up leaves to the live watch what is stamped after that watch came up (files-watch-cdp: one batch per edit)', async () => {
        // The walk reaches a file long after the watch is up on a big workspace (run 42527142658, Windows: 6,000 files sort
        // before the edited one). A stamp later than the watch's start is the live watch's to report, so no timing here: a
        // file stamped a minute ahead and never touched while watched; and, as the control, one stamped just before the ask.
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        await writeFile(join(root, 'after-the-watch.txt'), 'the live watch reports this one');
        await writeFile(join(root, 'before-the-watch.txt'), 'the catch-up reports this one');
        const now = Date.now();
        await utimes(join(root, 'after-the-watch.txt'), new Date(now + 60_000), new Date(now + 60_000));
        await utimes(join(root, 'before-the-watch.txt'), new Date(now - 5), new Date(now - 5));
        const seen: string[] = [];
        const handle = workerWatchSource({ fallback: vi.fn(() => ({ close: () => {} })) })(root, (rel) => seen.push(rel));
        await vi.waitFor(() => expect(seen).toContain('before-the-watch.txt'), { timeout: 5_000, interval: 20 });
        await new Promise((r) => setTimeout(r, 300));
        expect(seen).not.toContain('after-the-watch.txt');
        handle.close();
    });

    it('the catch-up does not report a file written well before the watch was asked for (files-watch-cdp: one batch per edit)', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        // As files-watch-cdp's phases: the last edit 700 ms before the next view's watch; and one stamped by a coarse clock
        // a few ms behind the ask (Linux), which the catch-up must still report.
        await writeFile(join(root, 'earlier.txt'), 'before the ask');
        await writeFile(join(root, 'coarse.txt'), 'at the ask');
        const now = Date.now();
        await utimes(join(root, 'earlier.txt'), new Date(now - 700), new Date(now - 700));
        await utimes(join(root, 'coarse.txt'), new Date(now - 5), new Date(now - 5));
        const seen: string[] = [], ready = vi.fn();
        const handle = workerWatchSource({ fallback: vi.fn(() => ({ close: () => {} })), startWorker: (code, data) => { const w = new Worker(code, { eval: true, workerData: data }); w.on('message', (m) => { if (m === 'ready') ready(); }); return w; } })(root, (rel) => seen.push(rel));
        await vi.waitFor(() => expect(seen).toContain('coarse.txt'), { timeout: 5_000, interval: 20 });
        await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce(), { timeout: 5_000, interval: 20 });
        await new Promise((r) => setTimeout(r, 300));
        expect(seen).not.toContain('earlier.txt');
        handle.close();
    });

    it('A FOLDER THAT IS NOT THERE is no error in the host: it is said once, and watched once it is back (Tynn #1490)', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const gone = join(root, 'gone'), log = vi.fn(), seen: string[] = [];
        // The real watch on this thread, which throws for a folder that is not there.
        const thrown: unknown[] = [];
        const fallback: WatchSource = (r, onPath) => { try { return nodeWatchSource(r, onPath); } catch (error) { thrown.push(error); throw error; } };
        const uncaught = vi.fn();
        const before = process.listeners('uncaughtException');
        process.removeAllListeners('uncaughtException');
        process.on('uncaughtException', uncaught);
        try {
            // Its first look comes only after the watch itself has failed: the slower of the two orders.
            const markOf = async (r: string) => { await vi.waitFor(() => expect(thrown.length).toBeGreaterThan(0), { timeout: 4_000, interval: 10 }); return folderMark(r); };
            const handle = workerWatchSource({ log, fallback, markOf, againMs: 50 })(gone, (rel) => seen.push(rel));
            await vi.waitFor(() => expect(thrown.length).toBeGreaterThan(0), { timeout: 4_000, interval: 20 });
            await new Promise((r) => setTimeout(r, 300));
            expect(uncaught).not.toHaveBeenCalled();
            expect(log.mock.calls.filter(([line]) => String(line).includes('is not there'))).toHaveLength(1);
            await mkdir(gone);
            let n = 0;
            await vi.waitFor(async () => { await writeFile(join(gone, 'back.txt'), String(n++)); expect(seen).toContain('back.txt'); }, { timeout: 4_000, interval: 100 });
            handle.close();
        } finally {
            process.removeListener('uncaughtException', uncaught);
            for (const l of before) process.on('uncaughtException', l);
        }
    }, 12_000);

    it('closed while the folder is not there: it is not looked for any more', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const gone = join(root, 'gone'), seen: string[] = [];
        const starts = vi.fn((): never => { throw new Error('no workers here'); });
        const fallback: WatchSource = () => { throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' }); };
        const handle = workerWatchSource({ fallback, startWorker: starts, againMs: 20 })(gone, (rel) => seen.push(rel));
        expect(starts).toHaveBeenCalledOnce();
        handle.close();
        await mkdir(gone);
        await new Promise((r) => setTimeout(r, 200));
        expect(starts).toHaveBeenCalledOnce();
    });

    /** The real watch, already reporting: what it says, and how often it said that everything may be different. */
    const watching = async (place: string) => {
        const seen: string[] = [], whole = vi.fn(), log = vi.fn();
        const handle = workerWatchSource({ log, againMs: 50 })(place, (rel) => seen.push(rel), whole);
        let n = 0;
        const sees = (name: string) => vi.waitFor(async () => { await writeFile(join(place, name), String(n++)); expect(seen).toContain(name); }, { timeout: 4_000, interval: 100 });
        await sees('first.txt');
        expect(whole).not.toHaveBeenCalled();
        return { handle, whole, log, sees };
    };

    it('A WATCHED FOLDER THAT IS MOVED AWAY AND BACK is watched again, and it says that everything may be different (Tynn #1490)', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const place = join(root, 'work');
        await mkdir(place);
        const w = await watching(place);
        await rename(place, join(root, 'aside'));
        await vi.waitFor(() => expect(w.log.mock.calls.filter(([line]) => String(line).includes('is not there'))).toHaveLength(1), { timeout: 4_000, interval: 20 });
        const before = w.whole.mock.calls.length;
        await rename(join(root, 'aside'), place);
        await vi.waitFor(() => expect(w.whole.mock.calls.length).toBeGreaterThan(before), { timeout: 4_000, interval: 20 });
        await w.sees('after.txt');
        w.handle.close();
    }, 20_000);

    it('ANOTHER FOLDER UNDER THE SAME NAME is the one that is watched, however quickly it came (Tynn #1490)', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const place = join(root, 'work');
        await mkdir(place);
        await mkdir(join(root, 'other'));
        const w = await watching(place);
        await rename(place, join(root, 'aside'));
        await rename(join(root, 'other'), place);
        await vi.waitFor(() => expect(w.whole).toHaveBeenCalled(), { timeout: 4_000, interval: 20 });
        await w.sees('after.txt');
        w.handle.close();
    }, 20_000);

    it('A WATCH THAT IS LOST while its folder stays is begun again once, at the next look (Tynn #1490)', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const says: ((m: unknown) => void)[] = [], whole = vi.fn();
        const startWorker = () => ({ on(event: string, fn: (m: unknown) => void) { if (event === 'message') says.push(fn); return this; }, postMessage() {}, terminate: async () => 0 }) as never;
        const handle = workerWatchSource({ startWorker, againMs: 30 })(root, () => {}, whole);
        await new Promise((r) => setTimeout(r, 200));
        says[0]!('lost');
        await vi.waitFor(() => expect(says).toHaveLength(2), { timeout: 2_000, interval: 20 });
        await new Promise((r) => setTimeout(r, 200));
        expect([says.length, whole.mock.calls.length]).toEqual([2, 1]);
        handle.close();
    });

    describe('a folder whose own mark is not steady (a share, a mounted machine)', () => {
        const folder = async (markOf: () => string | null) => {
            root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
            const whole = vi.fn(), log = vi.fn(), looks = vi.fn(markOf);
            const startWorker = vi.fn(() => ({ on() { return this; }, postMessage() {}, terminate: async () => 0 }) as never);
            const handle = workerWatchSource({ startWorker, againMs: 10, log, markOf: async () => looks() })(root, () => {}, whole);
            await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(20), { timeout: 4_000, interval: 10 });
            handle.close();
            return { begun: startWorker.mock.calls.length, whole: whole.mock.calls.length, said: log.mock.calls.map(([l]) => String(l)) };
        };
        it('ANOTHER MARK AT EVERY LOOK: watched anew once, then the mark is not used, and that is said once (Tynn #1490)', async () => {
            let n = 0;
            const r = await folder(() => String(n += 1));
            expect([r.begun, r.whole]).toEqual([2, 1]);
            expect(r.said).toEqual([expect.stringContaining('mark')]);
        });
        it('ANOTHER MARK NOW AND THEN, not at two looks in a row: the same', async () => {
            let n = 0;
            const r = await folder(() => String(Math.floor((n += 1) / 3)));
            expect([r.begun, r.whole]).toEqual([2, 1]);
            expect(r.said).toHaveLength(1);
        });
        it('NO MARK AT ALL is no other folder, and one that went and came back is still seen', async () => {
            expect(await folder(() => '')).toEqual({ begun: 1, whole: 0, said: [] });
            let n = 0;
            const r = await folder(() => ((n += 1) === 5 ? null : ''));
            expect([r.begun, r.whole]).toEqual([2, 2]);
        });
    });

    it.each(['on a thread of its own', 'on this thread'])('ORDINARY WORK DIRECTLY IN THE FOLDER, over many looks, begins no new watch: %s (Tynn #1490)', async (where) => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const seen: string[] = [], whole = vi.fn(), log = vi.fn();
        const own = where === 'on a thread of its own';
        const starts = vi.fn((code: string, data: unknown) => { if (!own) throw new Error('no workers here'); return new Worker(code, { eval: true, workerData: data }); });
        const handle = workerWatchSource({ startWorker: starts, againMs: 50, log })(root, (rel) => seen.push(rel), whole);
        const until = Date.now() + 2_000;
        for (let n = 0; Date.now() < until; n += 1) {
            await writeFile(join(root, `made-${n}.txt`), 'a');
            await rename(join(root, `made-${n}.txt`), join(root, `named-${n}.txt`));
            await mkdir(join(root, `dir-${n}`));
            await rm(join(root, `dir-${n}`), { recursive: true });
            // As a build does: folders that are gone again before anybody could look into them.
            for (let k = 0; k < 20; k += 1) { mkdirSync(join(root, `short-${k}`)); await Promise.resolve(); rmdirSync(join(root, `short-${k}`)); }
            await unlink(join(root, `named-${n}.txt`));
            await chmod(root, n % 2 ? 0o755 : 0o700);
            await utimes(root, new Date(), new Date(Date.now() - n * 1_000));
            await new Promise((r) => setTimeout(r, 40));
        }
        // CONTROL: the watch was up and reporting all along.
        expect(seen.length).toBeGreaterThan(5);
        expect([starts.mock.calls.length, whole.mock.calls.length, log.mock.calls.length]).toEqual([1, 0, own ? 0 : 1]);
        handle.close();
    });

    it('CONTROL: a folder that stays is watched once, and nothing says that everything may be different', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const starts = vi.fn((code: string, data: unknown) => new Worker(code, { eval: true, workerData: data })), whole = vi.fn();
        const handle = workerWatchSource({ startWorker: starts, againMs: 30 })(root, () => {}, whole);
        await writeFile(join(root, 'a.txt'), 'a');
        await new Promise((r) => setTimeout(r, 600));
        expect([starts.mock.calls.length, whole.mock.calls.length]).toEqual([1, 0]);
        handle.close();
    });

    it('a worker that ends on its own leaves the watch on this thread in place, said once', async () => {
        root = await mkdtemp(join(tmpdir(), 'genie-watch-worker-'));
        const log = vi.fn(), closedHere = vi.fn(), fallback = vi.fn(() => ({ close: closedHere }));
        const source = workerWatchSource({ log, fallback, startWorker: () => new Worker('process.exit(3)', { eval: true }) });
        const handle = source(root, () => {});
        // The worker's end is said once, and the watch on this thread takes over (started once, not restarted).
        await vi.waitFor(() => expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('ended (exit 3)')), { timeout: 5_000, interval: 20 });
        expect(fallback).toHaveBeenCalledOnce();
        expect(closedHere).not.toHaveBeenCalled();
        handle.close();
        expect(closedHere).toHaveBeenCalledOnce();
    });

    it('a worker that cannot start falls back to the watch on this thread, said once', () => {
        const log = vi.fn(), close = vi.fn(), fallback = vi.fn(() => ({ close }));
        const source = workerWatchSource({ log, fallback, startWorker: () => { throw new Error('no workers here'); } });
        const handle = source('/w', () => {});
        expect(fallback).toHaveBeenCalledOnce();
        expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('no workers here'));
        handle.close();
        expect(close).toHaveBeenCalledOnce();
    });
});
