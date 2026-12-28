import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { machineLabel, THIS_COMPUTER, type BrowserMachine } from '../src/core/browser-machines.js';
import { runBrowserLink } from '../src/main/browser-process-link.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { DeviceLinkService, type DeviceLinkEvent } from '../src/main/device-link-service.js';
import { GenieBrowser, type BrowserSnapshot, type TabViewEvents } from '../src/main/genie-browser-window.js';
import { PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';

/*
 * THE GENIE BROWSER'S WORKSTATION PICKER (Tynn #1078; the owner, 2026-12-23: "a Workstation selector in it's header for
 * letting me brose sites on connected workstations"). One window; each tab stays on the machine it was opened on. tracker.gen
 * here and tracker.gen there are two sites: two tabs, two sessions, and never one opened in place of the other.
 */

const STUDIO: BrowserMachine = { key: 'relay:ws_studio', name: 'studio', hosts: ['tracker.gen', 'payroll.gen'], notice: null };
const ATTIC: BrowserMachine = { key: 'relay:ws_attic', name: 'attic', hosts: [], notice: 'This link only looks: its sites do not open.' };
const settle = () => new Promise((r) => setTimeout(r, 0));

function browser(machines: readonly BrowserMachine[] = [STUDIO]) {
    const views: Array<{ events: TabViewEvents; loads: string[]; machine: string; visible: boolean }> = [];
    let n = 0;
    const b = new GenieBrowser({
        enabledHosts: () => ['tracker.gen', 'docs.gen'], newTabId: () => `t${++n}`, push: () => {}, openExternal: () => {},
        createView: (_id, events, _url, machine) => {
            const v = { events, loads: [] as string[], machine, visible: false };
            views.push(v);
            return { load: (u: string) => { v.loads.push(u); events.loading(); }, back() {}, forward() {}, reload() {}, setBounds() {}, setVisible(on: boolean) { v.visible = on; }, typedText: async () => false, destroy() {} };
        },
    });
    b.setMachines(machines);
    const tabs = () => b.snapshot().tabs.map((t) => [t.machine, t.url]);
    return { b, views, tabs, s: () => b.snapshot() };
}

describe('the list', () => {
    it('connected to none: this computer, chosen', () => {
        const { s } = browser([]);
        expect(s().machines).toEqual([{ key: THIS_COMPUTER, name: 'This computer', connected: true }]);
        expect(s().machine).toBe(THIS_COMPUTER);
    });

    it('this computer first, then every workstation connected now, by its name', () => {
        expect(browser([STUDIO, ATTIC]).s().machines).toEqual([
            { key: THIS_COMPUTER, name: 'This computer', connected: true }, { key: STUDIO.key, name: 'studio', connected: true }, { key: ATTIC.key, name: 'attic', connected: true },
        ]);
    });

    it('two workstations of one name can be told apart', () => {
        const names = browser([STUDIO, { ...ATTIC, name: 'studio' }]).s().machines!.map((m) => m.name);
        expect(new Set(names).size).toBe(3);
    });

    it('one that disconnects goes; with a tab of it open it stays, as not connected, until that tab closes', () => {
        const { b, s, views } = browser([STUDIO, ATTIC]);
        b.showSite('tracker.gen', 'user-gesture', STUDIO.key);
        b.choose(THIS_COMPUTER);
        b.setMachines([]);
        expect(s().machines!.slice(1)).toEqual([{ key: STUDIO.key, name: 'studio', connected: false }]);
        b.setMachines([STUDIO]);
        expect(s().machines![1]).toMatchObject({ connected: true });
        b.setMachines([]);
        b.close('t1');
        expect(views).toHaveLength(1);
        expect(s().machines).toHaveLength(1);
    });

    it('the chosen one that disconnects stays chosen, said in words: a name typed then never opens on this computer', () => {
        const { b, s, views } = browser();
        b.choose(STUDIO.key);
        b.setMachines([]);
        expect(s()).toMatchObject({ machine: STUDIO.key });
        expect(s().notice).toContain('studio is not connected');
        const r = b.navigate('tracker.gen');
        expect(r).toMatchObject({ ok: false });
        expect((r as { error: string }).error).toContain('studio is not connected');
        expect(views).toHaveLength(0);
        // CONTROL: this computer chosen again opens it here, and the other is gone from the list.
        b.choose(THIS_COMPUTER);
        expect(s().machines).toHaveLength(1);
        expect(b.navigate('tracker.gen')).toEqual({ ok: true });
        expect(views.map((v) => v.machine)).toEqual([THIS_COMPUTER]);
    });

    it('the words: a dot that says connected or not', () => {
        expect(machineLabel({ key: 'a', name: 'studio', connected: true })).toBe('● studio');
        expect(machineLabel({ key: 'a', name: 'studio', connected: false })).toBe('○ studio (not connected)');
    });
});

describe('choosing one', () => {
    it('shows that machine’s sites on the welcome page; a typed name opens there; the open tabs stay where they were', () => {
        const { b, s, views, tabs } = browser();
        b.open('docs.gen');
        expect(b.choose(STUDIO.key)).toEqual({ ok: true });
        expect(s()).toMatchObject({ machine: STUDIO.key, active: null, sites: ['tracker.gen', 'payroll.gen'], elsewhere: true });
        expect(views[0]!.visible).toBe(false);
        b.navigate('payroll');
        expect(tabs()).toEqual([[THIS_COMPUTER, 'https://docs.gen/'], [STUDIO.key, 'https://payroll.gen/']]);
        expect(views[0]!.loads).toEqual(['https://docs.gen/']);
        b.choose(THIS_COMPUTER);
        expect(s().sites).toEqual(['tracker.gen', 'docs.gen']);
        expect(s().elsewhere).toBeUndefined();
    });

    it('coming to a tab sets the picker to its machine, however it came to the front', () => {
        const { b, s } = browser();
        b.open('docs.gen');
        b.choose(STUDIO.key);
        b.open('payroll.gen');
        b.activate('t1');
        expect(s().machine).toBe(THIS_COMPUTER);
        b.activate('t2');
        expect(s().machine).toBe(STUDIO.key);
        b.close('t2');
        expect(s()).toMatchObject({ active: 't1', machine: THIS_COMPUTER });
    });

    it('a page’s own new window opens on the page’s machine, whatever is chosen', () => {
        const { b, views, tabs } = browser();
        b.showSite('payroll.gen', 'user-gesture', STUDIO.key);
        b.choose(THIS_COMPUTER);
        views[0]!.events.openWindow('https://tracker.gen/2');
        expect(tabs()).toContainEqual([STUDIO.key, 'https://tracker.gen/2']);
        expect(tabs()).not.toContainEqual([THIS_COMPUTER, 'https://tracker.gen/2']);
    });

    it('a machine that is not in the list cannot be chosen', () => {
        const { b, s } = browser();
        expect(b.choose('relay:ws_unknown')).toMatchObject({ ok: false });
        expect(s().machine).toBe(THIS_COMPUTER);
    });

    it('why none of its sites opens is said while it is chosen, and this computer’s own notice comes back after', () => {
        const { b, s } = browser([STUDIO, ATTIC]);
        b.setNotice('the front door is down', true);
        b.choose(ATTIC.key);
        expect(s()).toMatchObject({ notice: ATTIC.notice, noticeRestart: false });
        b.choose(STUDIO.key);
        expect(s().notice).toBeNull();
        b.choose(THIS_COMPUTER);
        expect(s()).toMatchObject({ notice: 'the front door is down', noticeRestart: true });
    });
});

describe('localhost is always this computer', () => {
    it('with another machine chosen it is said in words, and nothing opens; with this computer chosen it opens here', () => {
        const { b, views } = browser();
        b.choose(STUDIO.key);
        const r = b.navigate('localhost:3000');
        expect(r).toEqual({ ok: false, error: 'localhost:3000 is this computer. Choose This computer to open it.' });
        expect(views).toHaveLength(0);
        b.choose(THIS_COMPUTER);
        expect(b.navigate('localhost:3000')).toEqual({ ok: true });
        expect(views.map((v) => [v.machine, v.loads[0]])).toEqual([[THIS_COMPUTER, 'http://localhost:3000/']]);
    });
});

describe('tracker.gen here and tracker.gen there are two sites', () => {
    it('two tabs, each on its own machine: neither is shown or loaded for the other', () => {
        const { b, views, tabs, s } = browser();
        b.showSite('tracker.gen');
        b.choose(STUDIO.key);
        b.showSite('tracker.gen');
        expect(tabs()).toEqual([[THIS_COMPUTER, 'https://tracker.gen/'], [STUDIO.key, 'https://tracker.gen/']]);
        expect(views.map((v) => [v.machine, v.loads])).toEqual([[THIS_COMPUTER, ['https://tracker.gen/']], [STUDIO.key, ['https://tracker.gen/']]]);
        // Asked for again, each shows its own tab and makes no third.
        b.showSite('tracker.gen', 'user-gesture', THIS_COMPUTER);
        expect(s().active).toBe('t1');
        b.showSite('tracker.gen', 'user-gesture', STUDIO.key);
        expect(s().active).toBe('t2');
        expect(views).toHaveLength(2);
    });

    it('a refusal of the one there is not said on the one here', () => {
        const { b, views, s } = browser();
        b.showSite('tracker.gen');
        b.showSite('tracker.gen', 'user-gesture', STUDIO.key);
        for (const v of views) v.events.failed(-111, 'ERR_TUNNEL_CONNECTION_FAILED', 'https://tracker.gen/', true);
        b.refused('tracker.gen', 'studio said no', STUDIO.key);
        expect(s().tabs.map((t) => t.error)).toEqual([expect.stringContaining('ERR_TUNNEL_CONNECTION_FAILED'), 'studio said no']);
    });

    it('an agent’s open of this computer’s site goes to this computer, with another machine chosen', () => {
        const { b, tabs, s } = browser();
        b.showSite('payroll.gen', 'user-gesture', STUDIO.key);
        b.showSite('tracker.gen', 'background', THIS_COMPUTER);
        expect(tabs()).toContainEqual([THIS_COMPUTER, 'https://tracker.gen/']);
        expect(s()).toMatchObject({ active: 't1', machine: STUDIO.key });
    });

    it('the Electron half gives a tab the session of ITS machine: in memory per workstation, the workspace’s store here', () => {
        const win = readFileSync('src/main/genie-browser-electron.ts', 'utf8');
        expect(win).toMatch(/createView: \(id, events, url, machine\) => createView\(window, key, machine !== THIS_COMPUTER \? machine : key\.startsWith\(SINGLE\) \? key : LOCAL, id, events, url\)/);
        expect(win).toMatch(/session\.fromPartition\(`genie-browser:\$\{key\}`\)/);
        expect(win).toMatch(/if \(!isLocal\(key\)\) return remoteSession\(key\);/);
    });
});

describe('the chrome', () => {
    const none = () => {};
    const html = (snapshot: BrowserSnapshot) => renderToStaticMarkup(
        <GenieBrowserChrome snapshot={snapshot} refusal={null} onNavigate={none} onOpen={none} onActivate={none} onClose={none} onNewTab={none} onBack={none} onForward={none} onReload={none} onPreset={none} onMachine={none} onSitesMenu={async () => null} />,
    );

    it('the picker is a select in the address row, before the address, with this computer in it when nothing is connected', () => {
        const page = html(browser([]).s());
        const toolbar = page.slice(page.indexOf('data-browser-toolbar'));
        expect(toolbar.indexOf('data-browser-machine')).toBeGreaterThan(0);
        expect(toolbar.indexOf('data-browser-machine')).toBeLessThan(toolbar.indexOf('data-browser-address'));
        expect(toolbar).toMatch(/<option[^>]*value="local"[^>]*>● This computer<\/option>/);
    });

    it('lists the others with their dot, the chosen one selected; each tab says its machine', () => {
        const t = browser([STUDIO, ATTIC]);
        t.b.open('tracker.gen');
        t.b.showSite('tracker.gen', 'user-gesture', STUDIO.key);
        t.b.setMachines([ATTIC]);
        const page = html(t.s());
        expect(page).toContain('○ studio (not connected)');
        expect(page).toContain('● attic');
        expect(page).toMatch(/<option[^>]*value="relay:ws_studio"[^>]*selected=""|<option[^>]*selected=""[^>]*value="relay:ws_studio"/);
        expect([...page.matchAll(/data-browser-tab-machine="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]])).toEqual([['local', 'This computer'], ['relay:ws_studio', 'studio']]);
    });

    it('a long title is cut at its end, and the machine’s name keeps its place beside it', () => {
        const t = browser();
        t.b.open('tracker.gen');
        const page = html(t.s());
        expect(page).toMatch(/<span data-browser-tab-title="" class="min-w-0 truncate"[^>]*>https:\/\/tracker\.gen\/<\/span>/);
        expect(page).toMatch(/<span data-browser-tab-machine="local" class="[^"]*shrink-0[^"]*truncate/);
    });

    it('a machine with no site that opens here: that is all the page says', () => {
        const t = browser([STUDIO, ATTIC]);
        t.b.choose(ATTIC.key);
        expect(html(t.s())).toContain('No site of attic opens here now.');
        expect(html(t.s())).not.toContain('The .gen sites of attic');
        t.b.choose(STUDIO.key);
        expect(html(t.s())).toContain('The .gen sites of studio');
    });

    it('CONTROL: with this computer alone the tabs say no machine', () => {
        const t = browser([]);
        t.b.open('tracker.gen');
        expect(html(t.s())).not.toContain('data-browser-tab-machine');
    });
});

/** genie-host's part, whole: a window's relay connections in, what the browser's process hears out. */
function host() {
    const toBrowser: BrowserEvent[] = [];
    const members: Array<{ hear: (text: string) => void; drop: () => void }> = [];
    const service = new BrowserService({ remoteDoor: (id) => link.doorTo(id) });
    service.onEvent((e) => { toBrowser.push(e); });
    let protocol: ReturnType<typeof deviceLinkProtocol> | null = null;
    let port = 47000;
    const link: DeviceLinkService = new DeviceLinkService({
        tokens: {} as never, socket: (() => { throw new Error('no socket'); }) as never, log: () => {},
        send: (_owner: string, event: DeviceLinkEvent) => { protocol!.events(event); },
        browsers: new RemoteBrowsers(async () => ({ port: ++port, close: () => {} })),
        onMachines: () => { service.machines(link.machines()); },
        relay: {
            signedIn: () => true, keypair: () => PopKeypair.generate(),
            mint: async () => ({ ok: true, token: 'g', relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: 'K' }),
            open: async () => {
                const messages = new Set<(t: string) => void>(), closes = new Set<() => void>();
                members.push({ hear: (text) => { for (const l of messages) l(text); }, drop: () => { for (const l of [...closes]) l(); } });
                return { ok: true, transport: { send: () => {}, onMessage: (l: (t: string) => void) => { messages.add(l); return () => {}; }, onClose: (l: () => void) => { closes.add(l); return () => {}; }, close: () => {}, closedBecause: () => null, openSite: async () => ({ ok: false, reason: 'x' }) } as unknown as RelayMemberTransport };
            },
        },
    } as never);
    protocol = deviceLinkProtocol({ link, openBrowser: async () => null, remoteVia: () => {}, remoteLeft: () => {}, remoteRefused: () => {} });
    const connect = async (owner: string, id: string, name: string) => {
        const { channel } = await protocol!.call(owner, 'openRelay', [id]) as { channel: string };
        const member = members.at(-1)!;
        return { channel, drop: member.drop, welcome: () => member.hear(JSON.stringify({ kind: 'welcome', connectionId: 'c', host: name, isOwner: false })) };
    };
    const last = () => toBrowser.filter((e) => e.kind === 'machines').at(-1);
    return { service, toBrowser, connect, last, call: (owner: string, m: string, ...args: unknown[]) => protocol!.call(owner, m, args) };
}

describe('which workstations are connected is genie-host’s word', () => {
    it('one is listed once the other machine let it in, by its own name, and goes with its last connection', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.connect('w1', 'ws_studio', 'studio');
        expect(h.last()).toBeUndefined();
        a.welcome();
        expect(h.last()).toEqual({ kind: 'machines', machines: [{ key: STUDIO.key, name: 'studio', hosts: [], notice: null }] });
        const b = await h.connect('w2', 'ws_studio', 'studio');
        b.welcome();
        a.drop();
        expect(h.last()).toMatchObject({ machines: [{ key: STUDIO.key }] });
        b.drop();
        expect(h.last()).toEqual({ kind: 'machines', machines: [] });
    });

    it('its sites are what the window connected to it says, .gen names only; another window cannot say them', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.connect('w1', 'ws_studio', 'studio');
        a.welcome();
        await h.call('w1', 'browserSites', a.channel, ['tracker.gen', 'example.com', 7], { notice: 'only looks' });
        expect(h.last()).toEqual({ kind: 'machines', machines: [{ key: STUDIO.key, name: 'studio', hosts: ['tracker.gen'], notice: 'only looks' }] });
        await h.call('w2', 'browserSites', a.channel, ['evil.gen'], {});
        expect(h.last()).toMatchObject({ machines: [{ hosts: ['tracker.gen'] }] });
    });

    it('a browser that starts later is given the list with its registration, before what waited for it', async () => {
        const h = host();
        const a = await h.connect('w1', 'ws_studio', 'studio');
        a.welcome();
        expect(await h.service.call('register', [], 'browser')).toMatchObject({ machines: [{ key: STUDIO.key }] });
    });

    it('the browser is given a door only to a workstation that let this computer in, and nobody else may ask', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.connect('w1', 'ws_studio', 'studio');
        expect(await h.service.call('remoteDoor', [STUDIO.key], 'browser')).toBeNull();
        a.welcome();
        expect(await h.service.call('remoteDoor', [STUDIO.key], 'browser')).toMatchObject({ port: 47001, ca: null });
        expect(await h.service.call('remoteDoor', ['relay:ws_other'], 'browser')).toBeNull();
        await expect(h.service.call('remoteDoor', [STUDIO.key], 'a window')).rejects.toThrow();
        a.drop();
        expect(await h.service.call('remoteDoor', [STUDIO.key], 'browser')).toBeNull();
    });

    it('the browser’s process hands the list to its window, at its start and after', async () => {
        const got: unknown[] = [];
        let hear: (e: BrowserEvent) => void = () => {};
        const link = runBrowserLink({
            connect: async () => ({ browserCall: async () => ({ facts: { frontDoorPort: 1, caPem: null, hosts: [], workspaceOf: {} }, doorUp: true, machines: [STUDIO] }), onBrowserEvent: (l) => { hear = l; return () => {}; }, close: () => {} }),
            sleep: async () => {}, facts: () => {}, door: () => {}, open: () => {}, quit: () => {}, log: () => {}, machines: (m) => { got.push(m); },
        });
        await link.linked;
        hear({ kind: 'machines', machines: [] });
        link.stop();
        expect(got).toEqual([[STUDIO], []]);
    });
});

describe('a window connected to another machine says its sites', () => {
    function remote(welcome: object, answers: Record<string, unknown>) {
        const said: unknown[][] = [];
        let hear: (text: string) => void = () => {};
        const transport = {
            send: (text: string) => { const m = JSON.parse(text); if (m.kind === 'call') setTimeout(() => hear(JSON.stringify(m.method in answers ? { kind: 'result', id: m.id, ok: true, value: answers[m.method] } : { kind: 'result', id: m.id, ok: false, reason: 'no' })), 0); },
            onMessage: (l: (t: string) => void) => { hear = l; return () => {}; }, onClose: () => () => {}, close: () => {},
        };
        const client = connectRemote(transport as never, { kind: 'relay' }, 'x', { browse: async () => ({ ok: true }), browseSites: (...args) => { said.push(args); } });
        hear(JSON.stringify({ kind: 'welcome', connectionId: 'c', host: 'studio', isOwner: false, workspaceId: null, readonly: false, protocol: 2, ...welcome }));
        return { said, client, hear: (m: object) => hear(JSON.stringify(m)) };
    }
    const shared = (open: boolean, refusal: string | null) => ({ refusal, sites: [{ id: 's', name: 't', host: 'tracker.gen', workspaceId: 'w', state: 'running', open }] });

    it('a share link’s guest: the sites that open, at once and when that machine says they changed', async () => {
        const answers: Record<string, unknown> = { 'sites.shared': shared(true, null) };
        const r = remote({ workspaceId: 'w' }, answers);
        await vi.waitFor(() => expect(r.said).toEqual([[['tracker.gen'], null]]));
        answers['sites.shared'] = shared(false, 'view only');
        r.hear({ kind: 'event', channel: 'shared-sites', payload: {} });
        await vi.waitFor(() => expect(r.said.at(-1)).toEqual([[], 'view only']));
    });

    it('full control: every site that machine routes, and again when its sites change', async () => {
        const r = remote({ isOwner: true }, { 'features.snapshot': { browser: { routes: [{ host: 'tracker.gen' }] } } });
        // As every window does: it reads that machine's features and hears their changes; nothing more is asked for this.
        void r.client.bridge.features.snapshot();
        r.client.bridge.features.subscribe(() => {});
        await vi.waitFor(() => expect(r.said).toEqual([[['tracker.gen'], null]]));
        r.hear({ kind: 'event', channel: 'features', payload: { browser: { routes: [{ host: 'docs.gen' }] } } });
        await vi.waitFor(() => expect(r.said.at(-1)).toEqual([['docs.gen'], null]));
        const said = r.said.length;
        r.hear({ kind: 'event', channel: 'features', payload: { browser: { routes: [{ host: 'docs.gen' }] } } });
        await settle();
        expect(r.said).toHaveLength(said);
    });
});
