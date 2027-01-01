import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatThreadFrom } from '../src/core/chat-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AGENT_DETAIL_CACHE_MAX_BYTES, AgentDetailCache, detailBytes } from '../src/renderer/agent-detail.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { ChatMessages } from '../src/renderer/components/ChatFlyout.js';

/*
 * A CHAT THAT WAS SHOWN NEVER GOES BACK TO LOADING BARS (Tynn #1748). The page keeps 48 MB of rows in all, and dropped a chat's copy whole
 * when another agent was shown. A session that has run for days has more rows than that by itself, so its chat was empty at each return,
 * until all of it had come again. What is dropped now is the copy's older part: the newest messages stay, and show at once.
 */
const T = 1_700_000_000_000, MB = 1024 * 1024;
const row = (id: string, name: string): AgentRow => ({
    id, name, provider: 'claude', workspaceId: 'ws', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [],
    step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
});
const agents = [row('a1', 'atlas'), row('a2', 'wren')];
const detail = (id: string, rows: readonly TimedEvent[], more: Partial<AgentDetail> = {}): AgentDetail => ({
    agent: { id, name: agents.find((a) => a.id === id)?.name ?? id, provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, turns: 0, cost: null, refusal: null, rows, ...more,
});
/** A running session: in each turn a question, its calls and notices, a thought on each side of a call, and the reply. */
function session(id: string, turns: number, calls: number, size: number): TimedEvent[] {
    const rows: TimedEvent[] = [];
    const put = (event: object) => rows.push({ id: `${id}:${rows.length}`, at: T + rows.length * 1000, event: event as StreamEvent });
    const call = (n: number, c: number) => put({ kind: 'tool', toolCallId: `t${n}_${c}`, name: 'Bash', title: 'npm test', status: 'completed', toolKind: 'execute', rawInput: { command: 'x'.repeat(200) }, output: 'y'.repeat(size) });
    for (let n = 1; n <= turns; n += 1) {
        put({ kind: 'turn', n, by: 'you' });
        put({ kind: 'message', speaker: 'you', peerName: null, text: `QUESTION-${n}` });
        for (let c = 0; c < calls; c += 1) { call(n, c); put({ kind: 'notice', level: 'info', message: 'z'.repeat(size) }); }
        put({ kind: 'think', text: `BEFORE-${n}`, tokens: null }); call(n, calls); put({ kind: 'think', text: `AFTER-${n}`, tokens: null });
        put({ kind: 'message', speaker: 'agent', peerName: null, text: `REPLY-${n}` });
        put({ kind: 'finished', n });
    }
    return rows;
}
const chat = (d: AgentDetail | null, id = 'a1') => chatThreadFrom(d, id, agents, () => 0);
const said = (d: AgentDetail | null) => chat(d).messages.map((m) => [m.id, m.who, m.text]);
/** a1's chat was shown, then another agent's; the page's store is as the app makes it. */
function shownThenLeft(rows: readonly TimedEvent[], cache = new AgentDetailCache<AgentDetail>()) {
    cache.land('a1', detail('a1', rows));
    cache.show('a2'); cache.land('a2', detail('a2', session('a2', 1, 1, 10)));
    return cache;
}

describe('a chat that was shown, and that the page has no room for', () => {
    const rows = session('a1', 60, 40, 11_000), whole = detail('a1', rows);

    it('CONTROL: it is larger than all the page keeps', () => { expect(detailBytes(whole)).toBeGreaterThan(AGENT_DETAIL_CACHE_MAX_BYTES); });

    it('shows its newest messages at once on the way back: the same ones, in the same order', () => {
        const back = shownThenLeft(rows).show('a1');
        expect(back.resolved).toBe(true);
        const now = said(back.detail), all = said(whole);
        expect(now.length).toBeGreaterThan(40);
        expect(now).toEqual(all.slice(-now.length));
        expect(chat(back.detail).loaded).toBe(true);
    });

    it('keeps little of it', () => {
        const back = shownThenLeft(rows).show('a1').detail!;
        expect(detailBytes(back)).toBeLessThan(0.5 * MB);
    });

    it('says that earlier messages are on their way, never that this is the start', () => {
        const thread = chat(shownThenLeft(rows).show('a1').detail);
        expect(thread.earlier).toBe(true);
        expect(thread.earlierLoading).toBe(true);
        const html = renderToStaticMarkup(<ChatMessages messages={thread.messages} thread={thread} refs={{ files: false, agents: [], workspaces: [] }} mailOnly={false} />);
        expect(html).not.toContain('data-chat-loading');
        expect(html).toContain('REPLY-60');
    });

    it('a detail whose rows are still coming keeps them, with what else it says', () => {
        const cache = shownThenLeft(rows);
        cache.show('a1');
        const landed = cache.land('a1', detail('a1', [], { rowsPending: true, turns: 61 }))!;
        expect(landed.turns).toBe(61);
        expect(chat(landed).loaded).toBe(true);
        expect(said(landed).at(-1)?.[2]).toBe('REPLY-60');
    });

    it('the whole one, once in, takes its place, and nothing is left of the short one', () => {
        const cache = shownThenLeft(rows), next = detail('a1', session('a1', 61, 40, 11_000));
        cache.show('a1');
        expect(cache.land('a1', next)).toBe(next);
        expect(cache.show('a1').detail).toBe(next);
        expect(chat(next).earlierLoading).toBeUndefined();
    });

    it('is found by its name as by its id', () => {
        const cache = new AgentDetailCache<AgentDetail>();
        cache.land('atlas', whole); cache.land('a2', detail('a2', session('a2', 1, 1, 10)));
        expect(said(cache.show('atlas').detail).at(-1)?.[2]).toBe('REPLY-60');
        expect(said(cache.show('a1').detail).at(-1)?.[2]).toBe('REPLY-60');
    });
});

describe('what else the page has no room for', () => {
    it('forty agents opened one after another: each chat shows at once', () => {
        const cache = new AgentDetailCache<AgentDetail>(), ids = Array.from({ length: 40 }, (_, i) => `b${i}`);
        for (const id of ids) { cache.show(id); cache.land(id, detail(id, session(id, 20, 10, 9_000))); }
        for (const id of ids) expect(said2(cache.show(id).detail, id), id).toBe('REPLY-20');
    });
    const said2 = (d: AgentDetail | null, id: string) => (d === null ? null : chatThreadFrom(d, id, agents, () => 0).messages.at(-1)?.text);

    it('one message larger than the short copy may be: it still shows a message', () => {
        const rows = [{ id: 'a1:0', at: T, event: { kind: 'message', speaker: 'agent', peerName: null, text: `HUGE ${'w'.repeat(60 * MB)}` } as StreamEvent }];
        const back = shownThenLeft(rows).show('a1').detail;
        expect(chat(back).messages).toHaveLength(1);
        expect(chat(back).messages[0]!.text.startsWith('HUGE ')).toBe(true);
        expect(detailBytes(back!)).toBeLessThan(0.5 * MB);
    });

    it('CONTROL: an agent never shown shows nothing of another, and one with room keeps all of it', () => {
        const small = detail('a1', session('a1', 3, 2, 10)), cache = shownThenLeft(small.rows);
        expect(cache.show('a9')).toEqual({ detail: null, resolved: false });
        expect(cache.show('a1').detail?.rows).toBe(small.rows);
    });
});
