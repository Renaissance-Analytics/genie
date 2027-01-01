import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PreAuth } from '../src/core/remote-protocol.js';
import { principalOf, verifyMemberGrant, type TynnJwk } from '../src/main/relay-grant.js';
import { PAIR_CONFIRM_MS } from '../src/core/pair-confirm.js';
import { door, settle, type Door } from './support/relay-door.js';

/**
 * WHO GETS INTO A COMPUTER (Tynn #1117): your own registered computers come in without asking, and everybody else who may
 * connect waits for Allow. Every kind of caller against every way in, each through the real grant check and the real door.
 */
const key = generateKeyPairSync('ed25519');
const jwk = { ...(key.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 't1' } as TynnJwk;
const WS = 'ws_studio', OWNER = 'u_owner';

function grantOf(claims: Record<string, unknown>) {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const body = `${b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 't1' })}.${b64({ aud: WS, exp: Math.floor(Date.now() / 1000) + 300, jti: 'g', sub: OWNER, name: 'Robin', cap: 'control', scope: ['host:all'], ...claims })}`;
    const checked = verifyMemberGrant(`${body}.${sign(null, Buffer.from(body), key.privateKey).toString('base64url')}`, { keys: [jwk], workstationId: WS });
    if (!checked.ok) throw new Error(checked.reason);
    return checked.grant;
}
const seat = (claims: Record<string, unknown>, signedIn: string | null = OWNER) => principalOf(grantOf(claims), signedIn, (rel, ws) => rel === 'rel_1' && ws === 'ws_contact');
const pre = (claims: Record<string, unknown>): PreAuth => { const r = seat(claims); if (!r.ok) throw new Error(r.reason); return r.principal; };

const LAPTOP = { src: 'owner', src_ws: 'ws_laptop' };
const PHONE = { src: 'owner' };
const given = (over: Record<string, unknown>) => ({ sub: 'u_kim', name: 'Kim', src: 'share', share_origin: 'member', ...over });
const MAIL = { cap: 'mail', scope: ['mail'], sites: {}, cnf: { jkt: 'k' } };

/** `in`: at once. `allow`: after Allow. Then what it may do: everything, as a guest of the whole computer or of one workspace, or mail only. */
const TABLE: ReadonlyArray<[caller: string, claims: Record<string, unknown>, how: 'in' | 'allow' | 'refused', as: 'owner' | 'guest of all' | 'guest of one' | 'mail' | null]> = [
    ['an own registered computer', LAPTOP, 'in', 'owner'],
    ['an own phone, browser or Genie that is not registered', PHONE, 'allow', 'owner'],
    ['a person given the whole computer', given({}), 'allow', 'guest of all'],
    ['a person given one workspace', given({ scope: ['workspace:design'] }), 'allow', 'guest of one'],
    ['a person given several workspaces', given({ scope: ['workspace:design', 'workspace:shop'] }), 'refused', null],
    ['somebody invited by mail', given({ src: 'invite', share_origin: undefined, scope: ['workspace:design'] }), 'allow', 'guest of one'],
    ['a share that came of a mail invite', given({ share_origin: 'invite', scope: ['workspace:design'] }), 'allow', 'guest of one'],
    ['a share that does not say where it came from', given({ share_origin: undefined, scope: ['workspace:design'] }), 'allow', 'guest of one'],
    ['a guest of the whole computer, not by link', given({ src: 'grant', share_origin: undefined }), 'allow', 'guest of all'],
    ['a guest with a share link', given({ share_origin: 'link', scope: ['workspace:design'] }), 'allow', 'guest of one'],
    ['somebody else Tynn calls the owner', { sub: 'u_kim', name: 'Kim', src: 'owner', src_ws: 'ws_kim' }, 'allow', 'guest of all'],
    ['an own computer that only brings mail', { ...MAIL, behalf: 'owner', src_ws: 'ws_cloud' }, 'in', 'mail'],
    ['a contact’s computer', { ...MAIL, sub: 'u_kim', behalf: 'relationship', rel: 'rel_1', src_ws: 'ws_contact' }, 'in', 'mail'],
    ['a computer that is no contact', { ...MAIL, sub: 'u_kim', behalf: 'relationship', rel: 'rel_2', src_ws: 'ws_other' }, 'refused', null],
];
/** A grant still says it to older Genies; here it changes nothing. */
const SAID = ['pilot', 'drone', undefined, 'something else'];

describe('who gets in, through Tynn', () => {
    let d: Door;
    beforeEach(async () => { d = await door(); });
    afterEach(async () => { await d.end(); });

    for (const [caller, claims, how, as] of TABLE) {
        it.each(SAID)(`${caller}: ${how === 'in' ? 'comes in at once' : how === 'allow' ? 'waits for Allow' : 'is refused'} (aud_role %s)`, async (aud_role) => {
            const r = seat({ ...claims, ...(aud_role ? { aud_role } : {}) });
            expect(r.ok).toBe(how !== 'refused');
            if (!r.ok) return;
            const c = d.connect(r.principal);
            const first = await c.hello({ kind: 'relay' });
            if (how === 'allow') {
                expect(first).toMatchObject([{ kind: 'pairing', host: 'studio', guest: true }]);
                expect(d.host.connections()).toEqual([]);
                expect(d.approvals.requests()).toHaveLength(1);
                d.approvals.answer(d.approvals.requests()[0]!.id, true);
            } else expect(d.approvals.requests()).toEqual([]);
            const welcome = [...first, ...(await c.taken())].find((m) => m.kind === 'welcome');
            expect(welcome).toMatchObject(as === 'owner' ? { isOwner: true, workspaceId: null, readonly: false }
                : as === 'guest of all' ? { isOwner: false, workspaceId: null, readonly: false }
                : as === 'guest of one' ? { isOwner: false, workspaceId: 'design', readonly: false } : { isOwner: false, readonly: true, mail: true });
        });
    }

    it('access that only looks stays that after Allow', async () => {
        const c = d.connect(pre(given({ cap: 'readonly' })));
        await c.hello({ kind: 'relay' });
        d.approvals.answer(d.approvals.requests()[0]!.id, true);
        expect((await c.taken()).find((m) => m.kind === 'welcome')).toMatchObject({ isOwner: false, readonly: true });
    });

    it('nobody signed in here: nobody is its owner, and nobody comes in without Allow', () => {
        expect(seat(LAPTOP, null)).toMatchObject({ ok: true, principal: { isOwner: false } });
    });
});

describe('an own device that is not a registered computer', () => {
    let d: Door;
    beforeEach(async () => { d = await door(); });
    afterEach(async () => { await d.end(); });

    it('is asked about as that, not as a guest, and gets nothing before the answer', async () => {
        const c = d.connect(pre(PHONE));
        await c.hello({ kind: 'relay' });
        const [asked] = d.approvals.requests();
        expect(asked).toMatchObject({ label: 'Robin', host: 'studio', own: true });
        expect(asked!.guest).toBeUndefined();
    });

    it('Deny and no answer keep it out, in words', async () => {
        const c = d.connect(pre(PHONE));
        await c.hello({ kind: 'relay' });
        d.approvals.answer(d.approvals.requests()[0]!.id, false);
        expect(await c.taken()).toEqual([{ kind: 'refused', reason: 'studio did not let you in.' }]);
        expect(c.closed()).toBe(true);
        const late = d.connect(pre(PHONE));
        await late.hello({ kind: 'relay' });
        d.clock.advance(PAIR_CONFIRM_MS);
        expect(await late.taken()).toEqual([{ kind: 'refused', reason: 'Nobody on studio answered within 2 minutes. Try again.' }]);
        expect(d.host.connections()).toEqual([]);
    });

    it('its host is refused for agent mail at once: nobody is asked', async () => {
        const c = d.connect(pre(PHONE));
        const said = await c.hello({ kind: 'relay' }, { capabilities: ['cross-station@1'] });
        expect(said).toMatchObject([{ kind: 'refused' }]);
        expect(d.approvals.requests()).toEqual([]);
        // CONTROL: a registered one's host is taken.
        expect(await d.connect(pre(LAPTOP)).hello({ kind: 'relay' }, { capabilities: ['cross-station@1'] })).toMatchObject([{ kind: 'welcome' }]);
    });
});

describe('the other ways in are as they were', () => {
    it('a PIN and Allow pair a device, and it comes back with its token', async () => {
        const d = await door();
        const c = d.connect();
        const { code } = d.host.issuePin();
        expect(await c.hello({ kind: 'pin', code })).toMatchObject([{ kind: 'pairing' }]);
        d.approvals.answer(d.approvals.requests()[0]!.id, true);
        const welcome = (await c.taken()).find((m) => m.kind === 'welcome') as { token?: string; isOwner: boolean };
        expect(welcome.isOwner).toBe(true);
        expect(await d.connect().hello({ kind: 'token', token: welcome.token })).toMatchObject([{ kind: 'welcome', isOwner: true }]);
        expect(d.approvals.requests()).toEqual([]);
        await d.end();
    });

    it('without a grant there is no way in by saying the relay', async () => {
        const d = await door();
        expect(await d.connect().hello({ kind: 'relay' })).toMatchObject([{ kind: 'refused' }]);
        await settle();
        await d.end();
    });
});
