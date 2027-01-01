import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { machineLabel, machineRows, type BrowserMachine } from '../src/core/browser-machines.js';
import { inMemoryPair, type ServerConnection, type ServerTransport } from '../src/core/remote-protocol.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import type { RouteFact } from '../src/core/shared-sites.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { DeviceLinkService, type DeviceLinkEvent, type DeviceSocket } from '../src/main/device-link-service.js';
import { deviceTokenStore } from '../src/main/device-tokens.js';
import { withDirectSites } from '../src/main/direct-sites.js';
import { GenieBrowser } from '../src/main/genie-browser-window.js';
import { dialFrontDoor, hostSiteStreams, siteDoor } from '../src/main/relay-site.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';
import { fakeKeychain } from './helpers/tynn-storage.js';

/*
 * A MACHINE CONNECTED BY ITS ADDRESS AND A PIN, IN THE GENIE BROWSER'S PICKER (Tynn #1078, second half), the whole way: the
 * real device link and its door, the real remote host with its PIN, its Allow and its modes, and a front door that counts
 * who reached it. The socket between them is in memory: whatever address a person typed carries it.
 */

const URL_A = 'ws://studio.example.test:7421/genie';
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 200; i++) { if (ok()) return; await settle(10); }
    throw new Error(`never: ${what}`);
}

/** Its front door: every name it is asked for by CONNECT is answered and echoed; `accepted` says which. */
function frontDoor() {
    const accepted: Array<{ host: string; socket: Socket }> = [];
    const server = createServer((socket) => {
        let head = Buffer.alloc(0);
        const onData = (chunk: Buffer) => {
            head = Buffer.concat([head, chunk]);
            if (head.indexOf('\r\n\r\n') < 0) return;
            socket.off('data', onData);
            accepted.push({ host: /^CONNECT ([^:]+):443/.exec(head.toString('latin1'))?.[1] ?? '?', socket });
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            socket.pipe(socket);
        };
        socket.on('data', onData);
        socket.on('error', () => {});
    });
    return { server, accepted };
}
const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));

function ask(port: number, host: string): Promise<{ status: number; body: string; socket: Socket }> {
    return new Promise((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`));
        let buf = Buffer.alloc(0);
        const onData = (chunk: Buffer) => {
            buf = Buffer.concat([buf, chunk]);
            const end = buf.indexOf('\r\n\r\n');
            if (end < 0) return;
            const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(buf.toString('latin1'))?.[1] ?? 0);
            if (status === 200) { socket.off('data', onData); resolve({ status, body: '', socket }); return; }
            socket.on('end', () => resolve({ status, body: buf.subarray(end + 4).toString('utf8'), socket }));
        };
        socket.on('data', onData);
        socket.on('error', reject);
    });
}

let home = '';
let front: ReturnType<typeof frontDoor>;
let studio: RemoteAccessHost;
let dials: string[] = [];
/** Text the other machine's remote host was handed, and every connection it has. */
let handed: string[] = [];
let arrive: (connection: ServerConnection) => void = () => {};
let servers: ServerConnection[] = [];
let oldGenie = false;
const closers: Array<() => void> = [];

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie2-direct-sites-'));
    front = frontDoor();
    const port = await listen(front.server);
    dials = []; handed = []; servers = []; oldGenie = false;
    const listeners = new Set<(c: ServerConnection) => void>();
    arrive = (c) => { for (const l of listeners) l(c); };
    const listener: ServerTransport = { onConnection: (l) => { listeners.add(l); return () => { listeners.delete(l); }; }, address: () => URL_A, unavailable: () => null };
    const carried = withDirectSites(listener, {
        dial: (name) => { dials.push(name); return dialFrontDoor(port, name); },
        ca: () => 'CA OF STUDIO',
        refusal: (connection, name) => studio.remote.siteRefusal(connection, name),
        onAccess: (l) => studio.remote.onSiteAccess(l),
    });
    const spied: ServerTransport = {
        ...carried,
        onConnection: (l) => carried.onConnection((c) => { c.onMessage((text) => { handed.push(text); }); l(c); }),
    };
    const api = hostRemoteApi({ hostName: 'studio', own: { snapshot: async () => ({ agents: [], workspaces: [], deckItems: [], signals: {} }) }, workspaceOfAgent: () => null });
    studio = await RemoteAccessHost.open({
        home, hostName: 'studio', api, transport: spied,
        protocol: () => { const o = remoteOffer('host'); return oldGenie ? { ...o, capabilities: o.capabilities.filter((c) => !c.startsWith('direct-sites')) } : o; },
    });
    studio.remote.setSharedSites({ sites: () => [], routes: () => [] as RouteFact[], onChange: () => () => {} });
});

afterEach(async () => {
    for (const c of closers.splice(0)) c();
    await studio.close();
    for (const a of front.accepted) a.socket.destroy();
    await new Promise((r) => front.server.close(r));
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** This computer: its device link, its browser's door and its browser service. */
function here() {
    const toBrowser: BrowserEvent[] = [];
    const toWindow: Array<{ channel: string; text: string }> = [];
    const refusals: unknown[][] = [];
    const vias: unknown[][] = [];
    const opened: unknown[][] = [];
    const service = new BrowserService({ remoteDoor: (key) => link.doorTo(key) });
    service.onEvent((e) => { toBrowser.push(e); });
    let protocol: ReturnType<typeof deviceLinkProtocol> | null = null;
    const link: DeviceLinkService = new DeviceLinkService({
        tokens: deviceTokenStore(join(home, 'device-hosts.json'), fakeKeychain({})),
        socket: () => {
            const { client, server } = inMemoryPair();
            const socket: DeviceSocket = { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send: (t) => client.send(t), close: () => client.close() };
            client.onMessage((text) => socket.onmessage?.({ data: text }));
            client.onClose(() => socket.onclose?.({}));
            servers.push(server);
            setTimeout(() => { arrive(server); socket.readyState = 1; socket.onopen?.({}); }, 0);
            return socket;
        },
        send: (_owner: string, event: DeviceLinkEvent) => {
            if (event.type === 'frame') toWindow.push({ channel: event.channel, text: event.text });
            protocol!.events(event);
        },
        log: () => {},
        browsers: new RemoteBrowsers(siteDoor),
        onMachines: () => { service.machines(link.machines()); },
    });
    protocol = deviceLinkProtocol({
        link, openBrowser: async (args) => { opened.push(args); return null; },
        remoteVia: (...a) => { vias.push(a); }, remoteLeft: () => {}, remoteRefused: (...a) => { refusals.push(a); },
    });
    const call = (owner: string, method: string, ...args: unknown[]) => protocol!.call(owner, method, args);
    const last = () => toBrowser.filter((e) => e.kind === 'machines').at(-1) as { machines: BrowserMachine[] } | undefined;
    closers.push(() => { link.dropOwner('w1'); link.dropOwner('w2'); });
    /** A window connects by the address and the PIN on the other machine's screen. `allow: false`: nobody there has answered yet. */
    const dial = async (owner = 'w1', url = URL_A, o: { allow?: boolean; label?: string } = {}) => {
        const pin = studio.issuePin().code;
        const { channel } = await call(owner, 'open', url) as { channel: string };
        await call(owner, 'send', channel, JSON.stringify({ kind: 'hello', auth: { kind: 'pin', code: pin, label: o.label ?? 'my desk' }, ...remoteOffer('client') }));
        await until(() => studio.status().pairRequests.length > 0, 'the other machine asks "Pair this device?"');
        if (o.allow !== false) {
            studio.answerPair(studio.status().pairRequests.at(-1)!.id, true);
            await until(() => toWindow.some((f) => f.channel === channel && f.text.includes('"welcome"')), 'a welcome');
        }
        return channel;
    };
    const key = () => last()!.machines[0]!.key;
    const door = async () => (await service.call('remoteDoor', [key()], 'browser')) as { port: number; ca: string | null };
    return { service, link, call, last, dial, key, door, toWindow, refusals, vias, opened, register: () => service.call('register', [], 'browser') };
}

describe('a machine connected by its address and a PIN is in the browser’s list', () => {
    it('once that machine let this one in, by its own name; it goes with its connection', async () => {
        const h = here();
        await h.register();
        await h.dial('w1', URL_A, { allow: false });
        expect(h.last(), 'nobody at that machine pressed Allow').toBeUndefined();
        studio.answerPair(studio.status().pairRequests.at(-1)!.id, true);
        await until(() => (h.last()?.machines.length ?? 0) === 1, 'it is listed');
        expect(h.last()!.machines).toEqual([{ key: expect.stringMatching(/^direct:[0-9a-f]{16}$/), name: 'studio', hosts: [], notice: null }]);
        h.link.dropOwner('w1');
        await until(() => h.last()!.machines.length === 0, 'it is gone');
    });

    it('its sites are what the window on that connection says, and no other window’s word', async () => {
        const h = here();
        await h.register();
        const channel = await h.dial();
        await h.call('w1', 'browserSites', channel, ['tracker.gen', 'example.com'], {});
        await h.call('w2', 'browserSites', channel, ['evil.gen'], {});
        expect(h.last()!.machines).toMatchObject([{ hosts: ['tracker.gen'], notice: null }]);
    });

    it('two addresses are two machines; two windows on one address are one', async () => {
        const h = here();
        await h.register();
        await h.dial('w1');
        await h.dial('w2');
        expect(h.last()!.machines).toHaveLength(1);
        await h.dial('w2', 'ws://attic.example.test:7421/genie');
        expect(new Set(h.last()!.machines.map((m) => m.key)).size).toBe(2);
    });

    it('the address itself is in no key: a page’s id and a log line carry the key', async () => {
        const h = here();
        await h.register();
        await h.dial();
        expect(h.key()).not.toMatch(/studio|7421|ws:/);
    });
});

describe('its sites travel over that same connection', () => {
    it('a site opens, 3 MiB come back whole, and that machine’s CA is learned', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const via = await h.door();
        const r = await ask(via.port, 'tracker.gen');
        expect(r.status, r.body).toBe(200);
        const sent = randomBytes(3 * 1024 * 1024);
        const parts: Buffer[] = [];
        let got = 0;
        const whole = new Promise<void>((resolve) => r.socket.on('data', (c: Buffer) => { parts.push(c); got += c.length; if (got >= sent.length) resolve(); }));
        r.socket.write(sent);
        await whole;
        expect(Buffer.concat(parts).equals(sent)).toBe(true);
        expect(front.accepted.map((a) => a.host)).toEqual(['tracker.gen']);
        expect(h.vias).toEqual([[h.key(), via.port, 'CA OF STUDIO']]);
    }, 30_000);

    it('no byte of a site reaches the window, nor that machine’s protocol', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const r = await ask((await h.door()).port, 'tracker.gen');
        const back = new Promise((resolve) => r.socket.once('data', resolve));
        r.socket.write('ping');
        await back;
        expect(h.toWindow.filter((f) => f.text.includes('"site"'))).toEqual([]);
        expect(handed.filter((t) => t.includes('"site"'))).toEqual([]);
        // CONTROL: both hear the protocol itself.
        expect(h.toWindow.length).toBeGreaterThan(0);
        expect(handed.length).toBeGreaterThan(0);
    });

    it('the window’s own Browser button opens it: the browser is given that machine and its door', async () => {
        const h = here();
        await h.register();
        const channel = await h.dial();
        expect(await h.call('w1', 'openBrowser', channel, 'https://tracker.gen/', ['tracker.gen'], { title: 'studio' })).toEqual({ ok: true });
        expect(h.opened).toEqual([['https://tracker.gen/', 'user-gesture', { key: h.key(), title: 'studio', port: expect.any(Number), ca: null, hosts: ['tracker.gen'] }, null]]);
        expect(await h.call('w2', 'openBrowser', channel, null, [], {}), 'not that window’s channel').toMatchObject({ ok: false });
        // What the browser is given is what the browser takes.
        expect(await h.service.call('open', h.opened[0]!, 'genie-host')).toEqual({ browserUp: true });
    });
});

describe('the other machine decides, as over Tynn', () => {
    it('a connection it has not let in opens nothing: its front door is never asked', async () => {
        const h = here();
        await h.register();
        await h.dial('w1', URL_A, { allow: false });
        const said: string[] = [];
        // Said on the wire itself: this side offers no door before the welcome.
        const { client, server } = inMemoryPair();
        client.onMessage((t) => { said.push(t); });
        arrive(server);
        client.send(JSON.stringify({ kind: 'site', reqId: 'x', frame: { kind: 'open', payload: { host: 'tracker.gen' } } }));
        await until(() => said.length > 0, 'an answer');
        expect(JSON.parse(said[0]!)).toEqual({ kind: 'site', reqId: 'x', frame: { kind: 'error', reason: 'studio has not let this connection in' } });
        expect(dials).toEqual([]);
    });

    it('set to view only there: said in its words, on the browser’s tab too, and an open stream ends', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const via = await h.door();
        const open = await ask(via.port, 'tracker.gen');
        let ended = false;
        open.socket.on('close', () => { ended = true; });
        open.socket.on('error', () => {});
        studio.setMode('my desk', 'view');
        await until(() => ended, 'the open stream ended');
        const before = dials.length;
        expect(await ask(via.port, 'tracker.gen')).toMatchObject({ status: 502, body: 'studio set my desk to view only' });
        expect(dials).toHaveLength(before);
        expect(h.refusals.at(-1)).toEqual([h.key(), 'tracker.gen', 'studio set my desk to view only']);
    });

    it('the device removed there: its streams end on both sides, and the door here closes', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const via = await h.door();
        const open = await ask(via.port, 'tracker.gen');
        open.socket.on('error', () => {});
        studio.revokeDevice(studio.status().devices[0]!.id);
        await until(() => front.accepted[0]!.socket.destroyed, 'that machine’s side ended');
        await until(() => h.last()!.machines.length === 0, 'it is off the list');
        await expect(ask(via.port, 'tracker.gen')).rejects.toThrow();
    });

    it('the connection just drops, with nobody removed: that machine’s side of an open stream ends too', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const open = await ask((await h.door()).port, 'tracker.gen');
        open.socket.on('error', () => {});
        expect(front.accepted[0]!.socket.destroyed, 'CONTROL: it runs until then').toBe(false);
        servers[0]!.close();
        await until(() => front.accepted[0]!.socket.destroyed, 'that machine’s side ended');
        expect(studio.status().devices, 'the device is still paired there').toHaveLength(1);
    });

    it('the lock: a paired device is the owner’s own, and passes it, as the owner does over Tynn', async () => {
        const h = here();
        await h.register();
        await h.dial();
        studio.lock();
        expect((await ask((await h.door()).port, 'tracker.gen')).status).toBe(200);
        // CONTROL: the same lock with view only refuses it.
        studio.setMode('my desk', 'view');
        expect(await ask((await h.door()).port, 'tracker.gen')).toMatchObject({ status: 502, body: 'studio set my desk to view only' });
    });

    it('a device removed there that connects again is not let in: it is not listed, and opens nothing', async () => {
        const h = here();
        await h.register();
        await h.dial();
        studio.revokeDevice(studio.status().devices[0]!.id);
        await until(() => h.last()!.machines.length === 0, 'it is off the list');
        const { channel } = await h.call('w1', 'open', URL_A) as { channel: string };
        await h.call('w1', 'send', channel, JSON.stringify({ kind: 'hello', auth: { kind: 'saved', label: 'my desk' } }));
        await until(() => h.toWindow.some((f) => f.channel === channel && f.text.includes('is not paired with studio')), 'it is refused');
        expect(h.last()!.machines).toEqual([]);
        expect(await h.call('w1', 'openBrowser', channel, 'https://tracker.gen/', [], {})).toMatchObject({ ok: false });
        expect(dials).toEqual([]);
    });

    it('a Genie that serves no sites says so, in words that fit either way in', () => {
        const said: unknown[] = [];
        const streams = hostSiteStreams({ sites: () => undefined, connection: () => null, say: (reqId, frame) => { said.push([reqId, frame]); } });
        streams.receive('x', { kind: 'open', payload: { host: 'tracker.gen' } });
        expect(said).toEqual([['x', { kind: 'error', reason: 'this Genie serves no sites' }]]);
    });

    it('a malformed site frame opens nothing and ends nothing', async () => {
        const { client, server } = inMemoryPair();
        const said: string[] = [];
        let closed = false;
        client.onMessage((t) => { said.push(t); });
        client.onClose(() => { closed = true; });
        arrive(server);
        for (const bad of ['{"kind":"site"', '{"kind":"site"}', '{"kind":"site","reqId":7,"frame":{"kind":"open"}}', '{"kind":"site","reqId":"a","frame":null}', '{"kind":"site","reqId":"a","frame":{"kind":"else"}}']) client.send(bad);
        await settle(50);
        expect(said).toEqual([]);
        expect(closed).toBe(false);
        expect(dials).toEqual([]);
    });
});

describe('a machine on an older Genie', () => {
    it('is listed, with why its sites do not open, and nothing is sent to it', async () => {
        oldGenie = true;
        const h = here();
        await h.register();
        const channel = await h.dial();
        const words = 'The Genie on studio needs the update before its sites open here.';
        await h.call('w1', 'browserSites', channel, ['tracker.gen'], {});
        expect(h.last()!.machines).toEqual([{ key: h.key(), name: 'studio', hosts: [], notice: words }]);
        expect(await ask((await h.door()).port, 'tracker.gen')).toMatchObject({ status: 502, body: words });
        expect(dials).toEqual([]);
    });
});

describe('after a reconnect', () => {
    it('the browser that was on it is told the new door; its pages load again', async () => {
        const h = here();
        await h.register();
        await h.dial();
        const first = await h.door();
        const key = h.key();
        h.link.dropOwner('w1');
        await until(() => h.last()!.machines.length === 0, 'it is gone');
        await h.dial();
        await until(() => h.vias.length > 0, 'the new door is said');
        expect(h.vias[0]).toEqual([key, expect.any(Number), null]);
        expect(h.vias[0]![1]).not.toBe(first.port);
        expect((await ask(h.vias[0]![1] as number, 'tracker.gen')).status).toBe(200);
    });
});

describe('the closed picker', () => {
    const none = () => {};
    const chrome = (machines: readonly BrowserMachine[]) => {
        const b = new GenieBrowser({ enabledHosts: () => [], newTabId: () => 't', push: none, openExternal: none, createView: () => { throw new Error('no tab here'); } });
        b.setMachines(machines);
        return renderToStaticMarkup(
            <GenieBrowserChrome snapshot={b.snapshot()} refusal={null} onNavigate={none} onOpen={none} onActivate={none} onClose={none} onNewTab={none} onBack={none} onForward={none} onReload={none} onPreset={none} onMachine={none} onSitesMenu={async () => null} />,
        );
    };

    it('is as wide as its longest row, never a fixed width that cuts "(not connected)" off', () => {
        const box = /<div data-browser-machine="[^"]*" class="([^"]*)"/.exec(chrome([]))?.[1]?.split(' ') ?? [];
        expect(box).toContain('shrink-0');
        expect(box).toContain('min-w-44');
        expect(box.filter((c) => /^(w-|max-w-)/.test(c))).toEqual(['w-fit']);
    });

    it('a machine’s long name is cut, so its state is still there to read', () => {
        const name = 'a-build-machine-with-a-very-long-name-in-the-attic';
        const [, row] = machineRows([{ key: 'relay:a', name, connected: false }]);
        const label = machineLabel(row!);
        expect(label.endsWith(' (not connected)')).toBe(true);
        expect(label.length).toBeLessThanOrEqual('○ '.length + 28 + ' (not connected)'.length);
        expect(label).toContain('a-build-machine');
        expect(label).toContain('…');
        // CONTROL: a name that fits is whole.
        expect(machineLabel(machineRows([{ key: 'relay:a', name: 'studio', connected: false }])[1]!)).toBe('○ studio (not connected)');
    });

    it('two long names that read the same once cut are still told apart', () => {
        const rows = machineRows([1, 2].map((n) => ({ key: `relay:${n}`, name: `a-build-machine-with-a-very-long-name-${n}`, connected: true })));
        expect(new Set(rows.map(machineLabel)).size).toBe(3);
    });
});

describe('the wiring', () => {
    it('genie-host carries sites on its own listener’s connections, judged as the relay’s are; the window lends the browser to both kinds', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/transportHub\(hostSites \? withDirectSites\(remoteListen\.transport, hostSites\) : remoteListen\.transport\)/);
        expect(host).toMatch(/\.\.\.\(hostSites \? \{ site: hostSites \} : \{\}\)/);
        // One judge for both: RemoteHost, asked at the one door they share (relay-site.ts, Tynn #1732).
        expect(host.match(/hostSites\?\.open\(remoteAccessHost\.remote\);/g)).toHaveLength(1);
        expect(host).not.toMatch(/siteRefusal\(/);
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app.match(/\.\.\.browserLent\(net, opened\.channel, companionTicket\.current !== null\)/g)).toHaveLength(2);
    });
});
