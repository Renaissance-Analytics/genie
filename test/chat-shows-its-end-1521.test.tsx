// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimedEvent } from '../src/core/stream-view.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';

/**
 * THE CHAT SHOWS ITS NEWEST LINE (Tynn #1521). Whoever is at the end of a chat stays there when something is added below the messages
 * (the red card of a start that failed, a queue, a held message) and when the lines break anew in another width; whoever scrolled up stays
 * where they are. Two causes, each on its own below: only a new or longer message put the end in view, and a scroll event that came late
 * was taken for the person having scrolled up.
 *
 * happy-dom has no layout: the scroller is given its heights, and the ResizeObserver is one the test lets speak, as a browser does after
 * a layout and before it paints. The real window is scripts/chat-end-cdp.mjs.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const BOX = 600;
let host: HTMLDivElement, root: Root, height: number, top: number, box: number, observers: Set<{ seen: Set<Element>; say: () => void }>;
const noop = () => {};

beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    height = 4000; top = 0; box = BOX; observers = new Set();
    vi.stubGlobal('ResizeObserver', class {
        readonly me: { seen: Set<Element>; say: () => void };
        constructor(cb: (entries: unknown[], o: unknown) => void) { this.me = { seen: new Set(), say: () => cb([...this.me.seen].map((target) => ({ target, contentRect: { width: 0, height: 0 } })), this) }; observers.add(this.me); }
        observe(el: Element) { this.me.seen.add(el); }
        unobserve(el: Element) { this.me.seen.delete(el); }
        disconnect() { this.me.seen.clear(); observers.delete(this.me); }
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); g.IS_REACT_ACT_ENVIRONMENT = false; });

const messages = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, who: 'agent' as const, from: 'atlas', text: `reply ${i}`, delivered: true, at: null }));
const desk = (n: number) => { const thread: ChatThread = { agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages: messages(n) }; return <ChatFlyout thread={thread} onSend={noop} onClose={noop} widthStorage={null} />; };
const rows = (n: number): TimedEvent[] => Array.from({ length: n }, (_, i) => ({ id: `agent_a:h${i}`, event: { kind: 'message', speaker: 'agent', peerName: null, text: `reply ${i}` }, at: 1_000 + i }));
const phone = (n: number, pending = false) => <MobileAgent detail={{
    agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null },
    rows: rows(n), comms: [], turns: 1, cost: null, refusal: null, ...(pending ? { rowsPending: true } : {}),
} as unknown as AgentDetail} sending={false} onBack={noop} onSend={noop} onStart={noop} onResumeLimit={noop} />;

/** What is watched directly in the scroller: a scroller itself keeps its size when what is in it grows, so it says nothing then. */
const grown = (el: Element) => act(() => { for (const o of [...observers]) if (o.seen.has(el)) o.say(); });

describe('what is in the scroller takes the place of what was there', () => {
    it('the phone’s chat comes after “Loading the chat…”: a card that grows in it comes into view', async () => {
        await act(async () => { root.render(phone(0, true)); });
        const el = host.querySelector<HTMLElement>('[data-mobile-panel="chat"]')!;
        Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height });
        Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => box });
        Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, height - box)); } });
        expect(host.querySelector('[data-mobile-chat-loading]')).not.toBeNull();
        await act(async () => { root.render(phone(40)); });
        const log = host.querySelector('[data-chat-log]')!;
        expect([log.parentElement === el, host.querySelector('[data-mobile-chat-loading]')]).toEqual([true, null]);
        height += 300; grown(log);
        expect(top).toBe(height - box);
    });

    it('in both chats all that comes and goes is inside one element, which is watched', async () => {
        for (const [draw, selector] of [[desk, '[data-chat-scroll]'], [phone, '[data-mobile-panel="chat"]']] as const) {
            await act(async () => { root.render(draw(40)); });
            const el = host.querySelector(selector)!;
            expect([...el.children].map((c) => c.hasAttribute('data-chat-log'))).toEqual([true]);
            expect([...observers].some((o) => o.seen.has(el) && o.seen.has(el.children[0]!))).toBe(true);
        }
    });
});

describe.each([['the chat', desk, '[data-chat-scroll]'], ['the phone’s chat', phone, '[data-mobile-panel="chat"]']] as const)('%s', (_name, draw, selector) => {
    const scroller = () => host.querySelector<HTMLElement>(selector)!;
    const end = () => height - box;
    const open = async (n = 40) => {
        await act(async () => { root.render(draw(n)); });
        const el = scroller();
        // As a browser keeps it: never past the end, and moved with it when the end comes nearer.
        Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height });
        Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => box });
        Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => Math.min(top, end()), set: (v: number) => { top = Math.max(0, Math.min(v, end())); } });
        top = end();
        scrolled(el);
    };
    const scrolled = (el = scroller()) => act(() => { el.dispatchEvent(new Event('scroll')); });
    /** The page was laid out again: what watches the scroller, or anything in it, hears of it. */
    const laidOut = () => act(() => { const el = scroller(); for (const o of [...observers]) if ([...o.seen].some((s) => el.contains(s))) o.say(); });

    describe('the first cause: something else than a message grew', () => {
        it('a card below the messages comes into view', async () => {
            await open();
            height += 300;
            laidOut();
            expect(scroller().scrollTop).toBe(end());
        });

        it('so does the end when the lines break anew, or the chat gets less room', async () => {
            await open();
            height += 900; laidOut();
            expect(scroller().scrollTop).toBe(end());
            box -= 200; laidOut();
            expect(scroller().scrollTop).toBe(end());
        });

        it('CONTROL: whoever scrolled up stays where they are', async () => {
            await open();
            top = 1200; scrolled();
            height += 300; laidOut();
            expect(scroller().scrollTop).toBe(1200);
        });
    });

    describe('the second cause: a scroll event that comes after the chat has grown', () => {
        it('is not the person scrolling up: the next message still comes into view', async () => {
            await open();
            // The end was put in view, then the chat grew, and only now the event of that first move is told.
            height += 300; scrolled();
            height += 100;
            await act(async () => { root.render(draw(41)); });
            expect(scroller().scrollTop).toBe(end());
        });

        it('nor is one that comes after a card went: the end moved up, not the person', async () => {
            await open();
            height -= 300; laidOut();
            height += 500; scrolled();
            height += 100;
            await act(async () => { root.render(draw(41)); });
            expect(scroller().scrollTop).toBe(end());
        });

        // The browser moves the scroller at once and tells it with its next frame: what is drawn in between must not take the reader back.
        it('the person scrolled up and its event is not told yet: a message that comes meanwhile does not take them back', async () => {
            await open();
            top = 1200;
            height += 100;
            await act(async () => { root.render(draw(41)); });
            expect(scroller().scrollTop).toBe(1200);
            scrolled(); height += 100; laidOut();
            expect(scroller().scrollTop).toBe(1200);
        });

        it('nor does a card that grows meanwhile', async () => {
            await open();
            top = 1200;
            height += 300; laidOut();
            expect(scroller().scrollTop).toBe(1200);
            scrolled();
            await act(async () => { root.render(draw(41)); });
            expect(scroller().scrollTop).toBe(1200);
        });

        // Else what is folded above the end, as it grows, would look as if the person had gone up.
        it('at the end the browser holds no line in place by itself, further up it does', async () => {
            await open();
            expect(scroller().style.overflowAnchor).toBe('none');
            top = 1200; scrolled();
            expect(scroller().style.overflowAnchor).toBe('');
            top = end(); scrolled();
            expect(scroller().style.overflowAnchor).toBe('none');
        });

        it('CONTROL: one that did move up is, however little', async () => {
            await open();
            const at = end() - 40;
            top = at; scrolled();
            height += 100;
            await act(async () => { root.render(draw(41)); });
            laidOut();
            expect(scroller().scrollTop).toBe(at);
        });

        it('CONTROL: back at the end by hand, it follows again', async () => {
            await open();
            top = 1200; scrolled();
            top = end(); scrolled();
            height += 100; laidOut();
            expect(scroller().scrollTop).toBe(end());
        });
    });
});
