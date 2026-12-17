// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LANE_GAP, LANE_MIN, laneFirstFor, laneFit, parseBoard, type TynnBoardHost, type TynnBoardState } from '../src/core/tynn-board.js';
import { TynnBoardPanel, TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { boardJson, card } from './tynn-board-fixture.js';

/**
 * PM GC-2 (Tynn #1064), the coordinator's review of the shots:
 *  1. A refused step is read where it was pressed: on the card (Tynn's words and its rule), and a refusal with no card on
 *     the board on the board's line, which never scrolls out of view with the lanes.
 *  2. The board is never cut mid-lane while the Slice panel is open: only the lanes scroll; they show a whole number of
 *     lanes at the width they have (laneFit), scroll in whole lanes (snap at each lane's start), and the open card's lane is
 *     brought into view whole (laneFirstFor). The panel sits beside the board; it never overlays it.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = (sel: string) => host.querySelector(sel);
const $$ = (sel: string) => [...host.querySelectorAll(sel)];
const noop = () => undefined;
const VIEW = parseBoard(boardJson([card('r1', 'ready'), card('u1', 'running'), card('w1', 'awaiting_review'), card('b1', 'blocked')]))!;
const draw = (state: TynnBoardState) => act(() => root.render(<TynnBoardPanel state={state} onScope={noop} onAction={noop} />));

describe('whole lanes: how many fit, and which come into view', () => {
    it('laneFit shows as many whole lanes as fit at LANE_MIN, each widened to fill the width exactly', () => {
        expect(LANE_MIN).toBe(200);
        expect(LANE_GAP).toBe(8);
        // The owner's board (~1130 px) with the Slice panel (360 px) beside it and the board's padding: about 746 px of lanes.
        expect(laneFit(746, 5)).toEqual({ shown: 3, lane: 243 });
        // The whole board, no panel: all five fit.
        expect(laneFit(1106, 5)).toEqual({ shown: 5, lane: 214 });
        // Never more lanes than there are; never fewer than one, even when one does not fit at its minimum.
        expect(laneFit(2000, 5)).toEqual({ shown: 5, lane: 393 });
        expect(laneFit(150, 5)).toEqual({ shown: 1, lane: 150 });
        // An unmeasured row (0) shows nothing yet: the board draws its natural layout until it is measured.
        expect(laneFit(0, 5)).toBeNull();
        for (const w of [300, 455, 746, 913, 1106, 1500]) {
            const f = laneFit(w, 6)!;
            expect(f.shown * f.lane + (f.shown - 1) * LANE_GAP, `width ${w}`).toBeLessThanOrEqual(w);
            expect(f.lane, `width ${w}`).toBeGreaterThanOrEqual(LANE_MIN);
        }
    });

    it('laneFirstFor keeps the open card\'s lane in view, moving as little as it can; a lane in view moves nothing', () => {
        expect(laneFirstFor(4, 0, 3, 5)).toBe(2);
        expect(laneFirstFor(1, 2, 3, 5)).toBe(1);
        expect(laneFirstFor(3, 1, 3, 5)).toBe(1);
        expect(laneFirstFor(0, 0, 3, 5)).toBe(0);
        // Never past the last whole page: the last lanes fill the row, no empty space after them.
        expect(laneFirstFor(4, 4, 3, 5)).toBe(2);
    });
});

describe('only the lanes scroll, and they stop at a lane\'s edge', () => {
    it('the lanes row scrolls sideways and snaps at each lane\'s start; the board around it does not scroll', () => {
        draw({ state: 'ready', view: VIEW });
        const lanes = $('[data-tynn-lanes]')!;
        expect(lanes).not.toBeNull();
        expect(lanes.className).toMatch(/\boverflow-x-auto\b/);
        expect(lanes.className).toMatch(/\bsnap-x\b/);
        expect(lanes.className).toMatch(/\bsnap-mandatory\b/);
        const columns = $$('[data-tynn-lanes] > [data-tynn-column]');
        expect(columns.length).toBe(VIEW.columns.length);
        for (const c of columns) expect(c.className).toMatch(/\bsnap-start\b/);
        // The board and its row beside the panel take the width they are given (min-w-0) and never scroll it themselves.
        const board = $('[data-tynn-board="pull"]')!;
        expect(board.className).toMatch(/\bmin-w-0\b/);
        expect(board.className).not.toMatch(/overflow-x-auto/);
        expect(board.parentElement!.className).toMatch(/\bmin-w-0\b/);
        expect(board.parentElement!.className).toMatch(/\boverflow-hidden\b/);
    });

    it('the board\'s refused line is outside the lanes, so scrolling the lanes never takes it out of view', () => {
        draw({ state: 'ready', view: VIEW, refused: 'Tynn did not take it.', refusedRule: null });
        const line = $('[data-tynn-board-refused]')!;
        expect(line.textContent).toContain('Tynn did not take it.');
        expect(line.closest('[data-tynn-lanes]')).toBeNull();
    });
});

describe('a refused step is read on the card it was pressed on', () => {
    it('Tynn\'s words and its rule show on that card; the board line does not repeat them', () => {
        draw({ state: 'ready', view: VIEW, refused: 'builder is at its WIP limit (1 of 1).', refusedRule: 'repo · wip.limit', refusedOn: 'r1' });
        const on = $('[data-tynn-card="r1"] [data-tynn-card-refused]')!;
        expect(on).not.toBeNull();
        expect(on.getAttribute('role')).toBe('alert');
        expect(on.textContent).toContain('builder is at its WIP limit (1 of 1).');
        expect($('[data-tynn-card="r1"] [data-tynn-card-refused] [data-tynn-card-refused-rule]')?.textContent).toContain('repo · wip.limit');
        expect($('[data-tynn-board-refused]')).toBeNull();
        expect($$('[data-tynn-card-refused]')).toHaveLength(1);
    });

    it('a refusal for a card the board does not show (another lens, another release) stays on the board\'s line', () => {
        draw({ state: 'ready', view: VIEW, refused: 'No.', refusedRule: null, refusedOn: 'gone' });
        expect($('[data-tynn-board-refused]')?.textContent).toContain('No.');
        expect($('[data-tynn-card-refused]')).toBeNull();
    });

    it('through the tab: a refused run lands on the card that was pressed, with its rule', async () => {
        const tab: TynnBoardHost = {
            read: async () => ({ ok: true, view: VIEW }),
            act: async () => ({ ok: false, state: 'transition-refused', reason: 'builder is at its WIP limit (1 of 1).', rule: { scope: 'repo', key: 'wip.limit' } }),
        };
        const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
        act(() => root.render(<TynnBoardTab workspaceId="ws1" host={tab} />));
        await flush();
        const run = $('[data-tynn-card="r1"] [data-tynn-verb="slice.run"]') ?? $('[data-tynn-card="r1"] [data-tynn-start-choice]');
        expect(run).not.toBeNull();
        act(() => { (run as HTMLElement).click(); });
        // The Run choice is a react-fancy Dropdown (Tynn #1115): its menu opens outside the board, so it is looked up in the document.
        const plain = document.querySelector('[data-tynn-plain-start="r1"]')?.closest('[role="menuitem"]') ?? null;
        if (plain) act(() => { (plain as HTMLElement).click(); });
        await flush();
        expect($('[data-tynn-card="r1"] [data-tynn-card-refused]')?.textContent).toContain('WIP limit');
        expect($('[data-tynn-card="r1"] [data-tynn-card-refused-rule]')?.textContent).toContain('repo · wip.limit');
    });
});
