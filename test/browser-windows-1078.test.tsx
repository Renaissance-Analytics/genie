import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { THIS_COMPUTER, type BrowserMachine } from '../src/core/browser-machines.js';
import { besideWindows, type Rect } from '../src/core/browser-placement.js';
import { isNewWindowKey } from '../src/core/genie-browser.js';
import type { Activation } from '../src/core/window-activation.js';
import { runBrowserLink } from '../src/main/browser-process-link.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { DeviceLinkService, type DeviceLinkEvent, type DeviceSocket } from '../src/main/device-link-service.js';
import { GenieBrowserSet } from '../src/main/genie-browser-set.js';
import type { BrowserSnapshot, TabViewEvents } from '../src/main/genie-browser-window.js';
import { PopKeypair } from '../src/main/relay-member.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';

/*
 * SEVERAL WINDOWS OF THE GENIE BROWSER, EACH ON ITS OWN MACHINE (Tynn #1078, second half; the owner, 2026-12-23: "a
 * Workstation selector in it's header for letting me brose sites on connected workstations"). A person's window is never
 * switched to another machine by itself, an agent's site never comes to the front, and a login to another machine lasts
 * as long as something here still shows that machine.
 */

const STUDIO: BrowserMachine = { key: 'relay:ws_studio', name: 'studio', hosts: ['tracker.gen', 'payroll.gen'], notice: null };
const ATTIC: BrowserMachine = { key: 'direct:00112233aabbccdd', name: 'attic', hosts: ['tracker.gen'], notice: null };

interface FakeView { readonly id: string; readonly window: string; readonly machine: string; readonly loads: string[]; readonly events: TabViewEvents; destroyed: boolean }

function browser(connected: readonly BrowserMachine[] = [STUDIO, ATTIC]) {
    const views: FakeView[] = [];
    const made: Array<{ key: string; activation: Activation; beside?: string; anchor?: Rect }> = [];
    const raised: Array<{ key: string; activation: Activation }> = [];
    const pushed = new Map<string, BrowserSnapshot>();
    const ended: string[] = [];
    const set: GenieBrowserSet = new GenieBrowserSet({
        enabledHosts: () => ['tracker.gen', 'docs.gen'],
        endSession: (machine) => { ended.push(machine); },
        makeWindow: (key, how) => {
            made.push({ key, ...how });
            return {
                createView: (id, events, _url, machine) => {
                    const v: FakeView = { id, window: key, machine, loads: [], events, destroyed: false };
                    views.push(v);
                    return { load: (u) => { v.loads.push(u); events.loading(); }, back() {}, forward() {}, reload() {}, setBounds() {}, setVisible() {}, destroy() { v.destroyed = true; } };
                },
                openExternal: () => {},
                push: (snapshot) => { pushed.set(key, snapshot); },
                bringUp: (activation) => { raised.push({ key, activation }); },
                close: () => { set.closed(key); },
            };
        },
    });
    set.machines(connected);
    const key = (n: number): string => made[n]!.key;
    const at = (n: number) => set.browser(key(n))!;
    const now = (n: number) => { const s = at(n).snapshot(); return { machine: s.machine, active: s.active, tabs: s.tabs.map((t) => `${t.machine} ${t.url}`) }; };
    return { set, views, made, raised, pushed, ended, key, at, now };
}

describe('two windows, two machines', () => {
    it('a new window opens on the welcome page, on the machine of the window it was asked in, beside it', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.at(0).choose(STUDIO.key);
        t.set.newWindow({ from: t.key(0) });
        expect(t.made).toHaveLength(2);
        expect(t.made[1]).toMatchObject({ activation: 'user-gesture', beside: t.key(0) });
        expect(t.now(1)).toEqual({ machine: STUDIO.key, active: null, tabs: [] });
        expect(t.at(1).snapshot().sites).toEqual(['tracker.gen', 'payroll.gen']);
        expect(t.now(0)).toMatchObject({ tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
    });

    it('asked for in Genie: on this computer, or on the machine that Genie window shows, over that window', () => {
        const t = browser();
        const anchor = { x: 1, y: 2, width: 3, height: 4 };
        t.set.open(null, 'user-gesture', undefined, anchor, true);
        t.set.open(null, 'user-gesture', ATTIC, anchor, true);
        expect(t.made.map((m) => m.anchor)).toEqual([anchor, anchor]);
        expect([t.now(0).machine, t.now(1).machine]).toEqual([THIS_COMPUTER, ATTIC.key]);
        expect(t.raised).toEqual([]);
    });

    it('each has its own tabs, its own machine and its own screen size', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.at(1).choose(STUDIO.key);
        t.at(1).navigate('payroll');
        t.at(1).setPreset(t.at(1).snapshot().presets[1]!.id);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1)).toEqual({ machine: STUDIO.key, active: 'tab-2', tabs: [`${STUDIO.key} https://payroll.gen/`] });
        expect(t.at(0).snapshot().presetId).toBe('fit');
        expect(t.at(1).snapshot().presetId).not.toBe('fit');
        // Every tab of the browser has an id of its own: an agent's page names one.
        expect(new Set(t.views.map((v) => v.id)).size).toBe(t.views.length);
    });

    it('closing one closes its own tabs and no other’s', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.at(1).open('tracker.gen');
        t.set.closed(t.key(1));
        expect(t.views.map((v) => v.destroyed)).toEqual([false, true]);
        expect(t.set.browser(t.key(1))).toBeNull();
        expect(t.now(0).tabs).toHaveLength(1);
    });

    it('the machine list, a notice, and why a site did not open are said in every window that shows that machine', () => {
        const t = browser();
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        t.set.newWindow({ from: t.key(0) });
        t.at(1).navigate('tracker.gen');
        t.set.newWindow({ from: t.key(0) });
        t.at(2).choose(THIS_COMPUTER);
        t.at(2).navigate('tracker.gen');
        for (const v of t.views) v.events.failed(-111, 'ERR_TUNNEL_CONNECTION_FAILED', 'https://tracker.gen/', true);
        t.set.siteRefused(STUDIO.key, 'tracker.gen', 'studio said no');
        expect([0, 1, 2].map((n) => t.at(n).snapshot().tabs[0]!.error)).toEqual(['studio said no', 'studio said no', expect.stringContaining('ERR_TUNNEL')]);
        t.set.machines([ATTIC]);
        expect([0, 1].map((n) => t.at(n).snapshot().notice)).toEqual([expect.stringContaining('studio is not connected'), expect.stringContaining('studio is not connected')]);
        expect(t.at(2).snapshot().notice).toBeNull();
        t.set.setNotice('the front door is down', true);
        expect(t.at(2).snapshot()).toMatchObject({ notice: 'the front door is down', noticeRestart: true });
    });
});

describe('a person’s click', () => {
    it('no window shows that machine: a new window opens on it, and the open one stays as it is', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        expect(t.set.open('payroll.gen', 'user-gesture', STUDIO)).toEqual({ ok: true });
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1)).toMatchObject({ machine: STUDIO.key, tabs: [`${STUDIO.key} https://payroll.gen/`] });
    });

    it('goes to the last used window that shows that machine', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.set.newWindow({ from: t.key(0) });
        t.at(2).choose(STUDIO.key);
        t.set.focused(t.key(0));
        t.set.focused(t.key(1));
        t.set.focused(t.key(2));
        t.set.open('tracker.gen', 'user-gesture');
        expect(t.made).toHaveLength(3);
        expect(t.raised).toEqual([{ key: t.key(1), activation: 'user-gesture' }]);
        expect([t.now(0).tabs.length, t.now(1).tabs.length, t.now(2).tabs.length]).toEqual([1, 1, 0]);
        expect(t.now(2).machine).toBe(STUDIO.key);
    });

    it('a site already open, in whichever window: its tab is shown there, and nothing is loaded again', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.at(0).open('tracker.gen');
        t.set.newWindow({ from: t.key(0) });
        t.set.focused(t.key(1));
        t.set.open('docs.gen', 'user-gesture');
        expect(t.raised).toEqual([{ key: t.key(0), activation: 'user-gesture' }]);
        expect(t.now(0).active).toBe('tab-1');
        expect(t.views).toHaveLength(2);
        expect(t.views[0]!.loads).toEqual(['https://docs.gen/']);
    });

    it('the same address on another machine is another site: that window is not the one, and its tab is not touched', () => {
        const t = browser();
        t.set.open('tracker.gen', 'user-gesture');
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        expect([0, 1, 2].map((n) => t.now(n).tabs)).toEqual([[`${THIS_COMPUTER} https://tracker.gen/`], [`${STUDIO.key} https://tracker.gen/`], [`${ATTIC.key} https://tracker.gen/`]]);
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        expect(t.made).toHaveLength(3);
        expect(t.raised).toEqual([{ key: t.key(1), activation: 'user-gesture' }]);
    });

    it('the Browser itself, with no site: the last used window as it is, never a second one; with a machine, the one that shows it', () => {
        const t = browser();
        t.set.open(null, 'user-gesture');
        t.at(0).choose(STUDIO.key);
        t.set.open(null, 'user-gesture');
        expect(t.made).toHaveLength(1);
        expect(t.now(0).machine).toBe(STUDIO.key);
        t.set.open(null, 'user-gesture', ATTIC);
        expect([t.now(0).machine, t.now(1).machine]).toEqual([STUDIO.key, ATTIC.key]);
        t.set.open(null, 'user-gesture', STUDIO);
        expect(t.made).toHaveLength(2);
        expect(t.raised.at(-1)).toEqual({ key: t.key(0), activation: 'user-gesture' });
    });

    it('a panel’s own window is not one of the browser’s: no site is opened in it', () => {
        const t = browser();
        t.set.openSingle('p1', 'https://docs.gen/');
        t.set.open('docs.gen', 'user-gesture');
        expect(t.made.map((m) => m.key.startsWith('single:'))).toEqual([true, false]);
        expect(t.now(0).tabs).toHaveLength(1);
    });
});

describe('an agent’s site', () => {
    it('opens behind in a window that shows this computer; no window comes to the front', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.focused(t.key(1));
        t.set.open('tracker.gen', 'background');
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`, `${THIS_COMPUTER} https://tracker.gen/`] });
        expect(t.now(1).tabs).toHaveLength(1);
        expect(t.raised.filter((r) => r.activation === 'user-gesture')).toEqual([]);
    });

    it('no window shows this computer: behind in the last used one, whose picker and page stay; never a new window', () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        t.set.focused(t.key(0));
        t.set.open('docs.gen', 'background');
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: STUDIO.key, active: 'tab-1', tabs: [`${STUDIO.key} https://payroll.gen/`, `${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1).tabs).toHaveLength(1);
    });

    it('that window is on the welcome page of another machine: it stays there', () => {
        const t = browser();
        t.set.open(null, 'user-gesture', STUDIO);
        t.set.open('docs.gen', 'background');
        expect(t.now(0)).toEqual({ machine: STUDIO.key, active: null, tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
    });

    it('CONTROL: with no window at all, one opens on it, without the keyboard', () => {
        const t = browser();
        t.set.open('docs.gen', 'background');
        expect(t.made).toMatchObject([{ activation: 'background' }]);
        expect(t.now(0)).toMatchObject({ machine: THIS_COMPUTER, active: 'tab-1' });
    });
});

describe('a login to another machine', () => {
    const two = () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.newWindow({ from: t.key(0) });
        t.at(1).navigate('tracker.gen');
        return t;
    };

    it('ends with the last window of that machine, not with the first', () => {
        const t = two();
        t.set.closed(t.key(0));
        expect(t.ended).toEqual([]);
        t.set.closed(t.key(1));
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('ends with its last tab, once no window shows that machine', () => {
        const t = two();
        t.set.closed(t.key(1));
        t.at(0).choose(THIS_COMPUTER);
        expect(t.ended).toEqual([]);
        t.at(0).close(t.at(0).snapshot().tabs[0]!.id);
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('a window still on that machine with its last tab closed keeps it, until another machine is chosen', () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.at(0).close('tab-1');
        expect(t.ended).toEqual([]);
        t.at(0).choose(ATTIC.key);
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('a drop that reconnects keeps it, and the page as it is', () => {
        const t = two();
        t.set.machines([ATTIC]);
        t.set.machines([STUDIO, ATTIC]);
        expect(t.ended).toEqual([]);
        expect(t.views.map((v) => v.loads.length)).toEqual([1, 1]);
    });

    it('disconnected, forgotten or removed there: it ends at once, and its pages are loaded again without it; no other machine’s', async () => {
        const t = two();
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        t.set.machineLeft(STUDIO.key);
        expect(t.ended).toEqual([STUDIO.key]);
        await Promise.resolve();
        await Promise.resolve();
        expect(t.views.map((v) => v.loads.length)).toEqual([2, 2, 1]);
    });

    it('this computer’s logins are the workspaces’ own: nothing here ends them', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.machineLeft(THIS_COMPUTER);
        t.set.closed(t.key(0));
        expect(t.ended).toEqual([]);
    });
});

/** genie-host's part: which end of a connection is the person's, and which is only a drop. */
function host() {
    const toBrowser: BrowserEvent[] = [];
    const service = new BrowserService({ remoteDoor: (key) => link.doorTo(key) });
    service.onEvent((e) => { toBrowser.push(e); });
    let protocol: ReturnType<typeof deviceLinkProtocol> | null = null;
    const sockets: Array<{ hear: (m: object) => void; drop: () => void }> = [];
    const members: Array<{ hear: (m: object) => void; drop: () => void }> = [];
    let grant: { ok: true; token: string; relayEndpoint: string; hostPublicKey: string } | { ok: false; reason: string; refusedByTynn?: true } = { ok: true, token: 'g', relayEndpoint: 'wss://relay.example.test', hostPublicKey: 'K' };
    let port = 47000;
    const link: DeviceLinkService = new DeviceLinkService({
        tokens: { tokenFor: async () => ({ kind: 'value', value: 't' }), remember: async () => ({ ok: true }), forget: async () => ({ ok: true }), hosts: async () => [] } as never,
        socket: () => {
            const s: DeviceSocket = { readyState: 1, onopen: null, onmessage: null, onclose: null, onerror: null, send: () => {}, close: () => {} };
            sockets.push({ hear: (m) => s.onmessage?.({ data: JSON.stringify(m) }), drop: () => s.onclose?.({ code: 1006 }) });
            setTimeout(() => s.onopen?.({}), 0);
            return s;
        },
        log: () => {},
        send: (_owner: string, event: DeviceLinkEvent) => { protocol!.events(event); },
        browsers: new RemoteBrowsers(async () => ({ port: ++port, close: () => {} })),
        onMachines: () => { service.machines(link.machines()); },
        relay: {
            signedIn: () => true, keypair: () => PopKeypair.generate(), mint: async () => grant,
            open: async () => {
                const messages = new Set<(t: string) => void>(), closes = new Set<() => void>();
                const end = () => { for (const l of [...closes]) l(); };
                members.push({ hear: (m) => { for (const l of messages) l(JSON.stringify(m)); }, drop: end });
                return { ok: true, transport: { send: () => {}, onMessage: (l: (t: string) => void) => { messages.add(l); return () => {}; }, onClose: (l: () => void) => { closes.add(l); return () => {}; }, close: end, closedBecause: () => null, openSite: async () => ({ ok: false, reason: 'no' }) } };
            },
        },
    } as never);
    protocol = deviceLinkProtocol({
        link, openBrowser: async (args) => service.call('open', args, 'genie-host'), remoteVia: () => {}, remoteRefused: () => {},
        remoteLeft: (key) => { void service.call('remoteLeft', [key], 'genie-host'); },
    });
    const call = (owner: string, method: string, ...args: unknown[]) => protocol!.call(owner, method, args);
    const welcome = { kind: 'welcome', connectionId: 'c', host: 'studio', isOwner: true, capabilities: ['direct-sites@1'] };
    const byAddress = async (owner: string, url: string) => {
        const { channel } = await call(owner, 'open', url) as { channel: string };
        const s = sockets.at(-1)!;
        await call(owner, 'send', channel, JSON.stringify({ kind: 'hello', auth: { kind: 'pin', code: '1' } }));
        return { ...s, channel, welcome: () => s.hear(welcome) };
    };
    const byTynn = async (owner: string, id: string) => {
        const { channel } = await call(owner, 'openRelay', id) as { channel: string };
        const m = members.at(-1)!;
        return { ...m, channel, welcome: () => m.hear(welcome) };
    };
    const left = () => toBrowser.filter((e) => e.kind === 'remoteLeft').length;
    return { service, link, toBrowser, call, byAddress, byTynn, left, refuse: (g: typeof grant) => { grant = g; }, key: () => link.machines()[0]!.key };
}
const URL_A = 'ws://studio.example.test:7421/genie';
const URL_B = 'ws://attic.example.test:7421/genie';

describe('when a machine is left, as genie-host says it', () => {
    it('the person disconnects from it, by its address or through Tynn: said once, by its key', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        await h.call('w1', 'close', a.channel);
        expect(h.left()).toBe(0);
        await h.call('w1', 'leave', URL_A);
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key });
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        await h.call('w1', 'close', b.channel);
        await h.call('w1', 'leave', 'relay:ws_studio');
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key: STUDIO.key });
        expect(h.left()).toBe(2);
    });

    it('a connection that drops, or a window that closes, is not leaving', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        a.drop();
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        b.drop();
        const c = await h.byAddress('w1', URL_A);
        c.welcome();
        h.link.dropOwner('w1');
        expect(h.left()).toBe(0);
    });

    it('another window is still connected to it: disconnecting this one leaves nothing', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const [a, b] = [await h.byAddress('w1', URL_A), await h.byAddress('w2', URL_A)];
        a.welcome();
        b.welcome();
        await h.call('w1', 'close', a.channel);
        await h.call('w1', 'leave', URL_A);
        expect(h.left()).toBe(0);
        await h.call('w2', 'close', b.channel);
        await h.call('w2', 'leave', URL_A);
        expect(h.left()).toBe(1);
    });

    it('the person forgets it: said, connected or not', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        await h.link.call('this genie', 'forget', [URL_A]);
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key });
        await h.link.call('this genie', 'forget', [URL_B]);
        expect(h.left()).toBe(2);
    });

    it('this device was removed there: while connected, or found out at the next connection; a wrong PIN is not that', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        a.hear({ kind: 'refused', reason: 'this device is not paired with studio any more' });
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key });
        const b = await h.byAddress('w1', URL_A);
        b.hear({ kind: 'refused', reason: 'this device is not paired with studio' });
        expect(h.left()).toBe(2);
        const c = await h.byAddress('w1', URL_A);
        c.hear({ kind: 'refused', reason: 'that PIN is not right' });
        expect(h.left()).toBe(2);
    });

    it('Tynn gives no way in any more: said; Tynn not reached is not that', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        h.refuse({ ok: false, reason: 'Tynn could not be reached' });
        await h.call('w1', 'openRelay', 'ws_studio');
        expect(h.left()).toBe(0);
        h.refuse({ ok: false, reason: 'Tynn did not give this machine a way in', refusedByTynn: true });
        await h.call('w1', 'openRelay', 'ws_studio');
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key: STUDIO.key });
    });

    it('the browser’s process hands it on, and a new window asked for in Genie', async () => {
        const got: unknown[] = [];
        let hear: (e: BrowserEvent) => void = () => {};
        const link = runBrowserLink({
            connect: async () => ({ browserCall: async () => ({ facts: { frontDoorPort: 1, caPem: null, hosts: [], workspaceOf: {} }, doorUp: true }), onBrowserEvent: (l) => { hear = l; return () => {}; }, close: () => {} }),
            sleep: async () => {}, facts: () => {}, door: () => {}, quit: () => {}, log: () => {},
            open: (...args) => { got.push(args); }, remoteLeft: (key) => { got.push(key); },
        });
        await link.linked;
        hear({ kind: 'remoteLeft', key: STUDIO.key });
        hear({ kind: 'open', url: null, activation: 'user-gesture', newWindow: true });
        link.stop();
        expect(got).toEqual([STUDIO.key, [null, 'user-gesture', undefined, undefined, true]]);
    });

    it('Genie’s ask for a new window reaches the browser, from this computer’s windows and from one on another machine', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        await h.service.call('open', [null, 'user-gesture', null, null, true], 'w1');
        expect(h.toBrowser.at(-1)).toMatchObject({ kind: 'open', newWindow: true });
        await h.service.call('open', [null, 'user-gesture'], 'w1');
        expect(h.toBrowser.at(-1)).not.toHaveProperty('newWindow');
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        await h.call('w1', 'openBrowser', b.channel, null, ['tracker.gen'], { machine: 'studio', newWindow: true });
        expect(h.toBrowser.at(-1)).toMatchObject({ kind: 'open', newWindow: true, remote: { key: STUDIO.key } });
    });
});

describe('where a new window stands', () => {
    const screen = { x: 0, y: 0, width: 1920, height: 1040 };
    it('a little down and to the right of every browser window it would cover, inside the screen', () => {
        const first = { x: 100, y: 80, width: 1200, height: 820 };
        const second = besideWindows(first, [first], screen);
        expect(second).toEqual({ ...first, x: 132, y: 112 });
        expect(besideWindows(first, [first, second], screen)).toEqual({ ...first, x: 164, y: 144 });
        // CONTROL: nothing there, nothing moved.
        expect(besideWindows(first, [], screen)).toEqual(first);
    });

    it('no room down there: from the top left of the screen, still over none', () => {
        const low = { x: 700, y: 210, width: 1200, height: 820 };
        const next = besideWindows(low, [low], screen);
        expect(next).toEqual({ ...low, x: 0, y: 0 });
        expect(besideWindows(low, [low, next], screen)).toEqual({ ...low, x: 32, y: 32 });
    });

    it('a window as large as the screen has no other place', () => {
        const all = { ...screen };
        expect(besideWindows(all, [all], screen)).toEqual(all);
    });
});

describe('the button and the key', () => {
    const none = () => {};
    const html = () => renderToStaticMarkup(
        <GenieBrowserChrome snapshot={browserSnapshot()} refusal={null} onNavigate={none} onOpen={none} onActivate={none} onClose={none} onNewTab={none} onNewWindow={none} onBack={none} onForward={none} onReload={none} onPreset={none} onMachine={none} onSitesMenu={async () => null} />,
    );
    const browserSnapshot = (): BrowserSnapshot => { const t = browser(); t.set.open('docs.gen', 'user-gesture'); return t.at(0).snapshot(); };

    it('New window is a button in the browser’s header, in words', () => {
        const page = html();
        const title = page.slice(page.indexOf('data-browser-titlebar'), page.indexOf('data-browser-tabs'));
        expect(title).toMatch(/<button[^>]*data-browser-new-window=""/);
        expect(title).toContain('New window');
    });

    it('Ctrl+N, Cmd+N on a Mac; not with another key held, not on its release', () => {
        const key = (over: object) => ({ type: 'keyDown', key: 'n', control: false, meta: false, shift: false, alt: false, isAutoRepeat: false, ...over });
        expect(isNewWindowKey(key({ control: true }), 'linux')).toBe(true);
        expect(isNewWindowKey(key({ control: true, key: 'N' }), 'win32')).toBe(true);
        expect(isNewWindowKey(key({ meta: true }), 'darwin')).toBe(true);
        for (const [over, platform] of [[{ control: true }, 'darwin'], [{ meta: true }, 'linux'], [{ control: true, shift: true }, 'linux'], [{ control: true, alt: true }, 'win32'], [{ control: true, type: 'keyUp' }, 'linux'], [{ control: true, isAutoRepeat: true }, 'linux'], [{ control: true, key: 'm' }, 'linux'], [{}, 'linux']] as const) {
            expect(isNewWindowKey(key(over), platform), JSON.stringify([over, platform])).toBe(false);
        }
    });
});

describe('the wiring (source)', () => {
    const src = (file: string) => readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    const win = src('src/main/genie-browser-electron.ts');

    it('the last used window is the one that last had the keyboard; the key is heard in the header and in every page', () => {
        expect(win).toMatch(/window\.on\('focus', \(\) => set\.focused\(key\)\)/);
        expect(win.match(/hearNewWindowKey\((?:window\.webContents, key|wc, windowKey)\)/g)).toEqual(['hearNewWindowKey(wc, windowKey)', 'hearNewWindowKey(window.webContents, key)']);
        expect(win).toMatch(/'browser-window:new-window', \(event\) => brain\(event\) && openAnother\(keyOf\(event\)\)/);
    });

    it('a session that ends loses its cookies, its storage, its cache and its open connections', () => {
        const end = /const endSession = [\s\S]*?\n {4}\};/.exec(win)?.[0] ?? '';
        for (const what of ['clearStorageData()', 'clearCache()', 'clearAuthCache()', 'closeAllConnections()']) expect(end).toContain(what);
        expect(end).toMatch(/remoteSessions\.get\(key\)/);
    });

    it('Genie: Disconnect says the machine is left; New browser window is in the command window', () => {
        const app = src('src/renderer/App.tsx');
        expect(app).toMatch(/disconnect: \(\) => \{ const left = last\.current\?\.url \?\? bound;[^\n]*client\?\.close\(\);[^\n]*link\?\.leave\?\.\(left\)/);
        expect(app).toMatch(/\{ id: 'new-browser-window', label: 'New browser window', run: \(\) => \{ void resolvedBridge\.browserWindow\?\.open\(undefined, undefined, true\); \} \}/);
        expect(src('src/main/main.ts')).toMatch(/openLocalBrowser\(at, 'user-gesture', anchor, newWindow === true\)/);
    });
});
