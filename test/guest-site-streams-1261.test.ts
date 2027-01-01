import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { needsFullControl } from '../src/core/full-control.js';
import { SHARED_SITES_EVENT, type RouteFact, type SiteFact } from '../src/core/shared-sites.js';
import { verifyMemberGrant, type TynnJwk } from '../src/main/relay-grant.js';
import { relayHostLink } from '../src/main/relay-host.js';
import { openRelayMember, PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { dialFrontDoor, siteDoor } from '../src/main/relay-site.js';
import { buildTicketHostHello } from '../src/main/relay-wire.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { fakeRelay } from './relay-fake.js';

/*
 * A SHARE LINK'S GUEST AND THIS HOST'S SITES (Tynn #1261), the whole way: a real member over the relay, the real relay host,
 * the real RemoteHost with its Allow, the person's modes and its site registry, and a front door that counts who reached it.
 * Every refused case is counted at the front door too: refused means never dialled.
 */

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 200; i++) { if (ok()) return; await settle(10); }
    throw new Error(`never: ${what}`);
}
const WS_ID = 'ws_host_1';
const tynnKey = generateKeyPairSync('ed25519');
const tynnJwk = { ...(tynnKey.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 'tynn-1', alg: 'EdDSA' } as TynnJwk;
const hostKey = generateKeyPairSync('ed25519');
const HOST_PUBLIC_KEY = (hostKey.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
const hostFingerprint = createHash('sha256').update(Buffer.from(HOST_PUBLIC_KEY, 'base64')).digest('hex');
const thumbprint = (jwk: { crv: string; kty: string; x: string }) => createHash('sha256').update(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}"}`, 'utf8').digest('base64url');
function mintGrant(claims: Record<string, unknown>): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 'tynn-1' });
    const body = b64({ aud: WS_ID, exp: Math.floor(Date.now() / 1000) + 300, jti: 'g1', sub: 'user_2', name: 'wren', ...claims });
    return `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), tynnKey.privateKey).toString('base64url')}`;
}

/** The owner, on a registered computer of their own. */
const OWNER = { sub: 'user_1', name: 'olive', src: 'owner', src_ws: 'ws_olive', cap: 'control', scope: ['host:all'] };
const ONE = { src: 'invite', cap: 'control', scope: ['workspace:shared'] };
const WHOLE = { src: 'grant', cap: 'control', scope: ['host:all'] };

/** Its front door: every name it is asked for by CONNECT is answered and echoed; `accepted` counts them by name. */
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

function browserConnect(port: number, host: string): Promise<{ status: number; body: string; socket: Socket }> {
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

const site = (id: string, host: string, workspaceId: string, port: number, state = 'running'): SiteFact => ({ id, name: host.replace(/\.gen$/, ''), host, workspaceId, port, state });
/** Genie's own names behind the same door. */
const GENIES_OWN: RouteFact[] = ['websockets.gen', 'mail.gen', 'shared.mail.gen', 'board.apps.gen'].map((host, i) => ({ host, target: `127.0.0.1:${8000 + i}` }));

let home = '';
let relay: ReturnType<typeof fakeRelay>;
let link: ReturnType<typeof relayHostLink>;
let host: RemoteAccessHost;
let front: ReturnType<typeof frontDoor>;
let registry: SiteFact[] = [];
let siteListeners: Set<() => void>;
let revoked = false;
/** How far this host's clock is ahead when it checks a grant again. */
let later = 0;
let dialGate: Promise<void> | null = null;
let dials: string[] = [];
/** Every action that reached this machine's Genie. */
let acts: unknown[][] = [];
const closers: Array<() => void> = [];

const siteChanged = () => { for (const l of [...siteListeners]) l(); };
const reached = () => front.accepted.map((a) => a.host);

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie2-guest-sites-'));
    registry = [site('s1', 'tracker.gen', 'shared', 4101), site('s2', 'payroll.gen', 'other', 4102), site('s3', 'asleep.gen', 'shared', 4103, 'stopped')];
    siteListeners = new Set();
    revoked = false;
    later = 0;
    dialGate = null;
    dials = [];
    acts = [];
    relay = fakeRelay(() => WS_ID);
    front = frontDoor();
    const port = await listen(front.server);
    link = relayHostLink({
        socket: relay.socket,
        relayUrl: 'wss://relay.example.com',
        workstationId: WS_ID,
        hello: async () => buildTicketHostHello({ ticket: 'ticket-1', workstationId: WS_ID, fingerprint: 'fp', sign: (d) => sign(null, d, hostKey.privateKey) }),
        fingerprint: hostFingerprint, sign: (d) => sign(null, d, hostKey.privateKey),
        signedInHere: () => 'user_1',
        validateGrant: async (token) => (revoked ? { ok: false, reason: 'the link was revoked' } : verifyMemberGrant(token, { keys: [tynnJwk], workstationId: WS_ID, now: Date.now() + later })),
        reconnect: { minMs: 0, maxMs: 0 },
        revalidateMs: 0,
        popTimeoutMs: 1_000,
        site: {
            dial: async (name) => { dials.push(name); await dialGate; return dialFrontDoor(port, name); },
            refusal: (connection, name) => host.remote.siteRefusal(connection, name),
            onAccess: (listener) => host.remote.onSiteAccess(listener),
        },
    });
    const api = hostRemoteApi({
        hostName: 'studio',
        own: { snapshot: async () => ({ agents: [], workspaces: [{ id: 'shared', path: '/w/shared' }, { id: 'other', path: '/w/other' }], deckItems: [], signals: {} }), 'features.act': async (...args: unknown[]) => { acts.push(args); return { done: true }; } },
        workspaceOfAgent: () => null,
    });
    host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: link, now: () => Date.now() });
    host.remote.setSharedSites({
        sites: () => registry,
        routes: () => [...registry.filter((s) => s.state === 'running').map((s) => ({ host: s.host, target: `127.0.0.1:${s.port}` })), ...GENIES_OWN],
        onChange: (l) => { siteListeners.add(l); return () => { siteListeners.delete(l); }; },
    });
    link.connect();
    await settle();
});

afterEach(async () => {
    for (const c of closers.splice(0)) c();
    link.close();
    await host.close();
    for (const a of front.accepted) a.socket.destroy();
    await new Promise((r) => front.server.close(r));
    await rm(home, { recursive: true, force: true });
});

/** A window at the other end: the relay member, its door for the browser, and its calls. `allow`: the person here lets it in. */
async function viewer(claims: Record<string, unknown>, o: { allow?: boolean; hello?: boolean } = {}) {
    const pop = PopKeypair.generate();
    const opened = await openRelayMember({ socket: relay.socket, relayUrl: 'wss://relay.example.com', workstationId: WS_ID, grant: mintGrant({ cnf: { jkt: thumbprint(pop.publicJwk) }, ...claims }), hostPublicKey: HOST_PUBLIC_KEY, pop });
    if (!opened.ok) throw new Error(opened.reason);
    const t: RelayMemberTransport = opened.transport;
    const heard: Array<Record<string, unknown>> = [];
    t.onMessage((text) => { heard.push(JSON.parse(text) as Record<string, unknown>); });
    if (o.hello !== false) {
        t.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, label: 'viewer' }));
        if (claims.src !== 'owner') {
            await until(() => host.status().pairRequests.length > 0, 'the host asks to let the guest in');
            if (o.allow !== false) host.answerPair(host.status().pairRequests.at(-1)!.id, true);
        }
        if (claims.src === 'owner' || o.allow !== false) await until(() => heard.some((m) => m.kind === 'welcome'), 'a welcome');
    }
    const door = await siteDoor({ allowed: () => true, open: (h) => t.openSite(h) });
    closers.push(() => { door.close(); t.close(); });
    let n = 0;
    return {
        t, heard, door,
        ask: async (name: string) => browserConnect(door.port, name),
        /** Open, with a byte there and back: a stream that really runs, and what tells when it ends. */
        stream: async (name: string) => {
            const r = await browserConnect(door.port, name);
            if (r.status !== 200) throw new Error(`${name}: ${r.status} ${r.body}`);
            let ended = false;
            r.socket.on('close', () => { ended = true; });
            r.socket.on('error', () => {});
            const back = new Promise<string>((resolve) => r.socket.once('data', (c: Buffer) => resolve(c.toString())));
            r.socket.write('ping');
            expect(await back).toBe('ping');
            return { ended: () => ended, socket: r.socket };
        },
        call: async (method: string, ...args: unknown[]) => {
            const id = 1_000 + ++n;
            t.send(JSON.stringify({ kind: 'call', id, method, args }));
            await until(() => heard.some((m) => m.kind === 'result' && m.id === id), `${method} answered`);
            return heard.find((m) => m.kind === 'result' && m.id === id) as { ok: boolean; value?: unknown; reason?: string };
        },
    };
}
const refused = async (v: Awaited<ReturnType<typeof viewer>>, name: string, words: string) => {
    const before = dials.length;
    const r = await v.ask(name);
    expect({ status: r.status, body: r.body }).toEqual({ status: 502, body: words });
    expect(dials.length, `the front door was never asked for ${name}`).toBe(before);
};

describe('a control link to one workspace', () => {
    it('opens that workspace’s running site, and 3 MiB come back whole', async () => {
        const v = await viewer(ONE);
        const r = await v.ask('tracker.gen');
        expect(r.status).toBe(200);
        const sent = randomBytes(3 * 1024 * 1024);
        const parts: Buffer[] = [];
        let got = 0;
        const whole = new Promise<void>((resolve) => r.socket.on('data', (c: Buffer) => { parts.push(c); got += c.length; if (got >= sent.length) resolve(); }));
        r.socket.write(sent);
        await whole;
        expect(Buffer.concat(parts).equals(sent)).toBe(true);
        expect(reached()).toEqual(['tracker.gen']);
    }, 30_000);

    it('is refused another workspace’s site and a name nobody has, in the same words, with nothing dialled', async () => {
        const v = await viewer(ONE);
        await refused(v, 'payroll.gen', 'payroll.gen is not a site of the workspace this link shares');
        await refused(v, 'nobody.gen', 'nobody.gen is not a site of the workspace this link shares');
    });

    it('is refused every name of Genie’s own behind the front door', async () => {
        const v = await viewer(ONE);
        for (const r of GENIES_OWN) await refused(v, r.host, `${r.host} is not a site of the workspace this link shares`);
    });

    it('starts and stops nothing: features.act is refused before it reaches this machine’s Genie', async () => {
        const v = await viewer(ONE);
        // It drives, so what refuses it is what its link shares and nothing else.
        expect((await v.call('baton.take')).ok).toBe(true);
        for (const kind of ['hosting.stopSite', 'hosting.startSite']) expect(await v.call('features.act', { kind, siteId: 's1' }), kind).toMatchObject({ ok: false, reason: needsFullControl('studio') });
        expect(acts).toEqual([]);
        // CONTROL: the owner's own link reaches it, once it has taken control from the guest who drives.
        const owner = await viewer(OWNER);
        expect(await owner.call('baton.take', { force: true })).toMatchObject({ ok: true });
        expect((await owner.call('features.act', { kind: 'hosting.stopSite', siteId: 's1' })).ok).toBe(true);
        expect(acts).toHaveLength(1);
    });

    it('its own site that is stopped: said, not dialled', async () => {
        const v = await viewer(ONE);
        await refused(v, 'asleep.gen', 'asleep.gen is not running on studio; its owner can start it there');
    });
});

describe('a control link to the whole workstation', () => {
    it('is full control: every name the front door answers, as the owner’s own link', async () => {
        const v = await viewer(WHOLE);
        for (const name of ['tracker.gen', 'payroll.gen', ...GENIES_OWN.map((r) => r.host)]) expect((await v.ask(name)).status, name).toBe(200);
    });

    it('set to view only here, it opens nothing, and its open stream ends', async () => {
        const v = await viewer(WHOLE);
        const s = await v.stream('tracker.gen');
        host.remote.setMode('wren', 'view');
        await until(s.ended, 'the stream ended');
        await refused(v, 'tracker.gen', 'studio set wren to view only');
    });
});

describe('who opens no site at all', () => {
    it('a guest nobody has let in yet, whether or not it said hello', async () => {
        const waiting = await viewer(ONE, { allow: false });
        await refused(waiting, 'tracker.gen', 'studio has not let this connection in');
        const silent = await viewer(ONE, { hello: false });
        await refused(silent, 'tracker.gen', 'studio has not let this connection in');
    });

    it('a read-only link, to one workspace or the whole workstation, and the owner’s own read-only one', async () => {
        for (const claims of [ONE, WHOLE, OWNER]) {
            const v = await viewer({ ...claims, cap: 'readonly' });
            await refused(v, 'tracker.gen', `${claims === OWNER ? 'olive' : 'wren'} has read-only access to studio`);
        }
    });

    it('a person set to view only here', async () => {
        const v = await viewer(ONE);
        host.remote.setMode('wren', 'view');
        await refused(v, 'tracker.gen', 'studio set wren to view only');
        host.remote.setMode('wren', 'control');
        expect((await v.ask('tracker.gen')).status).toBe(200);
    });

    it('any guest while this machine is locked, control of the whole workstation too; not the owner', async () => {
        const [one, whole, owner] = [await viewer(ONE), await viewer({ ...WHOLE, sub: 'user_3', name: 'finch' }), await viewer(OWNER)];
        host.remote.lock();
        await refused(one, 'tracker.gen', 'changes are blocked on studio, so it opens no site');
        await refused(whole, 'tracker.gen', 'changes are blocked on studio, so it opens no site');
        expect((await owner.ask('tracker.gen')).status, 'CONTROL: the owner').toBe(200);
        host.remote.unlock();
        expect((await whole.ask('tracker.gen')).status, 'unlocked').toBe(200);
    });

    it('a guest of a machine that serves no sites', async () => {
        const v = await viewer(ONE);
        host.remote.setSharedSites(null);
        await refused(v, 'tracker.gen', 'studio serves no sites');
    });
});

describe('the owner’s own control link, as before', () => {
    it('opens every name the front door answers, Genie’s own too', async () => {
        const v = await viewer(OWNER);
        for (const name of ['tracker.gen', 'payroll.gen', 'mail.gen', 'board.apps.gen']) expect((await v.ask(name)).status, name).toBe(200);
    });
});

describe('an open stream ends with the permission', () => {
    it('the link is revoked', async () => {
        const v = await viewer(ONE);
        const s = await v.stream('tracker.gen');
        revoked = true;
        await link.revalidate();
        await until(s.ended, 'the stream ended');
        await until(() => front.accepted[0]!.socket.destroyed, 'the host’s side ended too');
    });

    it('the link has run out', async () => {
        const v = await viewer(ONE);
        const s = await v.stream('tracker.gen');
        await link.revalidate();
        await settle(100);
        expect(s.ended(), 'a link still good keeps its stream').toBe(false);
        later = 10 * 60_000;
        await link.revalidate();
        await until(s.ended, 'the stream ended');
    });

    it('this machine is locked: every guest’s, control of the whole workstation too; the owner’s runs on', async () => {
        const viewers = [await viewer(ONE), await viewer({ ...WHOLE, sub: 'user_3', name: 'finch' }), await viewer(OWNER)];
        const [one, whole, owner] = [await viewers[0]!.stream('tracker.gen'), await viewers[1]!.stream('tracker.gen'), await viewers[2]!.stream('tracker.gen')];
        host.remote.lock();
        await until(one.ended, 'the stream of a link to one workspace ended');
        await until(whole.ended, 'the stream of a link to the whole workstation ended');
        await settle(100);
        expect(owner.ended(), 'the owner’s').toBe(false);
    });

    it('the person is set to view only; another person’s stream runs on', async () => {
        const wren = await viewer(ONE);
        const finch = await viewer({ ...ONE, sub: 'user_3', name: 'finch' });
        const [a, b] = [await wren.stream('tracker.gen'), await finch.stream('tracker.gen')];
        host.remote.setMode('wren', 'view');
        await until(a.ended, 'wren’s stream ended');
        await settle(100);
        expect(b.ended()).toBe(false);
    });

    it('the site moves to another workspace; the workspace’s other site runs on', async () => {
        registry = [...registry, site('s4', 'docs.gen', 'shared', 4104)];
        const v = await viewer(ONE);
        const [moved, stays] = [await v.stream('tracker.gen'), await v.stream('docs.gen')];
        registry = registry.map((s) => (s.id === 's1' ? { ...s, workspaceId: 'other' } : s));
        siteChanged();
        await until(moved.ended, 'the moved site’s stream ended');
        await settle(100);
        expect(stays.ended()).toBe(false);
    });

    it('the site is stopped', async () => {
        const v = await viewer(ONE);
        const s = await v.stream('tracker.gen');
        registry = registry.map((x) => (x.id === 's1' ? { ...x, state: 'stopped' } : x));
        siteChanged();
        await until(s.ended, 'the stopped site’s stream ended');
    });

    it('a change while the front door is still answering: the stream never opens', async () => {
        const v = await viewer(ONE);
        let open: () => void = () => {};
        dialGate = new Promise((r) => { open = r; });
        const asked = v.ask('tracker.gen');
        await until(() => dials.length === 1, 'the host dialled');
        // Said to nobody: the answer is judged again when the front door has answered, not only when told of a change.
        registry = registry.map((s) => (s.id === 's1' ? { ...s, workspaceId: 'other' } : s));
        open();
        const r = await asked;
        expect({ status: r.status, body: r.body }).toEqual({ status: 502, body: 'tracker.gen is not a site of the workspace this link shares' });
    });
});

describe('sites.shared: what a guest’s window is told', () => {
    it('one workspace’s sites and nothing of another’s; the whole workstation’s; a read-only guest sees them and opens none', async () => {
        const one = await (await viewer(ONE)).call('sites.shared');
        expect(one.value).toEqual({ refusal: null, sites: [
            { id: 's1', name: 'tracker', host: 'tracker.gen', workspaceId: 'shared', state: 'running', open: true },
            { id: 's3', name: 'asleep', host: 'asleep.gen', workspaceId: 'shared', state: 'stopped', open: false },
        ] });
        const whole = await (await viewer(WHOLE)).call('sites.shared');
        expect((whole.value as { sites: Array<{ id: string }> }).sites.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
        const reader = await (await viewer({ ...ONE, cap: 'readonly' })).call('sites.shared');
        expect(reader.value).toMatchObject({ refusal: 'wren has read-only access to studio', sites: [{ id: 's1', open: false }, { id: 's3', open: false }] });
    });

    it('a change reaches guests as a signal with no rows, and never one still waiting at the door', async () => {
        const v = await viewer(ONE);
        const waiting = await viewer({ ...ONE, sub: 'user_3', name: 'finch' }, { allow: false });
        siteChanged();
        const signals = (heard: Array<Record<string, unknown>>) => heard.filter((m) => m.kind === 'event' && m.channel === SHARED_SITES_EVENT);
        await until(() => signals(v.heard).length === 1, 'the signal');
        expect(signals(v.heard)[0]!.payload).toEqual({});
        await settle(50);
        expect(signals(waiting.heard)).toEqual([]);
    });
});

describe('the running host asks its RemoteHost, and gives it its own registry', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'src/main/genie-host.ts'), 'utf8');

    it('the relay’s site port is judged by siteRefusal and told of every change', () => {
        // The door hands both questions to the RemoteHost it is opened with, tested in relay-site-pipe.test.ts (Tynn #1732).
        expect(src).toMatch(/const hostSites = hostingStack \? hostSitesDoor\(\{[^}]*\}\) : null;/);
        expect(src.match(/hostSites\?\.open\(remoteAccessHost\.remote\);/g)).toHaveLength(1);
        expect(src).toMatch(/start: \(\{ host, workstationId, fingerprint, onStatus \}\) => startRelayHost\(\{[\s\S]*?\.\.\.\(hostSites \? \{ site: hostSites \} : \{\}\),\s*\}\)/);
    });

    it('the registry is the hosting stack’s own sites and routes', () => {
        expect(src).toMatch(/remote\.setSharedSites\(\{ sites: \(\) => hostingStack\.sites\.list\(\), routes: \(\) => hostingStack\.routes\(\), onChange: \(listener\) => hostingStack\.sites\.onChange\(listener\) \}\)/);
    });
});
