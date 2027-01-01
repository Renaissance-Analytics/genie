// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBoard, type BoardScope, type TynnBoardState } from '../src/core/tynn-board.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { boardJson, card } from './tynn-board-fixture.js';

/** Tynn #1810: on the board of the Tynn tab each column scrolls its own cards, as on tynn.ai. Where it really stops is looked at in the app (scripts/tynn-board-cdp.mjs). */
let host: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const MANY = Array.from({ length: 30 }, (_, i) => card(`p${i}`, 'proposed'));
const view = (more: ReturnType<typeof card>[] = []) => parseBoard(boardJson([...MANY, ...more]))!;
const draw = (state: TynnBoardState, scope: BoardScope = {}) => act(() => root.render(<TynnBoardPanel state={state} scope={scope} onScope={() => undefined} onAction={() => undefined} />));
const cards = (column: string) => host.querySelector<HTMLElement>(`[data-tynn-column="${column}"] [data-tynn-column-cards]`);
const classes = (el: Element | null) => [...(el?.classList ?? [])];

describe('each column scrolls by itself', () => {
    it('the cards of a column scroll; its header and the row of columns do not', () => {
        draw({ state: 'ready', view: view() });
        const columns = [...host.querySelectorAll('[data-tynn-lanes] > [data-tynn-column]')];
        expect(columns).toHaveLength(6);
        for (const column of columns) {
            const list = column.querySelector('[data-tynn-column-cards]');
            expect(classes(list)).toEqual(expect.arrayContaining(['overflow-y-auto', 'min-h-0', 'flex-1']));
            expect(classes(column)).toContain('min-h-0');
            expect(list!.contains(column.querySelector('h3'))).toBe(false);
        }
        expect(classes(host.querySelector('[data-tynn-lanes]'))).toEqual(expect.arrayContaining(['overflow-y-hidden', 'overflow-x-auto']));
    });

    it('Accepted says that it goes back 14 days, and so does its empty column: a shipped release is not without Slices', () => {
        draw({ state: 'ready', view: view() }, { release: 'old' });
        expect(host.querySelector('[data-tynn-accepted-window]')?.textContent).toBe('last 14 days');
        expect(host.querySelector('[data-tynn-column="accepted"] [data-tynn-empty]')?.textContent).toBe('No Slice of this release was accepted in the last 14 days');
        expect(host.querySelectorAll('[data-tynn-accepted-window]')).toHaveLength(1);
    });

    it('a column is a stop for the keyboard, named with its count', () => {
        draw({ state: 'ready', view: view() });
        expect([cards('proposed')?.tabIndex, cards('proposed')?.getAttribute('aria-label')]).toEqual([0, 'Proposed: 30']);
    });

    it('a column keeps its place when the board updates itself and when a Slice is opened', () => {
        const ready = Array.from({ length: 30 }, (_, i) => card(`r${i}`, 'ready'));
        draw({ state: 'ready', view: view(ready) });
        const list = cards('ready')!;
        list.scrollTop = 420;
        draw({ state: 'ready', view: view([...ready, card('n1', 'running')]) }, {});
        draw({ state: 'ready', view: view(ready) }, { focus: 'slice:r3' });
        expect(cards('ready')).toBe(list);
        expect(list.scrollTop).toBe(420);
    });
});
