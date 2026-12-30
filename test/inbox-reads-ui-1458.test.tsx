// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InboxMessage } from '../src/main/inbox-store.js';
import { inboxThreads, pairKey } from '../src/core/inbox-threads.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { InboxFlyout, type InboxFlyoutProps } from '../src/renderer/components/InboxFlyout.js';
import { EMPTY_FEATURES, withAnswer, type FeatureAction, type FeatureData, type InboxSection, type InboxThreadView } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * THE AGENTINBOX ASKS FOR WHAT IT SHOWS AND NOTHING ELSE (Tynn #1458). Its reads wait for no other action now, so an answer may come after
 * a newer one: it puts nothing older back, neither in the window nor in the thread that is open.
 */
registerAppIcons();
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, box: HTMLElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); document.body.innerHTML = ''; window.location.hash = ''; });

const mail = (n: number): InboxMessage => ({ seq: n, id: `msg_${n}`, from: 'agent_atlas', to: 'human', text: `words ${n}`, attachments: [], sentAt: new Date(n * 1_000).toISOString(), readAt: null }) as unknown as InboxMessage;
const upTo = (n: number) => Array.from({ length: n }, (_, i) => mail(i + 1));
const KEY = pairKey('human', 'agent_atlas');
const section = (n: number): InboxSection => ({ unread: upTo(n), peers: [], recent: [], threads: inboxThreads(upTo(n), (p) => (p === 'human' ? 'you' : 'atlas')), uncollected: 0 });
const shown = () => [...document.querySelectorAll('[data-inbox-message]')].map((r) => Number(r.getAttribute('data-inbox-message')!.slice(4))).sort((a, b) => a - b);
const later = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => { setTimeout(r, 20); }); });

describe('what the window has after an answer', () => {
    const now: FeatureData = { ...EMPTY_FEATURES, seq: 7, inbox: section(3) };
    it('one with the inbox alone changes nothing of it, whenever it comes', () => {
        const alone = (seq: number) => ({ seq, inbox: { thread: { key: KEY, messages: upTo(1), more: false, limit: 50, focus: null } } }) as unknown as FeatureData;
        expect(withAnswer(now, alone(8))).toBe(now);
        expect(withAnswer(now, alone(6))).toBe(now);
    });
    it('a whole one that is older puts nothing back', () => {
        expect(withAnswer(now, { ...EMPTY_FEATURES, seq: 6, inbox: section(1) })).toBe(now);
    });
    it('CONTROL: a whole one that is newer, or of a workstation that does not number them, is taken', () => {
        const newer: FeatureData = { ...EMPTY_FEATURES, seq: 8, inbox: section(4) }, { seq: _none, ...plain } = newer;
        expect(withAnswer(now, newer)).toBe(newer);
        expect(withAnswer(now, plain)).toBe(plain);
    });
});

describe('the whole window', () => {
    const quiet = <T extends object>(): T => new Proxy({}, {
        get: (_, name) => typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
    }) as T;
    it.each([
        ['a Genie of before, with everything it has', { ...EMPTY_FEATURES, seq: 2 }],
        ['a Genie of now, with the thread alone', { seq: 2 }],
    ])('asks for the open thread alone; answered by %s, it is shown', async (_who, rest) => {
        const asked: FeatureAction[] = [];
        const bridge = {
            snapshot: () => new Promise<GenieSnapshot>(() => {}), subscribe: (heard: (s: GenieSnapshot) => void) => { heard({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'storefront' }] as never }); return () => {}; },
            agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, takeOver: () => new Promise(() => {}),
            features: { ...NO_FEATURES, snapshot: async () => ({ ...EMPTY_FEATURES, seq: 1, inbox: section(2) }), act: async (action: FeatureAction) => {
                asked.push(action);
                const thread = action.kind === 'inbox.thread' ? { thread: { key: KEY, messages: upTo(2), more: false, limit: 50, focus: null } } : {};
                return { ...rest, inbox: { ...('settings' in rest ? section(2) : {}), ...thread } } as FeatureData;
            } },
        } as unknown as GenieBridge;
        window.location.hash = `#genie://dashboard?inbox=${encodeURIComponent(KEY)}`;
        await act(async () => { root.render(<App bridge={bridge} />); });
        await later();
        const threads = asked.filter((a) => a.kind === 'inbox.thread');
        expect(threads).not.toHaveLength(0);
        expect(threads.every((a) => 'alone' in a && a.alone === true)).toBe(true);
        expect(shown()).toEqual([1, 2]);
        // Its list of threads is not in that answer, and is still there.
        expect(document.querySelectorAll('[data-inbox-thread]')).toHaveLength(1);
    });
});

describe('the open thread, when two answers about it come the other way round', () => {
    type Ask = { req: Parameters<InboxFlyoutProps['loadThread']>[0]; yes: (t: InboxThreadView) => void; no: (e: Error) => void };
    let asks: Ask[];
    const loadThread: InboxFlyoutProps['loadThread'] = (req) => new Promise((yes, no) => { asks.push({ req, yes, no }); });
    const draw = (n: number) => act(async () => {
        root.render(<InboxFlyout value={KEY} inbox={section(n)} loadThread={loadThread} searchThread={async () => ({ key: KEY, query: 'words', hits: [mail(2)], total: 1 }) as never} loadQuestion={async () => null}
            send={async () => {}} attachment={async () => null} markAllRead={() => {}} deleteThread={() => {}} onNavigate={() => {}} />);
    });
    const thread = (messages: readonly InboxMessage[], newer = false): InboxThreadView => ({ key: KEY, messages, more: false, limit: 50, focus: null, newer });
    const answer = (n: number, t: InboxThreadView) => act(async () => { asks[n]!.yes(t); await Promise.resolve(); });
    beforeEach(() => { asks = []; });

    it('the newer one stays: no mail that was shown goes away', async () => {
        await draw(2);
        await answer(0, thread(upTo(2)));
        await draw(3);
        await draw(4);
        expect(asks).toHaveLength(3);
        await answer(2, thread(upTo(4)));
        expect(shown()).toEqual([1, 2, 3, 4]);
        await answer(1, thread(upTo(3)));
        expect(shown()).toEqual([1, 2, 3, 4]);
    });

    it('an older one that failed says nothing any more', async () => {
        await draw(2);
        await answer(0, thread(upTo(2)));
        await draw(3);
        await draw(4);
        await answer(2, thread(upTo(4)));
        await act(async () => { asks[1]!.no(new Error('the connection was lost')); await Promise.resolve(); });
        expect(document.querySelector('[data-inbox-error]')).toBeNull();
    });

    it('CONTROL: in turn, each is shown; one that failed and is the newest is said', async () => {
        await draw(2);
        await answer(0, thread(upTo(2)));
        await draw(3);
        await draw(4);
        await answer(1, thread(upTo(3)));
        expect(shown()).toEqual([1, 2, 3]);
        await act(async () => { asks[2]!.no(new Error('the connection was lost')); await Promise.resolve(); });
        expect(document.querySelector('[data-inbox-error]')?.textContent).toBe('the connection was lost');
    });

    it('mail that comes while a found message is opened is read after it, so it is not missed', async () => {
        await draw(2);
        await answer(0, thread(upTo(2)));
        // A found message is opened: the thread is loaded anew, from that message on.
        const field = document.querySelector<HTMLInputElement>('input[data-inbox-thread-search], [data-inbox-thread-search] input')!;
        const look = (words: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words); field.dispatchEvent(new Event('input', { bubbles: true })); });
        await look('words');
        await act(async () => { await new Promise((r) => { setTimeout(r, 400); }); });
        await act(async () => { document.querySelector<HTMLElement>('[data-inbox-search-hit]')!.click(); });
        expect(asks.at(-1)!.req.fromSeq).toBe(2);
        const jump = asks.length - 1;
        await draw(3);
        // What was found stays on screen until the found part is there (Tynn #1285), and the thread behind it is kept: what is new in it is read meanwhile.
        expect(asks).toHaveLength(jump + 2);
        await answer(jump + 1, thread(upTo(3)));
        expect([shown(), document.querySelectorAll('[data-inbox-search-hit]').length]).toEqual([[], 1]);
        // Seen when the search is left before the answer.
        await look('');
        expect(shown()).toEqual([1, 2, 3]);
        await draw(4);
        expect(asks).toHaveLength(jump + 3);
        // The found part is from before the last two: it is read once more after it.
        await answer(jump, thread([mail(2)]));
        expect([shown(), asks.length, asks.at(-1)!.req.fromSeq]).toEqual([[2], jump + 4, 2]);
        // The answer about the part that is gone says nothing any more.
        await answer(jump + 2, thread(upTo(4)));
        expect(shown()).toEqual([2]);
        await answer(jump + 3, thread([mail(2), mail(3), mail(4)]));
        expect(shown()).toEqual([2, 3, 4]);
    });
});
