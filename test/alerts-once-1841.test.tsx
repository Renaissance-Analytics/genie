// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { GATHER_MS, OneAlert, SAME_EVENT_MS } from '../src/main/one-notice.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import { useSmallNotices, type Raise, type SayOnce } from '../src/renderer/small-notices.js';
import { useAlerts, type AlertShown } from '../src/renderer/use-alerts.js';

/**
 * WITH SEVERAL WINDOWS OF ONE COMPUTER OPEN, ONE THING ALERTS ONCE (Tynn #1841): each learns of it by itself, over its own way to that
 * computer, and each had the system say it and played its sound. The windows here are real hooks over the real judge of Genie's main process.
 */
vi.mock('../src/renderer/alert-sound.js', async (real) => ({ ...(await real<object>()), playAlertSound: vi.fn() }));

describe('the judge: which window does it', () => {
    let now: number, due: { at: number; run: () => void }[], judge: OneAlert;
    beforeEach(() => { now = 1_000; due = []; judge = new OneAlert({ now: () => now, after: (ms, run) => { due.push({ at: now + ms, run }); } }); });
    const later = (ms: number): void => { now += ms; for (const d of due.filter((x) => x.at <= now)) d.run(); due = due.filter((x) => x.at > now); };
    const all = async (...asked: Promise<boolean>[]): Promise<boolean[]> => { later(GATHER_MS); return Promise.all(asked); };
    const sound = (window: number, event: string, lasting = false) => judge.asks({ window, what: 'sound', event, lasting, inFront: false });
    const notice = (window: number, event: string, inFront = false) => judge.asks({ window, what: 'notice', event, lasting: false, inFront });

    it('a sound: the first to ask, at once', async () => {
        expect(await sound(1, 'mail')).toBe(true);
        expect(await sound(2, 'mail')).toBe(false);
        expect(due).toEqual([]);
    });
    it('the system’s notice: the first to ask, once the others had their moment; none where one of them is in front', async () => {
        expect(await all(notice(1, 'a'), notice(2, 'a'))).toEqual([true, false]);
        expect(await all(notice(1, 'b'), notice(2, 'b', true))).toEqual([false, false]);
        expect(await all(notice(1, 'c', true), notice(2, 'c'))).toEqual([false, false]);
    });
    it('the same once more from a window that has asked is a new event, in whatever order the windows hear of them', async () => {
        const asked = [1, 1, 2, 2, 1, 2].map((w) => sound(w, 'thumbsup'));
        expect(await Promise.all(asked)).toEqual([true, true, false, false, true, false]);
    });
    it('the one that did it is closed: the other does the next', async () => {
        await sound(1, 'broken'); await sound(1, 'broken');
        judge.gone(1);
        expect(await sound(2, 'broken')).toBe(true);
    });
    it('a while later the same words are a new event; one that can be told by its own time is known for longer', async () => {
        await sound(1, 'words'); await sound(1, 'finished:1700', true);
        later(SAME_EVENT_MS + 1);
        expect([await sound(2, 'words'), await sound(2, 'finished:1700', true)]).toEqual([true, false]);
    });
    it('two events are two', async () => {
        expect(await all(notice(1, 'a'), notice(2, 'b'), notice(2, 'a'), notice(1, 'b'))).toEqual([true, true, false, false]);
    });
});

describe('two windows of one computer', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const ROW = { id: 'agent_atlas', name: 'atlas', provider: 'claude', workspaceId: 'ws_1', state: 'idle', reason: null, handoff: null } as unknown as AgentRow;
    const question = (id: string): DeckItem => ({ id, source: 'agent-question', agentId: 'agent_atlas', agentName: 'atlas', workspaceId: 'ws_1', title: `About ${id}`, blocking: true, priority: 'high', at: 1, answer: { kind: 'form', fields: 1 }, forwardedFrom: null } as unknown as DeckItem);
    const list = (deckItems: DeckItem[], row: AgentRow = ROW): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'shop' }] as never, agents: [row], deckItems });
    interface Seen { at: string; number: number; raise: Raise; shown: AlertShown[] }
    let roots: Root[], judge: OneAlert, front: number | null, drawing: number;
    beforeEach(() => {
        g.IS_REACT_ACT_ENVIRONMENT = true; roots = []; front = null; drawing = 0;
        vi.mocked(playAlertSound).mockClear();
        judge = new OneAlert({ now: () => Date.now(), after: (ms, run) => { setTimeout(run, ms / 50); } });
        vi.spyOn(document, 'hasFocus').mockImplementation(() => front !== null && front === drawing);
    });
    afterEach(() => { for (const r of roots) act(() => { r.unmount(); }); vi.restoreAllMocks(); });
    const heard = (): number => vi.mocked(playAlertSound).mock.calls.filter(([s]) => s !== null).length;

    function Window({ me, snapshot, once, dnd }: { me: Seen; snapshot: GenieSnapshot; once: SayOnce | undefined; dnd: boolean }) {
        me.raise = useSmallNotices({ at: me.at, settings: { values: { do_not_disturb: dnd } }, settingsHere: true, listHere: true, deckItems: snapshot.deckItems, agents: snapshot.agents, show: (t) => { me.shown.push(t); }, once });
        useAlerts(snapshot, me.raise, undefined, me.at);
        return null;
    }
    /** As many windows as there are ways to that computer. `once`: how it is asked; absent, the real judge. */
    const open = (ways: string[], once?: SayOnce | null) => {
        const windows = ways.map((at, i): Seen & { root: Root } => { const root = createRoot(document.createElement('div')); roots.push(root); return { at, number: i + 1, raise: () => {}, shown: [], root }; });
        const draw = async (snapshot: GenieSnapshot, dnd = false) => {
            for (const w of windows) { drawing = w.number; await act(async () => { w.root.render(<Window me={w} snapshot={snapshot} dnd={dnd} once={once === null ? undefined : once ?? ((ask) => judge.asks({ window: w.number, ...ask }))} />); }); }
            drawing = 0;
            await act(async () => { await new Promise((r) => { setTimeout(r, 60); }); });
        };
        return { windows, draw, shown: () => windows.map((w) => w.shown.map((t) => t.title)) };
    };
    const WAYS = ['relay:studio', 'ws://10.0.0.5:7421/genie'];

    it('an agent asks: one notice and one sound', async () => {
        const two = open(WAYS);
        await two.draw(list([]));
        await two.draw(list([question('q_1')]));
        expect(two.shown().flat()).toHaveLength(1);
        expect(heard()).toBe(1);
    });

    it('one of them is in front: it is said in that one, heard once, and the other leaves it to it', async () => {
        for (const which of [1, 2]) {
            vi.mocked(playAlertSound).mockClear();
            const two = open(WAYS);
            await two.draw(list([]));
            front = which;
            await two.draw(list([question(`q_front_${which}`)]));
            front = null;
            expect(two.shown().map((s) => s.length)).toEqual(which === 1 ? [1, 0] : [0, 1]);
            expect(heard()).toBe(1);
        }
    });

    it('two things are two, also of one agent: two questions at once, and a finish after a finish', async () => {
        const two = open(WAYS);
        await two.draw(list([]));
        await two.draw(list([question('q_1'), question('q_2')]));
        expect(two.shown().flat()).toHaveLength(2);
        vi.mocked(playAlertSound).mockClear();
        const done = (at: number) => list([question('q_1'), question('q_2')], { ...ROW, handoff: { text: 'The list is made.', at } } as AgentRow);
        await two.draw(done(10)); await two.draw(done(20));
        expect(two.shown().flat()).toHaveLength(4);
        expect(heard()).toBe(2);
    });

    it('a sound alone, and a notice alone', async () => {
        const two = open(WAYS);
        await two.draw(list([]));
        await act(async () => {
            for (const w of two.windows) { w.raise({ sound: 'outsidemail', event: 'outsidemail:agent_atlas:msg_1' }); w.raise({ toast: { title: 'Accounts', body: 'Signed in.' } }); }
            await new Promise((r) => { setTimeout(r, 60); });
        });
        expect(two.shown().flat()).toEqual(['Accounts']);
        expect(heard()).toBe(1);
    });

    it('Do Not Disturb ends: what is said for all of it is said once, whichever way each window reaches that computer', async () => {
        const two = open(WAYS), broke = { ...ROW, state: 'broken', reason: 'its folder is gone' } as AgentRow;
        await two.draw(list([]), true);
        await two.draw(list([], broke), true);
        expect(two.shown().flat()).toEqual([]);
        await two.draw(list([], broke));
        const said = two.windows.map((w) => w.shown);
        expect(said.flat().filter((t) => t.osOnly)).toHaveLength(1);
        // Each window has its own line of it, which stays.
        expect(said.map((s) => s.filter((t) => t.stays).length)).toEqual([1, 1]);
    });

    it('nobody answers which window does it: it is said and heard, and nothing is lost', async () => {
        const two = open(WAYS, () => Promise.reject(new Error('no answer')));
        await two.draw(list([]));
        await two.draw(list([question('q_1')]));
        expect(two.shown().map((s) => s.length)).toEqual([1, 1]);
        expect(heard()).toBe(2);
    });

    it('CONTROL: a page that has nobody to ask (a browser’s) says it itself, at once', async () => {
        const one = open(['']  , null);
        await one.draw(list([]));
        await one.draw(list([question('q_1')]));
        expect(one.shown()).toEqual([[expect.stringContaining('atlas')]]);
        expect(heard()).toBe(1);
    });
});
