import { afterEach, describe, expect, it, vi } from 'vitest';
import { remoteOffer } from '../src/core/protocol-version.js';
import { LOCAL_EVENTS } from '../src/core/remote-protocol.js';
import { AgentDetailViews } from '../src/core/agent-push-wire.js';
import { resourceDoor } from './support/local-resource-door.js';

/*
 * AN AGENT'S MAIL CROSSES ONCE (Tynn #1718). Each picture of an agent carried its last fifty mails with their whole text: 163 of 165 KB with
 * mails of 3,000 characters, sent again with every change of the agent. That large, a picture is not in the push itself but fetched by the
 * page, so a message just sent waited behind it.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
type Mail = { id: string; from: string; to: string; text: string; sentAt: string; readAt: string | null };
type Detail = { id: string; comms: readonly Mail[] | null; rows: readonly { seq: number; text: string }[] };
const mail = (n: number, readAt: string | null = 'read'): Mail => ({ id: `mail-${n}`, from: 'busy', to: 'other', text: `made-up mail ${n} ${'x'.repeat(3_000)}`, sentAt: `at ${n}`, readAt });
const fifty = (from = 0) => Array.from({ length: 50 }, (_, i) => mail(from + i));

/** The real door, host and page over one agent; what it says is set by the test, and every picture is a new object, as the host's are. */
async function page() {
    const changed = new Set<(id: string) => void>(), now: { comms: Mail[] | null; rows: { seq: number; text: string }[] } = { comms: fifty(), rows: [{ seq: 1, text: 'working' }] };
    const f = await resourceDoor(cleanups, {}, {
        detailFor: (id: string) => ({ id, comms: now.comms?.map((m) => ({ ...m })) ?? null, rows: now.rows }),
        subscribeAgentRecords: (listener: (id: string) => void) => { changed.add(listener); return () => { changed.delete(listener); }; },
    });
    const sizes = () => f.serialized.filter((t) => t.includes(`"${LOCAL_EVENTS.agent}"`)).map((t) => ({ bytes: t.length, held: t.includes('"jsonContent"') }));
    return { ...f, now, sizes, change: () => { for (const listener of changed) listener('busy'); } };
}
async function shown(f: Awaited<ReturnType<typeof page>>) {
    const c = await f.client(), views = new AgentDetailViews<{ id: string; comms: readonly Mail[] | null }, { seq: number; text: string }>(c.agentWire as never);
    const seen: Detail[] = [];
    views.subscribe('busy', (d) => { if (d) seen.push(d as Detail); });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    return { seen, last: () => seen.at(-1)! };
}

describe('the page of this computer', () => {
    it('gets the mail with the first picture, and a new row alone after that, in the push itself', async () => {
        const f = await page(), w = await shown(f);
        expect(w.last().comms).toEqual(f.now.comms);
        const before = f.sizes().length;
        f.now.rows = [...f.now.rows, { seq: 2, text: 'the message sent' }];
        f.change();
        await vi.waitFor(() => expect(w.last().rows.at(-1)?.text).toBe('the message sent'));
        const after = f.sizes().slice(before);
        console.log(`MEASURED the push with the new row: ${JSON.stringify(after)}`);
        expect(after).toHaveLength(1);
        expect(after[0]!.held, 'nothing to fetch').toBe(false);
        expect(after[0]!.bytes).toBeLessThan(2_000);
        expect(w.last().comms, 'the page still has all of it').toEqual(f.now.comms);
        expect(w.last().comms, 'and the very same list: nothing is drawn anew').toBe(w.seen.at(-2)!.comms);
    });
    it('a new mail, one that was read, and one that left the fifty: each is as the host has it, and only what changed crosses', async () => {
        const f = await page(), w = await shown(f), kept = w.last().comms![5];
        const before = f.sizes().length;
        f.now.comms = [...f.now.comms!.slice(1), mail(50, null)];
        f.change();
        await vi.waitFor(() => expect(w.last().comms).toEqual(f.now.comms));
        f.now.comms = f.now.comms.map((m) => (m.id === 'mail-50' ? { ...m, readAt: 'later' } : m));
        f.change();
        await vi.waitFor(() => expect(w.last().comms!.at(-1)!.readAt).toBe('later'));
        expect(w.last().comms).toEqual(f.now.comms);
        expect(w.last().comms![4], 'an unchanged mail is the same object').toBe(kept);
        for (const s of f.sizes().slice(before)) { expect(s.held).toBe(false); expect(s.bytes).toBeLessThan(8_000); }
    });
    it('no mail read any more, and mail again', async () => {
        const f = await page(), w = await shown(f);
        f.now.comms = null; f.change();
        await vi.waitFor(() => expect(w.last().comms).toBeNull());
        f.now.comms = [mail(1)]; f.change();
        await vi.waitFor(() => expect(w.last().comms).toEqual([mail(1)]));
        f.now.comms = []; f.change();
        await vi.waitFor(() => expect(w.last().comms).toEqual([]));
    });
});

describe('a page from before this', () => {
    it('is sent all of it every time, as before', async () => {
        const f = await page(), raw = await f.raw();
        const sent = () => raw.frames.flatMap((m) => (m.kind === 'event' && m.channel === LOCAL_EVENTS.agent ? [m.payload as { payload: { jsonContent?: { ref: string }; detail?: Detail } }] : []));
        f.now.comms = [mail(1), mail(2)];
        await raw.call('agent.watch', ['busy']);
        await vi.waitFor(() => expect(sent()).toHaveLength(1));
        f.change();
        await vi.waitFor(() => expect(sent()).toHaveLength(2));
        expect(sent()[1]!.payload.detail!.comms).toEqual(f.now.comms);
    });
});

describe('a window of another machine, and a phone', () => {
    it.each([['window', false], ['phone', true]])('%s: the mail comes with the answer, and a push with a new row does not carry it again', async (_what, mobile) => {
        const f = await page(), { track, build, schema, minSchema, capabilities } = remoteOffer('client');
        const raw = await f.raw('tailnet', mobile, { track, build, schema, minSchema, capabilities });
        const first = await raw.call('agent.watch', ['busy', {}]) as unknown as { value: { detail: Detail } };
        expect(first.value.detail.comms!.length).toBeGreaterThan(0);
        const pushes = () => raw.frames.filter((m) => m.kind === 'event' && m.channel === 'agent:busy').map((m) => JSON.stringify(m));
        f.now.rows = [...f.now.rows, { seq: 2, text: 'the message sent' }];
        f.change();
        await vi.waitFor(() => expect(pushes().some((t) => t.includes('the message sent'))).toBe(true));
        const with2 = pushes().find((t) => t.includes('the message sent'))!;
        expect(with2.length).toBeLessThan(2_000);
    });
});
