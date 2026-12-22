import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { ProviderHold, spacedAfterHold } from '../src/core/provider-hold.js';
import { runStartupUpdates, startupTasks, type StartupUpdatePorts, type StartupUpdateTask } from '../src/core/startup-updates.js';
import { runCliUpdate } from '../src/main/cli-repair.js';
import { readCliUpdateMarks, writeCliUpdateMark } from '../src/main/cli-update-marks.js';

/*
 * A HOST SERVES FIRST, AND A CLI IS STILL NEVER REPLACED UNDER AN AGENT (Tynn #1153, issue #840). The launcher ends a new host
 * that has not answered within 60 s; the start's CLI updates came before it served and took 55 s. They now run beside the
 * start, and each provider's agents are held until that provider is settled: current, updated, failed, or its installer
 * really ended (the 180 s limit used to let agents start while an installer still ran). An update that failed or was cut off
 * never leaves its CLI unable to run.
 */
afterEach(() => { vi.useRealTimers(); });

const rig = (tasks: () => Promise<readonly StartupUpdateTask[]>, extra: Partial<StartupUpdatePorts> = {}) => {
    const released: string[] = [];
    const hold = new ProviderHold((p) => { released.push(p); });
    for (const p of ['claude', 'codex']) hold.hold(p, `checking ${p}`);
    const logs: string[] = [];
    const ports: StartupUpdatePorts = { tasks, progress: () => {}, log: (l) => { logs.push(l); }, now: () => Date.now(), hold, providers: ['claude', 'codex'], ...extra };
    return { hold, released, logs, ports };
};
const task = (provider: string, run: StartupUpdateTask['run']): StartupUpdateTask => ({ label: `Updating ${provider}`, provider, run });
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('each provider is held until it is settled', () => {
    it('one with nothing due is let go as soon as that is known; one being updated only when its installer ended', async () => {
        vi.useFakeTimers();
        let end!: (w: string) => void;
        const r = rig(async () => [task('claude', () => new Promise((ok) => { end = ok; }))]);
        const run = runStartupUpdates(r.ports, 60_000);
        await settle();
        expect(r.released).toEqual(['codex']);
        expect(r.hold.words('claude')).toMatch(/claude/i);
        end('done');
        await run;
        expect(r.released).toEqual(['codex', 'claude']);
        expect(r.hold.words('claude')).toBeNull();
    });

    it('AT THE LIMIT the provider whose installer still runs stays held until it ends; no later update begins', async () => {
        vi.useFakeTimers();
        let end!: (w: string) => void;
        const codex = vi.fn(async () => 'never');
        const r = rig(async () => [task('claude', () => new Promise((ok) => { end = ok; })), task('codex', codex)]);
        const run = runStartupUpdates(r.ports, 30_000);
        await vi.advanceTimersByTimeAsync(30_000);
        expect((await run).timedOut).toBe('Updating claude');
        expect(r.released).toEqual(['codex']);
        expect(r.hold.words('claude')).not.toBeNull();
        end('late');
        await settle();
        expect(r.released).toEqual(['codex', 'claude']);
        expect(codex).not.toHaveBeenCalled();
    });

    it('a failed update lets its agents start', async () => {
        const r = rig(async () => [task('codex', async () => { throw new Error('no'); })]);
        await runStartupUpdates(r.ports, 60_000);
        expect([...r.released].sort()).toEqual(['claude', 'codex']);
    });

    it('an offline check holds nobody past its own bound, and what it finds later updates nothing on this start', async () => {
        vi.useFakeTimers();
        let found!: (t: readonly StartupUpdateTask[]) => void;
        const ran = vi.fn(async () => 'x');
        const r = rig(() => new Promise((ok) => { found = ok; }));
        const run = runStartupUpdates(r.ports, 180_000, 30_000);
        await vi.advanceTimersByTimeAsync(29_999);
        expect(r.released).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect([...r.released].sort()).toEqual(['claude', 'codex']);
        await run;
        found([task('claude', ran)]);
        await settle();
        expect(ran).not.toHaveBeenCalled();
    });

    it('a host that is stopping begins no further update', async () => {
        let stopping = false;
        const codex = vi.fn(async () => 'x');
        const r = rig(async () => [task('claude', async () => { stopping = true; return 'x'; }), task('codex', codex)], { stopping: () => stopping });
        await runStartupUpdates(r.ports, 60_000);
        expect(codex).not.toHaveBeenCalled();
        expect([...r.released].sort()).toEqual(['claude', 'codex']);
    });
});

describe('restored agents wait for their provider, then start spaced', () => {
    it('those of a free provider start at once; the held ones one gap apart once it is let go', async () => {
        vi.useFakeTimers();
        const hold = new ProviderHold(() => {});
        hold.hold('codex', 'x');
        const turn = spacedAfterHold(hold, 3_000);
        const started: string[] = [];
        const go = (id: string, provider: string) => turn(provider).then(() => { started.push(id); });
        void go('free', 'claude'); void go('a', 'codex'); void go('b', 'codex');
        await settle();
        expect(started).toEqual(['free']);
        hold.release('codex');
        await settle();
        expect(started).toEqual(['free', 'a']);
        await vi.advanceTimersByTimeAsync(3_000);
        expect(started).toEqual(['free', 'a', 'b']);
    });
});

const health = (installed: boolean, version: string | null): ProviderHealth => ({ provider: 'claude', ok: installed, installed, signedIn: installed, version, program: '/home/u/.local/bin/claude', fault: null, words: installed ? null : 'Claude Code does not run', checkedAt: 1, copy: { using: 'genie', path: '/home/u/.local/bin/claude', others: [] } });

describe('an update never leaves its CLI unable to run', () => {
    /** A CLI an update can break: `broken` until the vendor's installer (bash) runs again, when `repairs`. */
    const cli = (repairs: boolean, updateExit = 1) => {
        const marks: string[] = [];
        const ran: string[] = [];
        let state = health(true, '2.1.0');
        return {
            marks, ran,
            ports: {
                platform: 'linux' as const, env: { get: () => undefined, set: () => undefined }, isFile: () => false, refreshPath: async () => undefined, progress: () => undefined,
                check: async () => state,
                run: async (binary: string) => {
                    ran.push(binary);
                    if (binary.endsWith('/claude')) { state = health(false, null); return { exitCode: updateExit, stdout: 'cut off' }; }
                    if (repairs) state = health(true, '2.2.0');
                    return { exitCode: repairs ? 0 : 1, stdout: '' };
                },
                mark: (provider: string, on: boolean) => { marks.push(`${on ? '+' : '-'}${provider}`); },
            },
        };
    };
    it.each([1, 0])('the update exited %i and the CLI no longer runs: its installer runs again, and it runs', async (exit) => {
        const c = cli(true, exit);
        const outcome = await runCliUpdate('claude', c.ports, '2.2.0');
        expect(c.ran).toHaveLength(2);
        expect(outcome).toMatchObject({ kind: 'repaired', to: '2.2.0' });
        expect(c.marks).toEqual(['+claude', '-claude']);
    });
    it('when that does not help either it says so, and the mark stays for the next start', async () => {
        const c = cli(false);
        const outcome = await runCliUpdate('claude', c.ports, '2.2.0');
        expect(outcome.kind).toBe('unverified');
        expect((outcome as { reason: string }).reason).toMatch(/does not run/);
        expect(c.marks).toEqual(['+claude']);
    });
    it('CONTROL: a failed update whose CLI still runs reinstalls nothing', async () => {
        const c = cli(true);
        const ports = { ...c.ports, check: async () => health(true, '2.1.0') };
        expect(await runCliUpdate('claude', ports, '2.2.0')).toMatchObject({ kind: 'unchanged', installed: '2.1.0' });
        expect(c.ran).toHaveLength(1);
        expect(c.marks).toEqual(['+claude', '-claude']);
    });
});

describe('an update the host died in is put right by the next start', () => {
    const ports = (installed: boolean, repair = vi.fn(async () => 'Claude Code 2.2.0 is installed and answers.')) => {
        const cleared: string[] = [];
        return { cleared, repair, ports: {
            providers: [{ provider: 'claude', label: 'Claude Code', npmPackage: 'x' }],
            check: async () => health(installed, installed ? '2.2.0' : null), latest: async () => '2.2.0',
            update: async () => ({ kind: 'refused' as const, reason: 'not this one' }),
            interrupted: () => ['claude'], repair, settled: (p: string) => { cleared.push(p); },
        } };
    };
    it('the CLI does not run: a repair is the start\'s task, for that provider', async () => {
        const p = ports(false);
        const tasks = await startupTasks(p.ports);
        expect(tasks.map((t) => [t.label, t.provider])).toEqual([['Repairing Claude Code', 'claude']]);
        await tasks[0]!.run(() => {});
        expect(p.repair).toHaveBeenCalledOnce();
        expect(p.cleared).toEqual(['claude']);
    });
    it('the CLI runs: nothing to repair, the mark goes', async () => {
        const p = ports(true);
        expect(await startupTasks(p.ports)).toEqual([]);
        expect(p.cleared).toEqual(['claude']);
    });
    it('the marks are a file: written, read by another process, taken off one by one', () => {
        const dir = mkdtempSync(join(tmpdir(), 'cli-marks-'));
        try {
            expect(readCliUpdateMarks(dir)).toEqual([]);
            writeCliUpdateMark(dir, 'claude', true);
            writeCliUpdateMark(dir, 'codex', true);
            expect([...readCliUpdateMarks(dir)].sort()).toEqual(['claude', 'codex']);
            writeCliUpdateMark(dir, 'claude', false);
            expect(readCliUpdateMarks(dir)).toEqual(['codex']);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
