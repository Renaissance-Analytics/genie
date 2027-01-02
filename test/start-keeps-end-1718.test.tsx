// @vitest-environment happy-dom
import { act, forwardRef, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatSendOutcome } from '../src/core/chat-send.js';

/**
 * WHEN AN AGENT STARTS, ITS CHAT IS SHORT FOR A MOMENT (Tynn #1718): the first rows of the new run are there before the older ones are read
 * again. The scroller then stands at its top and at its end at once, and its event read as "the person went to the top": older messages
 * were asked for, the chat no longer stayed at its end, and what the person sent next went out of view below.
 */
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((_props: Record<string, unknown>, _ref) => null),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;

const VIEW = 400, HIGH = 100;
/** So much more than its rows the chat is high. */
let more = 0;
let box: HTMLDivElement, root: Root;
const asked: number[] = [];
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    asked.length = 0; more = 0;
    box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });
const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, who: 'agent', from: 'atlas', text: `reply ${from + i}`, delivered: true, at: 1_000 * (from + i) }));
const show = (messages: unknown[]) => act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, earlier: true }} onSend={async (): Promise<ChatSendOutcome> => ({ kind: 'sent' })} onClose={() => {}} onWindowLines={(n: number) => asked.push(n)} />));
/** The scroller as a browser has it: as high as its rows, and never scrolled past its end. */
const scroller = () => {
    const el = box.querySelector<HTMLElement>('[data-chat-scroll]')!, high = () => Math.max(VIEW, box.querySelectorAll('[data-chat-message]').length * HIGH + more);
    let top = 0;
    const within = (to: number) => Math.min(Math.max(0, to), high() - VIEW);
    Object.defineProperties(el, { scrollHeight: { configurable: true, get: high }, clientHeight: { configurable: true, value: VIEW }, scrollTop: { configurable: true, get: () => within(top), set: (to: number) => { top = within(to); } } });
    return el;
};
/** The browser moves it up as rows come and go, to hold what is in view in place; not where it is told not to (`overflow-anchor`), as at the end. */
const browserHolds = (el: HTMLElement, by: number) => { if (el.style.overflowAnchor !== 'none') el.scrollTop -= by; };
const moved = (el: HTMLElement) => act(() => { el.dispatchEvent(new Event('scroll', { bubbles: true })); });

it('a chat at its end stays there through the moment in which it has only the first rows of the new run', () => {
    show(rows(1, 20));
    const el = scroller();
    el.scrollTop = el.scrollHeight; moved(el);
    expect(el.scrollTop, 'CONTROL: at the end of twenty').toBe(1_600);
    const before = asked.length;
    show(rows(21, 1));
    moved(el);
    show(rows(1, 25));
    expect(el.scrollTop, 'at the end of twenty-five').toBe(2_100);
    expect(asked.slice(before), 'nobody asked for older messages').toEqual([]);
});
it('CONTROL: a person who goes to the top of a long chat gets the older ones, and keeps their place', () => {
    show(rows(1, 20));
    const el = scroller();
    el.scrollTop = el.scrollHeight; moved(el);
    const before = asked.length;
    el.scrollTop = 0; moved(el);
    expect(asked.slice(before)).toHaveLength(1);
    show(rows(1, 25));
    expect(el.scrollTop).toBe(0);
});
it('a chat only a little longer than its box: a person who scrolls up in it is at its top, and is not pulled down again', () => {
    more = 30;
    show(rows(1, 4));
    const el = scroller();
    el.scrollTop = el.scrollHeight; moved(el);
    expect(el.scrollTop, 'CONTROL: 30 px to scroll').toBe(30);
    const before = asked.length;
    el.scrollTop = 0; moved(el);
    expect(asked.slice(before), 'the older ones are asked for').toHaveLength(1);
    show(rows(1, 9));
    expect(el.scrollTop).toBe(0);
    expect(box.querySelector('[data-chat-jump]')).not.toBeNull();
});
it('a person who scrolls up a part of the way stays there too, in a long chat and in one a little longer than its box', () => {
    for (const [n, extra, to] of [[20, 0, 900], [4, 30, 15]] as const) {
        more = extra;
        show(rows(1, n));
        const el = scroller();
        el.scrollTop = el.scrollHeight; moved(el);
        el.scrollTop = to; moved(el);
        show(rows(1, n + 5));
        expect(el.scrollTop, `${n} messages`).toBe(to);
    }
});
/** A chat before and after one new picture: so many lines (steps of the agent's; mail is one line, Tynn #1772) come in above the message just sent, with `under` rows between them. */
const step = (n: number) => ({ id: `m${n}`, who: 'thinking', from: 'atlas', text: 'a step', delivered: true, at: 1_000 * n });
const own = { id: 'own', who: 'you', from: 'you', text: 'my message', delivered: false, at: 999_000 };
const stepsCome = (n: number, under: number, full: boolean) => {
    const said = rows(1, 10), old = Array.from({ length: 45 }, (_, i) => step(100 + i)), come = Array.from({ length: n }, (_, i) => step(200 + i)), last = rows(300, under);
    return { before: [...said, ...old, ...last, own], after: [...said, ...(full ? old.slice(n) : old), ...come, ...last, own] };
};
for (const full of [true, false]) for (const under of [0, 15]) for (const n of [1, 9, 40]) {
    const what = `${n} steps in one picture, ${under} rows between them and the message just sent, ${full ? 'as many old ones go' : 'none goes'}`;
    it(`${what}: a chat at its end stays there`, () => {
        const { before, after } = stepsCome(n, under, full);
        show(before);
        const el = scroller();
        el.scrollTop = el.scrollHeight; moved(el);
        const end = el.scrollTop;
        expect(end, 'CONTROL').toBe(before.length * HIGH - VIEW);
        browserHolds(el, n * HIGH);
        show(after);
        moved(el);
        expect(el.scrollTop).toBe(after.length * HIGH - VIEW);
        show([...after, ...rows(900, 1)]);
        expect(el.scrollTop, 'and goes on to follow').toBe((after.length + 1) * HIGH - VIEW);
    });
    it(`${what}: CONTROL, a person who scrolled up stays where they are`, () => {
        const { before, after } = stepsCome(n, under, full);
        show(before);
        const el = scroller();
        el.scrollTop = el.scrollHeight; moved(el);
        el.scrollTop = 700; moved(el);
        show(after);
        moved(el);
        expect(el.scrollTop).toBe(700);
    });
}
it('the last message grows, or the one above it, and their number stays: a chat at its end stays there', () => {
    let said = [...rows(1, 10), own];
    show(said);
    const el = scroller();
    el.scrollTop = el.scrollHeight; moved(el);
    for (const at of [9, 10]) {
        more += 60;
        said = said.map((m, i) => (i === at ? { ...m, text: `${m.text} and more` } : m));
        show(said);
        expect(el.scrollTop).toBe(700 + more);
    }
});
it('older messages asked for in a short chat: what is below then has the way down to it', () => {
    show(rows(21, 1));
    const el = scroller();
    act(() => { box.querySelector<HTMLElement>('[data-chat-earlier="more"]')!.click(); });
    show(rows(1, 25));
    expect(el.scrollTop, 'the end is not in view').toBeLessThan(2_100);
    expect(box.querySelector('[data-chat-jump]')).not.toBeNull();
});
