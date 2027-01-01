// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBoard, type TynnBoardState } from '../src/core/tynn-board.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { boardJson, card } from './tynn-board-fixture.js';

/**
 * Tynn #1126, the first shots: Proposed opened as the first lane, but the row stayed where it was (scroll snapping holds
 * the lane it was on, Ready), so the lane just opened sat out of view to the left and the owner's case looked like three
 * empty columns. Opening Proposed brings the row to its start.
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
const noop = () => undefined;
const MIXED = parseBoard(boardJson([card('p1', 'proposed'), card('r1', 'ready'), card('u1', 'running')]))!;
const OWNERS = parseBoard(boardJson([card('p1', 'proposed'), card('p2', 'proposed')]))!;
const draw = (state: TynnBoardState) => act(() => root.render(<TynnBoardPanel state={state} onScope={noop} onAction={noop} />));
const lanes = () => host.querySelector<HTMLElement>('[data-tynn-lanes]')!;

describe('opening Proposed shows it', () => {
    it('the rail opens Proposed as the first lane and the row comes back to its start', () => {
        draw({ state: 'ready', view: MIXED });
        expect(host.querySelector('[data-tynn-lanes] > [data-tynn-column="proposed"]')).toBeNull();
        lanes().scrollLeft = 320;
        expect(lanes().scrollLeft).toBe(320);
        act(() => host.querySelector<HTMLButtonElement>('[data-tynn-column="proposed"] [data-tynn-proposed-toggle]')!.click());
        expect(host.querySelector('[data-tynn-lanes] > [data-tynn-column="proposed"]')).not.toBeNull();
        expect(lanes().scrollLeft).toBe(0);
    });

    it('a board whose flow empties under the person (a live update) opens nothing and moves nothing (Tynn #1815)', () => {
        draw({ state: 'ready', view: MIXED });
        lanes().scrollLeft = 320;
        draw({ state: 'ready', view: OWNERS });
        expect(host.querySelector('[data-tynn-lanes] > [data-tynn-column="proposed"]')).toBeNull();
        expect(lanes().scrollLeft).toBe(320);
    });

    it('a re-read that leaves Proposed as it was moves nothing (control)', () => {
        draw({ state: 'ready', view: MIXED });
        lanes().scrollLeft = 320;
        draw({ state: 'ready', view: { ...MIXED } });
        expect(lanes().scrollLeft).toBe(320);
    });
});
