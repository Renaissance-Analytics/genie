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
let box: HTMLDivElement, root: Root;
const asked: number[] = [];
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    asked.length = 0;
    box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });
const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, who: 'agent', from: 'atlas', text: `reply ${from + i}`, delivered: true, at: 1_000 * (from + i) }));
const show = (messages: unknown[]) => act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, earlier: true }} onSend={async (): Promise<ChatSendOutcome> => ({ kind: 'sent' })} onClose={() => {}} onWindowLines={(n: number) => asked.push(n)} />));
/** The scroller as a browser has it: as high as its rows, and never scrolled past its end. */
const scroller = () => {
    const el = box.querySelector<HTMLElement>('[data-chat-scroll]')!, high = () => Math.max(VIEW, box.querySelectorAll('[data-chat-message]').length * HIGH);
    let top = 0;
    const within = (to: number) => Math.min(Math.max(0, to), high() - VIEW);
    Object.defineProperties(el, { scrollHeight: { configurable: true, get: high }, clientHeight: { configurable: true, value: VIEW }, scrollTop: { configurable: true, get: () => within(top), set: (to: number) => { top = within(to); } } });
    return el;
};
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
it('older messages asked for in a short chat: what is below then has the way down to it', () => {
    show(rows(21, 1));
    const el = scroller();
    act(() => { box.querySelector<HTMLElement>('[data-chat-earlier="more"]')!.click(); });
    show(rows(1, 25));
    expect(el.scrollTop, 'the end is not in view').toBeLessThan(2_100);
    expect(box.querySelector('[data-chat-jump]')).not.toBeNull();
});
