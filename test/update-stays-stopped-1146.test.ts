import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { updateChip } from '../src/core/update-chip.js';
import { calledOffFile, launcherUpdaterPort, type LauncherCall } from '../src/main/launcher-updates.js';
import { launcherEnvFrom } from '../src/core/launcher-link.js';
import { UpdateHost, type DrainAgentsPort, type UpdaterPort } from '../src/main/updater.js';
import { UpdatesService } from '../src/main/updates-host.js';
import type { RunningProcess } from '../src/main/upgrade.js';

/**
 * AN UPDATE THAT FAILS LEAVES NOTHING STOPPED (Tynn #1146). The launcher used to be asked once every agent and site had been
 * stopped, and a host that has stopped its hosting cannot start it again: a refusal left all of it stopped. It is asked while
 * everything runs; once it has said yes, this host always goes to its end, and the host after it brings back what ran.
 */
const NEW = '2026.12.02-1';
const LIVE = [{ id: 'a', name: 'atlas' }, { id: 'b', name: 'bolt' }];

function rig(opts: { take?: () => Promise<void>; processes?: () => Promise<readonly RunningProcess[]>; record?: () => Promise<() => Promise<void>>; live?: typeof LIVE } = {}) {
    const order: string[] = [];
    const quits: Array<() => void> = [];
    let take = opts.take ?? (async () => {});
    const port: UpdaterPort = {
        configure: () => {}, check: async () => ({ version: NEW }), download: async () => {},
        prepareInstall: async () => {},
        handOver: async () => { order.push('the launcher is asked'); await take(); },
        // As the host's own: the process is gone with it, so it never answers.
        quitAndInstall: () => { order.push('quit'); return new Promise<void>(() => undefined); },
    };
    const agents: DrainAgentsPort = {
        live: () => opts.live ?? LIVE,
        ...(opts.record ? { record: opts.record } : {}),
        waitForSafe: async () => { order.push('the agents are waited for'); return { interrupted: [], forced: false, timedOut: false }; },
        release: () => { order.push('the agents go on'); },
        stopAll: async (onLeft) => { onLeft?.(1); order.push('agents stopped'); },
    };
    const h = new UpdateHost({
        port, agents, installDir: '/opt/genie', ownPid: 1, caseInsensitive: false, clock: () => 1,
        processes: opts.processes ?? (async () => []), kill: () => true,
        stopHosted: async () => { order.push('sites stopped'); },
        stopping: (step, left) => { order.push(`says ${step}${left === undefined ? '' : ` ${left}`}`); },
        defer: (fn) => { quits.push(fn); },
    });
    return { h, order, quits, takes: (next: () => Promise<void>) => { take = next; }, ready: async () => { await h.check(); await h.download(); } };
}

describe('an update the launcher does not take', () => {
    it('stops no agent and no site, says so, and the agents go on', async () => {
        const r = rig({ take: async () => { throw new Error('Genie’s launcher did not take the update: it is not running'); } });
        await r.ready();
        const result = await r.h.install()!;
        expect(r.order).toEqual(['the agents are waited for', 'the launcher is asked', 'the agents go on']);
        expect(result.report).toBe('Not installed: Genie’s launcher did not take the update: it is not running. Agents that had stopped for it start again by themselves.');
        expect(r.h.state()).toMatchObject({ phase: 'error' });
        expect(r.quits).toHaveLength(0);
        expect(updateChip(r.h.state())).toMatchObject({ action: 'update-check', error: 'Genie’s launcher did not take the update: it is not running. Nothing was installed. Your sites still run, and agents that had stopped for it start again by themselves. Retry looks for the update again.' });
        // Said of that install only.
        await r.h.check();
        expect(r.h.state()).not.toHaveProperty('notInstalled');
    });

    it('with no agent running, and before any was asked to stop, nothing was stopped', async () => {
        const none = rig({ live: [], take: async () => { throw new Error('it is not running'); } });
        await none.ready();
        expect((await none.h.install()!).report).toBe('Not installed: it is not running. Nothing was stopped.');
        expect(updateChip(none.h.state())?.error).toBe('it is not running. Nothing was stopped: your agents and sites still run. Retry looks for the update again.');
    });

    it('Update pressed again works, and stops each thing once', async () => {
        const r = rig({ take: async () => { throw new Error('no'); } });
        await r.ready();
        await r.h.install()!;
        r.order.length = 0;
        r.takes(async () => {});
        await r.h.install()!;
        expect(r.order.filter((o) => !o.startsWith('says '))).toEqual(['the agents are waited for', 'the launcher is asked', 'agents stopped', 'sites stopped']);
        expect(r.h.state()).toMatchObject({ phase: 'installing', installing: { step: 'restarting' } });
    });
});

describe('who comes back is on disk before the launcher is asked', () => {
    it('a list that cannot be written ends the update there: the launcher is not asked and nothing stops', async () => {
        const r = rig({ record: async () => { throw new Error('no space left on the disk'); } });
        await r.ready();
        const result = await r.h.install()!;
        expect(r.order).toEqual(['the agents are waited for', 'the agents go on']);
        expect(result.report).toBe('Not installed: Genie could not write down which agents to start again (no space left on the disk). Agents that had stopped for it start again by themselves.');
        expect(r.quits).toHaveLength(0);
    });

    it('and is taken back when the launcher says no, before the agents go on', async () => {
        const r = rig({ take: async () => { throw new Error('no'); }, record: async () => { r.order.push('written'); return async () => { await new Promise((w) => setTimeout(w, 5)); r.order.push('taken back'); }; } });
        await r.ready();
        await r.h.install()!;
        expect(r.order).toEqual(['the agents are waited for', 'written', 'the launcher is asked', 'taken back', 'the agents go on']);
    });

    it('a list that cannot be taken back hides nothing of why', async () => {
        const r = rig({ take: async () => { throw new Error('no'); }, record: async () => async () => { throw new Error('the disk is gone'); } });
        await r.ready();
        expect((await r.h.install()!).report).toContain('Not installed: no.');
    });
});

describe('an update the launcher took', () => {
    it('is asked for only once every agent is at a safe point, and before anything is stopped', async () => {
        const r = rig();
        await r.ready();
        await r.h.install()!;
        // And its stop is told to the launcher from the yes on: one that stands still is ended.
        expect(r.order).toEqual(['the agents are waited for', 'the launcher is asked', 'says agents 2', 'says agents 1', 'agents stopped', 'says processes', 'sites stopped', 'says what is left', 'says restart']);
    });

    it('goes to its end when this computer’s programs cannot be looked at: nobody here could start again what was stopped', async () => {
        const r = rig({ processes: async () => { throw new Error('access denied'); } });
        await r.ready();
        const result = await r.h.install()!;
        expect(r.h.state()).toMatchObject({ phase: 'installing', installing: { step: 'restarting' } });
        expect(result.report).toContain('What else ran from Genie’s folder could not be looked at (access denied).');
        r.quits[0]!();
        expect(r.order.at(-1)).toBe('quit');
    });
});

// --- the launcher that is gone when this host ends -------------------------------------------------------------------

type Answer = Awaited<ReturnType<LauncherCall>>;
const GONE: Answer = { ok: false, reason: 'Genie’s launcher is not running.', code: 'no-launcher' };
const ROWS: Answer = { ok: true, value: { tracks: [{ track: 'host', current: '2026.12.01-1', state: 'ready', offer: { build: NEW } }] } };

function leaving(launcher: { up: boolean; busy?: Answer; comesUp?: boolean }, windows = false) {
    const asked: string[] = [];
    let starts = 0;
    const call: LauncherCall = async (method, args) => {
        if (!launcher.up) return GONE;
        if (launcher.busy) { asked.push(method); return launcher.busy; }
        asked.push(method === 'launcher.apply' ? `launcher.apply ${JSON.stringify(args)}` : method);
        return method === 'launcher.check' || method === 'launcher.updates' ? ROWS : { ok: true, value: {} };
    };
    const logs: string[] = [];
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 41, processes: async () => [], kill: () => true, caseInsensitive: false, clock: () => 1, channel: 'stable' },
        port: launcherUpdaterPort(call, 41, { waitMs: 60, everyMs: 5, start: () => { starts += 1; const was = launcher.up; launcher.up = launcher.comesUp === true; return was === false; } }),
        startHelper: () => {}, defaultLaunch: { file: '/opt/genie/genie', args: [] }, windowConnected: () => windows,
        exit: () => {}, log: (line) => { logs.push(line); },
    });
    return { service, asked, logs, starts: () => starts, ready: async () => { if (windows) await service.call('window', [7], { window: true, connection: 'w' }); await service.updates.check(); await service.updates.download(); asked.length = 0; } };
}

describe('right before the host ends', () => {
    it('the launcher that is there is asked once more, now that all has stopped: one without a file it can read would start no host', async () => {
        const r = leaving({ up: true });
        await r.ready();
        await r.service.beforeExit();
        expect(r.asked).toEqual(['launcher.apply [{"track":"host","afterPid":41}]']);
        expect(r.starts()).toBe(0);
    });

    it('and so is the one it had to start, once that answers', async () => {
        const launcher = { up: true, comesUp: true };
        const r = leaving(launcher);
        await r.ready();
        launcher.up = false;
        await r.service.beforeExit();
        expect(r.starts()).toBe(1);
        expect(r.asked).toEqual(['launcher.apply [{"track":"host","afterPid":41}]']);
    });

    it('one that is between two of itself is asked again until the next one answers', async () => {
        const launcher: { up: boolean; busy?: Answer } = { up: true };
        const r = leaving(launcher);
        await r.ready();
        launcher.busy = { ok: false, reason: 'not now', code: 'handing-over' };
        setTimeout(() => { delete launcher.busy; }, 20);
        await r.service.beforeExit();
        expect(r.asked.at(-1)).toBe('launcher.apply [{"track":"host","afterPid":41}]');
        expect(r.asked.length).toBeGreaterThan(1);
        expect(r.starts()).toBe(0);
    });

    it('one that is gone is started, and that is all: it finishes what is written down, and opens Genie if it was open', async () => {
        const launcher = { up: true };
        const r = leaving(launcher, true);
        await r.ready();
        launcher.up = false;
        await r.service.beforeExit();
        expect(r.starts()).toBe(1);
        expect(r.asked).toEqual([]);
    });

    it.each(['refused', 'handing-over', 'timeout'])('one that is there and says "%s" is between two of itself, or busy: no second one is started', async (code) => {
        const launcher: { up: boolean; busy?: Answer } = { up: true };
        const r = leaving(launcher);
        await r.ready();
        launcher.busy = { ok: false, reason: 'not now', ...(code === 'timeout' ? {} : { code }) };
        await r.service.beforeExit();
        expect(r.starts()).toBe(0);
    });

    it('one that cannot be started holds the host no longer, and it is written down', async () => {
        const launcher = { up: true };
        const logs: string[] = [];
        const port = launcherUpdaterPort(async () => (launcher.up ? ROWS : GONE), 41, { waitMs: 60, everyMs: 5, start: () => false });
        launcher.up = false;
        expect(await port.beforeExit!()).toBe(false);
        const service = new UpdatesService({
            host: { installDir: '/opt/genie', ownPid: 41, processes: async () => [], kill: () => true, caseInsensitive: false, clock: () => 1, channel: 'stable' },
            port, startHelper: () => {}, defaultLaunch: { file: '/opt/genie/genie', args: [] }, windowConnected: () => false, exit: () => {}, log: (line) => { logs.push(line); },
        });
        await service.beforeExit();
        expect(logs.join(' ')).toContain('no launcher is there as this host ends');
    });

    it('the one it starts gets nothing that was this host’s own', () => {
        expect(launcherEnvFrom({ PATH: '/bin', GENIE_HOME: '/home/u/.genie', ELECTRON_RUN_AS_NODE: '1', GENIE_HOST_BUILD: 'b', GENIE_RESOURCES: '/r', GENIE_LAUNCHER_EXE: '/l', GENIE_LAUNCHER_HOST_BUILD: 'b' })).toEqual({ PATH: '/bin', GENIE_HOME: '/home/u/.genie' });
    });

    it('the launcher is told that everything still runs as it is asked', async () => {
        const asks: unknown[] = [];
        const port = launcherUpdaterPort(async (method, args) => { if (method === 'launcher.apply') asks.push(args); return method === 'launcher.apply' ? { ok: true, value: {} } : ROWS; }, 41, { waitMs: 60, everyMs: 5 });
        await port.check();
        await port.handOver();
        expect(asks).toEqual([[{ track: 'host', afterPid: 41, stillRuns: true }]]);
    });

    it('an update this host gave up is written down with its number, so a launcher started later does not carry it out; asked again, that is taken back first', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'called-off-'));
        try {
            const there = (): unknown => (readdirSync(dir).includes('host-update-called-off.json') ? JSON.parse(readFileSync(join(dir, 'host-update-called-off.json'), 'utf8')) : null);
            let yes = false;
            const seen: unknown[] = [];
            const port = launcherUpdaterPort(async (method) => {
                if (method !== 'launcher.apply') return ROWS;
                seen.push(there());
                return yes ? { ok: true, value: {} } : { ok: false, reason: 'it took too long to answer' };
            }, 41, { waitMs: 60, everyMs: 5, calledOff: calledOffFile(dir, 41) });
            await port.check();
            await expect(port.handOver()).rejects.toThrow('it took too long to answer');
            expect(there()).toEqual({ pid: 41 });
            yes = true;
            await port.handOver();
            expect(seen).toEqual([null, null]);
            expect(there()).toBeNull();
            expect(readdirSync(dir)).toEqual([]);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('with what it gave up before still standing there, it does not ask at all: the yes would be read as called off', async () => {
        const asked: string[] = [];
        const port = launcherUpdaterPort(async (method) => { asked.push(method); return ROWS; }, 41, { waitMs: 60, everyMs: 5, calledOff: (is) => { if (!is) throw new Error('access denied'); } });
        await port.check();
        asked.length = 0;
        await expect(port.handOver()).rejects.toThrow('access denied');
        expect(asked).toEqual([]);
    });

    it('genie-host keeps that in its runtime folder', () => {
        expect(readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8')).toContain('calledOff: calledOffFile(runtime, process.pid)');
    });

    it('genie-host does it on an update’s way out only, while its record still says that it runs', () => {
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        const shutdown = host.slice(host.indexOf('async function shutdown('));
        const at = shutdown.indexOf("if (why === 'an update is installing') await updatesService.beforeExit();");
        expect(at).toBeGreaterThan(0);
        expect(at).toBeGreaterThan(shutdown.indexOf("stopping.step('saves')"));
        expect(at).toBeLessThan(shutdown.indexOf('server.close();'));
        expect(host).toContain("exit: () => shutdown('an update is installing')");
    });
});
