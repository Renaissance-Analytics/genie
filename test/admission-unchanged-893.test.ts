import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { principalOf, verifyMemberGrant, type TynnJwk } from '../src/main/relay-grant.js';

/**
 * WHO A HOST ADMITS DOES NOT CHANGE WITH THE WORDS (Tynn #893; coordinator ruling 2026-12-16: "Keep admission EXACTLY as
 * today"). Removing Pilot/Drone from Genie renames the branch on Tynn's role; it must not move anyone across it. Each
 * caller below is admitted or refused exactly as on main (2c67c335b), for both role values Tynn signs into `aud_role`
 * and for a grant that names none. The role values here are Tynn's API data, as Tynn sends them.
 */
const key = generateKeyPairSync('ed25519');
const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 't1' } as TynnJwk;
const WS = 'ws_target';
const OWNER = 'u_owner';

function grant(claims: Record<string, unknown>) {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 't1' });
    const body = b64({ aud: WS, exp: Math.floor(Date.now() / 1000) + 300, jti: 'g', sub: OWNER, cap: 'control', scope: ['host:all'], ...claims });
    const checked = verifyMemberGrant(`${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), key.privateKey).toString('base64url')}`, { keys: [jwk], workstationId: WS });
    if (!checked.ok) throw new Error(checked.reason);
    return checked.grant;
}

type Outcome = 'owner' | 'guest' | 'refused';
const CALLERS: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['the owner from one of the owner\'s registered machines', { src: 'owner', src_ws: 'ws_laptop' }],
    ['the owner from an unbound device or a browser', { src: 'owner' }],
    ['a member share', { sub: 'u_guest', src: 'share', share_origin: 'member', scope: ['workspace:design'] }],
    ['an email-invite share', { sub: 'u_guest', src: 'share', share_origin: 'invite', scope: ['workspace:design'] }],
    ['an invite grant', { sub: 'u_guest', src: 'invite', scope: ['workspace:design'] }],
    ['a share of unknown origin', { sub: 'u_guest', src: 'share', scope: ['workspace:design'] }],
    ['a share-link guest', { sub: 'u_guest', src: 'share', share_origin: 'link', scope: ['workspace:design'] }],
    ['a whole-host guest by grant', { sub: 'u_guest', src: 'grant', scope: ['host:all'] }],
];
/** main's answers, read off relay-grant.ts at 2c67c335b: [the role Tynn calls primary, restricted, none said]. */
const MAIN: Readonly<Record<string, readonly [Outcome, Outcome, Outcome]>> = {
    'the owner from one of the owner\'s registered machines': ['owner', 'owner', 'owner'],
    'the owner from an unbound device or a browser': ['owner', 'refused', 'refused'],
    'a member share': ['guest', 'refused', 'refused'],
    'an email-invite share': ['guest', 'refused', 'refused'],
    'an invite grant': ['guest', 'refused', 'refused'],
    'a share of unknown origin': ['guest', 'refused', 'refused'],
    'a share-link guest': ['guest', 'guest', 'guest'],
    'a whole-host guest by grant': ['guest', 'refused', 'refused'],
};
const ROLES: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['Tynn\'s primary role', { aud_role: 'pilot' }],
    ['Tynn\'s restricted role', { aud_role: 'drone' }],
    ['no role said', {}],
];

function outcomeOf(claims: Record<string, unknown>): Outcome {
    const r = principalOf(grant(claims), OWNER);
    if (!r.ok) return 'refused';
    return r.principal.isOwner ? 'owner' : 'guest';
}

describe('admission is exactly as on main, for both Tynn role values', () => {
    for (const [caller, claims] of CALLERS) {
        ROLES.forEach(([role, roleClaims], i) => {
            it(`${caller}, ${role}: ${MAIN[caller]![i]}`, () => expect(outcomeOf({ ...claims, ...roleClaims })).toBe(MAIN[caller]![i]));
        });
    }

    it('a refusal still says why, in words a person can act on', () => {
        const r = principalOf(grant({ sub: 'u_guest', src: 'share', share_origin: 'member', scope: ['workspace:design'], aud_role: 'drone' }), OWNER);
        expect(r.ok).toBe(false);
        expect((r as { reason: string }).reason).toMatch(/share link/);
        const o = principalOf(grant({ src: 'owner', aud_role: 'drone' }), OWNER);
        expect((o as { reason: string }).reason).toMatch(/paired machines/);
    });
});
