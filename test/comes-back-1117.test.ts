import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMES_BACK_MS } from '../src/core/pair-confirm.js';
import type { PreAuth } from '../src/core/remote-protocol.js';
import { DeviceLinkService } from '../src/main/device-link-service.js';
import { PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { HOST_GIVE_UP_MS } from '../src/renderer/host-reconnect.js';
import { door, type Door, type Wire } from './support/relay-door.js';

/**
 * A CONNECTION THAT DROPS FOR A MOMENT COMES BACK (Tynn #1117). An own device that is not a registered computer waits for Allow
 * at each connection. The same connection is the one that proves the same key again, soon after it was lost: it goes on
 * without another Allow. Nobody else does.
 */
const PHONE: PreAuth = { label: 'Robin', isOwner: true, workspaceId: null, readonly: false, key: 'key-1' };
const LAPTOP: PreAuth = { label: 'Robin', isOwner: true, workspaceId: null, readonly: false, station: 'ws_laptop' };
const KIM: PreAuth = { label: 'Kim', isOwner: false, workspaceId: 'design', readonly: false, guest: 'guest-1' };

describe('at the computer', () => {
    let d: Door;
    beforeEach(async () => { d = await door(); });
    afterEach(async () => { await d.end(); });
    const comes = async (who: PreAuth): Promise<[Wire, string]> => { const c = d.connect(who); const said = await c.hello({ kind: 'relay' }); return [c, said.at(-1)!.kind]; };
    const letIn = async (who: PreAuth): Promise<Wire> => {
        const [c, kind] = await comes(who);
        expect(kind).toBe('pairing');
        d.approvals.answer(d.approvals.requests().at(-1)!.id, true);
        expect((await c.taken()).some((m) => m.kind === 'welcome')).toBe(true);
        return c;
    };
    const lose = async (c: Wire) => { c.close(); await c.taken(); };

    it('the same key soon after: in at once, as the owner, and nobody is asked', async () => {
        await lose(await letIn(PHONE));
        d.clock.advance(COMES_BACK_MS);
        const [c, kind] = await comes(PHONE);
        expect(kind).toBe('welcome');
        expect(d.approvals.requests()).toEqual([]);
        expect(d.host.connections()).toMatchObject([{ label: 'Robin', isOwner: true }]);
        // Each loss has its own time, and being here uses none of it.
        d.clock.advance(10 * COMES_BACK_MS);
        await lose(c);
        d.clock.advance(COMES_BACK_MS);
        expect((await comes(PHONE))[1]).toBe('welcome');
    });

    it('before this computer has noticed the loss as well', async () => {
        await letIn(PHONE);
        expect((await comes(PHONE))[1]).toBe('welcome');
    });

    it('later than that it waits for Allow again', async () => {
        await lose(await letIn(PHONE));
        d.clock.advance(COMES_BACK_MS + 1);
        expect((await comes(PHONE))[1]).toBe('pairing');
    });

    it('another key, or none, waits for Allow', async () => {
        await lose(await letIn(PHONE));
        expect((await comes({ ...PHONE, key: 'key-2' }))[1]).toBe('pairing');
        const { key: _none, ...bare } = PHONE;
        await lose(await letIn(bare));
        expect((await comes(bare))[1]).toBe('pairing');
    });

    it('with less than it was let in with, or more, it waits for Allow', async () => {
        await lose(await letIn({ ...PHONE, readonly: true }));
        expect((await comes(PHONE))[1]).toBe('pairing');
    });

    it('a guest waits each time, whatever key they prove', async () => {
        await lose(await letIn(KIM));
        expect((await comes(KIM))[1]).toBe('pairing');
        const keyed = { ...KIM, key: 'key-9' };
        await lose(await letIn(keyed));
        expect((await comes(keyed))[1]).toBe('pairing');
        // Nor does the key of a device that was let in help a guest.
        await letIn(PHONE);
        expect((await comes({ ...KIM, key: 'key-1' }))[1]).toBe('pairing');
    });

    it('denied, or not answered, nothing is kept', async () => {
        const [c] = await comes(PHONE);
        d.approvals.answer(d.approvals.requests()[0]!.id, false);
        await c.taken();
        expect((await comes(PHONE))[1]).toBe('pairing');
    });

    it('ended rather than lost, it waits for Allow: its access was taken back, or this computer was locked', async () => {
        let end: ((ended?: true) => void) | null = null;
        const c = d.connect(PHONE, undefined, (l) => { end = l; });
        await c.hello({ kind: 'relay' });
        d.approvals.answer(d.approvals.requests()[0]!.id, true);
        await c.taken();
        end!(true);
        await letIn(PHONE);
        d.host.setMachineLock({ tynn: 'tynn.example', url: 'https://tynn.example' });
        d.host.setMachineLock(null);
        expect((await comes(PHONE))[1]).toBe('pairing');
    });

    it('nobody signed in to Tynn here any more: nothing is kept', async () => {
        await lose(await letIn(PHONE));
        d.host.forgetLetIn();
        expect((await comes(PHONE))[1]).toBe('pairing');
    });

    it('CONTROL: a registered computer is never asked about, and needs no key', async () => {
        expect((await comes(LAPTOP))[1]).toBe('welcome');
    });
});

describe('at the device', () => {
    it('the time is the one its window dials again for', () => { expect(COMES_BACK_MS).toBe(HOST_GIVE_UP_MS); });

    function device() {
        const s = { now: 1_000_000, signedIn: true, reached: true };
        const keys: string[] = [];
        const members: Array<{ hear: (text: string) => void; drop: () => void }> = [];
        const service = new DeviceLinkService({
            tokens: {} as never, socket: (() => { throw new Error('no socket'); }) as never, log: () => {}, send: () => {}, now: () => s.now,
            relay: {
                signedIn: () => s.signedIn, keypair: () => PopKeypair.generate(),
                mint: async (_id: string, jwk: { x: string }) => { keys.push(jwk.x); return { ok: true, token: 'g', relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: 'K' } as never; },
                open: async ({ pop }: { pop: PopKeypair }) => {
                    if (!s.reached) { pop.discard(); return { ok: false, reason: 'no network' } as never; }
                    const messages = new Set<(t: string) => void>(), closes = new Set<() => void>();
                    // As the real one does: the key it was given is gone with the connection, and proves itself before that.
                    const drop = () => { pop.discard(); for (const l of [...closes]) l(); };
                    expect(pop.prove('n', 'ws', 's').jwk).toEqual(pop.publicJwk);
                    members.push({ hear: (text) => { for (const l of messages) l(text); }, drop });
                    return { ok: true, transport: { send: () => {}, onMessage: (l: (t: string) => void) => { messages.add(l); return () => {}; }, onClose: (l: () => void) => { closes.add(l); return () => {}; }, close: drop, closedBecause: () => null, openSite: async () => ({ ok: false, reason: 'x' }) } as unknown as RelayMemberTransport };
                },
            },
        } as never);
        const open = async (owner = 'w1', id = 'ws_studio') => { const r = await service.openRelay(owner, id); if (!r.ok) throw new Error('not opened'); const m = members.at(-1)!; return { channel: r.channel, drop: m.drop, welcome: () => m.hear(JSON.stringify({ kind: 'welcome', connectionId: 'c', host: 'studio', isOwner: true })) }; };
        return { s, keys, service, open };
    }

    it('proves the same key after a drop, and a new one once that time is over', async () => {
        const t = device();
        const a = await t.open(); a.welcome(); a.drop();
        t.s.now += COMES_BACK_MS;
        const b = await t.open(); b.welcome(); b.drop();
        expect(t.keys[1]).toBe(t.keys[0]);
        t.s.now += COMES_BACK_MS + 1;
        await t.open();
        expect(t.keys[2]).not.toBe(t.keys[0]);
    });

    it('tries that fail before it is back use nothing up, and give it no more time', async () => {
        const t = device();
        const a = await t.open(); a.welcome(); a.drop();
        t.s.reached = false;
        for (let i = 0; i < 3; i += 1) await expect(t.open()).rejects.toThrow('not opened');
        t.s.reached = true;
        // Reached, and lost again before it was let in.
        (await t.open()).drop();
        t.s.now += COMES_BACK_MS;
        await t.open();
        expect(new Set(t.keys).size).toBe(1);
        t.s.now += 1;
        await t.open();
        expect(new Set(t.keys).size).toBe(2);
    });

    it('each window and each computer has its own, and one that was never let in keeps none', async () => {
        const t = device();
        const a = await t.open(); a.welcome(); a.drop();
        await t.open('w2'); await t.open('w1', 'ws_desk');
        expect(new Set(t.keys).size).toBe(3);
        const u = device();
        const b = await u.open(); b.drop();
        await u.open();
        expect(u.keys[1]).not.toBe(u.keys[0]);
    });

    it('a person who disconnects, a window that closes and a sign-out end it', async () => {
        for (const end of ['close', 'window', 'sign-out'] as const) {
            const t = device();
            const a = await t.open(); a.welcome();
            if (end === 'close') t.service.close('w1', a.channel);
            else if (end === 'window') t.service.dropOwner('w1');
            else { a.drop(); t.s.signedIn = false; await expect(t.open()).rejects.toThrow(); t.s.signedIn = true; }
            await t.open();
            expect(t.keys.at(-1), end).not.toBe(t.keys[0]);
        }
    });

    it('the key is not in memory longer than it is of use', async () => {
        vi.useFakeTimers();
        try {
            const t = device();
            const a = await t.open(); a.welcome(); a.drop();
            expect(vi.getTimerCount()).toBe(1);
            await vi.advanceTimersByTimeAsync(COMES_BACK_MS + 1);
            expect(vi.getTimerCount()).toBe(0);
            // The clock the service reads stands still here: only the timer can have thrown it away.
            await t.open();
            expect(t.keys[1]).not.toBe(t.keys[0]);
        } finally { vi.useRealTimers(); }
    });
});
