import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
    applyBoardChanges,
    BoardFollower,
    BOARD_LIVE,
    boardChangesPath,
    liveChannel,
    LIVE_QUIET_MS,
    liveReconnectDelay,
    parseBoard,
    parseBoardChanges,
    ringIds,
    type BoardView,
} from '../src/core/tynn-board.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { boardJson, card, changesJson, HOTFIX, repoBoardJson, type CardJson } from './tynn-board-fixture.js';

/**
 * THE LIVE PULL BOARD (workspace-ux 0.15.0 `data.live`, PM GC-1 Tynn #1099).
 *
 * Tynn rings the board's own channel (`private-project-board.{id}`) on slice.*, release.* and task.* events. A ring is a
 * doorbell: the tab asks `GET /board/changes?since=<cursor>&repo=…` (board_changes.v1: `slices` that changed since the
 * cursor, `ids` of every card on the board now) and applies only that. A card that did not change keeps its object, a
 * column whose cards did not change keeps its object, so React redraws only what changed.
 */
const R = card('r1', 'ready');
const U = card('u1', 'running');
const W = card('w1', 'awaiting_review');
const P = card('p1', 'proposed');
const CARDS: CardJson[] = [R, U, W, P];
const ALL = CARDS.map((c) => c.id);
const view = () => parseBoard(boardJson(CARDS))!;
const col = (v: BoardView, key: string) => v.columns.find((c) => c.key === key)!;
const apply = (v: BoardView, json: unknown) => applyBoardChanges(v, parseBoardChanges(json)!);

describe('the contract\'s live block, as the tab declares it', () => {
    it('listens on the board\'s own channel to the Slice, release and task events', () => {
        expect(liveChannel('01JPROJ')).toBe('private-project-board.01JPROJ');
        expect(BOARD_LIVE.events).toEqual(['release.created', 'release.updated', 'release.deleted', 'slice.created', 'slice.updated', 'slice.deleted', 'task.created', 'task.updated', 'task.deleted']);
    });

    it('asks what changed since its cursor, for the board it shows (the project\'s, or one repository\'s, as narrowed)', () => {
        expect(boardChangesPath('p 1', {}, '2026-12-01T12:00:00.000000Z')).toBe('/api/v1/projects/p%201/board/changes?since=2026-12-01T12%3A00%3A00.000000Z&repo=all');
        expect(boardChangesPath('p1', { repo: 'repo1', lens: 'mine', release: 'r1', focus: 'slice:s1' }, 'c')).toBe('/api/v1/projects/p1/board/changes?since=c&repo=repo1&release=r1&lens=mine');
    });

    it('reconnects with a growing backoff, capped', () => {
        expect([0, 1, 2, 3, 4, 5, 6, 12].map(liveReconnectDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    });

    it('reads the ids a ring names: the item, and what it belongs to (a task\'s Slice, a Slice\'s release)', () => {
        expect(ringIds('task.updated', { task: { id: 't1', slice_id: 's1' } })).toEqual(['t1', 's1']);
        expect(ringIds('slice.deleted', { slice: { id: 's1', release_id: 'r1' } })).toEqual(['s1', 'r1']);
        expect(ringIds('release.updated', { release: { id: 'r1' } })).toEqual(['r1']);
        expect(ringIds('slice.updated', 'garbage')).toEqual([]);
    });
});

describe('what changed, applied to the board', () => {
    it('changes ONLY the card that changed: every other card and column keeps its object', () => {
        const before = view();
        const { view: after, missing } = apply(before, changesJson([{ ...U, title: 'Renamed live' }], ALL));
        expect(missing).toEqual([]);
        expect(col(after, 'running').cards.map((c) => c.title)).toEqual(['Renamed live']);
        for (const key of ['ready', 'awaiting_review', 'blocked', 'accepted']) expect(col(after, key)).toBe(col(before, key));
        expect(after.proposed).toBe(before.proposed);
    });

    it('a card that changed state moves column: only those columns change, their counts with them', () => {
        const before = view();
        const { view: after } = apply(before, changesJson([{ ...R, state: 'running', state_label: 'Running' }], ALL));
        expect(col(after, 'ready').cards).toEqual([]);
        expect(col(after, 'ready').count).toBe(0);
        expect(col(after, 'running').cards.map((c) => c.id)).toEqual(['r1', 'u1']);
        expect(col(after, 'running').count).toBe(2);
        expect(col(after, 'awaiting_review')).toBe(col(before, 'awaiting_review'));
        expect(col(after, 'running').cards[1]).toBe(col(before, 'running').cards[0]);
    });

    it('a proposed Slice made ready leaves the collapsed count and lands in Ready', () => {
        const { view: after } = apply(view(), changesJson([{ ...P, state: 'ready', state_label: 'Ready' }], ALL));
        expect(after.proposed.count).toBe(0);
        expect(col(after, 'ready').cards.map((c) => c.id)).toEqual(['r1', 'p1']);
    });

    it('the WIP count follows the counted columns, never counting a hotfix', () => {
        const before = view();
        expect(before.wip?.count).toBe(2);
        const h = card('h1', 'running', { release: HOTFIX, hotfix: true });
        const { view: after } = apply(before, changesJson([{ ...R, state: 'running' }, h], [...ALL, 'h1']));
        expect(after.wip?.count).toBe(3);
    });

    it('a card missing from the ids is gone (cancelled, archived, moved to another repository)', () => {
        const before = view();
        const { view: after } = apply(before, changesJson([], ['r1', 'w1', 'p1']));
        expect(col(after, 'running').cards).toEqual([]);
        expect(col(after, 'ready')).toBe(col(before, 'ready'));
    });

    it('a new card appears where Tynn put it', () => {
        const n = card('n1', 'ready', { title: 'Made by an agent' });
        const { view: after } = apply(view(), changesJson([n], [...ALL, 'n1']));
        expect(col(after, 'ready').cards.map((c) => c.title)).toEqual(['Slice r1', 'Made by an agent']);
    });

    it('an id it holds no card for and was not sent is asked for, never invented', () => {
        const { view: after, missing } = apply(view(), changesJson([], [...ALL, 's9']));
        expect(missing).toEqual(['s9']);
        expect(after.columns.flatMap((c) => c.cards).map((c) => c.id)).not.toContain('s9');
    });

    it('nothing changed, or a card sent again unchanged: the very same view, so nothing redraws', () => {
        const before = view();
        expect(apply(before, changesJson([], ALL)).view).toBe(before);
        expect(apply(before, changesJson([U], ALL)).view).toBe(before);
    });

    it('Pull next that is no longer ready (run elsewhere) is dropped; still ready, it takes the fresh card', () => {
        const next = card('r2', 'ready');
        const before = parseBoard(repoBoardJson([next], { next }))!;
        expect(apply(before, changesJson([{ ...next, title: 'Renamed' }], ['r2'])).view.next?.title).toBe('Renamed');
        expect(apply(before, changesJson([{ ...next, state: 'running' }], ['r2'])).view.next).toBeNull();
    });

    it('refuses what is not a board_changes.v1 answer', () => {
        expect(parseBoardChanges(null)).toBeNull();
        expect(parseBoardChanges({ ...changesJson([], ALL), ids: 'x' })).toBeNull();
        expect(parseBoardChanges({ ...changesJson([], ALL), cursor: null })).toBeNull();
        expect(parseBoardChanges({ ...changesJson([], ALL), slices: undefined })).toBeNull();
        // The old answer (rows at a level) is not one.
        expect(parseBoardChanges({ level: 'stories', cursor: 'c', ids: [], rows: [] })).toBeNull();
    });
});

describe('following the board: rings in, what changed out', () => {
    function follower(answers: Array<{ ok: true; cursor: string; missing?: string[] } | { ok: false; reason: string }>) {
        const fetches: Array<{ cursor: string; ids: readonly string[] }> = [];
        const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
        const refused: string[] = [];
        let cursor: string | null = 'c0';
        let i = 0;
        let release: (() => void) | null = null;
        let hold = false;
        const f = new BoardFollower({
            cursor: () => cursor,
            fetch: async (c, ids) => {
                fetches.push({ cursor: c, ids });
                if (hold) await new Promise<void>((r) => { release = r; });
                const a = answers[Math.min(i++, answers.length - 1)]!;
                return a.ok ? { ok: true as const, changes: { ...parseBoardChanges(changesJson([], ALL))!, cursor: a.cursor, missing: a.missing ?? [] } as never } : { ok: false as const, state: 'error', reason: a.reason };
            },
            apply: (ch) => { cursor = ch.cursor; return (ch as unknown as { missing: string[] }).missing; },
            refused: (r) => { refused.push(r.reason); },
            schedule: (fn, ms) => { const t = { fn, ms, cancelled: false }; timers.push(t); return () => { t.cancelled = true; }; },
        });
        const settle = async () => { for (let k = 0; k < 6; k += 1) await new Promise((r) => setTimeout(r, 0)); };
        const fire = async () => { const t = timers.filter((x) => !x.cancelled).at(-1)!; t.cancelled = true; t.fn(); await settle(); };
        return { f, fetches, timers, refused, settle, fire, holdNext: () => { hold = true; }, releaseHeld: async () => { hold = false; release?.(); await settle(); } };
    }

    it('a burst of rings is ONE ask, after a short quiet, from the board\'s cursor', async () => {
        const h = follower([{ ok: true, cursor: 'c1' }]);
        h.f.ring(['t1', 's1'], false);
        h.f.ring(['t2', 's1'], false);
        expect(h.fetches).toEqual([]);
        expect(h.timers.filter((t) => !t.cancelled).map((t) => t.ms)).toEqual([LIVE_QUIET_MS]);
        await h.fire();
        expect(h.fetches).toEqual([{ cursor: 'c0', ids: ['t1', 's1', 't2'] }]);
    });

    it('a ring while an ask is out is asked after it, from the cursor that ask returned', async () => {
        const h = follower([{ ok: true, cursor: 'c1' }, { ok: true, cursor: 'c2' }]);
        h.holdNext();
        h.f.ring(['s1'], false);
        await h.fire();
        h.f.ring(['s9'], false);
        await h.settle();
        expect(h.fetches).toHaveLength(1);
        await h.releaseHeld();
        await h.fire();
        expect(h.fetches).toEqual([{ cursor: 'c0', ids: ['s1'] }, { cursor: 'c1', ids: ['s9'] }]);
    });

    it('a catch-up (the socket came back) asks at once for everything since the cursor', async () => {
        const h = follower([{ ok: true, cursor: 'c1' }]);
        h.f.ring([], true);
        expect(h.timers.filter((t) => !t.cancelled).map((t) => t.ms)).toEqual([0]);
        await h.fire();
        expect(h.fetches).toEqual([{ cursor: 'c0', ids: [] }]);
    });

    it('a refusal is said, and the cursor stays where it was', async () => {
        const h = follower([{ ok: false, reason: 'Tynn did not show this board' }, { ok: true, cursor: 'c1' }]);
        h.f.ring(['s1'], false);
        await h.fire();
        expect(h.refused).toEqual(['Tynn did not show this board']);
        h.f.ring(['s2'], false);
        await h.fire();
        expect(h.fetches.at(-1)!.cursor).toBe('c0');
    });

    it('stopped (the tab closed), it asks nothing', async () => {
        const h = follower([{ ok: true, cursor: 'c1' }]);
        h.f.stop();
        h.f.ring(['s1'], false);
        await h.settle();
        expect(h.timers.filter((t) => !t.cancelled)).toEqual([]);
        expect(h.fetches).toEqual([]);
    });
});

describe('the live icon', () => {
    const ready = { state: 'ready' as const, view: view() };
    it('says live, or reconnecting, as an icon named for a screen reader; nothing when the board is not live', () => {
        const live = renderToStaticMarkup(createElement(TynnBoardPanel, { state: ready, onScope: () => {}, onAction: () => {}, live: 'live' }));
        expect(live).toContain('data-tynn-live="live"');
        expect(live).toContain('aria-label="Live: following Tynn"');
        const back = renderToStaticMarkup(createElement(TynnBoardPanel, { state: ready, onScope: () => {}, onAction: () => {}, live: 'reconnecting' }));
        expect(back).toContain('data-tynn-live="reconnecting"');
        expect(back).toContain('aria-label="Reconnecting to Tynn"');
        for (const off of ['off', undefined] as const) {
            expect(renderToStaticMarkup(createElement(TynnBoardPanel, { state: ready, onScope: () => {}, onAction: () => {}, live: off }))).not.toContain('data-tynn-live');
        }
    });
});
