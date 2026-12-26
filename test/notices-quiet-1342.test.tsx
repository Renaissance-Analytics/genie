// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { NOTICE_INFO_MS, type NoticeStackView } from '../src/core/genie-notices.js';
import { useNoticeToasts } from '../src/renderer/components/NoticeToasts.js';

/**
 * A NOTICE THAT ONLY INFORMS WAITS FOR DO NOT DISTURB TO END (Tynn #1342). One that came while it was on was put away twelve
 * seconds later, on the host too, so the person never saw it. Its time starts when it can be seen.
 */
const item = (id: string, notice: 'action' | 'info'): DeckItem => ({ id, source: 'genie', agentId: null, agentName: null, workspaceId: null, title: id, notice, blocking: false, priority: 'normal', at: 1, answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] }, forwardedFrom: null } as DeckItem);
const SAYS = item('genie:says', 'info'), ASKS = item('genie:asks', 'action');
const NONE: readonly DeckItem[] = [], BOARD: ReadonlySet<string> = new Set();
let root: Root, view: NoticeStackView, open: (on: boolean) => void, away: string[];
beforeEach(() => { vi.useFakeTimers(); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; root = createRoot(document.createElement('div')); away = []; });
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });
const gone = (i: DeckItem): void => { away.push(i.id); };
function Stack({ items, dnd }: { items: readonly DeckItem[]; dnd: boolean }) {
    const stack = useNoticeToasts(items, BOARD, dnd, gone);
    view = stack.view; open = stack.expand;
    return null;
}
const draw = (items: readonly DeckItem[], dnd: boolean): void => act(() => root.render(<Stack items={items} dnd={dnd} />));
const pass = (ms: number): void => act(() => { vi.advanceTimersByTime(ms); });
const there = (): string[] => view.shown.map((i) => i.id);

describe('a notice that only informs, come while Do Not Disturb is on', () => {
    it('is not put away while it cannot be seen', () => {
        draw(NONE, true);
        const list = [SAYS];
        draw(list, true);
        pass(NOTICE_INFO_MS + 1_000);
        expect(away).toEqual([]);
    });
    it('is there once Do Not Disturb goes off, and only then starts its time', () => {
        draw(NONE, true);
        const list = [SAYS];
        draw(list, true);
        pass(NOTICE_INFO_MS + 1_000);
        draw(list, false);
        expect(there()).toEqual(['genie:says']);
        pass(NOTICE_INFO_MS - 1_000);
        expect(there()).toEqual(['genie:says']);
        expect(away).toEqual([]);
        pass(1_000);
        expect(there()).toEqual([]);
        expect(away).toEqual(['genie:says']);
    });
    it('of many three are there, the rest behind “+N more”, and each has its own time from when it is there', () => {
        const many = ['a', 'b', 'c', 'd', 'e'].map((n) => item(`genie:${n}`, 'info'));
        draw(NONE, true);
        for (let n = 1; n < many.length; n++) draw(many.slice(0, n), true);
        draw(many, true);
        pass(NOTICE_INFO_MS + 1_000);
        draw(many, false);
        expect(view).toMatchObject({ more: 2, total: 5, expanded: false });
        const first = there();
        expect(first).toHaveLength(3);
        pass(NOTICE_INFO_MS);
        expect(away).toEqual(first);
        expect(there()).toEqual(many.map((i) => i.id).filter((id) => !first.includes(id)));
        pass(NOTICE_INFO_MS - 1_000);
        expect(there()).toHaveLength(2);
        pass(1_000);
        expect([...away].sort()).toEqual(many.map((i) => i.id));
    });
    it('whose cause is over, before Do Not Disturb goes off or as it does, does not come', () => {
        draw(NONE, true);
        draw([SAYS], true);
        draw(NONE, true);
        draw(NONE, false);
        expect(there()).toEqual([]);
        draw(NONE, true);
        draw([SAYS], true);
        draw(NONE, false);
        expect(there()).toEqual([]);
        pass(NOTICE_INFO_MS + 1_000);
        expect(away).toEqual([]);
    });
    it('CONTROL: while it is on it is neither shown nor counted, also with the waiting ones opened', () => {
        draw(NONE, true);
        draw([ASKS, SAYS], true);
        expect(view).toMatchObject({ more: 1, total: 1 });
        act(() => open(true));
        expect(there()).toEqual(['genie:asks']);
    });
    it('CONTROL: with it off a notice is there at once and is put away after its time', () => {
        draw(NONE, false);
        const list = [ASKS, SAYS];
        draw(list, false);
        expect(there()).toEqual(['genie:asks', 'genie:says']);
        pass(NOTICE_INFO_MS);
        expect(there()).toEqual(['genie:asks']);
        expect(away).toEqual(['genie:says']);
    });
});
