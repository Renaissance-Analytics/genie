// @vitest-environment happy-dom
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPEARS_MS, CloseQuestion, WHEN_AN_UPDATE_CLOSES, WHEN_THE_PERSON_CLOSES, type ClosePorts } from '../src/core/close-question.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { EMPTY_NOTICES, noticeReducer, noticeView } from '../src/core/genie-notices.js';
import { MainErrorBook, SHOW_LEFT_OVER_OPTION, dismissMainError } from '../src/core/main-errors.js';
import { UnsavedShelf, type LostEdit, type UnsavedEdit, type UnsavedPlace } from '../src/core/unsaved-shelf.js';
import { LostEdits } from '../src/main/lost-edits.js';
import { openUnsavedFiles } from '../src/main/unsaved-file-store.js';
import { registerUnsavedFiles } from '../src/main/unsaved-files-ipc.js';
import { EMPTY_SNAPSHOT, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { LIST_WAIT_MS, keepFilesWith, listNow, useListFrom, workspacesIn } from '../src/renderer/kept-files.js';
import { useSnapshot } from '../src/renderer/use-snapshot.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/** WHAT IS LEFT OVER (Tynn #1360): after 30 days Genie says which edits are of a workspace that is gone, and removes them at the person's word only; edits lost at a close are said at the next start. */
const DAY = 24 * 60 * 60 * 1000, HERE: UnsavedPlace = { machine: '', workspaceId: 'harbour' };
const file = (path: string, text: string) => ({ path, text, read: { text: 'one', sha: 's1' } });
let home: string, now: number;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-left-')); now = 1_800_000_000_000; due = []; });
afterEach(() => { rmSync(home, { recursive: true, force: true }); keepFilesWith(null); });
/** What the notice about edits of a workspace that is gone names now. */
let due: readonly string[];
const open = () => openUnsavedFiles(home, { log: () => {}, now: () => now, due: (paths) => { due = paths; } });
/** What the Storage page shows of them, as it asks to remove them. */
const ids = (shelf: UnsavedShelf): string[] => shelf.leftOver().map((e) => e.id);
const names = () => { try { return readdirSync(join(home, 'unsaved-files')); } catch { return []; } };

describe('a workspace that is gone', () => {
    /** Typed, and its page left: nobody shows it. */
    const typed = (at = HERE) => { const shelf = open(); shelf.leave(at, 'p1', [file('a.txt', 'typed')]); return shelf; };

    it('says nothing for 30 days, also when Genie starts again meanwhile; then it names its files, and removes none of them', () => {
        typed().workspaces('', ['orbit']);
        now += 30 * DAY - 1;
        const again = open();
        again.workspaces('', ['orbit']);
        expect([due, again.unsaved('')]).toEqual([[], ['a.txt']]);
        now += 1;
        open().workspaces('', ['orbit']);
        expect([due, names().length]).toEqual([['a.txt'], 1]);
        now += 400 * DAY; due = [];
        open().workspaces('', ['orbit']);
        expect([due, open().unsaved('')]).toEqual([['a.txt'], ['a.txt']]);
    });

    it('one that a panel shows by now does not go with them', () => {
        const shelf = typed();
        shelf.workspaces('', []);
        now += 31 * DAY;
        shelf.workspaces('', []);
        const shown = ids(shelf);
        shelf.take(HERE, 'p2');
        expect([shown.length, shelf.leftOver(), shelf.removeLeftOver(shown)]).toEqual([1, [], 0]);
        expect(shelf.unsaved('')).toEqual(['a.txt']);
        // Typed in again and left: it is not old any more, though the workspace is still not in the list.
        shelf.leave(HERE, 'p2', [file('a.txt', 'typed more')]);
        expect([shelf.removeLeftOver(names().map((n) => n.replace('.json', ''))), shelf.unsaved('')]).toEqual([0, ['a.txt']]);
    });

    it('they go when the person says so: those that were shown, and no other', () => {
        const shelf = typed();
        shelf.workspaces('', ['orbit']);
        now += 29 * DAY;
        shelf.leave({ ...HERE, workspaceId: 'pier' }, 'p1', [file('b.txt', 'later')]);
        shelf.workspaces('', ['orbit']);
        now += DAY;
        shelf.workspaces('', ['orbit']);
        expect(due).toEqual(['a.txt']);
        expect(shelf.leftOver()).toEqual([{ id: expect.any(String), machine: '', workspaceId: 'harbour', path: 'a.txt', at: 1_800_000_000_000, known: true }]);
        expect(shelf.removeLeftOver(ids(shelf))).toBe(1);
        expect([due, open().unsaved('')]).toEqual([[], ['b.txt']]);
    });

    it('one that joined after the list was shown is not removed with it', () => {
        const shelf = typed();
        shelf.workspaces('', ['orbit']);
        now += DAY;
        shelf.leave({ ...HERE, workspaceId: 'pier' }, 'p1', [file('b.txt', 'later')]);
        shelf.workspaces('', ['orbit']);
        now += 29 * DAY;
        shelf.workspaces('', ['orbit']);
        const shown = ids(shelf);
        now += DAY;
        shelf.workspaces('', ['orbit']);
        expect(shelf.leftOver().map((e) => e.path)).toEqual(['a.txt', 'b.txt']);
        expect([shelf.removeLeftOver(shown), open().unsaved('')]).toEqual([1, ['b.txt']]);
    });

    it('ONE NOTICE FOR THE SAME FILES: closed, it does not come at the next list, nor at the next start; the edits are still there to see and to remove', () => {
        const shelf = typed();
        shelf.workspaces('', ['orbit']);
        now += 30 * DAY;
        shelf.workspaces('', ['orbit']);
        expect(due).toEqual(['a.txt']);
        shelf.leftOverTold();
        expect([due, shelf.leftOver().length, names().length]).toEqual([[], 1, 1]);
        now += DAY;
        shelf.workspaces('', ['orbit', 'mill']);
        expect(due).toEqual([]);
        const again = open();
        again.workspaces('', ['orbit']);
        expect([due, again.leftOver().map((e) => e.path)]).toEqual([[], ['a.txt']]);
        expect([again.removeLeftOver(ids(again)), names()]).toEqual([1, []]);
    });

    it('another file joins later: the notice comes for that one only', () => {
        const shelf = typed();
        shelf.workspaces('', []);
        now += 10 * DAY;
        shelf.leave({ ...HERE, workspaceId: 'pier' }, 'p1', [file('b.txt', 'later')]);
        shelf.workspaces('', []);
        now += 20 * DAY;
        shelf.workspaces('', []);
        shelf.leftOverTold();
        now += 10 * DAY;
        shelf.workspaces('', []);
        expect([due, shelf.leftOver().map((e) => e.path)]).toEqual([['b.txt'], ['a.txt', 'b.txt']]);
    });

    it('the workspace was back meanwhile: after 30 more days it is said again', () => {
        const shelf = typed();
        shelf.workspaces('', []); now += 30 * DAY; shelf.workspaces('', []);
        shelf.leftOverTold();
        shelf.workspaces('', ['harbour']); shelf.workspaces('', []);
        now += 30 * DAY; shelf.workspaces('', []);
        expect(due).toEqual(['a.txt']);
    });

    it('the disk refuses to note that it was closed: it is closed for as long as Genie runs, and the edit stays', () => {
        const disk = new Map<string, unknown>(); let refuses = false;
        const shelf = new UnsavedShelf([], { write: (e) => { if (refuses) return false; disk.set(e.id, e); return true; }, remove: (id) => { disk.delete(id); } }, { newId: () => 'one', now: () => now, due: (paths) => { due = paths; } });
        shelf.leave(HERE, 'p1', [file('a.txt', 'typed')]);
        shelf.workspaces('', []); now += 30 * DAY; shelf.workspaces('', []);
        refuses = true;
        shelf.leftOverTold();
        shelf.workspaces('', ['orbit']);
        expect([due, disk.size]).toEqual([[], 1]);
    });

    it('the workspace is there again: nothing is named any more, and nothing goes', () => {
        const shelf = typed();
        shelf.workspaces('', []);
        now += 31 * DAY;
        shelf.workspaces('', []);
        expect(due).toEqual(['a.txt']);
        const shown = ids(shelf);
        shelf.workspaces('', ['harbour']);
        expect([shown.length, shelf.removeLeftOver(shown)]).toEqual([1, 0]);
        expect([due, open().unsaved('')]).toEqual([[], ['a.txt']]);
    });

    it('the notice says what is kept and where to find it, and removes nothing whatever is pressed', async () => {
        const book = new MainErrorBook(), told = vi.fn();
        book.editsLeftOver(['a.txt']); book.editsLeftOver(['a.txt', 'b.docx']);
        const [item, ...more] = book.deckItems();
        expect(more).toEqual([]);
        expect(item).toMatchObject({ notice: 'action', title: 'Unsaved edits in a.txt, b.docx are still kept. Their workspace has not been in Genie for 30 days.\nGenie removes nothing by itself. To use them, add the workspace again. They are in Settings, under Storage.', answer: { options: [{ id: SHOW_LEFT_OVER_OPTION, label: 'Show these edits' }, { id: 'dismiss', label: 'Dismiss' }] } });
        // It stays until the person answers it: the window gives it no time.
        const stack = noticeView(noticeReducer(EMPTY_NOTICES, { kind: 'items', items: [item!], onBoard: new Set(), dnd: false }), [item!], new Set());
        expect([stack.shown, stack.timed]).toEqual([[item], []]);
        const other = book.record('agent-host', new Error('lost')).error.id;
        await dismissMainError(book, other, async () => {}, () => {}, told);
        expect(told).not.toHaveBeenCalled();
        for (const option of [SHOW_LEFT_OVER_OPTION, 'dismiss']) {
            expect(resolveDeckAnswer(item!, option)).toEqual({ kind: 'dismiss-main-error', id: item!.id });
            book.editsLeftOver([]); book.editsLeftOver(['a.txt', 'b.docx']); told.mockClear();
            expect(await dismissMainError(book, item!.id, async () => {}, () => {}, told)).toBe(true);
            expect([told.mock.calls.length, book.deckItems()]).toEqual([1, []]);
        }
        expect(resolveDeckAnswer(item!, 'remove-left-over')).toMatchObject({ kind: 'refused' });
    });

    it('the same files said again leave the notice as it stands', () => {
        const book = new MainErrorBook(), changed = vi.fn();
        book.editsLeftOver(['a.txt']);
        const before = book.deckItems();
        book.onChange(changed);
        book.editsLeftOver(['a.txt']);
        expect([changed.mock.calls.length, book.deckItems()]).toEqual([0, before]);
    });

    it('very many files: the notice says how many, and lists as many as the way to the page takes, whole names only', () => {
        const book = new MainErrorBook(), paths = Array.from({ length: 1200 }, (_, i) => `notes/f${i}.md`);
        book.editsLeftOver(paths);
        const item = book.deckItems()[0]!;
        expect(item.title.split('\n')[0]).toBe('Unsaved edits in 1,200 files are still kept. Their workspace has not been in Genie for 30 days.');
        const lines = item.detail!.split('\n'), more = lines.pop();
        expect([item.detailAs, item.detail!.length <= 4_000, lines.length > 200]).toEqual(['files', true, true]);
        expect(lines).toEqual(paths.slice(0, lines.length));
        expect(more).toBe(`and ${(1200 - lines.length).toLocaleString('en-US')} more`);
    });

    it('none are left over: there is no notice', () => {
        const book = new MainErrorBook();
        book.editsLeftOver(['a.txt']); book.editsLeftOver([]);
        expect(book.deckItems()).toEqual([]);
    });

    it('main puts the two together', () => {
        const main = readFileSync(join(__dirname, '../src/main/main.ts'), 'utf8');
        expect(main).toContain("due: (paths) => { mainErrors.editsLeftOver(paths); for (const w of windowsWithFiles()) w.send('genie:unsaved-files-left-over'); }");
        expect(main).toContain('() => { unsavedShelf?.leftOverTold(); }');
        const app = readFileSync(join(__dirname, '../src/renderer/App.tsx'), 'utf8');
        expect(app).toContain('if (optionId === SHOW_LEFT_OVER_OPTION) navigate(STORAGE_ROUTE);');
    });

    describe('while Genie has no list of the computer as it is now, not known is not gone', () => {
        const THERE = { ...HERE, machine: 'relay:7' };
        /** The other computer's list was read without the workspace, and 30 days are over. */
        const gone = () => { const shelf = typed(THERE); shelf.workspaces('relay:7', []); now += 30 * DAY; shelf.workspaces('relay:7', []); return shelf; };

        it('ADDED THERE WHILE THE CONNECTION IS DOWN: its edits are listed as not known, and a removal that was not told so takes none of them', () => {
            const shelf = gone(), shown = ids(shelf);
            expect(shelf.leftOver()).toMatchObject([{ path: 'a.txt', known: true }]);
            shelf.workspaces('relay:7', null);
            expect(shelf.leftOver()).toMatchObject([{ path: 'a.txt', known: false }]);
            expect([shelf.removeLeftOver(shown), shelf.unsaved('relay:7')]).toEqual([0, ['a.txt']]);
            // Connected again: it is there.
            shelf.workspaces('relay:7', ['harbour']);
            expect([shelf.leftOver(), shelf.removeLeftOver(shown), shelf.removeLeftOver(shown, 'unchecked'), shelf.unsaved('relay:7')]).toEqual([[], 0, 0, ['a.txt']]);
        });

        it('never read since the start: the 30 days alone start no notice, and it is listed as not known', () => {
            gone();
            due = [];
            now += 400 * DAY;
            const again = open();
            again.workspaces('', ['orbit']);
            expect(due).toEqual([]);
            expect(again.leftOver()).toMatchObject([{ machine: 'relay:7', path: 'a.txt', known: false }]);
            expect([again.removeLeftOver(ids(again)), again.unsaved('relay:7')]).toEqual([0, ['a.txt']]);
        });

        it('a computer that never comes back: also what was typed for a workspace that was there last is listed once it is 30 days old, and goes as a choice of its own', () => {
            const shelf = typed(THERE);
            shelf.workspaces('relay:7', ['harbour']);
            shelf.workspaces('relay:7', null);
            now += 30 * DAY - 1;
            expect(shelf.leftOver()).toEqual([]);
            now += 1;
            expect(shelf.leftOver()).toMatchObject([{ path: 'a.txt', known: false }]);
            expect([shelf.removeLeftOver(ids(shelf), 'unchecked'), shelf.unsaved('relay:7'), names()]).toEqual([1, [], []]);
        });

        it('the two choices never mix: each takes only its own of what it is given', () => {
            const shelf = gone();
            shelf.leave(HERE, 'p1', [file('b.txt', 'typed')]);
            now += 30 * DAY;
            const all = ids(shelf);
            expect(shelf.leftOver().map((e) => [e.path, e.known])).toEqual([['a.txt', true], ['b.txt', false]]);
            expect([shelf.removeLeftOver(all), shelf.unsaved(''), shelf.unsaved('relay:7')]).toEqual([1, ['b.txt'], []]);
            expect([shelf.removeLeftOver(all, 'unchecked'), shelf.unsaved('')]).toEqual([1, []]);
        });

        it('a panel shows it: it is in no list', () => {
            const shelf = open();
            shelf.put(THERE, 'p1', [file('a.txt', 'typed')], []);
            now += 40 * DAY;
            expect([shelf.leftOver(), shelf.removeLeftOver(names().map((n) => n.replace('.json', '')), 'unchecked'), shelf.unsaved('relay:7')]).toEqual([[], 0, ['a.txt']]);
        });

        it('two windows show it: it is known for as long as one of them has its list', () => {
            const shelf = gone();
            shelf.workspaces('relay:7', [], 'two');
            shelf.workspaces('relay:7', null);
            expect(shelf.leftOver()).toMatchObject([{ known: true }]);
            shelf.noList('two');
            expect(shelf.leftOver()).toMatchObject([{ known: false }]);
        });

        it('a window that turns to another computer has the list of that one only', () => {
            const shelf = gone();
            shelf.workspaces('', []);
            expect(shelf.leftOver()).toMatchObject([{ machine: 'relay:7', known: false }]);
        });

        it('who shows the list is told each time that changes', () => {
            let told = 0;
            const shelf = openUnsavedFiles(home, { log: () => {}, now: () => now, due: () => { told += 1; } });
            shelf.leave(THERE, 'p1', [file('a.txt', 'typed')]);
            shelf.workspaces('relay:7', []); now += 30 * DAY; shelf.workspaces('relay:7', []);
            const before = told;
            shelf.workspaces('relay:7', null);
            expect(told).toBe(before + 1);
            shelf.letGo('relay:7');
            expect(told).toBe(before + 2);
        });

        it('a window that crashes, closes or loads its page again has no list any more, and only the right word removes what is not known', () => {
            const on = new Map<string, (event: never, ...args: unknown[]) => unknown>(), shelf = typed(THERE), goes: (() => void)[] = [];
            const ipc = { on: (c: string, l: never) => { on.set(c, l); }, handle: (c: string, l: never) => { on.set(c, l); } };
            registerUnsavedFiles(ipc as never, shelf, () => {});
            const sender = { id: 1, on: (_: string, l: () => void) => { goes.push(l); }, once: () => {}, send: () => {} };
            const call = (channel: string, ...args: unknown[]) => on.get(channel)!({ sender } as never, ...args);
            const known = () => (call('genie:unsaved-files-left-over-list') as { known: boolean }[]).map((e) => e.known);
            const list = () => call('genie:unsaved-files-workspaces', 'relay:7', []);
            list(); now += 31 * DAY; list();
            expect(known()).toEqual([true]);
            call('genie:unsaved-files-here');
            expect(known()).toEqual([false]);
            list(); goes[0]!();
            expect(known()).toEqual([false]);
            list(); call('genie:unsaved-files-workspaces', 'relay:7', null);
            expect(known()).toEqual([false]);
            for (const bad of [undefined, true, 'checked', {}]) expect(call('genie:unsaved-files-left-over-remove', ids(shelf), bad)).toBe(0);
            expect(call('genie:unsaved-files-left-over-remove', ids(shelf), 'unchecked')).toBe(1);
        });
    });

    it('one that exists has no limit', () => {
        const shelf = typed();
        for (let year = 0; year < 3; year += 1) { shelf.workspaces('', ['harbour', 'orbit']); now += 365 * DAY; }
        shelf.workspaces('', ['harbour']);
        expect(open().unsaved('')).toEqual(['a.txt']);
    });

    it('back again, it counts from the beginning', () => {
        const shelf = typed();
        shelf.workspaces('', []);
        now += 29 * DAY;
        shelf.workspaces('', ['harbour']);
        now += 29 * DAY;
        const again = open();
        again.workspaces('', []);
        now += 29 * DAY;
        again.workspaces('', []);
        expect([due, open().unsaved('')]).toEqual([[], ['a.txt']]);
    });

    it('time alone says nothing: only a list that is read without it does', () => {
        typed().workspaces('', []);
        now += 400 * DAY;
        expect([open().unsaved(''), due]).toEqual([['a.txt'], []]);
    });

    it('says nothing of another machine', () => {
        const shelf = typed({ ...HERE, machine: 'relay:7' });
        shelf.workspaces('', []);
        now += 31 * DAY;
        shelf.workspaces('', []);
        expect([shelf.unsaved('relay:7'), due]).toEqual([['a.txt'], []]);
    });

    it('a panel shows it: it is not left over', () => {
        const shelf = open();
        shelf.put(HERE, 'p1', [file('a.txt', 'typed')], []);
        shelf.workspaces('', []);
        now += 31 * DAY;
        shelf.workspaces('', []);
        expect([due, shelf.leftOver(), shelf.unsaved('')]).toEqual([[], [], ['a.txt']]);
    });

    it('a clock that was set back starts it again', () => {
        const shelf = typed();
        shelf.workspaces('', []);
        now -= 400 * DAY;
        shelf.workspaces('', []);
        now += 29 * DAY;
        shelf.workspaces('', []);
        expect(due).toEqual([]);
        now += DAY;
        shelf.workspaces('', []);
        expect(due).toEqual(['a.txt']);
    });

    it('the date does not change what comes back', () => {
        typed().workspaces('', []);
        const taken = open().take(HERE, 'p2');
        expect(taken).toEqual({ files: [file('a.txt', 'typed')], notKept: {}, others: [] });
    });

    it('a window says which there are, and nothing else is believed', () => {
        const on = new Map<string, (event: never, ...args: unknown[]) => unknown>(), shelf = typed();
        const ipc = { on: (c: string, l: never) => { on.set(c, l); }, handle: (c: string, l: never) => { on.set(c, l); } };
        registerUnsavedFiles(ipc as never, shelf, () => {});
        const say = (...args: unknown[]) => on.get('genie:unsaved-files-workspaces')!({ sender: { id: 1, on: () => {}, once: () => {}, send: () => {} } } as never, ...args);
        for (const bad of [[], [''], ['', null], ['', 'harbour'], ['', [1]], [7, []]]) { say(...bad); now += 31 * DAY; say(...bad); }
        expect(due).toEqual([]);
        say('', []); now += 31 * DAY; say('', []);
        expect(due).toEqual(['a.txt']);
        const call = (channel: string, ...args: unknown[]) => on.get(channel)!({ sender: { id: 1, on: () => {}, once: () => {}, send: () => {} } } as never, ...args);
        const list = call('genie:unsaved-files-left-over-list') as { id: string; path: string }[];
        expect(list.map((e) => e.path)).toEqual(['a.txt']);
        for (const bad of [undefined, 'a.txt', ['a.txt'], [7], []]) expect(call('genie:unsaved-files-left-over-remove', bad)).toBe(0);
        expect(shelf.unsaved('')).toEqual(['a.txt']);
        // The workspace came back between the question and the press.
        say('', ['harbour']);
        expect([call('genie:unsaved-files-left-over-remove', [list[0]!.id]), shelf.unsaved('')]).toEqual([0, ['a.txt']]);
        say('', []); now += 31 * DAY; say('', []);
        expect([call('genie:unsaved-files-left-over-remove', [list[0]!.id]), shelf.unsaved('')]).toEqual([1, []]);
    });
});

describe('a file of the shelf that could not be read', () => {
    it('stays set aside for 30 days', () => {
        open().put(HERE, 'p1', [file('a.txt', 'typed')], []);
        const broken = names()[0]!;
        writeFileSync(join(home, 'unsaved-files', broken), '{');
        open();
        expect(names()).toEqual([`${broken}.unreadable-${now}`]);
        now += 30 * DAY - 1;
        open();
        expect(names()).toHaveLength(1);
        now += 1;
        open();
        expect(names()).toEqual([]);
    });
});

describe('whether the list a window has stands', () => {
    type Lists = Pick<GenieSnapshot, 'workspaces' | 'hibernatedWorkspaces'>;
    const lists = (...ids: string[]): Lists => ({ workspaces: ids.map((id) => ({ id })), hibernatedWorkspaces: [] }) as unknown as Lists;
    let said: [string, readonly string[] | null][], host: HTMLDivElement, root: Root, read: () => Promise<Lists>;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        said = []; keepFilesWith({ ...shelfRig().kept, workspaces: (machine, ids) => { said.push([machine, ids]); } });
        read = async () => lists('a');
        host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
    const Window = ({ at, stands }: { at: string; stands: boolean }) => { useListFrom(at, stands, () => read()); return null; };
    const show = (at: string, stands: boolean) => act(async () => { root.render(<Window at={at} stands={stands} />); });

    it('the connection goes: it has none; it comes back: it is read again', async () => {
        await show('relay:7', true);
        workspacesIn('relay:7', lists('a'));
        await show('relay:7', false);
        expect(said).toEqual([['relay:7', ['a']], ['relay:7', null]]);
        read = async () => lists('a', 'harbour');
        await show('relay:7', true);
        expect(said.at(-1)).toEqual(['relay:7', ['a', 'harbour']]);
    });

    it('it turns to another computer, or goes: it has none of the first any more', async () => {
        await show('relay:7', true);
        workspacesIn('relay:7', lists('a'));
        await show('', true);
        expect(said).toEqual([['relay:7', ['a']], ['relay:7', null]]);
        workspacesIn('', lists('b'));
        await act(async () => { root.render(null); });
        expect(said.at(-1)).toEqual(['', null]);
    });

    it('asked now, it is read now, also when it is the same list', async () => {
        await show('', true);
        workspacesIn('', lists('a'));
        expect(await listNow('')).toBe(true);
        expect(said).toEqual([['', ['a']], ['', ['a']]]);
    });

    it('it cannot be read now: it says so, and has no list', async () => {
        await show('', true);
        workspacesIn('', lists('a'));
        expect(await listNow('relay:7')).toBe(false);
        for (const bad of [async () => { throw new Error('the connection closed'); }, async () => ({ workspaces: null, hibernatedWorkspaces: null }) as unknown as Lists]) {
            workspacesIn('', lists('a'));
            read = bad;
            expect([await listNow(''), said.at(-1)]).toEqual([false, ['', null]]);
        }
        await show('', false);
        read = async () => lists('a');
        expect(await listNow('')).toBe(false);
    });

    it('the line stands still: it does not wait for ever, and an answer that comes late counts for nothing', async () => {
        await show('', true);
        vi.useFakeTimers();
        let answer: (l: Lists) => void = () => {};
        read = () => new Promise((r) => { answer = r; });
        const asked = listNow('');
        await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
        expect(await asked).toBe(false);
        const before = said.length;
        answer(lists('a'));
        await vi.advanceTimersByTimeAsync(1);
        expect(said).toHaveLength(before);
    });

    it('the connection goes while it is read: the answer counts for nothing', async () => {
        await show('relay:7', true);
        let answer: (l: Lists) => void = () => {};
        read = () => new Promise((r) => { answer = r; });
        const asked = listNow('relay:7');
        await show('relay:7', false);
        answer(lists());
        expect(await asked).toBe(false);
        expect(said.filter(([, ids]) => ids !== null)).toEqual([]);
    });
});

describe('the list a window reads', () => {
    const snapshot = (over: object): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, ...over });
    const listed = (ids: readonly string[] | null, asleep: readonly string[] = []) => snapshot({ workspaces: ids === null ? null : ids.map((id) => ({ id, path: id, name: id, agentsKnown: true, asleep: false })), hibernatedWorkspaces: asleep.map((id) => ({ id, path: id, name: id, asleep: true, place: 0 })) });
    let said: [string, readonly string[] | null][], host: HTMLDivElement, root: Root;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        said = []; keepFilesWith({ ...shelfRig().kept, workspaces: (machine, ids) => { said.push([machine, ids]); } });
        host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); });

    it('is said once, whole, with the ones that sleep, and again when it changes', () => {
        workspacesIn('', listed(['a', 'b'], ['c']));
        workspacesIn('', listed(['b', 'a'], ['c']));
        workspacesIn('', listed(['a'], ['c']));
        workspacesIn('relay:7', listed(['a'], ['c']));
        expect(said).toEqual([['', ['a', 'b', 'c']], ['', ['a', 'c']], ['relay:7', ['a', 'c']]]);
    });

    it('not read yet, nothing is said', () => {
        workspacesIn('', listed(null));
        workspacesIn('', EMPTY_SNAPSHOT);
        expect(said).toEqual([]);
    });

    it('each list goes with the machine it came from, also right after the window turned to another', async () => {
        const machine = (first: GenieSnapshot) => {
            let push: (s: GenieSnapshot) => void = () => {};
            return { bridge: { snapshot: () => Promise.resolve(first), subscribe: (l: (s: GenieSnapshot) => void) => { push = l; return () => {}; } } as Pick<GenieBridge, 'snapshot' | 'subscribe'>, push: (s: GenieSnapshot) => { push(s); } };
        };
        const heard: [string, number][] = [];
        function Window({ at, bridge }: { at: string; bridge: Pick<GenieBridge, 'snapshot' | 'subscribe'> }) {
            useSnapshot(bridge, undefined, (s) => { heard.push([at, s.workspaces?.length ?? -1]); });
            return null;
        }
        const one = machine(listed(['a'])), two = machine(listed(null));
        await act(async () => { root.render(<Window at="one" bridge={one.bridge} />); });
        await act(async () => { root.render(<Window at="two" bridge={two.bridge} />); });
        // Late, from the machine that is not shown any more.
        await act(async () => { one.push(listed(['a', 'b'])); });
        await act(async () => { two.push(listed(['x', 'y', 'z'])); });
        expect(heard).toEqual([['one', 1], ['two', -1], ['two', 3]]);
    });

    it('the window tells it of its own machine, and of another one only where it sees all of it', () => {
        const app = readFileSync(join(__dirname, '../src/renderer/App.tsx'), 'utf8');
        expect(app).toContain("useListFrom(shownAt, shownAt === '' ? localState === null || localState.phase === 'ready' : seesAll(remote.state), resolvedBridge?.snapshot);");
        expect(app).toMatch(/useSnapshot\(resolvedBridge, setListProblem, \(s\) => \{ if \(shownAt === '' \|\| seesAll\(remote[.]client\?[.]state\(\)\)\) workspacesIn\(shownAt, s\); \}\)/);
    });
});

describe('edits that were lost', () => {
    const edit = (path: string): LostEdit => ({ ...HERE, path, why: 'secret', panel: '1:p', at: 1, edit: null });
    const of = (...paths: string[]) => paths.map((path) => ({ ...HERE, path }));
    const store = (shelf?: UnsavedShelf) => new LostEdits(join(home, 'lost-edits.json'), () => now, shelf ? (f) => shelf.keptAt(f) : undefined);
    function closing(over: Partial<ClosePorts> = {}) {
        const kept = store();
        const question = new CloseQuestion({ windows: () => [1], handOver: async () => true, lost: () => [edit('.env'), edit('report.docx')], ask: () => new Promise(() => {}), save: async () => null, notSaved: () => {}, log: () => {}, goneWithout: (files) => { kept.goneWithout(files); }, ...over });
        return question;
    }
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('nobody answered: the next start names the files, until the person closes the line', async () => {
        const may = closing().mayClose(WHEN_AN_UPDATE_CLOSES);
        await vi.advanceTimersByTimeAsync(APPEARS_MS + WHEN_AN_UPDATE_CLOSES.answerMs!);
        expect(await may).toBe(true);
        expect(store().before()).toEqual({ paths: ['.env', 'report.docx'], at: now });
        // Not closed: again at each start.
        expect(store().before()?.paths).toHaveLength(2);
        store().dismiss();
        expect(store().before()).toBeNull();
        expect(existsSync(join(home, 'lost-edits.json'))).toBe(false);
    });

    it('one that could not be saved is among them, one that was is not', async () => {
        const question = closing({ ask: async () => 'save', save: async (e) => (e.path === '.env' ? 'the disk is full' : null) });
        expect(await question.mayClose(WHEN_AN_UPDATE_CLOSES)).toBe(true);
        expect(store().before()?.paths).toEqual(['.env']);
    });

    it('what the person gave up is not told as lost', async () => {
        expect(await closing({ ask: async () => 'close' }).mayClose(WHEN_AN_UPDATE_CLOSES)).toBe(true);
        expect(await closing({ ask: async () => 'close' }).mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(store().before()).toBeNull();
    });

    it('Genie did not close after all: nothing was lost', async () => {
        const question = closing(), may = question.mayClose(WHEN_AN_UPDATE_CLOSES);
        await vi.advanceTimersByTimeAsync(APPEARS_MS + WHEN_AN_UPDATE_CLOSES.answerMs!);
        await may;
        question.stays();
        expect(store().before()).toBeNull();
    });

    it('a large document that was too slow for the question, and was handed over after all when its page went: the next start has it, and does not say it is lost', () => {
        const rig = (disk: ReadonlyMap<string, UnsavedEdit>, kept = new Map(disk)) => ({ kept, shelf: new UnsavedShelf([...kept.values()], { write: (e) => { kept.set(e.id, e); return true; }, remove: (id) => { kept.delete(id); } }, { newId: () => `e${kept.size}`, now: () => now }) });
        const one = rig(new Map()), doc = { path: 'budget.xlsx', text: 'AAAA', read: { text: '', sha: 's1' }, editor: 'sheets' };
        // An earlier text of it is there already.
        one.shelf.put(HERE, '1:p', [doc], []);
        now += 60_000;
        store().goneWithout(of('budget.xlsx', 'notes.docx'));
        // CONTROL: ended right there, the last of it is lost.
        expect(store(rig(one.kept).shelf).before()?.paths).toEqual(['budget.xlsx', 'notes.docx']);
        now += 5;
        one.shelf.leave(HERE, '1:p', [{ ...doc, text: 'AAAB' }]);
        const two = rig(one.kept);
        expect(store(two.shelf).before()?.paths).toEqual(['notes.docx']);
        // It is saved later: still nothing of it was lost.
        two.shelf.take(HERE, '2:p', { documents: ['.xlsx'] }); two.shelf.put(HERE, '2:p', [], ['budget.xlsx']);
        expect(store(rig(two.kept).shelf).before()?.paths).toEqual(['notes.docx']);
    });

    it('a line nobody has read yet keeps its files when more are lost', () => {
        store().goneWithout(of('a.txt'));
        const next = store();
        next.goneWithout(of('b.txt', 'a.txt'));
        expect(store().before()?.paths).toEqual(['a.txt', 'b.txt']);
        next.goneWithout([]);
        expect(store().before()?.paths).toEqual(['a.txt']);
    });

    it('closed while more are lost: only the new ones are told next', () => {
        store().goneWithout(of('a.txt'));
        const next = store();
        next.dismiss();
        next.goneWithout(of('b.txt'));
        expect(store().before()?.paths).toEqual(['b.txt']);
    });

    it('a file that is no list says nothing', () => {
        for (const text of ['{', '[]', '{"files":[]}', '{"files":[1]}', '{"files":[{"path":"a","at":1}]}', '{"files":[{"machine":"","workspaceId":"w","path":"a"}]}']) { writeFileSync(join(home, 'lost-edits.json'), text); expect(store().before(), text).toBeNull(); }
    });

    it('it is a notice that waits for the person, with names and no text', async () => {
        const book = new MainErrorBook();
        book.editsLost({ paths: ['.env', 'report.docx'], at: 5 });
        const [item] = book.deckItems();
        expect(item).toMatchObject({ notice: 'action', at: 5, title: 'Your edits in .env, report.docx were not saved when Genie closed, and are lost.', answer: { options: [{ id: 'dismiss' }] } });
        expect(item?.detail).toBeUndefined();
        const cleared = vi.fn();
        expect(await dismissMainError(book, item!.id, async () => {}, cleared)).toBe(true);
        expect(cleared).toHaveBeenCalledTimes(1);
        expect(book.deckItems()).toEqual([]);
    });

    it('more than a few: the line counts them and the rest is under it', () => {
        const book = new MainErrorBook(), paths = Array.from({ length: 10 }, (_, i) => `f${i}.env`);
        book.editsLost({ paths, at: 5 });
        expect(book.deckItems()[0]?.title).toContain('f7.env and 2 more');
        expect(book.deckItems()[0]?.detail?.split('\n')).toEqual(paths);
    });

    it('another notice that is closed leaves it', async () => {
        const book = new MainErrorBook(), cleared = vi.fn();
        book.editsLost({ paths: ['.env'], at: 5 });
        const other = book.record('agent-host', new Error('lost')).error.id;
        await dismissMainError(book, other, async () => {}, cleared);
        expect(cleared).not.toHaveBeenCalled();
        expect(book.deckItems()).toHaveLength(1);
    });
});
