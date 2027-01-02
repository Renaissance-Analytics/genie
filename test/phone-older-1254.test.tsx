// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MailLike } from '../src/core/chat-view.js';
import { MOBILE_TAIL } from '../src/core/mobile-wire.js';
import { PHONE_PAGE, type OlderAsk, type OlderReply } from '../src/core/older-chat.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import type { AgentDetail, GenieBridge } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { usePhoneOlder } from '../src/renderer/older-chat.js';

/**
 * THE PHONE'S CHAT GOES BACK TO THE FIRST MESSAGE (Tynn #1254). A phone is sent the newest 200 rows of an agent's ledger; a
 * busy agent's are all tool rows, so its chat said "Nothing yet." or showed mail alone. happy-dom has no layout, so every
 * message is given 100 px; a real browser's touch scroll is scripts/mobile-proof/drive-pages.mjs.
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
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); g.IS_REACT_ACT_ENVIRONMENT = false; });

const A = 'agent_a';
const at = (p: number): number => Date.UTC(2026, 10, 1) + p * 1000;
const say = (p: number): TimedEvent => ({ id: `${A}:h${p}`, event: { kind: 'message', speaker: p % 2 ? 'you' : 'agent', peerName: null, text: `message ${p}` }, at: at(p) });
const tool = (p: number): TimedEvent => ({ id: `${A}:h${p}`, event: { kind: 'tool', toolCallId: `c${p}`, name: 'Bash', title: 'step', status: 'completed', toolKind: null, rawInput: null }, at: at(p) });
const span = (from: number, to: number, make: (p: number) => TimedEvent = say): TimedEvent[] => Array.from({ length: to - from }, (_, i) => make(from + i));
/** What the phone is sent of a busy agent: its newest 200 rows, not one a message. */
const busy = span(1000, 1000 + MOBILE_TAIL, tool);
const mail = { id: 'mail1100', from: 'agent_w', to: A, text: 'a mail', sentAt: new Date(at(1100)).toISOString(), readAt: null } as MailLike;
const detail = (rows: readonly TimedEvent[], comms: MailLike[] = []): AgentDetail => ({
    agent: { id: A, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/tynn' },
    session: { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null },
    rows, comms, turns: 1, cost: null, refusal: null,
} as unknown as AgentDetail);
const settle = async (): Promise<void> => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };

/** A log answered 40 rows at a time; every ask kept, each held until let go when `hold`. */
function fakeLog(rows: readonly TimedEvent[]) {
    const asks: OlderAsk[] = [];
    const state = { hold: false, refuse: null as OlderReply | null };
    const held: (() => void)[] = [];
    const place = (r: TimedEvent): number => Number(/:h(\d+)$/.exec(r.id)![1]);
    const ask = async (_id: string, a: OlderAsk): Promise<OlderReply> => {
        asks.push(a);
        if (state.hold) await new Promise<void>((go) => held.push(go));
        if (state.refuse !== null) return state.refuse;
        const all = rows.filter((r) => place(r) < Number(a.before ?? Infinity));
        const some = all.slice(-40);
        return { ok: true, rows: some, before: some.length < all.length ? place(some[0]!) : null };
    };
    return { asks, state, ask, letGo: () => { for (const go of held.splice(0)) go(); } };
}
const bridgeOf = (ask: (id: string, a: OlderAsk) => Promise<OlderReply>): GenieBridge => ({ agents: { olderMessages: ask } }) as unknown as GenieBridge;

const noop = () => {};
/** What MobileApp does with it. */
function Phone({ bridge, d }: { bridge: GenieBridge; d: AgentDetail }) {
    const older = usePhoneOlder(bridge, d);
    return <MobileAgent detail={d} older={older} sending={false} onBack={noop} onSend={noop} onStart={noop} onResumeLimit={noop} />;
}
const open = (bridge: GenieBridge, d: AgentDetail): Promise<void> => act(async () => { root.render(<Phone bridge={bridge} d={d} />); await settle(); });
const flush = (): Promise<void> => act(async () => { await settle(); });
const scroller = (): HTMLElement => box.querySelector<HTMLElement>('[data-mobile-panel="chat"]')!;
const shown = (): string[] => [...box.querySelectorAll<HTMLElement>('[data-chat-message]')].map((m) => m.dataset['chatMessage']!);
const top = (): HTMLElement | null => box.querySelector<HTMLElement>('[data-chat-earlier]');
const HIGH = 100, FRAME = 600;
function layOut(): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const i = this.dataset['chatMessage'] === undefined ? -1 : shown().indexOf(this.dataset['chatMessage']);
        const y = i === -1 ? 0 : i * HIGH - scroller().scrollTop;
        return { top: y, bottom: y + (i === -1 ? FRAME : HIGH), left: 0, right: 0, width: 0, height: HIGH, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    Object.defineProperty(scroller(), 'scrollHeight', { configurable: true, get: () => shown().length * HIGH });
    Object.defineProperty(scroller(), 'clientHeight', { configurable: true, get: () => FRAME });
}
const swipeTo = (y: number): void => act(() => { scroller().scrollTop = y; scroller().dispatchEvent(new Event('scroll')); });
const placeOf = (id: string): number => shown().indexOf(id) * HIGH - scroller().scrollTop;

describe('the phone’s chat of a busy agent', () => {
    it('after a restart: loading, never "Nothing yet." and never the mail alone, then the last of what was said, in small requests', async () => {
        const log = fakeLog(span(1, 1000));
        log.state.hold = true;
        await open(bridgeOf(log.ask), detail(busy, [mail]));
        expect(box.querySelector('[data-mobile-chat-loading]')).not.toBeNull();
        expect(box.textContent).not.toContain('Nothing yet');
        expect(shown()).toEqual([]);
        log.state.hold = false;
        log.letGo();
        await flush();
        // The mail is in the line that stands under the last thing said (Tynn #1772): one line, and it is the entry in it.
        expect(shown()).toEqual([...span(920, 1000).map((r) => r.id), `mail after ${A}:h999`]);
        act(() => { box.querySelector<HTMLElement>('[data-action="mail-line"]')!.click(); });
        expect([...box.querySelectorAll<HTMLElement>('[data-mail-entry]')].map((e) => e.dataset['mailEntry'])).toEqual(['mail1100']);
        expect(log.asks).toEqual([{ before: 1000, ...PHONE_PAGE }, { before: 960, ...PHONE_PAGE }]);
        expect(top()!.dataset['chatEarlier']).toBe('more');
    });

    it('rows so large that a phone is sent fewer of them: what came before is asked for all the same', async () => {
        const log = fakeLog(span(1, 1000));
        await open(bridgeOf(log.ask), { ...detail(span(1000, 1050, tool)), rowsBefore: 2_000 });
        expect(log.asks[0]).toEqual({ before: 1000, ...PHONE_PAGE });
        expect(shown().at(-1)).toBe(`${A}:h999`);
    });

    it('CONTROL: an agent with fewer rows than a phone holds asks nothing, and its chat is as it was', async () => {
        const log = fakeLog([]);
        await open(bridgeOf(log.ask), detail(span(1, 20)));
        expect(shown()).toHaveLength(19);
        expect(log.asks).toEqual([]);
        expect(top()).toBeNull();
        expect(box.querySelector('[data-chat-beginning]')).toBeNull();
    });

    it('at the end of its chat it stays there when a row comes in far above the last one while an old one goes (Tynn #1718)', async () => {
        const log = fakeLog([]), rows = span(1, 40);
        await open(bridgeOf(log.ask), detail(rows.filter((_, i) => i !== 20)));
        layOut();
        const n = shown().length, last = shown().at(-1), end = n * HIGH - FRAME, had = shown();
        swipeTo(end);
        // What the browser does as a row above goes, where it is not told to leave it (`overflow-anchor`).
        if (scroller().style.overflowAnchor !== 'none') scroller().scrollTop = end - HIGH;
        await open(bridgeOf(log.ask), detail(rows.filter((_, i) => i !== 5)));
        expect([shown().length, shown().at(-1)], 'CONTROL: as many, the same one last').toEqual([n, last]);
        expect(shown(), 'CONTROL: another one among them').not.toEqual(had);
        expect(scroller().scrollTop).toBeGreaterThanOrEqual(end);
    });

    it('at the top a page more is asked for and said, the message being read does not move, back to the beginning', async () => {
        const all = span(880, 1000);
        const log = fakeLog(all);
        await open(bridgeOf(log.ask), detail(busy));
        expect(shown()).toHaveLength(80);
        layOut();
        log.state.hold = true;
        swipeTo(0);
        await flush();
        expect(top()!.dataset['chatEarlier']).toBe('loading');
        expect(top()!.textContent).toContain('Loading earlier messages');
        swipeTo(250);
        const reading = shown()[2]!;
        expect(placeOf(reading)).toBe(-50);
        log.state.hold = false;
        log.letGo();
        await flush();
        expect(shown()).toEqual(all.map((r) => r.id));
        expect(placeOf(reading)).toBe(-50);
        // One page for one time at the top.
        expect(log.asks).toHaveLength(3);
        expect(box.querySelector('[data-chat-beginning]')!.textContent).toBe('Start of the conversation');
        expect(top()).toBeNull();
    });

    it('one time at the top asks for one page, however many there are; the next time asks for the next', async () => {
        const log = fakeLog(span(600, 1000));
        await open(bridgeOf(log.ask), detail(busy));
        expect([log.asks.length, shown().length]).toEqual([2, 80]);
        layOut();
        for (const [asks, messages, before] of [[3, 120, 920], [4, 160, 880]] as const) {
            swipeTo(0);
            for (let i = 0; i < 5; i += 1) await flush();
            expect([log.asks.length, shown().length]).toEqual([asks, messages]);
            expect(log.asks.at(-1)).toEqual({ before, ...PHONE_PAGE });
            // The log has more, and nobody asked for it.
            expect(top()!.dataset['chatEarlier']).toBe('more');
        }
    });

    it('a page that failed gives its reason, and a Try again a thumb can press', async () => {
        const log = fakeLog(span(1, 1000));
        log.state.refuse = { ok: false, reason: 'the disk said no' };
        await open(bridgeOf(log.ask), detail(busy, [mail]));
        expect(top()!.dataset['chatEarlier']).toBe('problem');
        expect(top()!.textContent).toContain('Earlier messages could not be loaded: the disk said no');
        expect(box.textContent).not.toContain('Nothing yet');
        expect(log.asks).toHaveLength(1);
        const again = box.querySelector<HTMLButtonElement>('[data-chat-earlier-retry]')!;
        expect(again.hasAttribute('data-react-fancy-button')).toBe(true);
        expect(again.className).toContain('min-h-11');
        log.state.refuse = null;
        act(() => again.click());
        await flush();
        expect(shown()).toHaveLength(81);
    });

    it('its Try again is one line and never narrower than its words: the reason beside it is what wraps', async () => {
        const log = fakeLog(span(1, 1000));
        log.state.refuse = { ok: false, reason: 'the history could not be read (EIO: i/o error, read)' };
        await open(bridgeOf(log.ask), detail(busy));
        // The chat breaks a long word anywhere, and its rows inherit that: a button that may shrink breaks inside "again".
        const again = box.querySelector<HTMLButtonElement>('[data-chat-earlier-retry]')!;
        expect([...again.classList]).toEqual(expect.arrayContaining(['shrink-0', 'whitespace-nowrap']));
        expect([...box.querySelector<HTMLElement>('[data-chat-earlier-reason]')!.classList]).toContain('min-w-0');
    });

    it('a machine too old to be asked: said plainly, with nothing to press', async () => {
        const log = fakeLog([]);
        log.state.refuse = { ok: false, tooOld: true, reason: 'alphar runs an older Genie, which cannot send earlier messages. Update Genie there to see them.' };
        await open(bridgeOf(log.ask), detail(busy));
        expect(top()!.dataset['chatEarlier']).toBe('too-old');
        expect(top()!.textContent).toBe('alphar runs an older Genie, which cannot send earlier messages. Update Genie there to see them.');
        expect(box.querySelector('[data-chat-earlier-retry]')).toBeNull();
        expect(log.asks).toHaveLength(1);
    });

    it('a phone that slept comes back on a new connection: what it read stays, and what the old one lost is asked again', async () => {
        const log = fakeLog(span(1, 1000));
        const d = detail(busy);
        await open(bridgeOf(log.ask), d);
        layOut();
        log.state.hold = true;
        log.state.refuse = { ok: false, reason: 'the connection closed' };
        swipeTo(0);
        await flush();
        const next = fakeLog(span(1, 1000));
        await open(bridgeOf(next.ask), d);
        expect(shown()).toHaveLength(80);
        log.letGo();
        await flush();
        expect(top()!.dataset['chatEarlier']).toBe('more');
        expect(next.asks).toEqual([{ before: 920, ...PHONE_PAGE }]);
        expect(shown()).toHaveLength(120);
    });
});
