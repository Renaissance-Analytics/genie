import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CROSS_STATION_METHODS, NotNow } from '../src/core/cross-station.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, parseMessage, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { StationLater, StationRefused } from '../src/main/cross-station-host.js';
import { stationLinkOver } from '../src/main/cross-station-link.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type ContactMailPort, type HostApi } from '../src/main/remote-host.js';
import { principalOf, verifyMemberGrant, type HostGrant, type TynnJwk } from '../src/main/relay-grant.js';
import { mintContactGrant } from '../src/main/host-contacts.js';

/*
 * THE DOOR FOR MAIL OF A CONTACT (Tynn #1556): a mail grant made on behalf of a relationship lets a host in for that
 * relationship and that workstation only, and only while this workstation knows it.
 */
const key = generateKeyPairSync('ed25519');
const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 't1' } as TynnJwk;
const CLAIMS = { cap: 'mail', scope: ['mail'], behalf: 'relationship', rel: 'rel1', src: 'relationship', src_ws: 'ws-harbour', sites: {}, cnf: { jkt: 'thumb' }, aud_role: 'pilot' };
function check(over: Record<string, unknown>) {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 't1' });
    const body = b64({ aud: 'ws_target', exp: Math.floor(Date.now() / 1000) + 300, jti: 'g', sub: 'mara', name: 'Mara', ...CLAIMS, ...over });
    return verifyMemberGrant(`${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), key.privateKey).toString('base64url')}`, { keys: [jwk], workstationId: 'ws_target' });
}
const grant = (over: Record<string, unknown> = {}): HostGrant => { const r = check(over); if (!r.ok) throw new Error(r.reason); return r.grant; };
const knows = (rel: string, station: string) => rel === 'rel1' && station === 'ws-harbour';

describe('a mail grant on behalf of a relationship', () => {
    it('is let in for its relationship and its workstation, as mail and nothing more, with nobody signed in here', () => {
        for (const here of ['u1', null]) expect(principalOf(grant(), here, knows)).toEqual({ ok: true, principal: { label: 'Mara', isOwner: false, workspaceId: null, readonly: true, station: 'ws-harbour', mail: true, relationship: 'rel1' } });
    });
    it('is let in by a restricted workstation too', () => {
        expect(principalOf(grant({ aud_role: 'drone' }), null, knows)).toMatchObject({ ok: true });
    });
    it.each([['another relationship', { rel: 'rel2' }], ['another workstation', { src_ws: 'ws-other' }]])('is refused for %s', (_n, over) => {
        expect(principalOf(grant(over), 'u1', knows)).toMatchObject({ ok: false });
    });
    it('is refused by a host that knows of no relationships', () => {
        expect(principalOf(grant(), 'u1')).toMatchObject({ ok: false });
    });
    it('is no grant without its relationship, nor is an owner’s with one', () => {
        for (const rel of [undefined, '', 7]) expect(check({ rel })).toEqual({ ok: false, reason: 'invalid grant claims' });
        expect(check({ behalf: 'owner', src: 'owner' })).toEqual({ ok: false, reason: 'invalid grant claims' });
    });
});

describe('the host behind that door', () => {
    async function calls(contactMail: ContactMailPort | null) {
        const dir = await mkdtemp(join(tmpdir(), 'genie-contact-door-'));
        const own: string[] = [];
        let accept: (c: ServerConnection) => void = () => {};
        const api = { invoke: vi.fn(), onEvent: () => () => {}, workspaceOfAgent: () => 'ws' } as unknown as HostApi;
        const confirm = { ask: () => { throw new Error('nobody is asked'); } } as unknown as ConstructorParameters<typeof RemoteHost>[0]['confirm'];
        new RemoteHost({ api, hostName: 'laptop', baton: new Baton(), devices: await DeviceStore.open(dir, { now: Date.now, random: () => 'x' }), pins: new PairingPins({ now: Date.now }), confirm, transport: { onConnection: (l) => { accept = l; return () => {}; } },
            crossStation: { handle: async (method) => { own.push(method); return {}; } }, ...(contactMail ? { contactMail } : {}) });
        const who = principalOf(grant(), null, knows);
        if (!who.ok) throw new Error(who.reason);
        const pair = inMemoryPair();
        const heard: WireMessage[] = [];
        pair.client.onMessage((t) => { const r = parseMessage(t); if (r.ok) heard.push(r.message); });
        accept({ ...pair.server, preAuth: who.principal } as ServerConnection);
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' } }));
        [...CROSS_STATION_METHODS, 'snapshot'].forEach((method, id) => pair.client.send(JSON.stringify({ kind: 'call', id: id + 1, method, args: [{ from: { station: 'ws-desk' } }] })));
        await vi.waitFor(() => expect(heard.filter((m) => m.kind === 'result')).toHaveLength(CROSS_STATION_METHODS.length + 1));
        await rm(dir, { recursive: true, force: true });
        return { own, codes: heard.flatMap((m) => (m.kind === 'result' && !m.ok ? [m.code] : [])), results: heard.flatMap((m) => (m.kind === 'result' ? [m] : [])).sort((a, b) => Number(a.id) - Number(b.id)).map((m) => m.ok) };
    }

    it('hands a contact’s mail to the contacts’ half, with what the grant proved, and never to the owner’s', async () => {
        const got: unknown[] = [];
        const { own, results } = await calls({ handle: async (method, _arg, from) => { got.push([method, from]); return {}; } });
        expect(got).toEqual(CROSS_STATION_METHODS.map((m) => [m, { station: 'ws-harbour', relationship: 'rel1' }]));
        expect(own).toEqual([]);
        expect(results).toEqual([true, true, true, false]);
    });
    it('takes none while there is no such half', async () => {
        expect(await calls(null)).toMatchObject({ own: [], results: [false, false, false, false] });
    });
    it('says "not now, for this message" with a word of its own, and any other trouble with none', async () => {
        const { codes } = await calls({ handle: async (method) => { if (method === 'xstation.deliver') throw new NotNow('that agent cannot take mail right now'); throw new Error('the disk is full'); } });
        expect(codes.filter((c) => c !== undefined)).toEqual(['later']);
    });
});

describe('what the sending host makes of the answer', () => {
    /** The other host answers each call with this. */
    async function answered(answer: object): Promise<unknown> {
        const pair = inMemoryPair();
        pair.server.onMessage((t) => {
            const m = JSON.parse(t) as { kind: string; id: number };
            if (m.kind === 'hello') pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c', host: 'Harbour PC', isOwner: false, readonly: true, mail: true }));
            if (m.kind === 'call') pair.server.send(JSON.stringify({ kind: 'result', id: m.id, ok: false, reason: 'x', ...answer }));
        });
        const link = await stationLinkOver(pair.client, { label: 'desk', timeoutMs: 5_000 });
        try { return await link.call('xstation.deliver', {}).then(() => 'taken', (error: unknown) => error); } finally { link.close(); }
    }
    it('"later" is for this message alone, and is no refusal for good', async () => {
        const error = await answered({ code: 'later' });
        expect(error).toBeInstanceOf(StationLater);
        expect(error).not.toBeInstanceOf(StationRefused);
    });
    // What a Genie from before this word makes of it, too: its reader leaves out a code it does not know.
    it.each([[{ code: 'a-word-from-a-newer-genie' }], [{}]])('%j: a code it does not know, or none, is kept and tried again', async (answer) => {
        const error = await answered(answer);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(StationRefused);
    });
    it.each(['no-address', 'scope'])('%s is a refusal for good', async (code) => {
        expect(await answered({ code })).toBeInstanceOf(StationRefused);
    });
});

describe('a mail connection that the other host ends', () => {
    it.each([['This device was removed in Tynn, so the connection ended. Sign in again to use it.'], [null]])('is said with its words (%s)', async (words) => {
        const pair = inMemoryPair();
        pair.server.onMessage((text) => {
            const parsed = parseMessage(text);
            const m = parsed.ok ? (parsed.message as { kind: string }) : { kind: '' };
            if (m.kind === 'hello') pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c', host: 'Harbour PC', isOwner: false, readonly: true, mail: true }));
            if (m.kind === 'call') pair.server.close();
        });
        const link = await stationLinkOver(Object.assign(pair.client, { closedBecause: () => words }), { label: 'desk', timeoutMs: 5_000 });
        const said = words ?? 'the connection to that workstation closed';
        await expect(link.call('xstation.deliver', {})).rejects.toThrow(said);
        await expect(link.call('xstation.deliver', {})).rejects.toThrow(said);
    });
});

describe('asking Tynn for it', () => {
    const POP = { kty: 'OKP', crv: 'Ed25519', x: 'abc' } as const;
    it('is asked with this workstation’s key, for that relationship', async () => {
        const asked: unknown[] = [];
        const answer = await mintContactGrant(async (...a) => { asked.push(a); return { status: 201, body: { token: 't', workstation_id: 'ws-harbour', relay_endpoint: 'wss://relay.example', host_public_key: 'pk' } }; }, 'rel/1', POP);
        expect(asked).toEqual([['POST', '/relationships/rel%2F1/mail-grant', { pop_jwk: POP }]]);
        expect(answer).toEqual({ token: 't', workstationId: 'ws-harbour', relayEndpoint: 'wss://relay.example', hostPublicKey: 'pk' });
    });
    it.each([[409, { message: 'No agents of these two workstations are connected now.' }], [503, {}], [404, null], [201, { token: 't' }], [201, null]])('%s without a grant throws, in words', async (status, body) => {
        await expect(mintContactGrant(async () => ({ status, body }), 'r', POP)).rejects.toThrow(/\w+ \w+/);
    });
});
