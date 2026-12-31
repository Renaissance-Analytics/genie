// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UnsavedShelf, type LeftOver } from '../src/core/unsaved-shelf.js';
import type { GenieSnapshot } from '../src/renderer/bridge.js';
import { LeftOverEdits } from '../src/renderer/components/LeftOverEdits.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { filesOf, keepFilesWith, useListFrom, workspacesIn } from '../src/renderer/kept-files.js';
import { browserFiles } from '../src/renderer/kept-files-device.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/** SETTINGS, STORAGE (Tynn #1360): the unsaved edits of workspaces that are gone. This is the one place that removes them, and it asks first. */
registerAppIcons();
const one = (n: number, over: Partial<LeftOver> = {}): LeftOver => ({ id: `e${n}`, machine: '', workspaceId: 'harbour', path: `notes/f${n}.md`, at: Date.parse('2026-11-12T12:00:00Z'), known: true, ...over });
let read: () => Promise<Pick<GenieSnapshot, 'workspaces' | 'hibernatedWorkspaces'>>;
const NAMES = (at: string): string | null => (at === '' ? null : at === 'relay:7' ? 'Studio' : null);
function Window({ at = '', stands = true }: { at?: string; stands?: boolean }) { useListFrom(at, stands, () => read()); return <LeftOverEdits nameOf={NAMES} />; }
let host: HTMLElement, root: Root, list: LeftOver[], removed: (readonly string[])[], hows: (string | undefined)[], tell: () => void, answer: (ids: readonly string[]) => Promise<number>;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
    list = [one(1), one(2, { workspaceId: 'pier' })]; removed = []; hows = []; tell = () => {}; read = async () => ({ workspaces: [], hibernatedWorkspaces: [] });
    answer = async (ids) => { const before = list.length; list = list.filter((e) => !ids.includes(e.id)); return before - list.length; };
    keepFilesWith({ ...shelfRig().kept, leftOver: async () => [...list], removeLeftOver: (ids, how) => { removed.push(ids); hows.push(how); return answer(ids); }, onLeftOver: (l) => { tell = l; return () => { tell = () => {}; }; } });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; keepFilesWith(null); filesOf(''); });
const show = () => act(async () => { root.render(<Window />); });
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

    it('those of another computer that another window shows are counted, and not removed from here', async () => {
        list = [one(1), one(2, { machine: 'relay:7' })];
        await show();
        expect([rows(), at('[data-left-over-elsewhere]')?.textContent]).toEqual([['e1'], '1 file is of a workspace on Studio. Its window has it here, in Settings, Storage.']);
        await press('[data-action="left-over-remove"]');
        await press('[data-action="left-over-confirm"]');
        expect(removed).toEqual([['e1']]);
        await act(async () => { filesOf('relay:7'); root.render(<Window at="relay:7" />); });
        expect([rows(), at('[data-left-over-elsewhere]')]).toEqual([['e2'], null]);
    });
});

describe('Genie has no list of the computer now', () => {
    const away = (n: number, over: Partial<LeftOver> = {}) => one(n, { machine: 'relay:7', known: false, ...over });

    it('says why in one line, lists them, and does not offer them with the others', async () => {
        list = [one(1), away(2)];
        await show();
        const block = at('[data-left-over-unknown="relay:7"]')!;
        expect(block.textContent).toContain('Studio is not connected, so Genie can’t tell whether its workspace is still there.');
        expect([...block.querySelectorAll('[data-left-over-edit]')].map((e) => e.getAttribute('data-left-over-edit'))).toEqual(['e2']);
        await press('[data-action="left-over-remove"]');
        expect([...at('[data-left-over-question]')!.querySelectorAll('[data-left-over-edit]')].map((e) => e.getAttribute('data-left-over-edit'))).toEqual(['e1']);
        await press('[data-action="left-over-confirm"]');
        expect([removed, hows, rows()]).toEqual([[['e1']], ['checked'], ['e2']]);
    });

    it('A CHOICE OF ITS OWN: the question says plainly that Genie could not check, and only then do they go', async () => {
        list = [one(1), away(2)];
        await show();
        await press('[data-action="left-over-remove-unchecked"]');
        const question = at('[data-left-over-question]')!;
        expect(question.textContent).toContain('Genie could not check whether the workspace of these files is still on Studio.');
        expect(question.textContent).toContain('This cannot be undone.');
        expect(removed).toEqual([]);
        await press('[data-action="left-over-confirm"]');
        expect([removed, hows, rows()]).toEqual([[['e2']], ['unchecked'], ['e1']]);
    });

    it('two computers: a block and a question for each', async () => {
        list = [away(1), away(2, { machine: 'wss://mill.example:4100' })];
        await show();
        expect(document.querySelectorAll('[data-left-over-unknown]')).toHaveLength(2);
        expect(at('[data-left-over-unknown="wss://mill.example:4100"]')?.textContent).toContain('mill.example is not connected');
        expect(at('[data-action="left-over-remove"]')).toBeNull();
        await act(async () => { at('[data-left-over-unknown="relay:7"]')!.querySelector<HTMLElement>('[data-action="left-over-remove-unchecked"]')!.click(); });
        await press('[data-action="left-over-confirm"]');
        expect(removed).toEqual([['e1']]);
    });

    it('it is connected while that question stands: the question closes, and nothing goes', async () => {
        list = [away(2)];
        await show();
        await press('[data-action="left-over-remove-unchecked"]');
        list = [one(2, { machine: 'relay:7' })];
        await act(async () => { tell(); });
        expect([at('[data-left-over-question]'), removed, at('[data-left-over-said]')?.textContent]).toEqual([null, [], expect.stringContaining('Nothing was removed.')]);
    });

    it('the connection goes while the question about the checked ones stands: it closes and says why', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        list = list.map((e) => ({ ...e, known: false }));
        await act(async () => { tell(); });
        expect([at('[data-left-over-question]'), removed, at('[data-left-over-said]')?.textContent]).toEqual([null, [], expect.stringContaining('could not check')]);
    });

    it('AT THE PRESS THE LIST IS READ AGAIN: it cannot be read, so nothing is asked to go', async () => {
        await show();
        await press('[data-action="left-over-remove"]');
        read = async () => { throw new Error('the connection closed'); };
        await press('[data-action="left-over-confirm"]');
        expect([removed, rows(), at('[data-left-over-said]')?.textContent]).toEqual([[], ['e1', 'e2'], expect.stringContaining('Nothing was removed. Genie could not check')]);
    });

    it('this computer: its own words', async () => {
        list = [one(1, { known: false })];
        await show();
        expect(at('[data-left-over-unknown=""]')?.textContent).toContain('Genie cannot read the workspaces of this computer now, so it can’t tell whether its workspace is still there.');
    });
});

/** The other computer adds the workspace while this one is not connected to it; from the shelf to the page, nothing stands in but the other computer. */
describe('a workspace added on the other computer while the connection is down', () => {
    it('its edits stay: before it is connected again, and after', async () => {
        const DAY = 86_400_000; let now = 1_800_000_000_000, there = ['mill'], up = true;
        const listeners = new Set<() => void>();
        const shelf = new UnsavedShelf([{ id: 'e1', machine: 'relay:7', workspaceId: 'harbour', path: 'pier.md', text: 'typed', read: { text: 'one', sha: 's1' }, at: now - 40 * DAY, goneSince: now - 31 * DAY }], { write: () => true, remove: () => {} }, { newId: () => 'x', now: () => now, due: () => { for (const l of [...listeners]) l(); } });
        keepFilesWith({ ...shelfRig().kept, workspaces: (m, ids) => { shelf.workspaces(m, ids); }, leftOver: async () => shelf.leftOver(), removeLeftOver: async (ids, how) => shelf.removeLeftOver(ids, how), onLeftOver: (l) => { listeners.add(l); return () => { listeners.delete(l); }; } });
        read = async () => { if (!up) throw new Error('the connection closed'); return { workspaces: there.map((id) => ({ id })), hibernatedWorkspaces: [] } as never; };
        filesOf('relay:7');
        const window = (stands: boolean) => act(async () => { root.render(<Window at="relay:7" stands={stands} />); });
        await window(true);
        await act(async () => { workspacesIn('relay:7', await read()); });
        await press('[data-action="left-over-remove"]');
        // The line is cut, and the window has not noticed; there, the workspace is added.
        up = false; there = ['mill', 'harbour'];
        await press('[data-action="left-over-confirm"]');
        expect([shelf.unsaved('relay:7'), at('[data-action="left-over-remove"]'), at('[data-left-over-unknown="relay:7"]') !== null]).toEqual([['pier.md'], null, true]);
        await window(false);
        expect(at('[data-action="left-over-remove"]')).toBeNull();
        // Connected again, a year later: nothing is left over.
        up = true; now += 365 * DAY;
        await window(true);
        expect([shelf.leftOver(), rows(), shelf.unsaved('relay:7')]).toEqual([[], [], ['pier.md']]);
    });
});

describe('a browser', () => {
    it('has them too, in its own storage', async () => {
        localStorage.clear();
        const edit = { machine: '', workspaceId: 'harbour', path: 'a.txt', text: 'typed', read: { text: 'one', sha: 's1' }, at: 1, goneSince: 1 };
        localStorage.setItem('genie.unsaved-file.x1', JSON.stringify(edit));
        const port = browserFiles(localStorage);
        expect(await port.leftOver!()).toMatchObject([{ path: 'a.txt', known: false }]);
        let told = 0;
        port.onLeftOver!(() => { told += 1; });
        port.workspaces!('', ['orbit']);
        expect([told, (await port.leftOver!()).map((e) => [e.path, e.known])]).toEqual([1, [['a.txt', true]]]);
        expect([await port.removeLeftOver!(['x1'], 'checked'), localStorage.length]).toEqual([1, 0]);
    });
});
