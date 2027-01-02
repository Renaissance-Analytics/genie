// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LineTransport } from '../src/core/line-transport.js';
import * as launcherLinkModule from '../src/core/launcher-link.js';
import { installQuit } from '../src/core/quit.js';
import { tooOldReason } from '../src/core/tynn-too-old.js';
import { updateChip } from '../src/core/update-chip.js';
import * as launcherControl from '../src/main/launcher-control.js';
import { launcherUpdaterPort, type LauncherCall } from '../src/main/launcher-updates.js';
import { UpdatesReplica } from '../src/main/updates-replica.js';
import { UpdatesService, type UpdatesCaller } from '../src/main/updates-host.js';
import { UpdateHost, type UpdateState } from '../src/main/updater.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';
import { TynnTooOldContext, TynnTooOldNotice, type TynnTooOldView } from '../src/renderer/components/TynnTooOldNotice.js';
import { UpdateWindow } from '../src/renderer/components/UpdateWindow.js';

/**
 * WHAT #2274 LEFT OF ISSUE #815 (Tynn #1129), on 2026-12-18 at the owner's machine:
 *  1. Genie's window closed when the host's update began and never came back. It left on purpose at the install's START;
 *     only the launcher's swap opens Genie again, and that launcher had replaced itself, so nothing did. The window now
 *     stays through the drain and leaves once the launcher HAS TAKEN the swap; and it attaches again to a new launcher.
 *  2. The update window read `v<version>` releases only, so a track's own release (`host-v…`, `client-v…`) had "No release
 *     notes", over a Download button the person must never need.
 *  3. A window newer than its host was told "This Genie is too old" when Tynn refused the host (426).
 *  4a. The swap was asked once: a launcher that was handing over to a new one at that moment lost it.
 */
const OLD = '2026.12.18-1';
const NEW = '2026.12.18-2';
const src = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const ticks = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const ROWS = {
    host: [{ track: 'host', current: OLD, state: 'ready', offer: { build: NEW } }, { track: 'client', current: '2026.12.17-1', state: 'ready', offer: { build: NEW } }],
    client: [{ track: 'host', current: OLD, state: 'up-to-date', offer: null }, { track: 'client', current: OLD, state: 'ready', offer: { build: NEW } }],
} as const;
const hostOptions = { installDir: '/opt/genie', ownPid: 10, processes: () => [], kill: () => true, caseInsensitive: false, running: { build: OLD, protocol: 4 }, runningVersion: OLD, agents: { live: () => [{ id: 'a1', name: 'builder' }], stopAll: async () => {} }, stopHosted: async () => {} };

type Answer = Awaited<ReturnType<LauncherCall>>;
function launcher(rows: readonly unknown[], apply: () => Answer | Promise<Answer>) {
    const calls: string[] = [];
    const call: LauncherCall = async (method) => {
        calls.push(method);
        return method === 'launcher.apply' ? apply() : { ok: true, value: { tracks: rows } };
    };
    return { calls, call };
}
function service(call: LauncherCall) {
    let exited = 0;
    const states: UpdateState[] = [];
    const s = new UpdatesService({ host: hostOptions, port: launcherUpdaterPort(call, 10), startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => false, exit: () => { exited += 1; }, defer: (fn: () => void) => { fn(); } } as unknown as ConstructorParameters<typeof UpdatesService>[0]);
    s.onEvent((state) => { states.push(state); });
    return { s, states, exits: () => exited, steps: () => states.map((x) => x.installing?.step).filter(Boolean) };
}
const LAUNCHER = { window: false, launcher: true } as UpdatesCaller;

describe('1. the window stays through the drain, and leaves once the launcher has taken the swap', () => {
    it('`restarting`, which every window leaves on, is said only after the launcher accepted the swap', async () => {
        let accept: (a: Answer) => void = () => {};
        const l = launcher(ROWS.host, () => new Promise<Answer>((r) => { accept = r; }));
        const host = service(l.call);
        const told: unknown[] = [];
        const window = new UpdatesReplica(async () => null, 1);
        window.onInstalling((scope) => { told.push(scope ?? 'none'); });
        host.s.onEvent((state) => { window.rebase(state); });
        await host.s.call('install', [], LAUNCHER);
        await ticks();
        expect(l.calls).toContain('launcher.apply');
        // Nothing is stopped before its yes (Tynn #1146).
        expect(host.steps()).toEqual(['agents']);
        expect(told).toEqual([]);
        expect(host.exits()).toBe(0);
        accept({ ok: true, value: { accepted: true } });
        await ticks();
        expect(host.steps()).toContain('processes');
        expect(host.steps().at(-1)).toBe('restarting');
        expect(told).toHaveLength(1);
        expect(host.exits()).toBe(1);
    });

    it('a swap the launcher does not take: the window is still there, with why', async () => {
        const host = service(launcher(ROWS.host, () => ({ ok: false, reason: 'there is no host update ready' })).call);
        await host.s.call('install', [], LAUNCHER);
        await ticks();
        expect(host.steps()).not.toContain('restarting');
        expect(host.s.dump()).toMatchObject({ phase: 'error', error: 'Genie’s launcher did not take the update: there is no host update ready' });
        expect(host.exits()).toBe(0);
    });

    it('no window is told at the install’s start any more', () => {
        expect(src('src/main/main.ts')).not.toMatch(/tellAtStart/);
        expect('tellAtStart' in UpdatesReplica.prototype).toBe(false);
    });

    it('an install that failed and is tried again tells the window again', () => {
        const told: unknown[] = [];
        const window = new UpdatesReplica(async () => null, 1);
        window.onInstalling(() => { told.push(1); });
        const base = { version: NEW, percent: 100, error: null, checkedAt: 1 };
        window.rebase({ ...base, phase: 'installing', installing: { step: 'restarting', agents: 0, left: 0 } });
        window.rebase({ ...base, phase: 'error', error: 'x' });
        window.rebase({ ...base, phase: 'installing', installing: { step: 'restarting', agents: 0, left: 0 } });
        expect(told).toHaveLength(2);
    });

    it('a client-only update leaves open windows open under the launcher: nothing would open Genie again', () => {
        expect(installQuit({ kind: 'client-only' }, true)).toBe('stay');
        expect(installQuit({ kind: 'full', why: 'a host update' }, true)).toBe('exit-window');
    });

    it('the state keeps saying there is a launcher once "downloaded": no restart screen over the window for the drain', async () => {
        const host = service(launcher(ROWS.host, () => ({ ok: true, value: null })).call);
        await host.s.call('check', [], LAUNCHER);
        await host.s.call('download', [], LAUNCHER);
        expect(host.s.dump()).toMatchObject({ phase: 'downloaded', launcher: { ready: 2 } });
    });

    it('main.ts lets a person close the window while the host drains', () => {
        expect(src('src/main/main.ts')).toMatch(/&& !updateQuitReady && !\(launcherLink\(process\.env\) !== null && quit\.quitting\)\) \{ event\.preventDefault\(\); return; \}/);
    });
});

/** A launcher's endpoint in the test's hands: each dial answers the hello and the attach, and can be closed. */
function endpoint() {
    const links: { close: () => void; attached: boolean; event: (name: string) => void }[] = [];
    const files = (file: string): string | null => (file.endsWith('launcher.json') ? JSON.stringify({ pid: 4242, endpoint: 'e' }) : file.endsWith('launcher.token') ? 'tok' : null);
    const wire = (over: Partial<launcherControl.LauncherWire> = {}): launcherControl.LauncherWire => ({
        runtimeDir: join('home', 'runtime'), track: 'client', readFile: files, alive: () => true, connectTo: async () => {
            let onText: ((t: string) => void) | null = null;
            let onClose: (() => void) | null = null;
            const link = { attached: false, close: () => { onClose?.(); }, event: (name: string) => { onText?.(JSON.stringify({ kind: 'event', name })); } };
            links.push(link);
            const transport: LineTransport = {
                send: (text) => {
                    const f = JSON.parse(text) as { kind: string; id?: number; method?: string };
                    if (f.kind === 'call' && f.method === 'launcher.attach') link.attached = true;
                    const reply = f.kind === 'hello' ? { kind: 'welcome' } : { kind: 'result', id: f.id, ok: true, value: null };
                    queueMicrotask(() => onText?.(JSON.stringify(reply)));
                },
                onMessage: (l) => { onText = l; return () => { onText = null; }; }, onClose: (l) => { onClose = l; return () => { onClose = null; }; }, close: () => {}, trusted: () => {},
            };
            return transport;
        }, ...over,
    });
    return { links, wire };
}

describe('1. the window attaches again when its launcher is replaced', () => {
    type Keep = (wire: launcherControl.LauncherWire, input: { pid: number; onCloseUi: () => void; retryMs?: readonly number[] }) => { close(): void };
    const keepAttached = (launcherControl as unknown as { keepAttached?: Keep }).keepAttached;

    it('a closed link is dialled again, and the new launcher can close the UI', async () => {
        expect(typeof keepAttached).toBe('function');
        const e = endpoint();
        let closedUi = 0;
        const held = keepAttached!(e.wire(), { pid: 7, onCloseUi: () => { closedUi += 1; }, retryMs: [1] });
        await ticks();
        expect(e.links).toHaveLength(1);
        e.links[0]!.close();
        await new Promise((r) => setTimeout(r, 40));
        expect(e.links).toHaveLength(2);
        expect(e.links[1]!.attached).toBe(true);
        e.links[1]!.event('launcher.closeUi');
        expect(closedUi).toBe(1);
        held.close();
        e.links[1]!.close();
        await new Promise((r) => setTimeout(r, 40));
        expect(e.links).toHaveLength(2);
    });

    it('main.ts keeps attached when a launcher started it', () => {
        expect(src('src/main/main.ts')).toMatch(/\bkeepAttached\(launcherWire\(/);
    });
});

describe('4a. a launcher in the middle of its own hand-over', () => {
    const quick = { waitMs: 200, everyMs: 1 };
    it('each way a launcher can be missing for a moment has its code', async () => {
        const e = endpoint();
        const code = async (wire: launcherControl.LauncherWire) => { const a = await launcherControl.callLauncher(wire, 'launcher.updates'); return a.ok ? null : a.code; };
        expect(await code(e.wire({ connectTo: async () => { throw new Error('ENOENT'); } }))).toBe('unreachable');
        const saying = (frame: object | null): Partial<launcherControl.LauncherWire> => ({
            connectTo: async () => {
                let onText: ((t: string) => void) | null = null;
                let onClose: (() => void) | null = null;
                return { send: () => { queueMicrotask(() => (frame ? onText?.(JSON.stringify(frame)) : onClose?.())); }, onMessage: (l) => { onText = l; return () => {}; }, onClose: (l) => { onClose = l; return () => {}; }, close: () => {}, trusted: () => {} } as LineTransport;
            },
        });
        expect(await code(e.wire(saying(null)))).toBe('closed');
        expect(await code(e.wire(saying({ kind: 'refused', reason: 'wrong token' })))).toBe('refused');
        expect(await code(e.wire(saying({ kind: 'refused', reason: 'too old', code: 'version' })))).toBe('version');
    });

    it.each(['no-launcher', 'unreachable', 'closed', 'handing-over', 'refused'])('the swap is asked again after "%s", until the new launcher takes it', async (code) => {
        let n = 0;
        const l = launcher(ROWS.host, () => { n += 1; return n < 4 ? { ok: false, reason: 'not now', code } : { ok: true, value: { accepted: true } }; });
        const port = (launcherUpdaterPort as unknown as (c: LauncherCall, pid: number, wait: object) => ReturnType<typeof launcherUpdaterPort> & { handOver?: () => Promise<void> })(l.call, 10, quick);
        await port.check();
        await (port.handOver ?? port.quitAndInstall)();
        expect(n).toBe(4);
    });

    it('a refusal in the launcher’s own words is final: asked once', async () => {
        let n = 0;
        const l = launcher(ROWS.host, () => { n += 1; return { ok: false, reason: 'nothing is ready' }; });
        const port = (launcherUpdaterPort as unknown as (c: LauncherCall, pid: number, wait: object) => ReturnType<typeof launcherUpdaterPort> & { handOver?: () => Promise<void> })(l.call, 10, quick);
        await port.check();
        await expect((async () => (port.handOver ?? port.quitAndInstall)())()).rejects.toThrow('nothing is ready');
        expect(n).toBe(1);
    });

    it('one that never comes back is given up in words, not waited for without end', async () => {
        const l = launcher(ROWS.host, () => ({ ok: false, reason: 'Genie’s launcher is not running.', code: 'no-launcher' }));
        const port = (launcherUpdaterPort as unknown as (c: LauncherCall, pid: number, wait: object) => ReturnType<typeof launcherUpdaterPort> & { handOver?: () => Promise<void> })(l.call, 10, { waitMs: 30, everyMs: 1 });
        await port.check();
        await expect((async () => (port.handOver ?? port.quitAndInstall)())()).rejects.toThrow('Genie’s launcher is not running.');
        expect(l.calls.filter((c) => c === 'launcher.apply').length).toBeGreaterThan(2);
    });
});

const body = (what: string) => `# Genie\n\n## What's new\n\n- ${what}\n\n## Install\n\nx`;
const RELEASES = [
    { tag_name: `host-v${NEW}`, body: body('the host keeps its agents') },
    { tag_name: `client-v${NEW}`, body: body('a calmer window') },
    { tag_name: `browser-v${NEW}`, body: body('the browser') },
    { tag_name: `launcher-v${NEW}`, body: body('the launcher') },
    { tag_name: `host-v${OLD}`, body: body('the host already here') },
    { tag_name: `client-v${OLD}`, body: body('a window between') },
    { tag_name: 'v2.0.0-beta.68.1', body: body('the bridge') },
];

describe('2. what is in the update, from the track’s own release', () => {
    const offered = async (rows: readonly unknown[]) => {
        const host = new UpdateHost({ ...hostOptions, port: launcherUpdaterPort(launcher(rows, () => ({ ok: true, value: null })).call, 10), releases: async () => RELEASES });
        await host.check();
        await ticks();
        return host.state();
    };
    const groups = (s: UpdateState) => (s.changelog && s.changelog !== 'unavailable' ? s.changelog.groups.map((g) => [(g as { track?: string }).track, g.version, g.notes]) : s.changelog);

    it('a host update shows the host’s notes and its client’s, each from the build running here', async () => {
        const s = await offered(ROWS.host);
        expect(groups(s)).toEqual([
            ['host', NEW, expect.stringContaining('the host keeps its agents')],
            ['client', NEW, expect.stringContaining('a calmer window')],
            // The client here is older than the host: the release between is new to it.
            ['client', OLD, expect.stringContaining('a window between')],
        ]);
        expect(s.changelog).toMatchObject({ partial: false });
    });

    it('a client update shows the client’s alone', async () => {
        expect(groups(await offered(ROWS.client))).toEqual([['client', NEW, expect.stringContaining('a calmer window')]]);
    });

    it('the update window names each part, and its button opens the launcher’s Updates: never a Download', async () => {
        const chip = updateChip((await offered(ROWS.host)) as never)!;
        await mount(<UpdateWindow update={chip} onAction={() => {}} onClose={() => {}} />);
        const text = document.body.textContent ?? '';
        expect(text).toContain(`Genie host ${NEW}`);
        expect(text).toContain(`Genie client ${NEW}`);
        expect(text).toContain('the host keeps its agents');
        expect(text).not.toContain('No release notes');
        expect(document.querySelector('[data-action="launcher-updates"]')?.textContent?.trim()).toBe('Open Updates');
        expect(text).not.toMatch(/Download/);
    });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async (el: ReactElement) => { await act(async () => { root.render(el); }); await act(async () => { await ticks(3); }); };

describe('3. a window newer than its host, and Tynn refusing the host (426)', () => {
    const view = (over: object = {}): TynnTooOldView & { calls: string[] } => {
        const calls: string[] = [];
        const updates = { state: { phase: 'none' as const, version: null, percent: null, error: null }, check: () => { calls.push('check'); }, download: () => { calls.push('download'); }, install: () => { calls.push('install'); }, openLauncher: () => { calls.push('launcher'); } };
        return { tooOld: { minGenie: '2.0.0-beta.69', reason: tooOldReason('2.0.0-beta.69') }, updates, recheck: null, calls, ...over } as never;
    };

    it('says which part is old, both builds, and opens Updates', async () => {
        const v = view({ hostOlder: { host: OLD, client: NEW } });
        await mount(<TynnTooOldContext.Provider value={v}><TynnTooOldNotice tooOld={v.tooOld!} updates={v.updates} /></TynnTooOldContext.Provider>);
        const text = host.textContent ?? '';
        expect(host.querySelector('h3')?.textContent).toBe('Update the Genie host to use Tynn');
        expect(text).toContain(OLD);
        expect(text).toContain(NEW);
        expect(text).not.toContain('This Genie is too old');
        const button = host.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.textContent).toContain('Open Updates');
        await act(async () => { button.click(); });
        expect(v.calls).toEqual(['launcher']);
    });

    it('CONTROL: a window and host of one build keep the notice as it was', async () => {
        const v = view({ hostOlder: null });
        await mount(<TynnTooOldContext.Provider value={v}><TynnTooOldNotice tooOld={v.tooOld!} updates={v.updates} /></TynnTooOldContext.Provider>);
        expect(host.querySelector('h3')?.textContent).toBe('Update Genie to use Tynn');
    });

    it('a host from before beta.68 does not know the state: its page’s refusal, in Tynn’s words, becomes the notice', async () => {
        const said = 'This Genie is older than Tynn. Update Genie to keep using Tynn. Scripts: send a Tynn-Version header.';
        const old = { page: async () => ({ ok: false as const, state: 'error' as const, reason: said }), act: async () => ({ ok: false as const, state: 'error' as const, reason: said }), board: async () => ({ ok: false as const, state: 'error' as const, reason: said }) };
        const v = view({ tooOld: null, hostOlder: { host: OLD, client: NEW } });
        await mount(<TynnTooOldContext.Provider value={v}><TynnTab workspaceId="w1" host={old as never} /></TynnTooOldContext.Provider>);
        expect(host.querySelector('h3')?.textContent).toBe('Update the Genie host to use Tynn');
    });

    it('the client’s own build is read from the folder the launcher started it from; nothing is guessed elsewhere', () => {
        const of = (launcherLinkModule as unknown as { clientBuildOf?: (exe: string) => string | null }).clientBuildOf;
        expect(typeof of).toBe('function');
        expect(of!(`C:\\code\\client\\${NEW}\\genie-client.exe`)).toBe(NEW);
        expect(of!(`/code/client/${NEW}/genie-client`)).toBe(NEW);
        expect(of!('/repo/node_modules/electron/dist/electron')).toBeNull();
        expect(of!(`/code/host/${NEW}/genie-host`)).toBeNull();
    });
});
