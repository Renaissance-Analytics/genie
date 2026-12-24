import { describe, expect, it } from 'vitest';
import { OLD_HOST_REFUSAL } from '../src/core/shared-sites.js';
import { runBrowserLink } from '../src/main/browser-process-link.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { DeviceLinkService, type DeviceLinkEvent, type RelayMemberPorts } from '../src/main/device-link-service.js';
import { GenieBrowser, type BrowserSnapshot, type TabViewEvents, type TabViewPort } from '../src/main/genie-browser-window.js';
import { PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';
import type { SiteOpen } from '../src/main/relay-site.js';

/*
 * WHY A SITE OF ANOTHER MACHINE DID NOT OPEN, IN THE BROWSER (Tynn #1261). The door answers the browser's CONNECT with 502
 * and the reason; the engine drops the reason and says ERR_TUNNEL_CONNECTION_FAILED. So the reason goes beside it, from the
 * door to the browser's process to the tab, and the tab shows it whichever of the two arrives first.
 */

const settle = () => new Promise((r) => setTimeout(r, 0));
const TUNNEL = [-111, 'ERR_TUNNEL_CONNECTION_FAILED'] as const;
/** What the engine says when the browser's door to the other machine is closed: it closes with the last connection. */
const NO_DOOR = [-130, 'ERR_PROXY_CONNECTION_FAILED'] as const;

/** genie-host's part, whole: the door's answer in, what the browser's process hears out. */
function chain(answer: () => SiteOpen) {
    const toBrowser: BrowserEvent[] = [];
    const toWindow: unknown[] = [];
    let ask: (host: string) => Promise<SiteOpen> = async () => { throw new Error('no door'); };
    const browsers = new RemoteBrowsers(async (input) => { ask = input.open; return { port: 47001, close: () => {} }; });
    const transport = { send: () => {}, onMessage: () => () => {}, onClose: () => () => {}, close: () => {}, closedBecause: () => null, openSite: async () => answer() } as unknown as RelayMemberTransport;
    const relay = { signedIn: () => true, keypair: () => PopKeypair.generate(), mint: async () => ({ ok: true, token: 'g', relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: 'K' }), open: async () => ({ ok: true, transport }) } as unknown as RelayMemberPorts;
    const browserService = new BrowserService();
    browserService.onEvent((e) => { toBrowser.push(e); });
    let protocol: ReturnType<typeof deviceLinkProtocol> | null = null;
    const service = new DeviceLinkService({
        tokens: { hosts: async () => [], forget: async () => ({ ok: true }), remember: async () => ({ ok: true }), tokenFor: async () => ({ kind: 'missing' }) } as never,
        socket: (() => { throw new Error('no socket'); }) as never,
        send: (_owner: string, event: DeviceLinkEvent) => { toWindow.push(...protocol!.events(event)); },
        log: () => {},
        relay,
        browsers,
    } as never);
    protocol = deviceLinkProtocol({
        link: service,
        openBrowser: (args) => browserService.call('open', args, 'genie-host'),
        remoteVia: (...args) => { void browserService.call('remoteVia', args, 'genie-host'); },
        remoteLeft: () => {},
        remoteRefused: (...args) => { void browserService.call('remoteRefused', args, 'genie-host'); },
    });
    return {
        toBrowser, toWindow, ask: (host: string) => ask(host),
        open: async () => {
            await browserService.call('register', [], 'browser');
            const opened = await protocol!.call('w1', 'openRelay', ['ws_a']) as { channel: string };
            return protocol!.call('w1', 'openBrowser', [opened.channel, null, ['tracker.gen'], { title: 'studio — Genie', machine: 'studio', notice: 'said at once' }]);
        },
    };
}

describe('the reason goes to the browser beside the connection', () => {
    it('a refusal reaches the browser’s process, keyed by the workstation and the site; no window hears it', async () => {
        const c = chain(() => ({ ok: false, reason: 'studio set wren to view only' }));
        expect(await c.open()).toEqual({ ok: true });
        await c.ask('tracker.gen');
        await settle();
        expect(c.toBrowser.filter((e) => e.kind === 'remoteRefused')).toEqual([{ kind: 'remoteRefused', key: 'relay:ws_a', host: 'tracker.gen', reason: 'studio set wren to view only' }]);
        // It heard only that it connects.
        expect(c.toWindow).toEqual([{ type: 'step', workstationId: 'ws_a', step: 'relay' }]);
    });

    it('a site that opened says nothing', async () => {
        const c = chain(() => ({ ok: true, pipe: () => {}, ca: 'CA' }));
        await c.open();
        await c.ask('tracker.gen');
        await settle();
        expect(c.toBrowser.filter((e) => e.kind === 'remoteVia')).toHaveLength(1);
        expect(c.toBrowser.filter((e) => e.kind === 'remoteRefused')).toEqual([]);
    });

    it('the browser is given that machine’s name and what to say at once', async () => {
        const c = chain(() => ({ ok: false, reason: 'x' }));
        await c.open();
        const open = c.toBrowser.find((e) => e.kind === 'open') as { remote: { machine?: string; notice?: string } };
        expect(open.remote).toMatchObject({ machine: 'studio', notice: 'said at once' });
    });

    it('the service takes only a workstation, a site and text', async () => {
        const s = new BrowserService();
        for (const args of [['ws_a', 'a.gen', 'x'], ['relay:ws_a', 'example.com', 'x'], ['relay:ws_a', 'a.gen', 7]]) await expect(s.call('remoteRefused', args, 'x')).rejects.toThrow();
    });

    it('the browser’s process hands it to its window', async () => {
        const got: unknown[][] = [];
        let say: (e: BrowserEvent) => void = () => {};
        const link = runBrowserLink({
            connect: async () => ({ browserCall: async (m: string) => (m === 'register' ? { facts: { frontDoorPort: 1, caPem: null, hosts: [], workspaceOf: {} }, doorUp: true } : null), onBrowserEvent: (l) => { say = l; return () => {}; }, close: () => {} }),
            sleep: async () => {}, facts: () => {}, door: () => {}, open: () => {}, quit: () => {}, log: () => {},
            remoteRefused: (...args) => { got.push(args); },
        });
        await link.linked;
        say({ kind: 'remoteRefused', key: 'relay:ws_a', host: 'a.gen', reason: 'no' });
        link.stop();
        expect(got).toEqual([['relay:ws_a', 'a.gen', 'no']]);
    });
});

const OTHER = 'relay:ws_studio';
function browser(hosts: string[] = ['tracker.gen', 'docs.gen'], other?: string) {
    const views: Array<{ events: TabViewEvents; loads: string[] }> = [];
    const snapshots: BrowserSnapshot[] = [];
    let n = 0;
    const b = new GenieBrowser({
        enabledHosts: () => hosts, newTabId: () => `t${++n}`, push: (s) => { snapshots.push(s); },
        createView: (_id, events) => { const v = { events, loads: [] as string[] }; views.push(v); return { load: (u: string) => { v.loads.push(u); events.loading(); }, back() {}, forward() {}, reload() {}, setBounds() {}, setVisible() {}, typedText: async () => false, destroy() {} } as TabViewPort; },
    });
    if (other !== undefined) { b.seeMachine({ key: OTHER, name: other, hosts: [], notice: null }); b.choose(OTHER); }
    const fail = (i: number, url = 'https://tracker.gen/') => views[i]!.events.failed(...TUNNEL, url, true);
    return { b, views, fail, error: (i = 0) => snapshots.at(-1)!.tabs[i]?.error ?? null };
}
const WORDS = 'tracker.gen did not open: studio set wren to view only.';

describe('the tab shows the reason, not the engine’s code', () => {
    it('the reason first, then the failure', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.b.refused('tracker.gen', WORDS);
        t.fail(0);
        t.views[0]!.events.loaded();
        expect(t.error()).toBe(WORDS);
    });

    it('in a window onto another machine, a site its list lacks is asked for there, and that machine’s reason is shown', () => {
        const there = browser([], 'studio');
        expect(there.b.open('https://tracker.gen/')).toEqual({ ok: true });
        expect(there.views[0]!.loads).toEqual(['https://tracker.gen/']);
        expect(there.b.navigate('payroll.gen')).toEqual({ ok: true });
        expect(there.views[0]!.loads).toEqual(['https://tracker.gen/', 'https://payroll.gen/']);
        there.b.refused('payroll.gen', 'payroll.gen did not open: no.', OTHER);
        there.fail(0, 'https://payroll.gen/');
        expect(there.error()).toBe('payroll.gen did not open: no.');
        // CONTROL: this machine's own window still opens only what it serves; the other's never opens this machine's loopback.
        expect(browser([]).b.open('tracker.gen')).toMatchObject({ ok: false });
        expect(there.b.navigate('localhost:5173')).toMatchObject({ ok: false });
    });

    it('that window says it shows another machine, where Open in your browser has nothing to open', () => {
        expect(browser([], 'studio').b.snapshot().elsewhere).toBe(true);
        expect(browser([]).b.snapshot().elsewhere, 'CONTROL: this machine’s own').toBeUndefined();
    });

    it('the failure first, then the reason', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.fail(0);
        t.views[0]!.events.loaded();
        t.b.refused('tracker.gen', WORDS);
        expect(t.error()).toBe(WORDS);
    });

    it('only the tab that asked for that site; another tab’s own failure stays its own', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.b.open('docs.gen');
        t.fail(1, 'https://docs.gen/');
        t.b.refused('tracker.gen', WORDS);
        t.fail(0);
        expect(t.error(0)).toBe(WORDS);
        expect(t.error(1)).toContain('ERR_TUNNEL_CONNECTION_FAILED');
    });

    it('the connection to the other machine is gone: said in words, with what to do; a reload that opens clears it', () => {
        const t = browser([], 'studio');
        t.b.open('tracker.gen');
        t.views[0]!.events.failed(...NO_DOOR, 'https://tracker.gen/', true);
        t.views[0]!.events.loaded();
        expect(t.error()).toBe('tracker.gen did not open: studio is not connected. Connect to it again, then open the site again.');
        t.views[0]!.events.loading();
        t.views[0]!.events.navigated('https://tracker.gen/', false, false);
        t.views[0]!.events.loaded();
        expect(t.error()).toBeNull();
    });

    it('CONTROL: while it is connected the machine’s own reason is shown, or the failure as it is', () => {
        const t = browser([], 'studio');
        t.b.open('tracker.gen');
        t.b.refused('tracker.gen', WORDS, OTHER);
        t.fail(0);
        expect(t.error()).toBe(WORDS);
        t.b.open('docs.gen');
        t.views[1]!.events.failed(-324, 'ERR_EMPTY_RESPONSE', 'https://docs.gen/', true);
        expect(t.error(1)).toContain('ERR_EMPTY_RESPONSE');
    });

    it('CONTROL: a site of this machine keeps its own failure', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.views[0]!.events.failed(...NO_DOOR, 'https://tracker.gen/', true);
        expect(t.error()).toContain('ERR_PROXY_CONNECTION_FAILED');
        expect(t.error()).not.toContain('not connected');
    });

    it('an old reason is not given for a later load that failed for another cause', async () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.b.refused('tracker.gen', WORDS);
        t.fail(0);
        await new Promise((r) => setTimeout(r, 5));
        t.views[0]!.events.loading();
        t.views[0]!.events.failed(-105, 'ERR_NAME_NOT_RESOLVED', 'https://tracker.gen/', true);
        expect(t.error()).toContain('ERR_NAME_NOT_RESOLVED');
    });

    it('a site that is on screen is left alone by a refusal', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.views[0]!.events.navigated('https://tracker.gen/', false, false);
        t.views[0]!.events.loaded();
        t.b.refused('tracker.gen', WORDS);
        expect(t.error()).toBeNull();
    });

    it('Open again on a site that failed asks the machine again; on one that is shown it does not', () => {
        const t = browser();
        t.b.open('tracker.gen');
        t.fail(0);
        t.b.showSite('https://tracker.gen/');
        expect(t.views[0]!.loads).toEqual(['https://tracker.gen/', 'https://tracker.gen/']);
        t.views[0]!.events.loaded();
        t.b.showSite('https://tracker.gen/');
        expect(t.views).toHaveLength(1);
        expect(t.views[0]!.loads).toHaveLength(2);
    });
});

describe('a machine still on beta.69', () => {
    it('is recognised by its exact words', () => {
        expect(OLD_HOST_REFUSAL).toBe("only the owner's own control link may browse this workstation's sites");
    });
});
