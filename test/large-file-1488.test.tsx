// @vitest-environment happy-dom
import { getLanguage, registerLanguage } from '@particle-academy/fancy-code';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACK_BELOW, COLOURS_MAX_CHARS, COLOURS_MAX_PIECES, COMPARE_MAX_CELLS, MARKS_MAX_CELLS, SLOW_ABOVE_CHARS, SLOW_WRAPPED_ABOVE_CHARS } from '../src/core/large-file.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanel, type FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { FilesInFront } from '../src/renderer/files-in-front.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A LARGE FILE STAYS USABLE (Tynn #1488). With the marks of changed lines a 3 MB text ran the window out of memory, and colours made
 * every key slow long before that. Above a size the editor leaves them out and says so in one line; what is typed, the cursor and
 * the selection are never touched by it.
 */
registerAppIcons();
/** Every text the package's own TypeScript colouring was asked for. Genie's is built on it, so this is put there first. */
const coloured: number[] = [];
const own = getLanguage('typescript')!;
registerLanguage({ ...own, tokenize: (source: string) => { coloured.push(source.length); return own.tokenize(source); } });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const roots: Root[] = [];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; coloured.length = 0; window.localStorage.clear(); });
afterEach(() => { for (const r of roots.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; });

const NL = '\n';
/** Code of exactly this many characters, in long lines: many characters, few lines. */
const code = (chars: number): string => `const a = 1;${'x'.repeat(987)}${NL}`.repeat(Math.ceil(chars / 1000)).slice(0, chars);
/** Code of exactly this many coloured pieces in as few characters as that takes: a name and a sign, each its own. */
const dense = (pieces: number): string => 'a;'.repeat(Math.ceil(pieces / 2)).slice(0, pieces);
const lines = (n: number, word = 'a'): string => Array.from({ length: n }, () => word).join(NL);
/** The smallest number of lines that, times itself, is over a limit. */
const sideOver = (cells: number): number => Math.floor(Math.sqrt(cells)) + 1;

type Over = Partial<FilesPanelProps> & { text: string; path?: string; watching?: boolean };
async function panel(first: Over) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const said: string[] = [];
    let set: (o: Over) => void = () => {};
    function Page() {
        const [o, setO] = useState(first);
        set = (next) => setO(next);
        const { text, path = 'a.ts', edit, watching: _watching, ...rest } = o;
        const doing: FilesPanelProps['edit'] = 'edit' in o && edit === undefined ? undefined : {
            dirty: false, conflict: null, onSave: () => {}, onKeepMine: () => {}, onTakeTheirs: () => {}, onCompare: () => {}, ...edit,
            onChange: (t: string) => { said.push(t); setO((was) => ({ ...was, text: t })); },
        };
        return <FilesPanel workspace={{ id: 'tynn', path: '/w/tynn' }} tree={[]} state={null} tabs={[path]} pinned={false} onSelect={() => {}} onCloseTab={() => {}} onClose={() => {}} open={{ ok: true, path, text, sha: 'a' }} {...rest} edit={doing} />;
    }
    /** Past "Opening…", which a large file shows first. */
    const opened = () => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(host.querySelector('[data-file-opening]')).toBeNull(); }, { timeout: 4_000, interval: 5 });
    await act(async () => { root.render(<Page />); });
    if (!first.watching) await opened();
    const at = (sel: string) => host.querySelector<HTMLElement>(sel);
    const area = () => at('[data-file-column] textarea') as HTMLTextAreaElement;
    return {
        at, area, said, opened,
        show: async (next: Over) => { await act(async () => { set(next); }); if (!next.watching) await opened(); },
        type: async (whole: string, from: number, to = from) => { await act(async () => { const t = area(); t.value = whole; t.setSelectionRange(from, to); t.dispatchEvent(new Event('input', { bubbles: true })); }); },
        /** The coloured pieces; the package also keeps empty spans there, which hold the room of what is not drawn. */
        colours: () => host.querySelectorAll('[data-fancy-code-panel] code span[style*="color"]').length > 0,
        marks: () => host.querySelectorAll('[data-diff]').length,
        line: () => at('[data-file-large]')?.textContent ?? null,
    };
}

describe('what is left out above a size, and the line that says so', () => {
    it('CODE ABOVE THE LIMIT HAS NO COLOURS, and the line says it', async () => {
        const p = await panel({ text: code(COLOURS_MAX_CHARS + 1) });
        expect(p.colours()).toBe(false);
        expect(p.line()).toBe('Shown without colours.');
        expect(p.area().value.length).toBe(COLOURS_MAX_CHARS + 1);
    });

    it('IT IS THE COLOURED PIECES THAT COST: dense code has no colours long before that size (CONTROL: at that limit it has them)', async () => {
        const over = await panel({ text: dense(COLOURS_MAX_PIECES + 1) });
        expect(over.area().value.length).toBeLessThan(COLOURS_MAX_CHARS / 2);
        expect([over.colours(), over.line()]).toEqual([false, 'Shown without colours.']);
        const at = await panel({ text: dense(COLOURS_MAX_PIECES) });
        expect([at.colours(), at.line()]).toEqual([true, null]);
    });

    it('THE COUNT ITSELF IS CHEAP: nothing is counted above the size, and below it a text is read once', async () => {
        await panel({ text: code(COLOURS_MAX_CHARS * 3) });
        expect(coloured).toEqual([]);
        const p = await panel({ text: code(5_000) });
        await p.type(code(5_001), 0);
        expect(coloured).toEqual([5_000, 5_001]);
    });

    it('CONTROL: at the limit it has its colours, and no line', async () => {
        const p = await panel({ text: code(COLOURS_MAX_CHARS) });
        expect([p.colours(), p.line()]).toEqual([true, null]);
    });

    it('THE MARKS GO BY OLD LINES TIMES NEW LINES, not by one side alone', async () => {
        const side = sideOver(MARKS_MAX_CELLS);
        const p = await panel({ path: 'a.txt', baseline: lines(side), text: `b${NL}${lines(side)}` });
        expect(p.marks()).toBe(0);
        expect(p.line()).toBe('Shown without change marks.');
        // As many lines in the new text, few in the old: the comparison is small, and the marks stay.
        const few = await panel({ path: 'a.txt', baseline: 'a', text: `b${NL}${lines(side)}` });
        expect(few.marks()).toBeGreaterThan(0);
        expect(few.line()).toBeNull();
    });

    it('A SMALL FILE OF MANY LINES HAS NO MARKS, and is compared all the same (CONTROL: at 1,500 lines each it has them)', async () => {
        const old = lines(2_000), text = `b${NL}${old}`;
        expect(text.length).toBeLessThan(50_000);
        expect(sideOver(MARKS_MAX_CELLS) * 1.9).toBeLessThan(sideOver(COMPARE_MAX_CELLS));
        const p = await panel({ path: 'a.txt', baseline: old, text, blindDiff: { path: 'a.txt', before: old } });
        expect([p.marks(), p.line()]).toEqual([0, 'Shown without change marks.']);
        expect(p.at('[data-blind-diff]')).not.toBeNull();
        expect(p.at('[data-blind-diff]')?.textContent).not.toContain('too large');
        const at = await panel({ path: 'a.txt', baseline: lines(1_490), text: `b${NL}${lines(1_490)}` });
        expect([at.marks() > 0, at.line()]).toEqual([true, null]);
    });

    it('both missing: one line names both', async () => {
        const long = `${'x'.repeat(Math.ceil(COLOURS_MAX_CHARS / 1000))}`, text = lines(sideOver(MARKS_MAX_CELLS), long);
        const p = await panel({ baseline: text, text });
        expect(p.line()).toBe('Shown without colours and change marks.');
    });

    it('PLAIN TEXT SO LARGE THAT TYPING IS SLOW says so before anything is typed; a file that is only looked at does not', async () => {
        const text = 'x'.repeat(SLOW_ABOVE_CHARS + 1);
        const p = await panel({ path: 'a.txt', text });
        expect(p.said).toEqual([]);
        expect(p.line()).toBe('Typing is slow in a file this large.');
        const looking = await panel({ path: 'a.txt', text, edit: undefined });
        expect(looking.line()).toBeNull();
    });

    it('IT SAYS SO FROM THE SIZE AT WHICH IT IS SLOW (Tynn #1528): a key takes 0.25 s at 2 MB, and 0.35 s at 3 MB', async () => {
        const slow = await panel({ path: 'a.txt', text: 'x'.repeat(3_000_000) });
        expect(slow.line()).toBe('Typing is slow in a file this large.');
        const quick = await panel({ path: 'a.txt', text: 'x'.repeat(2_000_000) });
        expect(quick.line()).toBeNull();
    });
});

describe('word wrap (Tynn #1528)', () => {
    const wrap = { wordWrap: true } as FilesPanelProps['prefs'], plain = { wordWrap: false } as FilesPanelProps['prefs'];
    const SLOW = 'Typing is slow in a file this large.';

    it('TYPING IS SLOW FROM A SMALLER SIZE WITH IT, and the line says so before anything is typed', async () => {
        const text = 'x'.repeat(SLOW_WRAPPED_ABOVE_CHARS + 1);
        const p = await panel({ path: 'a.txt', text, prefs: wrap });
        expect([p.said, p.line()]).toEqual([[], SLOW]);
        expect((await panel({ path: 'a.txt', text, prefs: plain })).line()).toBeNull();
        expect((await panel({ path: 'a.txt', text: text.slice(1), prefs: wrap })).line()).toBeNull();
    });

    it('SWITCHED OFF THE LINE GOES, switched on it comes, and the text is the same', async () => {
        for (const chars of [SLOW_WRAPPED_ABOVE_CHARS + 1, SLOW_ABOVE_CHARS * BACK_BELOW + 1_000]) {
            const text = 'x'.repeat(chars), p = await panel({ path: 'a.txt', text, prefs: plain });
            expect(p.line()).toBeNull();
            await p.show({ path: 'a.txt', text, prefs: wrap });
            expect(p.line()).toBe(SLOW);
            await p.show({ path: 'a.txt', text, prefs: plain });
            expect([p.line(), p.area().value === text]).toEqual([null, true]);
        }
    });

    it('does not come and go at the limit while somebody types', async () => {
        const p = await panel({ path: 'a.txt', text: 'x'.repeat(SLOW_WRAPPED_ABOVE_CHARS + 1), prefs: wrap });
        await p.type('x'.repeat(SLOW_WRAPPED_ABOVE_CHARS), 0);
        expect(p.line()).toBe(SLOW);
        await p.type('x'.repeat(SLOW_WRAPPED_ABOVE_CHARS * BACK_BELOW - 1), 0);
        expect(p.line()).toBeNull();
    });
});

describe('a file that grows over a limit while somebody types', () => {
    it('LOSES NOTHING: the same field, the cursor, the selection and every letter', async () => {
        const start = code(COLOURS_MAX_CHARS), p = await panel({ text: start, baseline: start });
        const field = p.area();
        expect(p.colours()).toBe(true);
        const over = `ab${start}`;
        await p.type(over.slice(1), 1);
        await p.type(over, 2, 7);
        expect(p.colours()).toBe(false);
        expect(p.area()).toBe(field);
        expect([field.selectionStart, field.selectionEnd]).toEqual([2, 7]);
        expect(field.value === over).toBe(true);
        expect(p.said.map((t) => t.length)).toEqual([start.length + 1, start.length + 2]);
        // The change of the first letter is still marked: only what is over its limit goes.
        expect(p.marks()).toBeGreaterThan(0);
    });

    it('DOES NOT FLIP TO AND FRO AT THE LIMIT: the colours come back only when it is clearly smaller', async () => {
        const p = await panel({ text: code(COLOURS_MAX_CHARS) });
        await p.type(code(COLOURS_MAX_CHARS + 1), 0);
        await p.type(code(COLOURS_MAX_CHARS), 0);
        expect([p.colours(), p.line()]).toEqual([false, 'Shown without colours.']);
        await p.type(code(COLOURS_MAX_CHARS * BACK_BELOW - 1), 0);
        expect([p.colours(), p.line()]).toEqual([true, null]);
    });

    it('THE PIECES DO NOT FLIP EITHER: the colours come back below that part of BOTH limits', async () => {
        const p = await panel({ text: dense(COLOURS_MAX_PIECES) });
        await p.type(dense(COLOURS_MAX_PIECES + 1), 0);
        await p.type(dense(COLOURS_MAX_PIECES * BACK_BELOW + 1), 0);
        expect([p.colours(), p.line()]).toEqual([false, 'Shown without colours.']);
        await p.type(code(COLOURS_MAX_CHARS * BACK_BELOW + 1), 0);
        expect(p.colours()).toBe(false);
        await p.type(dense(COLOURS_MAX_PIECES * BACK_BELOW), 0);
        expect([p.colours(), p.line()]).toEqual([true, null]);
    });

    it('the marks do not flip either', async () => {
        const side = sideOver(MARKS_MAX_CELLS), old = lines(side - 1), p = await panel({ path: 'a.txt', baseline: old, text: old });
        await p.type(`b${NL}${lines(side)}`, 0);
        expect(p.marks()).toBe(0);
        await p.type(`b${NL}${lines(side - 3)}`, 0);
        expect([p.marks(), p.line()]).toEqual([0, 'Shown without change marks.']);
        await p.type(`b${NL}${lines(Math.floor(side * BACK_BELOW) - 3)}`, 0);
        expect(p.marks()).toBeGreaterThan(0);
        expect(p.line()).toBeNull();
    });

    it('A LARGE TEXT PASTED INTO A SMALL FILE is never coloured, not even once', async () => {
        const p = await panel({ text: 'const a = 1;' });
        expect(coloured).toContain(12);
        await p.type(code(COLOURS_MAX_CHARS * 3), 0);
        expect(Math.max(...coloured)).toBeLessThanOrEqual(COLOURS_MAX_CHARS);
        expect(p.area().value.length).toBe(COLOURS_MAX_CHARS * 3);
    });

    it('another file in the same panel starts afresh, with the colours of its own kind', async () => {
        const p = await panel({ text: code(COLOURS_MAX_CHARS + 1) });
        await p.show({ path: 'b.ts', text: code(COLOURS_MAX_CHARS) });
        expect([p.colours(), p.line()]).toEqual([true, null]);
        await p.show({ path: 'c.txt', text: 'const a = 1;' });
        expect([p.colours(), p.line()]).toEqual([false, null]);
    });
});

describe('opening a large file', () => {
    const large = code(COLOURS_MAX_CHARS * 2);

    it('SAYS THAT IT IS OPENING BEFORE THE EDITOR GETS THE TEXT, for a file just read and for a tab that is chosen again', async () => {
        const p = await panel({ text: large, watching: true });
        expect(p.at('[data-file-opening="a.ts"]')?.textContent).toBe('Opening a.ts…');
        expect([p.area(), p.at('[data-fancy-code-editor]')]).toEqual([null, null]);
        await p.opened();
        expect(p.area().value === large).toBe(true);
        await p.show({ path: 'b.ts', text: 'small' });
        await p.show({ text: large, watching: true });
        expect(p.at('[data-file-opening="a.ts"]')).not.toBeNull();
        expect(p.area()).toBeNull();
        await p.opened();
        expect(p.area().value === large).toBe(true);
    });

    it('CONTROL: a small file is there at once, and one that grows large while it is open never goes away', async () => {
        const p = await panel({ text: 'small', watching: true });
        const field = p.area();
        expect(field.value).toBe('small');
        await p.type(large, 0);
        expect(p.at('[data-file-opening]')).toBeNull();
        expect(p.area()).toBe(field);
    });

    it('a file that is still being read is opening too, and nothing says that no file is open', async () => {
        const p = await panel({ text: '', open: null, active: 'dir/a.ts', path: 'dir/a.ts', watching: true });
        expect(p.at('[data-file-opening="dir/a.ts"]')?.textContent).toBe('Opening a.ts…');
        expect(p.at('[data-files-panel]')?.textContent).not.toContain('No file open');
    });
});

describe('a large file that changed on disk while it has unsaved text', () => {
    const side = 3_000, mine = `mine${NL}${lines(side)}`, theirs = `theirs${NL}${lines(side)}`;
    const conflict = { path: 'a.txt', onDisk: theirs, sha: 'b', baseline: lines(side) };

    it('IS NOT COMPARED: the banner and the bar say there is a conflict, and Compare says why it shows nothing', async () => {
        const p = await panel({ path: 'a.txt', text: mine, edit: { dirty: true, conflict, comparing: true } as unknown as FilesPanelProps['edit'] });
        expect(p.at('[data-conflict]')?.textContent).toContain('a.txt changed on disk while you were editing it.');
        expect(p.at('[data-file-status]')?.textContent).toMatch(/· conflict$/);
        expect(p.at('[data-conflict-compare]')?.textContent).toBe('This file is too large to compare here.');
        expect(p.at('[data-action="keep-mine"]')).not.toBeNull();
        expect(p.area().value === mine).toBe(true);
    });

    it('Show diff against the last commit says the same', async () => {
        const p = await panel({ path: 'a.txt', text: mine, blindDiff: { path: 'a.txt', before: theirs } });
        expect(p.at('[data-blind-diff]')?.textContent).toContain('This file is too large to compare here.');
    });
});

describe('unsaved text', () => {
    it('TYPED OVER THE LIMIT stays whole through another tab and back, and is what is saved', async () => {
        let saved = '';
        const start = code(COLOURS_MAX_CHARS), write = vi.fn(async (_ws: string, path: string, text: string) => { saved = text; return { ok: true as const, path, sha: 'b' }; });
        const files = { ...NO_FILES, open: async (_ws: string, path: string) => ({ ok: true as const, path, text: path === 'big.ts' ? start : 'small', sha: 'a' }), write } as unknown as GenieBridge['files'];
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host), front = new FilesInFront(null);
        roots.push(root);
        const go = async (routeFile: string) => { await act(async () => { root.render(<FilesPanelContainer workspace={{ id: 'tynn', path: '/w/tynn' }} files={files} pinned={false} onClose={() => {}} front={front} routeFile={routeFile} />); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
        const area = () => host.querySelector<HTMLTextAreaElement>('[data-file-column] textarea')!;
        const opened = () => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(area()).not.toBeNull(); }, { timeout: 4_000, interval: 5 });
        await go('big.ts');
        await opened();
        const typed = `typed ${start}`;
        await act(async () => { const t = area(); t.value = typed; t.dispatchEvent(new Event('input', { bubbles: true })); });
        await go('small.txt');
        expect(area().value).toBe('small');
        await go('big.ts');
        await opened();
        expect(area().value === typed).toBe(true);
        expect(host.querySelector('[data-file-large]')?.textContent).toBe('Shown without colours.');
        await act(async () => { host.querySelector<HTMLElement>('[data-action="save-file"]')!.click(); await new Promise((r) => setTimeout(r, 0)); });
        expect(write).toHaveBeenCalledTimes(1);
        expect(saved === typed).toBe(true);
    });
});
