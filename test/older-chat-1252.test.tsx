// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatThreadFrom, type ChatDetail, type MailLike } from '../src/core/chat-view.js';
import { CHAT_LIVE_LINES, chatWindowStart } from '../src/core/chat-window.js';
import { CHAT_FILL_LINES, type OlderAsk, type OlderPages, type OlderReply } from '../src/core/older-chat.js';
import { ledgerRow, type TimedEvent } from '../src/core/stream-view.js';
import type { GenieBridge } from '../src/renderer/bridge.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { needsOlder, OlderChat, useOlderChat } from '../src/renderer/older-chat.js';

/**
 * THE CHAT GOES BACK TO THE FIRST MESSAGE (Tynn #1252): what the window does with the pages core/thread-pages.ts reads. The
 * ledger it is given can hold no message at all (thousands of tool rows), and then its mail cards were all the chat showed.
 *
 * happy-dom has no layout, so the boxes are given to it: every message 100 px high, one under the other, moved by the
 * scroller's `scrollTop`. The pixels of a real window are the pictures' (scripts/ui-shots-cdp.mjs, with a real wheel).
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    box = document.createElement('div');
    document.body.appendChild(box);
    root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); });

const A = 'agent_a';
const T0 = Date.UTC(2026, 10, 1);
const at = (p: number): number => T0 + p * 1000;
const say = (p: number, text = `message ${p}`): TimedEvent => ({ id: `${A}:h${p}`, event: { kind: 'message', speaker: p % 2 ? 'you' : 'agent', peerName: null, text }, at: at(p) });
const tool = (p: number): TimedEvent => ({ id: `${A}:h${p}`, event: { kind: 'tool', toolCallId: `c${p}`, name: 'Bash', title: 'step', status: 'completed', toolKind: null, rawInput: null }, at: at(p) });
const marker = (count = 9): TimedEvent => ({ id: `${A}:earlier`, event: { kind: 'earlier', count, turns: 0 }, at: null });
const span = (from: number, to: number, make: (p: number) => TimedEvent = say): TimedEvent[] => Array.from({ length: to - from }, (_, i) => make(from + i));
/** The owner's ledger: cut, and only tool rows in it. */
const busy = [marker(), ...span(1000, 1400, tool)];
const mail = (p: number): MailLike => ({ id: `mail${p}`, from: 'agent_w', to: A, text: `mail at ${p}`, sentAt: new Date(at(p)).toISOString(), readAt: null } as MailLike);
const detail = (rows: readonly TimedEvent[], comms: MailLike[] = [], id = A): ChatDetail => ({ agent: { id, name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: null, rows, comms });
const pages = (over: Partial<OlderPages>): OlderPages => ({ agentId: A, rows: [], more: true, loading: false, problem: null, paged: false, ...over });
const view = (d: ChatDetail, older?: OlderPages, lines = CHAT_LIVE_LINES) => chatThreadFrom(d, A, [], Date.now, lines, null, older);
const settle = async (): Promise<void> => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };

/** A log of `rows`, answered a page of `size` rows at a time; every ask kept, each held until let go when `hold`. */
function fakeLog(rows: readonly TimedEvent[], size = 100) {
    const asks: OlderAsk[] = [];
    const state = { hold: false, fail: null as string | null };
    const held: (() => void)[] = [];
    const place = (r: TimedEvent): number => Number(/:h(\d+)$/.exec(r.id)![1]);
    const ask = async (_id: string, a: OlderAsk): Promise<OlderReply> => {
        asks.push(a);
        if (state.hold) await new Promise<void>((go) => held.push(go));
        if (state.fail !== null) return { ok: false, reason: state.fail };
        const all = rows.filter((r) => place(r) < Number(a.before ?? Infinity) && place(r) >= (a.from ?? 0));
        const some = all.slice(-size);
        return { ok: true, rows: some, before: some.length < all.length ? place(some[0]!) : a.from ?? null };
    };
    return { asks, state, ask, letGo: () => { for (const go of held.splice(0)) go(); } };
}

describe('the thread', () => {
    it('never the mail alone while the log may hold what was said: loading until a page has it', () => {
        const d = detail(busy, [mail(1200)]);
        // Before the pages were ever asked about, and while the first is on its way.
        for (const older of [pages({ agentId: null, more: false }), pages({ loading: true })]) {
            const v = view(d, older);
            expect(v.loaded).toBe(false);
            expect(v.messages).toEqual([]);
        }
        const v = view(d, pages({ rows: span(1, 200), more: false, paged: true }));
        expect(v.loaded).toBe(true);
        expect(v.messages.map((m) => m.id)).toEqual([...span(1, 200).map((r) => r.id), 'mail1200']);
        expect(v.beginning).toBe(true);
        expect(v.earlier).toBe(false);
    });

    it('CONTROL: a log with no message in it at all shows its mail once that is known; a whole ledger never waits', () => {
        expect(view(detail(busy, [mail(1200)]), pages({ more: false, paged: true })).messages.map((m) => m.id)).toEqual(['mail1200']);
        const whole = view(detail(span(1, 5), [mail(3)]), pages({ more: false }));
        expect(whole.loaded).toBe(true);
        expect(whole.messages).toHaveLength(5);
        expect(whole.beginning).toBeUndefined();
    });

    it('mail from before the first message here is earlier history until the beginning is reached', () => {
        const d = detail(busy, [mail(50), mail(1200)]);
        expect(view(d, pages({ rows: span(100, 300), paged: true })).messages.map((m) => m.id)).not.toContain('mail50');
        expect(view(d, pages({ rows: span(100, 300), more: false, paged: true })).messages[0]!.id).toBe('mail50');
    });

    it('a page that failed is said, and the chat is not left loading; more is offered while there is more', () => {
        const failed = view(detail(busy, [mail(1200)]), pages({ problem: 'the disk said no' }));
        expect(failed).toMatchObject({ loaded: true, earlierProblem: 'the disk said no', messages: [] });
        expect(view(detail(busy), pages({ rows: span(1, 200), loading: true }))).toMatchObject({ earlier: true, earlierLoading: true });
    });

    it('another agent’s pages are never put in front of this one’s ledger', () => {
        expect(view(detail(busy), pages({ agentId: 'agent_b', rows: span(1, 200) })).messages).toEqual([]);
    });

    it('a long mail takes one line of the window, as it is drawn, so mail does not push out what was said', () => {
        const long = { text: 'line\n'.repeat(400), who: 'mail' };
        expect(chatWindowStart([{ text: 'said' }, long, long, long], 500)).toBe(0);
        // CONTROL: the same words as a reply do fill it.
        expect(chatWindowStart([{ text: 'said' }, { text: long.text }, { text: long.text }], 500)).toBe(1);
    });

    it('a ledger that could not be read says that in the stream, not that 0 rows are not shown', () => {
        expect(ledgerRow(marker(0)).main).toBe('The earlier recorded rows could not be read');
        expect(ledgerRow(marker(12)).main).toBe('12 earlier recorded rows are not shown');
    });
});

describe('the pages', () => {
    it('one at a time, back to the first message, and then none', async () => {
        const log = fakeLog(span(1, 1000), 400);
        const chat = new OlderChat(log.ask);
        chat.sync(A, busy);
        expect(chat.pages).toMatchObject({ agentId: A, more: true, paged: false });
        chat.load();
        chat.load();
        expect(chat.pages.loading).toBe(true);
        expect(log.asks).toEqual([{ before: 1000 }]);
        await settle();
        for (let i = 0; i < 5; i += 1) { chat.load(); await settle(); }
        expect(log.asks).toEqual([{ before: 1000 }, { before: 600 }, { before: 200 }]);
        expect(chat.pages).toMatchObject({ more: false, loading: false, paged: true });
        expect(chat.pages.rows.map((r) => r.id)).toEqual(span(1, 1000).map((r) => r.id));
        // A push that moves nothing asks nothing.
        chat.sync(A, [...busy, tool(1400)]);
        expect(chat.pages.rows).toHaveLength(999);
    });

    it('a restart moves the ledger on: the rows between are read, and the pages stay', async () => {
        const log = fakeLog(span(1, 3000), 700);
        const chat = new OlderChat(log.ask);
        chat.sync(A, busy);
        chat.load();
        await settle();
        chat.sync(A, [marker(), ...span(2500, 2600, tool)]);
        await settle();
        expect(log.asks.slice(1)).toEqual([{ before: 2500, from: 1000 }, { before: 1800, from: 1000 }, { before: 1100, from: 1000 }]);
        expect(chat.pages.rows.map((r) => r.id)).toEqual(span(300, 2500).map((r) => r.id));
        expect(chat.pages).toMatchObject({ more: true, loading: false });
        // And on from where the pages had come to.
        chat.load();
        await settle();
        expect(log.asks.at(-1)).toEqual({ before: 300 });
    });

    it('a gap that cannot be read starts the pages again rather than leaving a hole in the conversation', async () => {
        const log = fakeLog(span(1, 3000), 700);
        const chat = new OlderChat(log.ask);
        chat.sync(A, busy);
        chat.load();
        await settle();
        log.state.fail = 'gone';
        chat.sync(A, [marker(), ...span(2500, 2600, tool)]);
        await settle();
        expect(chat.pages).toMatchObject({ rows: [], more: true, loading: false });
        log.state.fail = null;
        chat.load();
        await settle();
        expect(chat.pages.rows.at(-1)!.id).toBe(`${A}:h2499`);
    });

    it('an answer for the chat before is thrown away; a failure waits for Try again', async () => {
        const log = fakeLog(span(1, 1000));
        const chat = new OlderChat(log.ask);
        log.state.hold = true;
        chat.sync(A, busy);
        chat.load();
        chat.sync('agent_b', busy);
        log.letGo();
        await settle();
        expect(chat.pages).toMatchObject({ agentId: 'agent_b', rows: [], paged: false });
        log.state.hold = false;
        log.state.fail = 'the disk said no';
        chat.load();
        await settle();
        expect(chat.pages).toMatchObject({ problem: 'the disk said no', loading: false });
        const asked = log.asks.length;
        chat.load();
        expect(log.asks).toHaveLength(asked);
        log.state.fail = null;
        chat.retry();
        await settle();
        expect(chat.pages).toMatchObject({ problem: null });
        expect(chat.pages.rows).toHaveLength(100);
    });

    it('asks by itself for a few screenfuls, and for more only when the person pages back', () => {
        const some = pages({ rows: span(1000 - CHAT_FILL_LINES, 1000) });
        expect(needsOlder(pages({}), busy, CHAT_LIVE_LINES)).toBe(true);
        expect(needsOlder(some, busy, CHAT_LIVE_LINES)).toBe(false);
        expect(needsOlder(some, busy, CHAT_LIVE_LINES * 2)).toBe(true);
        expect(needsOlder(pages({}), [marker(), ...span(1000, 1000 + CHAT_FILL_LINES)], CHAT_LIVE_LINES)).toBe(false);
        for (const none of [pages({ more: false }), pages({ loading: true }), pages({ problem: 'no' })]) expect(needsOlder(none, busy, CHAT_LIVE_LINES)).toBe(false);
    });
});

/** What App does with it: the pages in front of the ledger, the lines the flyout asks for. */
function Chat({ bridge, rows, comms }: { bridge: GenieBridge; rows: readonly TimedEvent[]; comms: MailLike[] }) {
    const [lines, setLines] = useState(CHAT_LIVE_LINES);
    const [d, setD] = useState(() => detail(rows, comms));
    if (d.rows !== rows) setD(detail(rows, comms));
    const older = useOlderChat(bridge, d, lines);
    return <ChatFlyout thread={view(d, older.pages, lines) as ChatThread} onWindowLines={setLines} onRetryEarlier={older.retry} onSend={() => {}} onClose={() => {}} widthStorage={null} />;
}
const bridgeOf = (ask: (id: string, a: OlderAsk) => Promise<OlderReply>): GenieBridge => ({ agents: { olderMessages: ask } }) as unknown as GenieBridge;
const shown = (): string[] => [...box.querySelectorAll<HTMLElement>('[data-chat-message]')].map((m) => m.dataset['chatMessage']!);
const top = (): HTMLElement | null => box.querySelector<HTMLElement>('[data-chat-earlier]');
const scroller = (): HTMLElement => box.querySelector<HTMLElement>('[data-chat-scroll]')!;
const HIGH = 100, FRAME = 600;
/** Every message 100 px high, one under the other. */
function layOut(): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const i = this.dataset['chatMessage'] === undefined ? -1 : shown().indexOf(this.dataset['chatMessage']);
        const y = i === -1 ? 0 : i * HIGH - scroller().scrollTop;
        return { top: y, bottom: y + (i === -1 ? FRAME : HIGH), left: 0, right: 0, width: 0, height: HIGH, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    const el = scroller();
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => shown().length * HIGH });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => FRAME });
}
const wheelTo = (y: number): void => act(() => { scroller().scrollTop = y; scroller().dispatchEvent(new Event('scroll')); });
const placeOf = (id: string): number => shown().indexOf(id) * HIGH - scroller().scrollTop;
const flush = async (): Promise<void> => { await act(async () => { await settle(); }); };

describe('the chat', () => {
    it('after a restart: loading, never the mail alone, then the last of what was said', async () => {
        const log = fakeLog(span(1, 1000), 200);
        log.state.hold = true;
        await act(async () => { root.render(<Chat bridge={bridgeOf(log.ask)} rows={busy} comms={[mail(1200)]} />); await settle(); });
        expect(shown()).toEqual([]);
        expect(box.querySelector('[data-chat-loading]')).not.toBeNull();
        log.letGo();
        await flush();
        // The mail is one line, named by what it stands under (Tynn #1772).
        expect(shown()).toEqual([...span(800, 1000).map((r) => r.id), `mail after ${span(800, 1000).at(-1)!.id}`]);
        expect(top()!.textContent).toContain('Earlier messages · show more');
        // It asked once: the rest is there when the person wants it.
        expect(log.asks).toHaveLength(1);
    });

    it('scrolled to the top: loading is said, the message being read keeps its place, and the beginning is said', async () => {
        // Ten lines each: 99 messages are more than a chat holds at first.
        const all = span(901, 1000, (p) => say(p, Array.from({ length: 10 }, (_, i) => `message ${p}, line ${i}`).join('\n')));
        const log = fakeLog(all, 40);
        await act(async () => { root.render(<Chat bridge={bridgeOf(log.ask)} rows={busy} comms={[]} />); await settle(); });
        layOut();
        log.state.hold = true;
        wheelTo(0);
        await flush();
        expect(top()!.dataset['chatEarlier']).toBe('loading');
        expect(top()!.getAttribute('role')).toBe('status');
        expect(top()!.textContent).toContain('Loading earlier messages');
        // The reader moves on a little while it loads: that is the place kept, not where they were when they asked.
        wheelTo(250);
        const reading = shown()[2]!;
        expect(placeOf(reading)).toBe(-50);
        log.letGo();
        await flush();
        log.letGo();
        await flush();
        expect(shown()).toHaveLength(99);
        expect(placeOf(reading)).toBe(-50);
        log.state.hold = false;
        wheelTo(0);
        await flush();
        expect(shown()).toEqual(all.map((r) => r.id));
        expect(box.querySelector('[data-chat-beginning]')!.textContent).toBe('Start of the conversation');
        expect(top()).toBeNull();
    });

    it('at the end of the chat, older messages arriving leave it at its end', async () => {
        const log = fakeLog(span(1, 1000), 90);
        log.state.hold = true;
        await act(async () => { root.render(<Chat bridge={bridgeOf(log.ask)} rows={busy} comms={[]} />); await settle(); });
        layOut();
        log.letGo();
        await flush();
        expect(scroller().scrollTop).toBe(shown().length * HIGH);
        log.letGo();
        await flush();
        expect(shown()).toHaveLength(180);
        expect(scroller().scrollTop).toBe(180 * HIGH);
    });

    it('a page that could not be read: the reason, and a Fancy Try again that reads it', async () => {
        const log = fakeLog(span(1, 1000), 200);
        log.state.fail = 'the disk said no';
        await act(async () => { root.render(<Chat bridge={bridgeOf(log.ask)} rows={busy} comms={[mail(1200)]} />); await settle(); });
        expect(shown()).toEqual([]);
        expect(top()!.dataset['chatEarlier']).toBe('problem');
        expect(top()!.textContent).toContain('Earlier messages could not be loaded: the disk said no');
        const again = box.querySelector<HTMLButtonElement>('[data-chat-earlier-retry]')!;
        expect(again.hasAttribute('data-react-fancy-button')).toBe(true);
        expect([...again.classList]).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
        log.state.fail = null;
        act(() => again.click());
        await flush();
        expect(shown()).toHaveLength(201);
    });
});
