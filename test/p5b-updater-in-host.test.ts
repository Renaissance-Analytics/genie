import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import type { UpdateChannel } from '../src/core/update-channel.js';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowLaunchFlags } from '../src/core/launch-flags.js';
import { entryFor } from '../src/core/entry-mode.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { ClientTransport } from '../src/core/remote-protocol.js';
import { spawnGenieWindow, spawnUpdaterProcess, windowExitOf } from '../src/main/engine-launch.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost } from '../src/main/session-host.js';
import type { UpdaterPort } from '../src/main/updater.js';
import { connectUpdaterLink, runUpdaterHelper } from '../src/main/updater-helper.js';
import { recordShutdown, type ShutdownRecordPorts } from '../src/main/shutdown-record.js';
import { clearUpdateFailed, hostDrainAgents, relaunchSpec, updaterHelperEnv, UpdatesService, writeUpdateFailed, type HelperLaunch, type UpdaterConfig } from '../src/main/updates-host.js';
import type { UpdateFailedRecord, UpdateFailedSource } from '../src/core/update-failed.js';
import { updateFailedFile } from '../src/main/update-failed-file.js';
import type { RunningProcess } from '../src/main/upgrade.js';

/**
 * P5b: THE UPDATER IN GENIE-HOST. The host owns the updater's state, its schedule and the install; a small Electron helper
 * (Genie's own executable in its `--updater` mode, started detached by the host, with its own user data and its own token
 * hello) does the library's four calls. The window holds a replica. Here the helper is the REAL helper's rules
 * (updater-helper.ts) over the real engine protocol, with a FAKE library behind it and a fake machine for its processes.
 */

const TOKEN = 'updates-token';
const INSTALL = '/opt/genie';
const HOST = 100;
const WINDOW = process.pid;
const RENDERER = 4243;
const HELPER = 900;
const HELPER_GPU = 901;
const BROWSER = 600;
const ORPHAN = 501;
const tick = async (n = 40) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 1)); };
/** The helper advances a simulated clock. Wait for its outcome, not hundreds of real Windows timer ticks (#673). */
async function until(label: string, ready: () => boolean): Promise<void> {
    const deadline = performance.now() + 1_000;
    while (!ready()) {
        if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}
// Fake quitAndInstall returns without a helper-done event. Give queued follow-ups a short bounded settle
// before success-path absence/count assertions; a single timer avoids the measured Windows tick-count cost.
const settleSuccessfulInstall = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

const exe = `${INSTALL}/genie`;
const PROCS: RunningProcess[] = [
    { pid: HOST, executable: exe, parentPid: 1 },
    { pid: WINDOW, executable: exe, parentPid: 1 },
    { pid: RENDERER, executable: exe, parentPid: WINDOW },
    { pid: HELPER, executable: exe, parentPid: 1 },
    { pid: HELPER_GPU, executable: exe, parentPid: HELPER },
    { pid: BROWSER, executable: exe, parentPid: 1 },
    { pid: ORPHAN, executable: `${INSTALL}/resources/OpenConsole.exe`, parentPid: null },
    { pid: 777, executable: '/usr/bin/bash', parentPid: 1 },
];

function rig(options: { killFails?: readonly number[]; channel?: UpdateChannel; failed?: UpdateFailedSource; dropHelperOnDrain?: boolean } = {}) {
    /** Whether a helper the host starts comes up and links; and how to make the linked one go away. */
    const helpers = { comeUp: true, drop: [] as Array<() => void> };
    const order: string[] = [];
    const logs: string[] = [];
    const configured: UpdaterConfig[] = [];
    const calls: string[] = [];
    /** What the helper recorded for the next window, and the host's own record when the helper was gone. */
    const failures: string[] = [];
    const relaunched: HelperLaunch[] = [];
    const machine = { alive: new Set(PROCS.map((p) => p.pid)), t: 0, onSleep: () => {}, quitAt: null as number | null };
    const listed = async () => PROCS.filter((p) => machine.alive.has(p.pid));
    const lib: UpdaterPort = {
        configure: (c) => { configured.push({ ...c }); },
        check: async () => { calls.push('check'); return { version: '2.0.1' }; },
        download: async (progress) => { calls.push('download'); progress(40); progress(100); },
        quitAndInstall: () => { calls.push('quitAndInstall'); order.push('quitAndInstall'); machine.quitAt = machine.t; },
    };
    const launches: HelperLaunch[] = [];
    let server: SessionEngineServer | null = null;
    const startFakeHelper = (): void => {
        const [h, raw] = memoryPair();
        server!.accept(h, { local: true });
        helpers.drop.push(() => raw.close());
        runUpdaterHelper({
            link: () => connectUpdaterLink(raw, TOKEN),
            port: lib,
            pid: HELPER,
            processes: listed,
            alive: (pid) => machine.alive.has(pid),
            sleep: async (ms) => { machine.t += ms; machine.onSleep(); await Promise.resolve(); },
            now: () => machine.t,
            quit: () => { order.push('helper quit'); },
            recordFailure: (reason) => { order.push('helper records failure'); failures.push(reason); },
            relaunch: () => { order.push('helper relaunches Genie'); },
            log: (line) => { logs.push(line); },
            caseInsensitive: false,
            // The helper's idle exit never fires in a test: its link stays for the next request.
            schedule: () => () => {},
        });
    };
    const service = new UpdatesService({
        host: {
            installDir: INSTALL,
            ownPid: HOST,
            processes: listed,
            kill: (pid) => {
                if (options.killFails?.includes(pid)) return false;
                order.push(`kill ${pid}`);
                machine.alive.delete(pid);
                return true;
            },
            caseInsensitive: false,
            clock: () => 5,
            channel: options.channel ?? 'stable',
            agents: { live: () => [{ id: 'a1', name: 'Ada' }], stopAll: async () => {
                order.push('drain agents');
                // The helper vanishes after the install was made ready, and none comes back.
                if (options.dropHelperOnDrain) { helpers.comeUp = false; for (const drop of helpers.drop) drop(); await tick(); }
            } },
            stopHosted: async () => { order.push('stop hosted'); },
        },
        startHelper: (launch) => { launches.push(launch); if (helpers.comeUp) startFakeHelper(); },
        defaultLaunch: { file: exe, args: ['--updater'] },
        windowConnected: () => server?.windowConnected() ?? false,
        exit: () => { order.push('host exit'); machine.alive.delete(HOST); },
        defer: (fn) => { fn(); },
        helperPatienceMs: 50,
        installWaitMs: 30_000,
        log: (line) => { logs.push(line); },
        ...(options.failed ? { failed: options.failed } : {}),
        handOverFailed: (reason, launch) => { order.push('host records failure'); failures.push(reason); relaunched.push(launch); order.push('host relaunches Genie'); },
    });
    const home = mkdtempSync(join(tmpdir(), 'p5b-updates-'));
    server = new SessionEngineServer({ token: TOKEN, build: 't', updates: service });
    server.attach(new SessionHost({ userData: home, driverFor: () => null, processTree: noProcessTree, ...server.hostOptions() }));
    const theServer = server;
    const window = async (local = true) => {
        const [h, raw] = memoryPair();
        theServer.accept(h, { local });
        const frames: string[] = [];
        const t: ClientTransport = { send: (m) => raw.send(m), onMessage: (l) => raw.onMessage((m) => { frames.push(m); l(m); }), onClose: (l) => raw.onClose(l), close: () => raw.close() };
        const client = new SessionEngineClient({});
        expect(await client.connect(t, TOKEN)).toMatchObject({ ok: true });
        return { client, replica: client.updates(), frames, close: () => t.close() };
    };
    return { service, server: theServer, window, order, logs, configured, calls, machine, launches, helpers, failures, relaunched };
}

describe('the contract, over the protocol, with the helper doing the library calls', () => {
    it('a window’s check starts the helper on demand; the library answers; the window’s replica equals the host’s state', async () => {
        const r = rig();
        const w = await r.window();
        const answered = await w.replica.check();
        await tick();
        expect(r.launches).toEqual([{ file: exe, args: ['--updater'] }]);
        expect(r.calls).toEqual(['check']);
        expect(r.service.dump()).toMatchObject({ phase: 'available', version: '2.0.1' });
        expect(answered).toEqual(r.service.dump());
        expect(w.replica.state()).toEqual(r.service.dump());
    });

    it('THE LOG NAMES THE LAUNCH THE HELPER GETS (Tynn #1031): a window started with a debugger port publishes it; the helper is started without it, and "updater: starting" says exactly that launch', async () => {
        // Diagnosing a leftover helper, the lifecycle log read "updater: starting … --updater --remote-debugging-port=9334
        // --inspect=9335" while the process itself had neither switch: the line printed the published launch, not the one used.
        const r = rig();
        const w = await r.window();
        await w.replica.publishLaunch({ file: exe, args: ['/app', '--updater', '--no-sandbox', '--remote-debugging-port=9334', '--inspect=9335'] });
        await w.replica.check();
        await tick();
        expect(r.launches).toEqual([{ file: exe, args: ['/app', '--updater', '--no-sandbox'] }]);
        expect(r.logs.filter((l) => l.startsWith('updater: starting'))).toEqual([`updater: starting ${exe} /app --updater --no-sandbox`]);
    });

    it('download: the progress and the end reach the window; still ONE helper, and the replica equals the host', async () => {
        const r = rig();
        const w = await r.window();
        await w.replica.check();
        const seen: number[] = [];
        w.replica.onChange((s) => { if (s.percent !== null) seen.push(s.percent); });
        expect(await w.replica.download()).toBe(true);
        await tick();
        expect(r.calls).toEqual(['check', 'download']);
        expect(r.launches).toHaveLength(1);
        expect(r.service.dump()).toMatchObject({ phase: 'downloaded', version: '2.0.1', percent: 100 });
        expect(seen).toContain(40);
        expect(w.replica.state()).toEqual(r.service.dump());
    });

    it('the helper’s link is not a window: it is never counted, never sent the dump, and may call nothing but the updater', async () => {
        const r = rig();
        await r.service.call('check', [], { window: true });
        await tick();
        expect(r.calls).toEqual(['check']);
        expect(r.server.clients).toBe(0);
        expect(r.server.windowConnected()).toBe(false);
        expect(r.server.localWindowConnected()).toBe(false);
    });

    it('updater state travels only on LOCAL links: a non-local link gets no dump and cannot drive it', async () => {
        const r = rig();
        const local = await r.window(true);
        const other = await r.window(false);
        expect(local.frames.some((f) => f.includes('"updates.dump"'))).toBe(true);
        expect(other.frames.some((f) => f.includes('"updates.'))).toBe(false);
        await expect(other.replica.check()).rejects.toThrow(/local/i);
        await local.replica.check();
        await tick();
        expect(other.frames.some((f) => f.includes('"updates.'))).toBe(false);
        expect(r.calls).toEqual(['check']);
    });
});

describe('with no window open', () => {
    // Downloads follow the channel's own `autoDownload` (updaterConfigFor), window or no window. Both channels are manual
    // today: the schedule only checks, and downloading stays a person's click — as before P5b. The automatic branch is
    // driven in p5b-auto-download.test.ts, with a channel whose setting says so.
    it.each([
        ['stable', false], ['stable', true], ['dev', false], ['dev', true],
    ] as const)('channel %s, window open: %s — the schedule checks, and nothing downloads without a person', async (channel, withWindow) => {
        const r = rig({ channel });
        if (withWindow) await r.window();
        const fire: Array<() => void> = [];
        r.service.startAutoCheck((fn) => { fire.push(fn); return () => {}; }, { initialMs: 1, intervalMs: 1 });
        fire[0]!();
        await tick();
        expect(r.server.windowConnected()).toBe(withWindow);
        expect(r.calls).toEqual(['check']);
        expect(r.service.dump()).toMatchObject({ phase: 'available', version: '2.0.1' });
        // CONTROL: the person's click does download.
        expect(await r.service.call('download', [], { window: true })).toBe(true);
        expect(r.calls).toEqual(['check', 'download']);
    });

    it('install with no window is refused, in words, and nothing is stopped', async () => {
        const r = rig();
        await r.service.call('check', [], { window: true });
        await r.service.call('download', [], { window: true });
        await expect(r.service.call('install', [], { window: false })).rejects.toThrow(/window/);
        await tick();
        expect(r.order).toEqual([]);
        expect(r.calls).not.toContain('quitAndInstall');
        expect(r.service.dump().phase).toBe('downloaded');
    });
});

describe('the install order', () => {
    it('drain, then the hosted stop, then the teardown scan, then the helper’s install, then the host exits; the helper waits for every Genie process', async () => {
        const r = rig();
        const w = await r.window();
        await w.replica.check();
        await w.replica.download();
        // The window and its renderer end 2 s into the helper's wait.
        r.machine.onSleep = () => { if (r.machine.t >= 2_000) { r.machine.alive.delete(WINDOW); r.machine.alive.delete(RENDERER); } };
        const result = await w.replica.install();
        await until('the helper to install after the simulated processes end', () => r.calls.includes('quitAndInstall'));
        await settleSuccessfulInstall();
        // The teardown leaves the host's, the window's and the helper's trees; the browser and the orphan are ended.
        expect(r.order).toEqual(['drain agents', 'stop hosted', `kill ${BROWSER}`, `kill ${ORPHAN}`, 'host exit', 'quitAndInstall']);
        expect(result?.report).toMatch(/Ada/);
        expect(r.machine.quitAt).toBeGreaterThanOrEqual(2_000);
        expect(r.calls.filter((c) => c === 'quitAndInstall')).toHaveLength(1);
    });

    it('the window process still alive past the bound: fails in words, and the installer is NEVER run onto a mapped Genie', async () => {
        const r = rig();
        const w = await r.window();
        await w.replica.check();
        await w.replica.download();
        await w.replica.install();
        await until('the helper to record the live window and quit', () => r.order.includes('helper quit'));
        expect(r.order).toContain('host exit');
        expect(r.calls).not.toContain('quitAndInstall');
        expect(r.logs.join('\n')).toMatch(new RegExp(`not installed[\\s\\S]*${WINDOW}|${WINDOW}[\\s\\S]*not installed`, 'i'));
        // A person who clicked Install is never left with no Genie: why is recorded for the next window, then Genie starts again.
        expect(r.order.slice(-3)).toEqual(['helper records failure', 'helper relaunches Genie', 'helper quit']);
        expect(r.failures).toHaveLength(1);
        // Only why: the notice's title says that it was not installed (Tynn #1363).
        expect(r.failures[0]).toMatch(new RegExp(`^Genie was still running[\\s\\S]*${WINDOW}`));
    });

    it('CONTROL: an install that goes through records no failure and starts nothing again (the installer relaunches)', async () => {
        const r = rig();
        const w = await r.window();
        await w.replica.check();
        await w.replica.download();
        r.machine.onSleep = () => { r.machine.alive.delete(WINDOW); r.machine.alive.delete(RENDERER); };
        await w.replica.install();
        await until('the successful helper install', () => r.calls.includes('quitAndInstall'));
        await settleSuccessfulInstall();
        expect(r.calls).toContain('quitAndInstall');
        expect(r.failures).toEqual([]);
        expect(r.order.filter((o) => /relaunch|failure/.test(o))).toEqual([]);
    });

    it('the helper went after the drain: the host records why and starts Genie again, from the window’s launch without the updater mode', async () => {
        const r = rig({ dropHelperOnDrain: true });
        const w = await r.window();
        await w.replica.publishLaunch({ file: exe, args: ['/app', '--updater', '--no-sandbox'] });
        await w.replica.check();
        await w.replica.download();
        await w.replica.install();
        await until('the host to finish its failed handover and exit', () => r.order.includes('host exit'));
        expect(r.calls).not.toContain('quitAndInstall');
        const at = (step: string) => r.order.indexOf(step);
        expect(at('host records failure')).toBeGreaterThan(at('drain agents'));
        expect(at('host relaunches Genie')).toBeGreaterThan(at('host records failure'));
        expect(at('host exit')).toBeGreaterThan(at('host relaunches Genie'));
        expect(r.failures[0]).toMatch(/updater/i);
        expect(r.relaunched).toEqual([{ file: exe, args: ['/app', '--updater', '--no-sandbox'] }]);
    });

    it('a browser process the teardown could not end holds the install too: named, and not installed', async () => {
        const r = rig({ killFails: [BROWSER] });
        const w = await r.window();
        await w.replica.check();
        await w.replica.download();
        r.machine.onSleep = () => { r.machine.alive.delete(WINDOW); r.machine.alive.delete(RENDERER); };
        await w.replica.install();
        await until('the helper to record the live browser and quit', () => r.order.includes('helper quit'));
        expect(r.calls).not.toContain('quitAndInstall');
        expect(r.logs.join('\n')).toMatch(new RegExp(`${BROWSER}`));
    });

    it('no helper can be reached: a check says so in words', async () => {
        const r = rig();
        r.helpers.comeUp = false;
        await expect(r.service.call('check', [], { window: true })).resolves.toMatchObject({ phase: 'error', error: expect.stringMatching(/updater/i) });
        expect(r.launches).toHaveLength(1);
    });

    it('the helper went and none comes back: the install says so BEFORE anything is stopped, and the window is not told to quit', async () => {
        const r = rig();
        const w = await r.window();
        let told = 0;
        w.replica.onInstalling(() => { told += 1; });
        await w.replica.check();
        await w.replica.download();
        for (const drop of r.helpers.drop) drop();
        r.helpers.comeUp = false;
        await tick();
        await w.replica.install();
        await tick();
        // The dropped helper left (its link closed outside an install); nothing was drained, stopped or killed.
        expect(r.order).toEqual(['helper quit']);
        expect(r.service.dump()).toMatchObject({ phase: 'error', error: expect.stringMatching(/updater/i) });
        expect(told).toBe(0);
    });

    it('the host’s drain records who comes back, ON DISK, before it ends a session', async () => {
        const writes: string[] = [];
        const who: Pick<ShutdownRecordPorts, 'probe'> & { agents: () => readonly { id: string; name: string }[] } = {
            agents: () => [{ id: 'a1', name: 'Ada' }, { id: 'a2', name: 'Bo' }, { id: 'a3', name: 'Cy' }],
            probe: (id) => (id === 'a1' ? { running: true, turnState: 'idle', inTurn: false } : id === 'a2' ? { running: true, turnState: 'working', inTurn: true } : null),
        };
        const drain = hostDrainAgents({
            ...who,
            record: () => recordShutdown({
                ...who,
                markRunningAtQuit: async (ids) => { writes.push(`running ${ids.join(',')}`); },
                markInterruptedAtQuit: async (ids) => { writes.push(`interrupted ${ids.join(',')}`); },
            }),
            stopAll: async () => { writes.push('stop all'); },
        });
        expect(drain.live()).toEqual([{ id: 'a1', name: 'Ada' }, { id: 'a2', name: 'Bo' }]);
        await drain.stopAll();
        expect(writes).toEqual(['running a1,a2', 'interrupted a2', 'stop all']);
    });

    it('the window is told once its install is answered, so it records nothing over the host’s record and quits', async () => {
        const r = rig();
        const w = await r.window();
        let told = 0;
        w.replica.onInstalling(() => { told += 1; });
        await w.replica.check();
        // Refused (nothing downloaded): not told.
        expect(w.replica.install()).toBeNull();
        await w.replica.download();
        r.machine.onSleep = () => { r.machine.alive.delete(WINDOW); r.machine.alive.delete(RENDERER); };
        await w.replica.install();
        await tick();
        expect(told).toBe(1);
        const main = strip('src/main/main.ts');
        // How it quits follows the install's scope (P6-1, Tynn #1036; test/p6-1-install-quit-keeps-host.test.ts): a full one shuts down.
        expect(main).toMatch(/onInstalling\(\(scope\) => \{[\s\S]{0,100}const how = installQuit\(scope, launcherLink\(process\.env\) !== null\);[\s\S]{0,400}quit\.markRecorded\(\)[\s\S]{0,200}quit\.choose\(how\)[\s\S]{0,300}app\.quit\(\)/);
    });
});

describe('settings stay hot-swappable', () => {
    it('a channel change reaches the RUNNING helper’s configure, with no restart', async () => {
        const r = rig();
        const w = await r.window();
        await w.replica.check();
        expect(r.configured.at(-1)).toEqual({ allowPrerelease: false, autoDownload: false });
        r.service.setChannel('dev');
        await tick();
        expect(r.configured.at(-1)).toEqual({ allowPrerelease: true, autoDownload: false });
        w.replica.setChannel('stable');
        await tick();
        expect(r.configured.at(-1)).toEqual({ allowPrerelease: false, autoDownload: false });
        expect(r.launches).toHaveLength(1);
    });

    it('a helper started after a change is configured with the channel of now', async () => {
        const r = rig();
        r.service.setChannel('dev');
        await r.service.call('check', [], { window: true });
        await tick();
        expect(r.configured[0]).toEqual({ allowPrerelease: true, autoDownload: false });
    });
});

describe('the helper process', () => {
    it('--updater is the updater, taken lazily by the entry', () => {
        expect(entryFor(['Genie.exe', '--updater'])).toBe('updater');
        expect(entryFor(['electron', '.', '--updater'])).toBe('updater');
        expect(entryFor(['Genie.exe'])).toBe('main');
        expect(strip('src/main/entry.ts')).toMatch(/=== 'updater'[\s\S]*?import\('\.\/updater-process\.js'\)/);
    });

    it('(B) its own user data under the runtime folder, set before ready, and its own single-instance lock', () => {
        const src = strip('src/main/updater-process.ts');
        expect(src).toMatch(/app\.setPath\('userData', join\(runtimeDir\(home\), '\.updater'\)\)/);
        expect(src.indexOf("app.setPath('userData'")).toBeLessThan(src.indexOf('whenReady'));
        expect(src).toMatch(/requestSingleInstanceLock\(\)/);
        expect(src).toMatch(/linkToRunningHost\(/);
        expect(src).not.toMatch(/linkToHost\(/);
        expect(src).toMatch(/realElectronUpdaterPort\(\)/);
        expect(src).toMatch(/runUpdaterHelper\(/);
    });

    it('(A) started DETACHED, as an Electron (not as Node), with the AppImage’s environment', () => {
        const spawned: Array<{ file: string; args: readonly string[]; options: { detached?: boolean; env?: NodeJS.ProcessEnv } }> = [];
        let unref = 0;
        const fakeSpawn = ((file: string, args: readonly string[], options: { detached?: boolean; env?: NodeJS.ProcessEnv }) => {
            spawned.push({ file, args, options });
            return { pid: HELPER, on: () => {}, unref: () => { unref += 1; } };
        }) as never;
        const env = { PATH: '/usr/bin', APPIMAGE: '/home/w/Genie.AppImage', APPDIR: '/tmp/.mount_Genie', ELECTRON_RUN_AS_NODE: '1' };
        const pid = spawnUpdaterProcess({ file: exe, args: ['--updater'] }, { logsDir: mkdtempSync(join(tmpdir(), 'p5b-logs-')), env }, fakeSpawn);
        expect(pid).toBe(HELPER);
        expect(spawned).toHaveLength(1);
        expect(spawned[0]!.args).toEqual(['--updater']);
        expect(spawned[0]!.options.detached).toBe(true);
        expect(spawned[0]!.options.env?.APPIMAGE).toBe('/home/w/Genie.AppImage');
        expect(spawned[0]!.options.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
        expect(unref).toBe(1);
    });

    it('the window says how to start the helper: its executable, a dev run’s app path, and the switches it needs to start at all', () => {
        // Measured on CI (run 42079934150): the app runs with --no-sandbox there; a helper started without it never linked,
        // and the window's automatic and forced checks never settled.
        const main = strip('src/main/main.ts');
        expect(main).toMatch(/publishLaunch\(\{ file: process\.execPath, args: \[\.\.\.\(app\.isPackaged \? \[\] : \[app\.getAppPath\(\)\]\), '--updater', \.\.\.windowLaunchFlags\(process\.argv\)\] \}\)/);
        // The switches themselves (core/launch-flags.ts): the sandbox, the display and the password store are still among them.
        expect(windowLaunchFlags(['/genie', '--no-sandbox', '--ozone-platform=wayland', '--password-store=basic', '--other'])).toEqual(['--no-sandbox', '--ozone-platform=wayland', '--password-store=basic']);
    });

    it('APPIMAGE: the variable and the AppImage’s environment reach the helper from the host’s', () => {
        const env = updaterHelperEnv({ PATH: '/usr/bin', APPIMAGE: '/home/w/Genie.AppImage', APPDIR: '/tmp/.mount_Genie', ARGV0: 'Genie.AppImage', OWD: '/home/w', ELECTRON_RUN_AS_NODE: '1' }, '/home/w/.genie');
        expect(env).toMatchObject({ APPIMAGE: '/home/w/Genie.AppImage', APPDIR: '/tmp/.mount_Genie', ARGV0: 'Genie.AppImage', OWD: '/home/w', GENIE_HOME: '/home/w/.genie', PATH: '/usr/bin' });
        expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
        // The host has it from the window that started it, and starts the helper with it.
        // P6: the host script and executable are the runtime copy's (host-runtime.ts); the env is still the window's own.
        expect(strip('src/main/main.ts')).toMatch(/hostScript: hostRuntime\?\.hostScript \?\? join\(here, 'host\.js'\),\s+execPath: hostRuntime\?\.execPath \?\? process\.execPath,[\s\S]{0,600}env: \{ \.\.\.process\.env,/);
        const host = strip('src/main/genie-host.ts');
        expect(host).toMatch(/spawnUpdaterProcess\([\s\S]{0,200}updaterHelperEnv\(process\.env, home\)/);
        expect(host).toMatch(/new UpdatesService\(/);
        expect(host).toMatch(/updates: updatesService/);
    });
});

/** Comments stripped BY LINE, so prose cannot satisfy a guard. */
function strip(file: string): string {
    return readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
}

/** A source file's imports: static (import/export … from, side-effect imports) and dynamic (`import('…')`). */
function importsOf(file: string): { readonly static: string[]; readonly dynamic: string[] } {
    const text = strip(file);
    const stat = [...text.matchAll(/(?:^|\n)\s*(?:import\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?|export\s+(?!type\s)(?:\*|\{)[^'";]*?\sfrom\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    const dyn = [...text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]!);
    return { static: stat, dynamic: dyn };
}

/** Normalize package subpaths exactly as the import graph does. */
function packageOf(spec: string): string {
    return spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
}

/** Every file and bare package reachable from `entry` (dynamic imports followed only when asked). */
function graph(entry: string, followDynamic: boolean): { files: Set<string>; packages: Set<string> } {
    const files = new Set<string>();
    const packages = new Set<string>();
    const visit = (file: string): void => {
        const at = resolve(file);
        if (files.has(at)) return;
        files.add(at);
        const found = importsOf(at);
        for (const spec of [...found.static, ...(followDynamic ? found.dynamic : [])]) {
            if (spec.startsWith('.')) {
                const base = resolve(dirname(at), spec).replace(/\.js$/, '');
                const hit = ['.ts', '.tsx'].map((x) => base + x).find((p) => existsSync(p));
                if (hit) visit(hit);
            } else {
                packages.add(packageOf(spec));
            }
        }
    };
    visit(entry);
    return { files, packages };
}

/*
 * electron-updater is imported by the helper mode. main's WHOLE graph and genie-host's WHOLE graph never import it: the
 * window's lazy `import()` of it went with its no-host path (P6-4, Tynn #1036).
 */
describe('electron-updater: the helper mode imports it; main and genie-host never, static or dynamic', () => {
    const port = resolve('src/main/electron-updater-port.ts');

    it('the helper mode’s import graph reaches it (the control)', () => {
        const helper = graph('src/main/updater-process.ts', false);
        expect(helper.packages.has('electron-updater')).toBe(true);
        expect(helper.files.has(port)).toBe(true);
    });

    it('genie-host’s graph never reaches it, static or dynamic', () => {
        const host = graph('src/main/genie-host.ts', true);
        expect(host.packages.has('electron-updater')).toBe(false);
        expect(host.files.has(port)).toBe(false);
    });

    it('main’s graph never reaches it, static or dynamic', () => {
        const main = graph('src/main/main.ts', true);
        expect(main.packages.has('electron-updater')).toBe(false);
        expect(main.files.has(port)).toBe(false);
    });

    it('only the real port and published provider name the package, including subpaths', () => {
        const helper = graph('src/main/updater-process.ts', false);
        const naming = [...helper.files].filter((f) => importsOf(f).static.some((spec) => packageOf(spec) === 'electron-updater'));
        expect(naming.sort()).toEqual([port, resolve('src/main/published-github-provider.ts')].sort());
    });
});

describe('a failed install, told to every window until it is cleared', () => {
    const kept = (home: string): UpdateFailedSource => updateFailedFile(home, '2.0.0', () => {});
    const record = (home: string): UpdateFailedRecord => ({ at: 42, reason: 'Genie was still running from its install after 30 s — pid 4242 (Genie).', log: join(home, 'logs', 'genie-updater.log') });

    it('the record round-trips under <home>/runtime/update-failed.json, and clears', () => {
        const home = mkdtempSync(join(tmpdir(), 'p5b-failed-'));
        expect(kept(home).read()).toBeNull();
        writeUpdateFailed(home, record(home));
        expect(existsSync(join(home, 'runtime', 'update-failed.json'))).toBe(true);
        expect(kept(home).read()).toEqual(record(home));
        clearUpdateFailed(home);
        expect(kept(home).read()).toBeNull();
    });

    // Restated for Tynn #1361: it was cleared as soon as the first window had been told, so closing that window lost it.
    it('every local window is told, with the log’s path, and so is the next start, until one of them clears it', async () => {
        const home = mkdtempSync(join(tmpdir(), 'p5b-failed-'));
        writeUpdateFailed(home, record(home));
        const toldTo = async (host: ReturnType<typeof rig>) => {
            const { replica } = await host.window();
            const told: UpdateFailedRecord[] = [];
            // Subscribed after the link, as main is: the notice waits for it.
            replica.onFailedInstall((n) => { if (n) told.push(n); });
            return { replica, told };
        };
        const r = rig({ failed: kept(home) });
        expect((await toldTo(r)).told).toEqual([record(home)]);
        const second = await toldTo(r);
        expect(second.told).toEqual([record(home)]);
        expect(kept(home).read()).toEqual(record(home));
        expect((await toldTo(rig({ failed: kept(home) }))).told).toEqual([record(home)]);
        await second.replica.clearFailed(record(home).at);
        expect(kept(home).read()).toBeNull();
        expect((await toldTo(rig({ failed: kept(home) }))).told).toEqual([]);
    });

    it('a non-local link is never told', async () => {
        const home = mkdtempSync(join(tmpdir(), 'p5b-failed-'));
        writeUpdateFailed(home, record(home));
        const r = rig({ failed: kept(home) });
        const other = await r.window(false);
        const told: UpdateFailedRecord[] = [];
        other.replica.onFailedInstall((n) => { if (n) told.push(n); });
        expect(told).toEqual([]);
        expect(kept(home).read()).toEqual(record(home));
    });

    it('relaunch: the installed executable (or the AppImage), the window’s own switches, never the updater mode', () => {
        expect(relaunchSpec({ file: exe, args: ['/app', '--updater', '--no-sandbox'] }, {})).toEqual({ file: exe, args: ['/app', '--no-sandbox'] });
        expect(relaunchSpec({ file: '/tmp/.mount_Genie/genie', args: ['--updater'] }, { APPIMAGE: '/home/w/Genie.AppImage' })).toEqual({ file: '/home/w/Genie.AppImage', args: [] });
    });

    it('Genie is started again DETACHED, as an Electron', () => {
        const spawned: Array<{ file: string; args: readonly string[]; options: { detached?: boolean; env?: NodeJS.ProcessEnv } }> = [];
        const fakeSpawn = ((file: string, args: readonly string[], options: { detached?: boolean; env?: NodeJS.ProcessEnv }) => {
            spawned.push({ file, args, options });
            return { pid: 5150, on: () => {}, unref: () => {} };
        }) as never;
        expect(spawnGenieWindow({ file: exe, args: ['/app'] }, { ELECTRON_RUN_AS_NODE: '1', PATH: '/usr/bin' }, fakeSpawn)).toBe(5150);
        expect(spawned[0]).toMatchObject({ file: exe, args: ['/app'], options: { detached: true } });
        expect(spawned[0]!.options.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    });

    it('a window it started: its exit code and signal are kept by pid, for a lost record (Tynn issue #711)', () => {
        const exits = new Map<number, (code: number | null, signal: string | null) => void>();
        let pid = 6100;
        const fakeSpawn = (() => {
            const mine = ++pid;
            return { pid: mine, on: (event: string, fn: (code: number | null, signal: string | null) => void) => { if (event === 'exit') exits.set(mine, fn); }, unref: () => {} };
        }) as never;
        const a = spawnGenieWindow({ file: exe, args: ['/app'] }, {}, fakeSpawn)!;
        const b = spawnGenieWindow({ file: exe, args: ['/app'] }, {}, fakeSpawn)!;
        expect(windowExitOf(a)).toBeNull();
        exits.get(a)!(null, 'SIGKILL');
        exits.get(b)!(3221225477, null);
        expect(windowExitOf(a)).toEqual({ code: null, signal: 'SIGKILL' });
        expect(windowExitOf(b)).toEqual({ code: 3221225477, signal: null });
        // CONTROL: a pid it never started has no exit here.
        expect(windowExitOf(4242)).toBeNull();
    });

    it('wired: the helper records and relaunches; the host keeps it and relaunches; the window says it on the Deck', () => {
        const helper = strip('src/main/updater-process.ts');
        expect(helper).toMatch(/recordFailure: \(reason, to\) => \{ writeUpdateFailed\(home,/);
        expect(helper).toMatch(/relaunch: \(\) => \{ spawnGenieWindow\(relaunchSpec\(\{ file: process\.execPath, args: process\.argv\.slice\(1\) \}, process\.env\), process\.env\)/);
        const host = strip('src/main/genie-host.ts');
        expect(host).toMatch(/failed: latestFailed\(\[updateFailedFile\(home, runningVersion, say\), \.\.\.\(updatesFromLauncher \? \[withWhatCameBack\(launcherFailedFile\(home, build, say\), \(\) => backWords\(restoreStates\.now\(\)\), [^\n]{1,80}\), launcherClientFailedFile\(home, say\)\] : \[\]\)\]\),/);
        expect(host).toMatch(/handOverFailed: \(reason, launch\) => \{[\s\S]{0,300}writeUpdateFailed\(home,[\s\S]{0,300}spawnGenieWindow\(relaunchSpec\(launch, process\.env\)/);
        const main = strip('src/main/main.ts');
        expect(main).toMatch(/onFailedInstall\(\(notice\) => \{[\s\S]{0,700}mainErrors\.updateFailed\(isIn \? null : notice\)/);
    });
});
