import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { updateChip } from '../src/core/update-chip.js';
import { launcherUpdaterPort, type LauncherCall } from '../src/main/launcher-updates.js';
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

function rig(opts: { take?: () => Promise<void>; processes?: () => Promise<readonly RunningProcess[]> } = {}) {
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
        live: () => LIVE,
        waitForSafe: async () => { order.push('the agents are waited for'); return { interrupted: [], forced: false, timedOut: false }; },
        release: () => { order.push('the agents go on'); },
        stopAll: async () => { order.push('agents stopped'); },
    };
    const h = new UpdateHost({
        port, agents, installDir: '/opt/genie', ownPid: 1, caseInsensitive: false, clock: () => 1,
        processes: opts.processes ?? (async () => []), kill: () => true,
        stopHosted: async () => { order.push('sites stopped'); },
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
        expect(result.report).toBe('Not installed: Genie’s launcher did not take the update: it is not running. Nothing was stopped.');
        expect(r.h.state()).toMatchObject({ phase: 'error' });
        expect(r.quits).toHaveLength(0);
        expect(updateChip(r.h.state())).toMatchObject({ action: 'update-check', error: 'Genie’s launcher did not take the update: it is not running. Nothing was stopped: your agents and sites still run. Retry looks for the update again.' });
        // Said of that install only.
        await r.h.check();
        expect(r.h.state()).not.toHaveProperty('nothingStopped');
    });

    it('Update pressed again works, and stops each thing once', async () => {
        const r = rig({ take: async () => { throw new Error('no'); } });
        await r.ready();
        await r.h.install()!;
        r.order.length = 0;
        r.takes(async () => {});
        await r.h.install()!;
        expect(r.order).toEqual(['the agents are waited for', 'the launcher is asked', 'agents stopped', 'sites stopped']);
        expect(r.h.state()).toMatchObject({ phase: 'installing', installing: { step: 'restarting' } });
    });
});

describe('an update the launcher took', () => {
    it('is asked for only once every agent is at a safe point, and before anything is stopped', async () => {
        const r = rig();
        await r.ready();
        await r.h.install()!;
        expect(r.order).toEqual(['the agents are waited for', 'the launcher is asked', 'agents stopped', 'sites stopped']);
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

function leaving(launcher: { up: boolean; comesUp?: boolean }, windows = false) {
    const asked: string[] = [];
    let starts = 0;
    const call: LauncherCall = async (method, args) => {
        if (!launcher.up) return GONE;
        asked.push(method === 'launcher.apply' ? `launcher.apply ${JSON.stringify(args)}` : method);
        return method === 'launcher.check' || method === 'launcher.updates' ? ROWS : { ok: true, value: {} };
    };
    const logs: string[] = [];
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 41, processes: async () => [], kill: () => true, caseInsensitive: false, clock: () => 1, channel: 'stable' },
        port: launcherUpdaterPort(call, 41, { waitMs: 60, everyMs: 5, start: () => { starts += 1; if (launcher.comesUp !== false) launcher.up = true; return true; } }),
        startHelper: () => {}, defaultLaunch: { file: '/opt/genie/genie', args: [] }, windowConnected: () => windows,
        exit: () => {}, log: (line) => { logs.push(line); },
    });
    return { service, asked, logs, starts: () => starts, ready: async () => { if (windows) await service.call('window', [7], { window: true, connection: 'w' }); await service.updates.check(); await service.updates.download(); asked.length = 0; } };
}

describe('right before the host ends', () => {
    const APPLY = 'launcher.apply [{"track":"host","afterPid":41}]';

    it('the launcher that took the update is asked again, which starts nothing', async () => {
        const r = leaving({ up: true });
        await r.ready();
        await r.service.beforeExit();
        expect(r.asked).toEqual([APPLY]);
        expect(r.starts()).toBe(0);
    });

    it('one that is gone is started, and asked for the swap: one host runs in the end', async () => {
        const launcher = { up: true };
        const r = leaving(launcher);
        await r.ready();
        launcher.up = false;
        await r.service.beforeExit();
        expect(r.starts()).toBe(1);
        expect(r.asked).toEqual([APPLY]);
    });

    it('and Genie is opened again when it was open, which the launcher that is gone would have done', async () => {
        const launcher = { up: true };
        const r = leaving(launcher, true);
        await r.ready();
        launcher.up = false;
        await r.service.beforeExit();
        expect(r.asked).toEqual([APPLY, 'launcher.openWindow']);
    });

    it('one that cannot be started holds the host only so long, and it is written down', async () => {
        const launcher = { up: true, comesUp: false };
        const r = leaving(launcher);
        await r.ready();
        launcher.up = false;
        await r.service.beforeExit();
        expect(r.starts()).toBe(1);
        expect(r.logs.join('\n')).toContain('no launcher has the update');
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
