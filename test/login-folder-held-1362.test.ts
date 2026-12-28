import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginHost, type LoginHostOptions } from '../src/main/login-host.js';
import { scratchArea, sweepOldScratch } from '../src/main/scratch-area.js';

/**
 * A SIGN-IN'S FOLDER THAT IS STILL IN USE (Tynn #1362). Its terminal is closed and its folder removed in one step; Windows keeps a
 * folder while a process stands in it. That failure was an error nothing caught, the folder stayed for good, and a second open
 * sign-in was never closed. Here the folder's removal is refused as Windows refuses it, on every system; the last tests hold a real one.
 */
const refusal = vi.hoisted(() => ({ left: 0, tried: [] as string[] }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    const refusing = (path: string, options?: object) => {
        if (basename(String(path)).startsWith('genie-login-')) {
            refusal.tried.push(String(path));
            if (refusal.left > 0) { refusal.left--; throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${path}'`), { code: 'EPERM' }); }
        }
        real.rmSync(path, options);
    };
    return { ...real, default: { ...real, rmSync: refusing }, rmSync: refusing };
});

let root: string, uncaught: unknown[];
const note = (e: unknown) => { uncaught.push(e); };
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-1362-held-')); refusal.left = 0; refusal.tried = []; uncaught = []; process.on('unhandledRejection', note); });
afterEach(() => { vi.useRealTimers(); process.off('unhandledRejection', note); refusal.left = 0; rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

function signIns(more: Partial<LoginHostOptions> = {}) {
    // A host that is gone by the next start: its pid is nobody's in the table the sweep is given.
    const area = scratchArea(root, { pid: 424242, started: 5 });
    const folders: string[] = [], closed: string[] = [], signedIn: string[] = [], lines: string[] = [];
    let exit: (id: string, code: number) => void = () => {};
    const host = new LoginHost({
        terminals: {
            open: ((o: { cwd: string }) => { folders.push(o.cwd); return { id: `t${folders.length}`, pid: 1, shell: 'sh' }; }) as never,
            onExit: ((l: typeof exit) => { exit = l; return () => {}; }) as never,
            close: ((id: string) => { closed.push(id); return true; }) as never,
        },
        openWindow: () => {},
        runStatus: async () => 0,
        onSignedIn: (provider) => { signedIn.push(provider); },
        scratch: () => area.directory(),
        log: (line) => { lines.push(line); },
        ...more,
    });
    return { host, folders, closed, signedIn, lines, ended: () => { exit('t1', 0); } };
}
const slowly = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); };

describe('a folder that is held for a moment', () => {
    it('after a sign-in that worked: it is signed in, nothing is raised, and the folder goes a moment later', async () => {
        slowly();
        const s = signIns();
        s.host.start('codex');
        refusal.left = 3;
        s.ended();
        await vi.advanceTimersByTimeAsync(0);
        expect(s.signedIn).toEqual(['codex']);
        // Held still, and nothing waits for it: another sign-in starts.
        expect(existsSync(s.folders[0]!)).toBe(true);
        expect(s.host.start('codex')).toEqual({ ok: true, terminalId: 't2' });
        await vi.advanceTimersByTimeAsync(5_000);
        expect(existsSync(s.folders[0]!)).toBe(false);
        expect(existsSync(s.folders[1]!)).toBe(true);
        expect(s.lines).toEqual([]);
        expect(uncaught).toEqual([]);
    });

    it('after a cancel: the terminal is closed, whoever cancelled hears of no error, and the folder goes a moment later', async () => {
        slowly();
        const s = signIns();
        s.host.start('codex');
        refusal.left = 3;
        expect(() => { s.host.cancel('t1'); }).not.toThrow();
        expect(s.closed).toEqual(['t1']);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(existsSync(s.folders[0]!)).toBe(false);
        expect(s.signedIn).toEqual([]);
    });
});

describe('a folder that stays held', () => {
    it('is tried for a few seconds and no longer, said once in the log, and removed at the next start', async () => {
        slowly();
        const s = signIns();
        s.host.start('codex');
        refusal.left = Infinity;
        s.ended();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(s.signedIn).toEqual(['codex']);
        expect(s.lines).toEqual([expect.stringMatching(/sign-in.*still in use.*next start/)]);
        expect(refusal.tried.length).toBeGreaterThan(3);
        expect(refusal.tried.length).toBeLessThan(20);
        expect(uncaught).toEqual([]);
        vi.useRealTimers();
        // The next start, the holder gone.
        await sweepOldScratch(root, { readProcesses: async () => [] });
        expect(readdirSync(dirname(dirname(s.folders[0]!)))).toEqual([]);
    });

    it('Genie closes with two sign-ins open: both terminals are closed, and closing goes on', () => {
        slowly();
        const s = signIns({ accountFor: (provider, accountId) => ({ provider, id: accountId ?? 'one' }) as never });
        s.host.start('codex', 'one'); s.host.start('codex', 'two');
        refusal.left = Infinity;
        expect(() => { s.host.dispose(); }).not.toThrow();
        expect(s.closed).toEqual(['t1', 't2']);
    });

    it('a terminal that could not open is answered with why, not with the folder', () => {
        slowly();
        const s = signIns({ terminals: { open: () => { throw new Error('no more terminals'); }, onExit: () => () => {}, close: () => true } as never });
        refusal.left = Infinity;
        expect(s.host.start('codex')).toEqual({ ok: false, reason: 'The Codex login could not start: no more terminals' });
    });

    it('a log that cannot be written changes nothing', async () => {
        slowly();
        const s = signIns({ log: () => { throw new Error('ENOSPC: no space left on device, write'); } });
        s.host.start('codex');
        refusal.left = Infinity;
        s.host.cancel('t1');
        await expect(vi.advanceTimersByTimeAsync(60_000)).resolves.toBeDefined();
        expect(refusal.tried.length).toBeGreaterThan(3);
    });
});

/** A real process standing in the folder, as the closed terminal's shell does for a moment. Only Windows refuses then. */
describe('a real process standing in the folder', () => {
    const standing: ChildProcess[] = [];
    afterEach(async () => { for (const p of standing.splice(0)) if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await new Promise((r) => p.once('exit', r)); } });
    const stand = async (cwd: string, ms: number) => {
        const p = spawn(process.execPath, ['-e', `process.stdout.write('in'); setTimeout(() => {}, ${ms})`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
        standing.push(p);
        await new Promise((r) => p.stdout!.once('data', r));
    };

    it('for a second: signed in at once, and the folder goes when the process does', async () => {
        const s = signIns();
        s.host.start('codex');
        await stand(s.folders[0]!, 1_000);
        s.ended();
        await vi.waitFor(() => expect(s.signedIn).toEqual(['codex']));
        await vi.waitFor(() => expect(refusal.tried.length).toBeGreaterThan(0));
        // CONTROL: on Windows the first try was refused by the system itself.
        if (process.platform === 'win32') expect(existsSync(s.folders[0]!)).toBe(true);
        await vi.waitFor(() => expect(existsSync(s.folders[0]!)).toBe(false), { timeout: 8_000, interval: 50 });
        expect(refusal.tried.length > 1).toBe(process.platform === 'win32');
        expect(s.lines).toEqual([]);
        expect(uncaught).toEqual([]);
    }, 20_000);

    it.runIf(process.platform === 'win32')('for longer than Genie tries: one line, and the next start removes it', async () => {
        const s = signIns();
        s.host.start('codex');
        await stand(s.folders[0]!, 60_000);
        s.ended();
        await vi.waitFor(() => expect(s.lines).toHaveLength(1), { timeout: 10_000, interval: 50 });
        expect(existsSync(s.folders[0]!)).toBe(true);
        standing[0]!.kill('SIGKILL');
        await new Promise((r) => standing[0]!.once('exit', r));
        await sweepOldScratch(root, { readProcesses: async () => [] });
        expect(existsSync(s.folders[0]!)).toBe(false);
        expect(uncaught).toEqual([]);
    }, 30_000);
});

describe('what earlier runs left', () => {
    it('one folder still in use does not keep the others from being removed, and is said', async () => {
        const tmp = dirname(scratchArea(root, { pid: 424242, started: 5 }).directory());
        for (const pid of [434343, 444444]) scratchArea(root, { pid, started: 5 }).directory();
        const held = readdirSync(tmp).sort()[0]!;
        await expect(sweepOldScratch(root, { readProcesses: async () => [], rename: async (from, to) => { if (basename(from) === held) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); renameSync(from, to); } })).rejects.toThrow(/EBUSY/);
        expect(readdirSync(tmp)).toEqual([held]);
    });

    it('a terminal that lived on after its host, still in that host’s folder, keeps its files; they go once it has ended', async () => {
        const cwd = join(scratchArea(root, { pid: 424242, started: 5 }).directory(), 'genie-login-codex-w8Val4');
        const other = scratchArea(root, { pid: 434343, started: 5 }).directory();
        mkdirSync(cwd); writeFileSync(join(cwd, 'mine.txt'), 'mine'); writeFileSync(join(other, 'left.txt'), 'x');
        const shell = spawn(process.execPath, ['-e', "process.stdout.write('in'); setTimeout(() => {}, 60000)"], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
        const ended = new Promise((r) => shell.once('exit', r));
        try {
            await new Promise((r) => shell.stdout!.once('data', r));
            await sweepOldScratch(root, { readProcesses: async () => [] }).catch(() => {});
            expect(existsSync(join(cwd, 'mine.txt'))).toBe(true);
            // CONTROL: the sweep did its work; nobody was in the other one.
            expect(existsSync(other)).toBe(false);
        } finally { shell.kill('SIGKILL'); await ended; }
        await sweepOldScratch(root, { readProcesses: async () => [] });
        expect(readdirSync(dirname(dirname(cwd)))).toEqual([]);
    }, 20_000);

    it('one that was set aside and not finished is finished', async () => {
        const at = scratchArea(root, { pid: 424242, started: 5 }).directory();
        renameSync(at, `${at}.removing`);
        await sweepOldScratch(root, { readProcesses: async () => [] });
        expect(readdirSync(dirname(at))).toEqual([]);
    });

    it('genie-host clears them when it starts, for one that runs with no window', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/scheduleScratchSweep\(home,/);
    });
});
