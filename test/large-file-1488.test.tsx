// @vitest-environment happy-dom
import { getLanguage, registerLanguage } from '@particle-academy/fancy-code';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACK_BELOW, COLOURS_MAX_CHARS, COMPARE_MAX_CELLS, MARKS_MAX_CELLS, SLOW_ABOVE_CHARS } from '../src/core/large-file.js';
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
const lines = (n: number, word = 'a'): string => Array.from({ length: n }, () => word).join(NL);
/** The smallest number of lines that, times itself, is over a limit. */
const sideOver = (cells: number): number => Math.floor(Math.sqrt(cells)) + 1;

type Over = Partial<FilesPanelProps> & { text: string; path?: string };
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
        const { text, path = 'a.ts', edit, ...rest } = o;
        const doing: FilesPanelProps['edit'] = 'edit' in o && edit === undefined ? undefined : {
            dirty: false, conflict: null, onSave: () => {}, onKeepMine: () => {}, onTakeTheirs: () => {}, onCompare: () => {}, ...edit,
            onChange: (t: string) => { said.push(t); setO((was) => ({ ...was, text: t })); },
        };
        return <FilesPanel workspace={{ id: 'tynn', path: '/w/tynn' }} tree={[]} state={null} tabs={[path]} pinned={false} onSelect={() => {}} onCloseTab={() => {}} onClose={() => {}} open={{ ok: true, path, text, sha: 'a' }} {...rest} edit={doing} />;
    }
    await act(async () => { root.render(<Page />); });
    const at = (sel: string) => host.querySelector<HTMLElement>(sel);
    const area = () => at('[data-file-column] textarea') as HTMLTextAreaElement;
    return {
        at, area, said,
        show: async (next: Over) => { await act(async () => { set(next); }); },
        type: async (whole: string, from: number, to = from) => { await act(async () => { const t = area(); t.value = whole; t.setSelectionRange(from, to); t.dispatchEvent(new Event('input', { bubbles: true })); }); },
        colours: () => host.querySelectorAll('[data-fancy-code-panel] code span').length > 0,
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

describe('a large file that changed on disk while it has unsaved text', () => {
    const side = sideOver(COMPARE_MAX_CELLS), mine = `mine${NL}${lines(side)}`, theirs = `theirs${NL}${lines(side)}`;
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
        const start = code(COLOURS_MAX_CHARS), write = vi.fn(async (_ws: string, path: string) => ({ ok: true as const, path, sha: 'b' }));
        const files = { ...NO_FILES, open: async (_ws: string, path: string) => ({ ok: true as const, path, text: path === 'big.ts' ? start : 'small', sha: 'a' }), write } as unknown as GenieBridge['files'];
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host), front = new FilesInFront(null);
        roots.push(root);
        const go = async (routeFile: string) => { await act(async () => { root.render(<FilesPanelContainer workspace={{ id: 'tynn', path: '/w/tynn' }} files={files} pinned={false} onClose={() => {}} front={front} routeFile={routeFile} />); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
        const area = () => host.querySelector<HTMLTextAreaElement>('[data-file-column] textarea')!;
        await go('big.ts');
        const typed = `typed ${start}`;
        await act(async () => { const t = area(); t.value = typed; t.dispatchEvent(new Event('input', { bubbles: true })); });
        await go('small.txt');
        expect(area().value).toBe('small');
        await go('big.ts');
        expect(area().value === typed).toBe(true);
        expect(host.querySelector('[data-file-large]')?.textContent).toBe('Shown without colours.');
        await act(async () => { host.querySelector<HTMLElement>('[data-action="save-file"]')!.click(); await new Promise((r) => setTimeout(r, 0)); });
        expect(write).toHaveBeenCalledTimes(1);
        expect((write.mock.calls[0] as unknown[]).some((a) => a === typed || JSON.stringify(a)?.includes('typed const a'))).toBe(true);
    });
});
