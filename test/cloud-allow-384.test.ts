import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PAIR_CONFIRM_MS } from '../src/core/pair-confirm.js';
import type { PreAuth } from '../src/core/remote-protocol.js';
import { door, type Door, type Wire } from './support/relay-door.js';

/**
 * ALLOW WHERE NOBODY SITS (Tynn #1117, #384): on a cloud workstation its owner answers from their own connected Genie. Only
 * there, only the owner with full control on one of their registered computers, and one answer counts.
 */
const OWNER: PreAuth = { label: 'Robin', isOwner: true, workspaceId: null, readonly: false, station: 'ws_laptop' };
const KIM: PreAuth = { label: 'Kim', isOwner: false, workspaceId: 'design', readonly: false, guest: 'guest-1' };
const requestsIn = (value: unknown): Array<{ id: string; host: string; label: string }> => (value as { remote: { pairRequests: Array<{ id: string; host: string; label: string }> } }).remote.pairRequests;

describe('a cloud workstation', () => {
    let d: Door;
    beforeEach(async () => { d = await door('aion'); d.host.setAlwaysOn(); });
    afterEach(async () => { await d.end(); });
    const come = async (who: PreAuth, more: Record<string, unknown> = {}): Promise<Wire> => { const c = d.connect(who); await c.hello({ kind: 'relay' }, more); return c; };
    const sees = async (c: Wire) => { const r = await c.call('features.snapshot'); return r.ok ? requestsIn(r.value) : []; };
    const answer = (c: Wire, id: string, allow = true) => c.call('features.act', { kind: 'remote.answerPair', id, allow });

    it('its connected owner is shown who asks, at once, and lets them in', async () => {
        const owner = await come(OWNER);
        await owner.taken();
        const kim = d.connect(KIM);
        expect(await kim.hello({ kind: 'relay' })).toEqual([{ kind: 'pairing', host: 'aion', expiresAt: 1_000_000 + PAIR_CONFIRM_MS, guest: true }]);
        const pushed = (await owner.taken()).filter((m) => m.kind === 'event' && m.channel === 'features');
        expect(pushed.length).toBeGreaterThan(0);
        const [asked] = await sees(owner);
        expect(asked).toMatchObject({ host: 'aion', label: 'Kim' });
        expect(await answer(owner, asked!.id)).toMatchObject({ ok: true });
        expect((await kim.taken()).find((m) => m.kind === 'welcome')).toMatchObject({ isOwner: false, workspaceId: 'design' });
        expect(await sees(owner)).toEqual([]);
    });

    it('an own device that is not registered waits for that too', async () => {
        const owner = await come(OWNER);
        const phone = await come({ label: 'Robin', isOwner: true, workspaceId: null, readonly: false });
        const [asked] = await sees(owner);
        expect(asked).toMatchObject({ own: true });
        await answer(owner, asked!.id, false);
        expect(await phone.taken()).toEqual([{ kind: 'refused', reason: 'aion did not let you in.' }]);
    });

    it('one answer counts: the second is told so', async () => {
        const one = await come(OWNER), two = await come({ ...OWNER, station: 'ws_desk' });
        await come(KIM);
        const id = (await sees(one))[0]!.id;
        expect(await answer(one, id, false)).toMatchObject({ ok: true });
        expect(await answer(two, id, true)).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer waiting/) });
        expect(d.host.connections().filter((c) => c.label === 'Kim')).toEqual([]);
    });

    it('with no owner connected the one who asks is told that and nothing else, and an owner who comes later answers', async () => {
        const kim = d.connect(KIM);
        expect(await kim.hello({ kind: 'relay' })).toEqual([{ kind: 'pairing', host: 'aion', expiresAt: 1_000_000 + PAIR_CONFIRM_MS, guest: true, nobodyThere: true }]);
        const owner = await come(OWNER);
        const [asked] = await sees(owner);
        await answer(owner, asked!.id);
        expect((await kim.taken()).some((m) => m.kind === 'welcome')).toBe(true);
    });

    it('who waits hears it when an owner comes, and when the last one goes', async () => {
        const kim = await come(KIM);
        const pairing = { kind: 'pairing', host: 'aion', expiresAt: 1_000_000 + PAIR_CONFIRM_MS, guest: true };
        const one = await come(OWNER);
        expect(await kim.taken()).toEqual([pairing]);
        // A second one changes nothing for them, nor does one of two going.
        const two = await come({ ...OWNER, station: 'ws_desk' });
        one.close(); await one.taken();
        expect(await kim.taken()).toEqual([]);
        d.clock.advance(30_000);
        two.close(); await two.taken();
        expect(await kim.taken()).toEqual([{ ...pairing, nobodyThere: true }]);
        // One who cannot answer is nobody to wait for.
        await come({ ...OWNER, readonly: true });
        expect(await kim.taken()).toEqual([]);
    });

    it('nobody came to answer: the words say so', async () => {
        const kim = await come(KIM);
        d.clock.advance(PAIR_CONFIRM_MS);
        expect(await kim.taken()).toEqual([{ kind: 'refused', reason: 'No owner of aion was connected to let you in. Try again later.' }]);
    });

    it('a device that pairs with a PIN is not one of them: its owner is not shown it from afar, and does not answer it', async () => {
        const owner = await come(OWNER);
        const device = d.connect();
        expect(await device.hello({ kind: 'pin', code: d.pins.issue().code })).toMatchObject([{ kind: 'pairing' }]);
        const id = d.approvals.requests()[0]!.id;
        expect(await sees(owner)).toEqual([]);
        expect(await answer(owner, id)).toMatchObject({ ok: false, reason: 'that is no answer to somebody who waits here' });
        expect(d.approvals.requests().map((r) => r.id)).toEqual([id]);
        expect(await device.taken()).toEqual([]);
    });

    it('nobody else sees who asks, and nobody else answers', async () => {
        const others: Array<[string, Wire]> = [];
        const letIn = async (who: PreAuth): Promise<Wire> => { const c = await come(who); const r = d.approvals.requests(); d.approvals.answer(r[r.length - 1]!.id, true); await c.taken(); return c; };
        others.push(['a guest with full control', await letIn({ label: 'Lee', isOwner: false, workspaceId: null, readonly: false, guest: 'guest-2' })]);
        others.push(['a guest of one workspace', await letIn({ ...KIM, label: 'Ada', guest: 'guest-3' })]);
        others.push(['the owner who may only look', await come({ ...OWNER, readonly: true })]);
        others.push(['the owner on a device that is not registered', await letIn({ label: 'Robin', isOwner: true, workspaceId: null, readonly: false })]);
        others.push(['the owner’s phone page', await come(OWNER, { profile: 'mobile' })]);
        const kim = await come(KIM);
        const id = d.approvals.requests()[0]!.id;
        for (const [who, c] of others) {
            expect(await sees(c).catch(() => []), who).toEqual([]);
            expect(await answer(c, id), who).toMatchObject({ ok: false });
        }
        expect(d.approvals.requests().map((r) => r.id)).toEqual([id]);
        expect(await kim.taken()).toEqual([]);
        // CONTROL: the owner with full control on a registered computer does both.
        const owner = await come(OWNER);
        expect(await sees(owner)).toHaveLength(1);
        expect(await answer(owner, id)).toMatchObject({ ok: true });
    });
});

describe('a computer somebody sits at', () => {
    it('is answered on its own screen only, its connected owner included', async () => {
        const d = await door();
        const owner = d.connect(OWNER);
        await owner.hello({ kind: 'relay' });
        const kim = d.connect(KIM);
        expect(await kim.hello({ kind: 'relay' })).toEqual([{ kind: 'pairing', host: 'studio', expiresAt: 1_000_000 + PAIR_CONFIRM_MS, guest: true }]);
        const r = await owner.call('features.snapshot');
        expect(r.ok && requestsIn(r.value)).toEqual([]);
        expect(await owner.call('features.act', { kind: 'remote.answerPair', id: d.approvals.requests()[0]!.id, allow: true })).toMatchObject({ ok: false });
        expect(d.approvals.requests()).toHaveLength(1);
        await d.end();
    });
});
