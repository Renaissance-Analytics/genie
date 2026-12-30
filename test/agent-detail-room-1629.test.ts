import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentDetailViews } from '../src/core/agent-push-wire.js';
import { LOCAL_UPLOAD_TTL_MS, MAX_OPEN_PAGES } from '../src/core/local-content.js';
import { LOCAL_EVENTS } from '../src/core/remote-protocol.js';
import { FULL_SAID_MS } from '../src/main/local-files-content.js';
import { resourceDoor } from './support/local-resource-door.js';

/*
 * AN AGENT'S DETAIL THE WINDOW HAS NO ROOM FOR WAITS (Tynn #1629). A window holds at most eight large answers at a time. The ninth was
 * refused, and asked for again at once, from within the refusal: the whole detail was built over and over, and the host did nothing else
 * until the oldest of the eight was ten minutes old.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { vi.useRealTimers(); for (const cleanup of cleanups.splice(0)) await cleanup(); });
/** Ends a call that would go on for ten minutes. */
const ENOUGH_MS = 3_000;
const row = 'x'.repeat(200_000);

/** The real door, host and connection over agents whose details are large. */
async function fixture() {
    const built: string[] = [], log: string[] = [], broken = new Set<string>(), state = new Map<string, string>(), changed = new Set<(id: string) => void>();
    let from = Infinity;
    const detailFor = (id: string) => {
        built.push(id);
        if (broken.has(id)) throw new RangeError('Maximum call stack size exceeded');
        // Small from then on, so it needs no place and the call ends.
        if (performance.now() - from > ENOUGH_MS) return { id, rows: [] };
        return { id, rows: [{ seq: 1, text: `${state.get(id) ?? 'first'} ${row}` }] };
    };
    const subscribe = (listener: (id: string) => void) => { changed.add(listener); return () => { changed.delete(listener); }; };
    const f = await resourceDoor(cleanups, { log: (line: string) => { log.push(line); } }, { detailFor, subscribeAgentRecords: subscribe });
    return {
        ...f, built, log, broken,
        clock: () => { from = performance.now(); },
        change: (id: string, to: string) => { state.set(id, to); for (const listener of changed) listener(id); },
    };
}
type Raw = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['raw']>>;
interface Sent { agentId: string; payload: { jsonContent?: { ref: string; blob: string } } }
const sentOf = (raw: Raw): Sent[] => raw.frames.flatMap((m) => (m.kind === 'event' && m.channel === LOCAL_EVENTS.agent ? [m.payload as Sent] : []));
const turns = async (n = 12) => { for (let i = 0; i < n; i += 1) await new Promise<void>((r) => setImmediate(r)); };
/** Eight agents' details are held, unread, and `more` others are watched. */
async function full(more: string[]) {
    const f = await fixture(), raw = await f.raw();
    for (let i = 0; i < MAX_OPEN_PAGES; i += 1) await raw.call('agent.watch', [`held-${i}`]);
    expect(sentOf(raw).map((s) => s.agentId), 'eight are held').toHaveLength(MAX_OPEN_PAGES);
    f.built.length = 0;
    f.clock();
    for (const id of more) await raw.call('agent.watch', [id]);
    return { ...f, raw, another: f.raw };
}
/** The start of a held detail, as a window reads it. */
async function textOf(raw: Raw, sent: Sent): Promise<string> {
    const opened = await raw.call('blob.open', ['features-json', sent.payload.jsonContent!.blob]) as unknown as { value: { id: string } };
    const read = await raw.call('blob.read', [opened.value.id, 0, 400]) as unknown as { value: { base64: string } };
    return Buffer.from(read.value.base64, 'base64').toString();
}
const release = (raw: Raw, at: number) => raw.call('content.release', [sentOf(raw)[at]!.payload.jsonContent!.ref]);
const got = (raw: Raw) => sentOf(raw).slice(MAX_OPEN_PAGES).map((s) => s.agentId);

describe('a ninth detail while eight are held', () => {
    it('is built once, and the host goes on at once', async () => {
        const f = await fixture(), raw = await f.raw();
        for (let i = 0; i < MAX_OPEN_PAGES; i += 1) await raw.call('agent.watch', [`held-${i}`]);
        f.built.length = 0;
        f.clock();
        let last = performance.now(), longest = 0;
        const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
        const until = performance.now() + 1_000;
        await raw.call('agent.watch', ['ninth']);
        while (performance.now() < until) await new Promise((r) => setTimeout(r, 5));
        clearInterval(beat);
        console.log(`MEASURED the ninth was built ${f.built.length} times; the longest hold was ${Math.round(longest)} ms`);
        expect(f.built).toEqual(['ninth']);
        expect(longest).toBeLessThan(500);
    });
    it('changes meanwhile build nothing', async () => {
        const { raw, built, change } = await full(['ninth']);
        for (let i = 0; i < 20; i += 1) { change('ninth', `state ${i}`); await new Promise((r) => setTimeout(r, 10)); }
        expect(built).toEqual(['ninth']);
        expect(got(raw)).toEqual([]);
    });
});

describe('it is sent when a place is free, whichever way that comes', () => {
    it('one was read and released', async () => {
        const { raw } = await full(['ninth']);
        await release(raw, 0);
        await vi.waitFor(() => expect(got(raw)).toEqual(['ninth']));
    });
    it('one was too old, and nobody asked for anything', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw } = await full(['ninth']);
        await vi.advanceTimersByTimeAsync(LOCAL_UPLOAD_TTL_MS - 1_000); await turns();
        expect(got(raw)).toEqual([]);
        await vi.advanceTimersByTimeAsync(2_000); await turns();
        expect(got(raw)).toEqual(['ninth']);
    });
    it('the connection ended: nothing more is built for it, and the next one has all its places', async () => {
        const { raw, built, change, another } = await full(['ninth']);
        built.length = 0;
        raw.transport.close(); await turns();
        change('ninth', 'later'); await new Promise((r) => setTimeout(r, 30));
        expect(built).toEqual([]);
        const next = await another();
        for (let i = 0; i < MAX_OPEN_PAGES; i += 1) await next.call('agent.watch', [i === 0 ? 'ninth' : `held-${i}`]);
        expect(sentOf(next)).toHaveLength(MAX_OPEN_PAGES);
        expect(sentOf(next)[0]!.agentId).toBe('ninth');
    });
    it('the connection ended while eight that changed lay unread: none is built for it again', async () => {
        const { raw, built, change } = await full([]);
        for (let i = 0; i < MAX_OPEN_PAGES; i += 1) change(`held-${i}`, 'later');
        await new Promise((r) => setTimeout(r, 120));
        expect(built, 'they wait until the window has read the first').toEqual([]);
        raw.transport.close(); await turns();
        await new Promise((r) => setTimeout(r, 120));
        expect(built).toEqual([]);
    });
    it('CONTROL: no place is free, so nothing is sent', async () => {
        const { raw } = await full(['ninth']);
        await new Promise((r) => setTimeout(r, 100));
        expect(got(raw)).toEqual([]);
    });
});

describe('several that wait', () => {
    it('each gets one place, in the order they came, as it stands then', async () => {
        const { raw, built, change } = await full(['a', 'b', 'c']);
        expect(built, 'each was tried once').toEqual(['a', 'b', 'c']);
        for (const to of ['second', 'third']) for (const id of ['c', 'b', 'a']) change(id, to);
        await raw.call('agent.watch', ['a']);
        await release(raw, 0);
        await vi.waitFor(() => expect(got(raw)).toEqual(['a']));
        await new Promise((r) => setTimeout(r, 60));
        expect(got(raw), 'one place, one detail').toEqual(['a']);
        await release(raw, 1); await release(raw, 2);
        await vi.waitFor(() => expect(got(raw)).toEqual(['a', 'b', 'c']));
        expect(built).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
        expect(await textOf(raw, sentOf(raw).at(-1)!)).toContain('third');
    });
    it('one place, three that were tried a moment ago: one is built, and the others keep their turn', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw, built } = await full(['a', 'b', 'c']);
        await release(raw, 0);
        await vi.advanceTimersByTimeAsync(200); await turns();
        expect(got(raw)).toEqual(['a']);
        expect(built).toEqual(['a', 'b', 'c', 'a']);
        await release(raw, 1); await vi.advanceTimersByTimeAsync(200); await turns();
        await release(raw, 2); await vi.advanceTimersByTimeAsync(200); await turns();
        expect(got(raw)).toEqual(['a', 'b', 'c']);
        expect(built).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
    });
    it('another takes the place before the first in line is sent: that one is still the first', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw } = await full(['a', 'b', 'c']);
        await release(raw, 0);
        await vi.advanceTimersByTimeAsync(10); await turns();
        await raw.call('agent.watch', ['new-1']); await raw.call('agent.watch', ['new-2']);
        expect(got(raw)).toEqual(['new-1']);
        await vi.advanceTimersByTimeAsync(200); await turns();
        for (let i = 1; i <= 4; i += 1) { await release(raw, i); await vi.advanceTimersByTimeAsync(200); await turns(); }
        expect(got(raw)).toEqual(['new-1', 'a', 'b', 'c', 'new-2']);
    });
    it('the first in line is no longer shown just before it is sent: the next one goes', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw } = await full(['a', 'b']);
        await release(raw, 0);
        await vi.advanceTimersByTimeAsync(10); await turns();
        await raw.call('agent.unwatch', ['a']);
        await vi.advanceTimersByTimeAsync(200); await turns();
        expect(got(raw)).toEqual(['b']);
    });
    it('one that is no longer shown gives up its turn', async () => {
        const { raw } = await full(['a', 'b']);
        await raw.call('agent.unwatch', ['a']);
        await release(raw, 0);
        await vi.waitFor(() => expect(got(raw)).toEqual(['b']));
    });
});

describe('one busy agent', () => {
    it('takes one place, however often it changes while the window does not read', async () => {
        const f = await fixture(), raw = await f.raw();
        await raw.call('agent.watch', ['busy']);
        for (let i = 0; i < 12; i += 1) { f.change('busy', `state-${i}`); await new Promise((r) => setTimeout(r, 60)); }
        console.log(`MEASURED one busy agent, nothing read: ${sentOf(raw).length} places, ${f.built.length} built`);
        expect(sentOf(raw)).toHaveLength(1);
        expect(f.built).toEqual(['busy']);
        await raw.call('agent.watch', ['other']);
        expect(sentOf(raw).map((s) => s.agentId)).toEqual(['busy', 'other']);
        await release(raw, 0);
        await vi.waitFor(() => expect(sentOf(raw).map((s) => s.agentId), 'what changed meanwhile is one more').toEqual(['busy', 'other', 'busy']));
        await new Promise((r) => setTimeout(r, 120));
        expect(f.built).toEqual(['busy', 'other', 'busy']);
    });
    it('changes many times while nothing is read, then goes quiet: the window ends on the newest', async () => {
        const f = await fixture(), raw = await f.raw();
        await raw.call('agent.watch', ['busy']);
        for (let i = 0; i < 100; i += 1) { f.change('busy', `state-${i}-end`); if (i % 10 === 0) await new Promise((r) => setTimeout(r, 15)); }
        await new Promise((r) => setTimeout(r, 100));
        expect(sentOf(raw)).toHaveLength(1);
        await release(raw, 0);
        await vi.waitFor(() => expect(sentOf(raw)).toHaveLength(2));
        await new Promise((r) => setTimeout(r, 200));
        expect(sentOf(raw), 'nothing comes after it').toHaveLength(2);
        expect(await textOf(raw, sentOf(raw)[1]!)).toContain('state-99-end');
    });
    it('does not take the place from one that waits', async () => {
        const { raw, change } = await full(['ninth']);
        for (let i = 0; i < MAX_OPEN_PAGES; i += 1) change(`held-${i}`, 'second');
        await new Promise((r) => setTimeout(r, 80));
        await release(raw, 0);
        await vi.waitFor(() => expect(got(raw)).toEqual(['ninth']));
        await release(raw, 1);
        await vi.waitFor(() => expect(got(raw)).toEqual(['ninth', 'held-0']));
    });
});

describe('one that cannot be built', () => {
    it('is tried again by itself, not at once, and the others go on', async () => {
        const f = await fixture(), raw = await f.raw();
        f.broken.add('bad');
        expect(await raw.call('agent.watch', ['bad'])).toMatchObject({ ok: true });
        await raw.call('agent.watch', ['good']);
        for (let i = 0; i < 10; i += 1) { f.change('bad', `state-${i}`); await new Promise((r) => setTimeout(r, 20)); }
        expect(sentOf(raw).map((s) => s.agentId)).toEqual(['good']);
        expect(f.built.filter((id) => id === 'bad'), 'changes do not make it try more often').toHaveLength(1);
        f.broken.clear();
        // Nothing changes any more.
        await vi.waitFor(() => expect(sentOf(raw).map((s) => s.agentId)).toEqual(['good', 'bad']), { timeout: 3_000 });
        expect(await textOf(raw, sentOf(raw)[1]!)).toContain('state-9');
    });
    it('for long: later each time, and no more once its window is gone', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const f = await fixture(), raw = await f.raw();
        f.broken.add('bad');
        await raw.call('agent.watch', ['bad']);
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        console.log(`MEASURED one that always fails, in five minutes: ${f.built.length} tries`);
        expect(f.built.length).toBeGreaterThan(5);
        expect(f.built.length).toBeLessThanOrEqual(13);
        raw.transport.close(); await turns();
        const until = f.built.length;
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(f.built.length).toBe(until);
    });
});

describe('a window that never reads', () => {
    it('holds back no other window, and no paired device', async () => {
        const { raw, another, change } = await full(['ninth']);
        const window = await another();
        for (const id of ['ninth', 'held-0', 'held-1']) await window.call('agent.watch', [id]);
        expect(sentOf(window).map((s) => s.agentId), 'each connection has places of its own').toEqual(['ninth', 'held-0', 'held-1']);
        const device = await another('tailnet');
        expect(await device.call('agent.watch', ['ninth'])).toMatchObject({ kind: 'result', ok: true });
        const heard = () => device.frames.filter((m) => m.kind === 'event' && m.channel === 'agent:ninth').length;
        const before = heard();
        change('ninth', 'second');
        await vi.waitFor(() => expect(heard()).toBeGreaterThan(before));
        await release(window, 0);
        await vi.waitFor(() => expect(sentOf(window).filter((s) => s.agentId === 'ninth')).toHaveLength(2));
        expect(got(raw), 'the first still has no place').toEqual([]);
    });
    it('is said in the log once, with counts only, and when that is over', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw, log } = await full(['ninth', 'tenth']);
        await vi.advanceTimersByTimeAsync(FULL_SAID_MS - 100);
        expect(log).toEqual([]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(log).toEqual(['window places full ms=5000 held=8 waiting=2 reads=0 calls=2']);
        await release(raw, 0);
        expect(log).toHaveLength(2);
        expect(log[1]).toMatch(/^window places free ms=\d+ held=7 waiting=2 reads=1 calls=2$/);
    });
    it('CONTROL: one that reads in time is not said', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const { raw, log } = await full([]);
        await vi.advanceTimersByTimeAsync(FULL_SAID_MS - 100);
        await release(raw, 0);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(log).toEqual([]);
    });
});

describe('the window itself', () => {
    async function page() {
        const f = await fixture(), c = await f.client();
        const views = new AgentDetailViews<{ id: string }, { text: string }>(c.agentWire as never), seen = new Map<string, string>();
        return { ...f, c, seen, show: (id: string) => views.subscribe(id, (d) => { seen.set(id, (d?.rows[0]?.text ?? 'none').split(' ')[0]!); }) };
    }
    it('shows twenty agents at once: every one arrives, and later changes too', async () => {
        const { built, seen, show, change, clock } = await page(), ids = Array.from({ length: 20 }, (_, i) => `agent-${i}`);
        clock();
        for (const id of ids) show(id);
        await vi.waitFor(() => expect([...seen.keys()].sort()).toEqual([...ids].sort()), { timeout: 10_000 });
        console.log(`MEASURED twenty agents at once: ${built.length} details built`);
        expect(built.length, 'at most twice each: refused, and sent').toBeLessThanOrEqual(40);
        for (const id of ids) change(id, 'later');
        await vi.waitFor(() => expect(new Set(seen.values())).toEqual(new Set(['later'])), { timeout: 10_000 });
    });
    it('a detail that went before it was read is asked for again, later each time, until one arrives', async () => {
        const { rewrite, calls, seen, show, change } = await page();
        let spoil = 1;
        rewrite.frame = (text) => { if (!text.includes(`"${LOCAL_EVENTS.agent}"`) || spoil === 0) return text; spoil -= 1; return text.replace(/"blob":"[^"]*"/, '"blob":"gone"'); };
        show('one');
        await vi.waitFor(() => expect(seen.get('one')).toBe('first'));
        const asked = () => calls.filter((m) => m.method === 'agent.watch' && m.args[0] === 'two').length;
        spoil = Infinity;
        show('two');
        for (let i = 0; i < 50; i += 1) { change('two', `state-${i}`); await new Promise((r) => setTimeout(r, 60)); }
        console.log(`MEASURED fifty changes in three seconds, none could be read: asked ${asked()} times`);
        expect(asked(), 'the first, at once, and after a second').toBe(3);
        spoil = 0;
        await vi.waitFor(() => expect(seen.get('two')).toBe('state-49'), { timeout: 8_000 });
        const until = asked();
        change('two', 'later');
        await vi.waitFor(() => expect(seen.get('two')).toBe('later'));
        expect(asked(), 'no more is asked').toBe(until);
    }, 20_000);
});
