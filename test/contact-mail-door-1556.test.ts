import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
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
