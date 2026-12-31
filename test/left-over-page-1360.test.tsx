// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LeftOver } from '../src/core/unsaved-shelf.js';
import { LeftOverEdits } from '../src/renderer/components/LeftOverEdits.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { filesOf, keepFilesWith } from '../src/renderer/kept-files.js';
import { browserFiles } from '../src/renderer/kept-files-device.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/** SETTINGS, STORAGE (Tynn #1360): the unsaved edits of workspaces that are gone. This is the one place that removes them, and it asks first. */
registerAppIcons();
const one = (n: number, over: Partial<LeftOver> = {}): LeftOver => ({ id: `e${n}`, machine: '', workspaceId: 'harbour', path: `notes/f${n}.md`, at: Date.parse('2026-11-12T12:00:00Z'), ...over });
let host: HTMLElement, root: Root, list: LeftOver[], removed: (readonly string[])[], tell: () => void, answer: (ids: readonly string[]) => Promise<number>;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
    list = [one(1), one(2, { workspaceId: 'pier' })]; removed = []; tell = () => {};
    answer = async (ids) => { const before = list.length; list = list.filter((e) => !ids.includes(e.id)); return before - list.length; };
    keepFilesWith({ ...shelfRig().kept, leftOver: async () => [...list], removeLeftOver: (ids) => { removed.push(ids); return answer(ids); }, onLeftOver: (l) => { tell = l; return () => { tell = () => {}; }; } });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; keepFilesWith(null); filesOf(''); });
const show = () => act(async () => { root.render(<LeftOverEdits />); });
const at = (sel: string) => document.querySelector<HTMLElement>(sel);
const press = (sel: string) => act(async () => { at(sel)!.click(); });
const rows = () => [...document.querySelectorAll('[data-left-over] [data-left-over-edit]')].map((e) => e.getAttribute('data-left-over-edit'));

describe('edits of workspaces that are gone', () => {
    it('none: nothing is drawn', async () => {
        list = [];
        await show();
        expect(host.innerHTML).toBe('');
    });

    it('lists each file with its workspace and its day, and says how they come back', async () => {
        await show();
        expect(rows()).toEqual(['e1', 'e2']);
        expect(at('[data-left-over-edit="e2"]')?.textContent).toMatch(/^notes\/f2\.md pier.*2026$/);
        expect(at('[data-left-over]')?.textContent).toContain('2 files');
        expect(at('[data-left-over]')?.textContent).toContain('To use them, add the workspace again.');
    });

    it('THE BUTTON ASKS ONCE: it names the files and says that it cannot be undone; Cancel removes nothing', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        const question = at('[data-left-over-question]')!;
        expect(question.textContent).toContain('notes/f1.md');
        expect(question.textContent).toContain('notes/f2.md');
        expect(question.textContent).toContain('This cannot be undone.');
        expect(removed).toEqual([]);
        await press('[data-action="left-over-cancel"]');
        expect([at('[data-left-over-question]'), removed, rows()]).toEqual([null, [], ['e1', 'e2']]);
    });

    it('confirmed, exactly those that were shown go', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        await press('[data-action="left-over-confirm"]');
        expect(removed).toEqual([['e1', 'e2']]);
        expect([at('[data-left-over-question]'), rows()]).toEqual([null, []]);
        expect(at('[data-left-over-said]')?.textContent).toContain('2 files');
    });

    it('a workspace is added again while the question stands: its files leave the question, and with the last one it closes and says why', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        list = [one(1)];
        await act(async () => { tell(); });
        expect([...at('[data-left-over-question]')!.querySelectorAll('[data-left-over-edit]')].map((e) => e.getAttribute('data-left-over-edit'))).toEqual(['e1']);
        list = [];
        await act(async () => { tell(); });
        expect([at('[data-left-over-question]'), removed]).toEqual([null, []]);
        expect(at('[data-left-over-said]')?.textContent).toContain('Nothing was removed.');
    });

    it('one that joins while the question stands is not in it, and does not go with it', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        list = [...list, one(3)];
        await act(async () => { tell(); });
        await press('[data-action="left-over-confirm"]');
        expect([removed, rows()]).toEqual([[['e1', 'e2']], ['e3']]);
    });

    it('it was added again just before the press: nothing goes, and the page says so', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        answer = async () => { list = []; return 0; };
        await press('[data-action="left-over-confirm"]');
        expect(at('[data-left-over-said]')?.textContent).toContain('Nothing was removed.');
    });

    it('it could not be asked: it says why, and the list stays', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        answer = async () => { throw new Error('the disk is away'); };
        await press('[data-action="left-over-confirm"]');
        expect([at('[data-left-over-said]')?.textContent, rows()]).toEqual([expect.stringContaining('the disk is away'), ['e1', 'e2']]);
    });

    it('very many: how many, in a list that scrolls, also with the keyboard, here and in the question', async () => {
        list = Array.from({ length: 1200 }, (_, n) => one(n));
        await show();
        expect(at('[data-left-over]')?.textContent).toContain('1,200 files');
        await press('[data-action="left-over-remove"]');
        for (const box of document.querySelectorAll('[data-left-over-list]')) {
            expect([...box.classList]).toEqual(expect.arrayContaining(['max-h-48', 'overflow-y-auto']));
            expect([box.getAttribute('tabindex'), box.getAttribute('aria-label')]).toEqual(['0', 'The files']);
        }
        expect(document.querySelectorAll('[data-left-over-list]')).toHaveLength(2);
        expect(at('[data-action="left-over-confirm"]')?.textContent).toContain('1,200 files');
    });

    it('those of another computer are counted, and not removed from here', async () => {
        list = [one(1), one(2, { machine: 'relay:7' })];
        await show();
        expect([rows(), at('[data-left-over-elsewhere]')?.textContent]).toEqual([['e1'], '1 more file is of a workspace on another computer. Open that computer here to see it.']);
        await press('[data-action="left-over-remove"]');
        await press('[data-action="left-over-confirm"]');
        expect(removed).toEqual([['e1']]);
        await act(async () => { filesOf('relay:7'); });
        expect([rows(), at('[data-left-over-elsewhere]')]).toEqual([['e2'], null]);
    });
});

describe('a browser', () => {
    it('has them too, in its own storage', async () => {
        localStorage.clear();
        const edit = { machine: '', workspaceId: 'harbour', path: 'a.txt', text: 'typed', read: { text: 'one', sha: 's1' }, at: 1, goneSince: 1 };
        localStorage.setItem('genie.unsaved-file.x1', JSON.stringify(edit));
        const port = browserFiles(localStorage);
        expect(await port.leftOver!()).toEqual([]);
        let told = 0;
        port.onLeftOver!(() => { told += 1; });
        port.workspaces!('', ['orbit']);
        expect([told, (await port.leftOver!()).map((e) => e.path)]).toEqual([1, ['a.txt']]);
        expect([await port.removeLeftOver!(['x1']), localStorage.length]).toEqual([1, 0]);
    });
});
