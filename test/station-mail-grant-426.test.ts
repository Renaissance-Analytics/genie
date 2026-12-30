import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CROSS_STATION_METHODS } from '../src/core/cross-station.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { CONTROL_METHODS, REMOTE_METHODS, inMemoryPair, parseMessage, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { stationLinkOver } from '../src/main/cross-station-link.js';
import { principalOf, verifyMemberGrant, type HostGrant, type TynnJwk } from '../src/main/relay-grant.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';

/*
 * THE MAIL GRANT (Tynn #426): a grant of its own kind, with which one workstation's host hands agent mail to another's. It
 * carries agent mail only, whatever the connection says of itself, and its holder is not the owner and not a guest.
 */

const STATION = '01m88dzykbnbx4kwj2ptpje92z';
const key = generateKeyPairSync('ed25519');
const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 't1' } as TynnJwk;
const MAIL = { cap: 'mail', scope: ['mail'], behalf: 'owner', src: 'owner', src_ws: STATION, sites: {}, cnf: { jkt: 'thumb' }, aud_role: 'pilot' };

function check(claims: Record<string, unknown>) {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 't1' });
    const body = b64({ aud: 'ws_target', exp: Math.floor(Date.now() / 1000) + 300, jti: 'g', sub: 'u1', name: 'builder', ...claims });
    return verifyMemberGrant(`${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), key.privateKey).toString('base64url')}`, { keys: [jwk], workstationId: 'ws_target' });
}
function grant(claims: Record<string, unknown>): HostGrant {
    const r = check(claims);
    if (!r.ok) throw new Error(r.reason);
    return r.grant;
}

describe('the mail grant, as this host reads it', () => {
    it('is somebody of its own kind: a named workstation, not the owner, not a guest of a workspace', () => {
        expect(principalOf(grant(MAIL), 'u1')).toEqual({ ok: true, principal: { label: 'builder', isOwner: false, workspaceId: null, readonly: true, station: STATION, mail: true } });
    });

    it('CONTROL: an ordinary grant never is', () => {
        const owner = principalOf(grant({ ...MAIL, cap: 'control', scope: ['host:all'] }), 'u1');
        expect(owner).toMatchObject({ ok: true, principal: { isOwner: true } });
        expect(owner.ok && 'mail' in owner.principal).toBe(false);
    });

    it('is taken for this machine\'s own Tynn account only', () => {
        for (const here of ['u2', '', null]) expect(principalOf(grant(MAIL), here)).toEqual({ ok: false, reason: "this workstation takes agent mail only from its owner's own workstations" });
    });

    it('on behalf of a relationship this host does not know is refused in words', () => {
        expect(principalOf(grant({ ...MAIL, behalf: 'relationship', rel: 'r1', src: 'relationship' }), 'u1')).toEqual({ ok: false, reason: 'this workstation has no such contact, so it takes no agent mail from it' });
    });

    it('is taken by a restricted workstation too', () => {
        expect(principalOf(grant({ ...MAIL, aud_role: 'drone' }), 'u1')).toMatchObject({ ok: true, principal: { mail: true } });
    });

    it.each([
        ['the scope of the whole computer', { scope: ['host:all'] }], ['a workspace beside it', { scope: ['mail', 'workspace:w'] }], ['its scope twice', { scope: ['mail', 'mail'] }], ['no scope', { scope: [] }],
        ['control with the mail scope', { cap: 'control' }], ['readonly with the mail scope', { cap: 'readonly' }],
        ['no workstation', { src_ws: undefined }], ['itself', { src_ws: 'ws_target' }], ['no key', { cnf: undefined }], ['a site', { sites: { s: 'browse' } }], ['nobody it is for', { behalf: undefined }], ['somebody unknown it is for', { behalf: 'everybody' }],
    ])('with %s is no grant', (_name, over) => {
        expect(check({ ...MAIL, ...over })).toEqual({ ok: false, reason: 'invalid grant claims' });
    });
});

let dir: string;
let accept: (c: ServerConnection) => void;
let host: RemoteHost;
let invoke: ReturnType<typeof vi.fn>;
let emit: (channel: string, payload: unknown) => void;
let handled: Array<{ method: string; station: string }>;
let asked: number;
let events: number;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-mail-grant-'));
    handled = []; asked = 0; events = 0;
    const listeners = new Set<(channel: string, payload: unknown) => void>();
    emit = (channel, payload) => { for (const l of listeners) l(channel, payload); };
    invoke = vi.fn(async () => ({ ok: true }));
    const api = { invoke, onEvent: (l: (channel: string, payload: unknown) => void) => { events += 1; listeners.add(l); return () => listeners.delete(l); }, workspaceOfAgent: () => 'ws' } as unknown as HostApi;
    const confirm = { ask: () => { asked += 1; return { id: 'a', expiresAt: Date.now() + 1000, answer: Promise.resolve('deny' as const) }; } } as unknown as ConstructorParameters<typeof RemoteHost>[0]['confirm'];
    host = new RemoteHost({ api, hostName: 'laptop', baton: new Baton(), devices: await DeviceStore.open(dir, { now: Date.now, random: () => 'x' }), pins: new PairingPins({ now: Date.now }), confirm,
        transport: { onConnection: (l) => { accept = l; return () => {}; } } });
    host.setCrossStation({ handle: async (method, _arg, from) => { handled.push({ method, station: from.station }); return { messageId: 'm' }; } });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const FROM = () => { const p = principalOf(grant(MAIL), 'u1'); if (!p.ok) throw new Error(p.reason); return p.principal; };

async function connect(preAuth: object, hello: Record<string, unknown> = {}) {
    const pair = inMemoryPair();
    const heard: WireMessage[] = [];
    pair.client.onMessage((t) => { const r = parseMessage(t); if (r.ok) heard.push(r.message); });
    const server = { ...pair.server, preAuth } as ServerConnection;
    accept(server);
    pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, ...hello }));
    await vi.waitFor(() => expect(heard.some((m) => m.kind === 'welcome' || m.kind === 'refused')).toBe(true));
    let id = 0;
    return {
        heard, server, client: pair.client,
        call: async (method: string, ...args: unknown[]) => {
            const mine = ++id;
            pair.client.send(JSON.stringify({ kind: 'call', id: mine, method, args }));
            await vi.waitFor(() => expect(heard.some((m) => m.kind === 'result' && m.id === mine)).toBe(true), { interval: 1 });
            return heard.find((m) => m.kind === 'result' && m.id === mine) as Extract<WireMessage, { kind: 'result' }>;
        },
    };
}

// What the other end says of itself changes nothing: a link of a host, a window, a phone, one with no word of it at all.
const HELLOS: Array<[string, Record<string, unknown>]> = [['a host', { capabilities: ['cross-station@1'] }], ['a window', { capabilities: [] }], ['a phone', { profile: 'mobile' }], ['nothing', {}]];

describe('a connection with a mail grant carries agent mail only', () => {
    it.each(HELLOS)('saying it is %s: mail is taken, with its workstation from the grant, and nobody is asked to let it in', async (_n, hello) => {
        const c = await connect(FROM(), hello);
        expect(c.heard[0]).toMatchObject({ kind: 'welcome', isOwner: false, readonly: true, mail: true });
        for (const method of CROSS_STATION_METHODS) expect(await c.call(method, {})).toMatchObject({ ok: true, value: { messageId: 'm' } });
        expect(handled).toEqual(CROSS_STATION_METHODS.map((method) => ({ method, station: STATION })));
        expect(await c.call('host.version')).toMatchObject({ ok: true });
        expect(asked).toBe(0);
    });

    it.each(HELLOS)('saying it is %s: every other call is refused, and none reaches Genie', async (_n, hello) => {
        const c = await connect(FROM(), hello);
        const mailOnly = new Set<string>([...CROSS_STATION_METHODS, 'host.version']);
        const others = [...REMOTE_METHODS, ...CONTROL_METHODS].filter((m) => !mailOnly.has(m));
        expect(others.length).toBeGreaterThan(200); // CONTROL: the list is the whole protocol.
        for (const method of others) expect([method, await c.call(method, 'ws', {}, 'x')]).toMatchObject([method, { ok: false, reason: expect.stringContaining('carries agent mail only') }]);
        expect(invoke).not.toHaveBeenCalled();
    });

    it.each(HELLOS)('saying it is %s: it hears no event, opens no site, is no person at this machine and drives nothing', async (_n, hello) => {
        const c = await connect(FROM(), hello);
        const before = c.heard.length;
        expect(events).toBe(0);
        emit('snapshot', { agents: [] });
        host.setCrossStation({ handle: async () => ({}) });
        await new Promise((r) => setTimeout(r, 20));
        expect(c.heard.length).toBe(before);
        expect(host.siteRefusal(c.server, 'tracker.gen')).toContain('carries agent mail only');
        expect(host.connections()).toEqual([]);
        expect(host.personFrom(STATION)).toBe(false);
    });

    it('a ticket of a Take Over window is no use to it', async () => {
        const c = await connect(FROM(), { companion: 'any' });
        expect(c.heard.some((m) => m.kind === 'welcome')).toBe(false);
        expect(c.heard.at(-1)).toMatchObject({ kind: 'refused' });
    });

    it('CONTROL: the owner\'s own connection is still taken as before', async () => {
        const c = await connect({ label: 'desk', isOwner: true, workspaceId: null, readonly: false, station: STATION });
        expect(c.heard[0]).toMatchObject({ kind: 'welcome', isOwner: true });
        expect('mail' in c.heard[0]!).toBe(false);
        expect(await c.call('snapshot')).toMatchObject({ ok: true });
        expect(await c.call('xstation.deliver', {})).toMatchObject({ ok: true });
        expect(host.connections()).toHaveLength(1);
    });

    it('CONTROL: a read-only guest hands over no mail, and still waits for the person here', async () => {
        const c = await connect({ label: 'kim', isOwner: false, workspaceId: null, readonly: true, station: STATION });
        expect(asked).toBe(1);
        expect(c.heard.some((m) => m.kind === 'welcome')).toBe(false);
    });
});

describe('the sending host takes that welcome as a link', () => {
    it('welcomed with a mail grant: it calls', async () => {
        const pair = inMemoryPair();
        accept({ ...pair.server, preAuth: FROM() } as ServerConnection);
        const link = await stationLinkOver(pair.client, { label: 'cloud', timeoutMs: 5_000 });
        await expect(link.call('xstation.deliver', {})).resolves.toEqual({ messageId: 'm' });
        link.close();
    });
});
