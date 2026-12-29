// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PANEL_PREFS } from '../src/core/files-panel-prefs.js';
import { FilesPanel, type FilesPanelProps } from '../src/renderer/components/FilesPanel.js';

/** SAVE STAYS IN VIEW ON THE FILES PAGE (Tynn #1497). What stands where on the screen is measured in the real window; here is what holds it there. */
let width = 0, sized: ((entries: unknown[]) => void)[] = [], scrolled: string[] = [];
const roots: Root[] = [];
const was = { rect: Element.prototype.getBoundingClientRect, into: Element.prototype.scrollIntoView };
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    width = 0; sized = []; scrolled = [];
    vi.stubGlobal('ResizeObserver', class { constructor(read: (entries: unknown[]) => void) { sized.push(read); } observe() {} unobserve() {} disconnect() {} });
    Element.prototype.getBoundingClientRect = function (this: Element) { return this.hasAttribute('data-files-panel') ? new DOMRect(0, 0, width, 700) : was.rect.call(this); };
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.getAttribute('data-file-tab') ?? '?'); };
});
afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    Element.prototype.getBoundingClientRect = was.rect;
    Element.prototype.scrollIntoView = was.into;
});

const TEN = Array.from({ length: 10 }, (_, i) => `src/a-file-with-a-long-name-${i}.ts`);
const CHANGED = { files: [{ path: TEN[0]!, count: 1, inFlight: false, agents: [{ id: 'a', name: 'atlas' }] }], activity: [], unreported: [], changed: [{ who: 'atlas', files: [TEN[0]!] }] } as unknown as FilesPanelProps['state'];
async function panel(over: Partial<FilesPanelProps> = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const picked: string[] = [];
    let props: FilesPanelProps = {
        workspace: { id: 'tynn', path: '/w/tynn' }, tree: [{ id: 'other.ts', label: 'other.ts', type: 'file', ext: 'ts' }], state: null, tabs: TEN, pinned: false, onSelect: (path) => { picked.push(path); }, onCloseTab: () => {}, onClose: () => {},
        open: { ok: true, path: TEN[9]!, text: 'const a = 1;', sha: 'a' }, edit: { dirty: true, conflict: null, onChange: () => {}, onSave: () => {}, onKeepMine: () => {}, onTakeTheirs: () => {} }, ...over,
    } as FilesPanelProps;
    const draw = (next: Partial<FilesPanelProps> = {}) => { props = { ...props, ...next }; return act(async () => { root.render(<FilesPanel {...props} />); await new Promise((r) => setTimeout(r, 0)); }); };
    await draw();
    const at = (sel: string) => host.querySelector<HTMLElement>(sel);
    return {
        host, at, draw, picked,
        press: (sel: string) => act(async () => { const el = at(sel); if (!el) throw new Error(`${sel} is not there`); el.click(); }),
        becomes: (px: number) => act(async () => { width = px; for (const read of [...sized]) read([]); }),
    };
}

describe('the tabs of the open files', () => {
    it('SAVE IS BESIDE THE TABS, NOT AMONG THEM: the tabs scroll by themselves, and Save keeps its size', async () => {
        const p = await panel();
        const strip = p.at('[data-file-tabs]')!, scrolls = p.at('[data-file-tabs-scroll]');
        expect(scrolls?.querySelectorAll('[data-file-tab]').length).toBe(10);
        expect(scrolls!.className).toMatch(/\bmin-w-0\b.*\boverflow-x-auto\b/);
        const save = p.at('[data-action="save-file"]')!;
        expect([strip.contains(save), scrolls!.contains(save)]).toEqual([true, false]);
        expect(save.className).toMatch(/\bshrink-0\b/);
        for (const tab of scrolls!.querySelectorAll('[data-file-tab]')) expect(tab.className).toMatch(/\bshrink-0\b/);
    });

    it('so is the Save of a plugin’s file', async () => {
        const p = await panel({ open: null, active: TEN[3]!, edit: undefined, pluginTabs: [{ path: TEN[3]!, pluginName: 'Sheets', node: <p>sheet</p>, dirty: true, onSave: () => {} }] });
        const save = p.at('[data-action="save-file"]')!;
        expect(p.at('[data-file-tabs-scroll]')?.contains(save)).toBe(false);
        expect(save.className).toMatch(/\bshrink-0\b/);
    });

    it('THE FILE IN FRONT HAS ITS TAB IN VIEW: when it is opened, and when another comes to the front', async () => {
        const p = await panel();
        expect(scrolled.filter((t) => t !== '?')).toEqual([TEN[9]]);
        await p.draw({ open: { ok: true, path: TEN[0]!, text: 'const b = 1;', sha: 'b' } });
        expect(scrolled.filter((t) => t !== '?')).toEqual([TEN[9], TEN[0]]);
        await p.draw({ open: { ok: true, path: TEN[0]!, text: 'const b = 12;', sha: 'b' } });
        expect(scrolled.filter((t) => t !== '?')).toHaveLength(2);
    });

    it('and it is still in view once something is typed, when Save takes some of the tabs’ room', async () => {
        const doing = { conflict: null, onChange: () => {}, onSave: () => {}, onKeepMine: () => {}, onTakeTheirs: () => {} };
        const p = await panel({ edit: { ...doing, dirty: false } });
        expect([p.at('[data-action="save-file"]'), scrolled.filter((t) => t !== '?').length]).toEqual([null, 1]);
        await p.draw({ edit: { ...doing, dirty: true } });
        expect(p.at('[data-action="save-file"]')).not.toBeNull();
        expect(scrolled.filter((t) => t !== '?')).toEqual([TEN[9], TEN[9]]);
    });

    it('ITS TAB IS WHOLLY IN VIEW WHERE IT FITS: clear of the soft edges with room for that, and never pushed out by them', async () => {
        const p = await panel(), list = p.at('[data-file-tabs-scroll]')!, beside = () => list.style.getPropertyValue('scroll-padding-inline');
        const brought = async (place: number, tab: number, to: string) => {
            Object.defineProperty(list, 'clientWidth', { configurable: true, value: place });
            for (const t of p.host.querySelectorAll('[data-file-tab]')) t.getBoundingClientRect = () => new DOMRect(0, 0, tab, 30);
            await p.draw({ open: { ok: true, path: to, text: 'const b = 1;', sha: 'b' } });
            return beside();
        };
        expect(await brought(600, 355, TEN[0]!)).toBe('32px');
        // 386 px of place and a tab of 355: 32 on each side would push its end out.
        expect(await brought(386, 355, TEN[1]!)).toBe('15px');
        expect(await brought(300, 355, TEN[2]!)).toBe('0px');
    });

    it('no scroll bar lies in the row: the app’s own rule for thin ones does not win here', async () => {
        const p = await panel();
        expect(p.at('[data-file-tabs-scroll]')!.className).toContain('[scrollbar-width:none]!');
    });

    it('a wheel over them moves them sideways', async () => {
        const p = await panel(), scrolls = p.at('[data-file-tabs-scroll]')!;
        await act(async () => { scrolls.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true })); });
        expect(scrolls.scrollLeft).toBe(40);
    });
});

describe('more tabs than fit', () => {
    /** The tabs are this wide, their place is this wide, and this much is scrolled past; then the page is told. */
    const moved = (p: Awaited<ReturnType<typeof panel>>, all: number, place: number, past: number) => act(async () => {
        const list = p.at('[data-file-tabs-scroll]')!;
        for (const [name, value] of Object.entries({ scrollWidth: all, clientWidth: place, scrollLeft: past })) Object.defineProperty(list, name, { configurable: true, writable: true, value });
        list.dispatchEvent(new Event('scroll'));
    });
    const edges = (p: Awaited<ReturnType<typeof panel>>) => [...p.host.querySelectorAll<HTMLElement>('[data-more-tabs]')].map((e) => e.dataset.moreTabs);

    it('A SOFT EDGE STANDS ON THE SIDE WHERE THEY GO ON, and goes when there is nothing more there', async () => {
        const p = await panel();
        await moved(p, 300, 300, 0);
        expect(edges(p)).toEqual([]);
        await moved(p, 900, 300, 0);
        expect(edges(p)).toEqual(['right']);
        await moved(p, 900, 300, 200);
        expect(edges(p)).toEqual(['left', 'right']);
        await moved(p, 900, 300, 600);
        expect(edges(p)).toEqual(['left']);
        await moved(p, 300, 300, 0);
        expect(edges(p)).toEqual([]);
    });

    it('it follows when a file is closed, with nothing scrolled', async () => {
        const p = await panel();
        await moved(p, 900, 300, 0);
        expect(edges(p)).toEqual(['right']);
        Object.defineProperty(p.at('[data-file-tabs-scroll]')!, 'scrollWidth', { configurable: true, value: 300 });
        await p.draw({ tabs: [TEN[9]!] });
        expect(edges(p)).toEqual([]);
    });

    it('it takes no click, is not read out, and does not lie over Save', async () => {
        const p = await panel();
        await moved(p, 900, 300, 200);
        const each = [...p.host.querySelectorAll<HTMLElement>('[data-more-tabs]')];
        expect(each).toHaveLength(2);
        for (const e of each) {
            expect([e.className.includes('pointer-events-none'), e.getAttribute('aria-hidden')]).toEqual([true, 'true']);
            expect([e.parentElement!.classList.contains('relative'), e.parentElement!.contains(p.at('[data-action="save-file"]'))]).toEqual([true, false]);
        }
    });
});

describe('the file tree where the page is narrow', () => {
    it('IT FOLDS AWAY WHILE A FILE IS OPEN and comes back with room, and what is kept of the page is not changed', async () => {
        const kept = vi.fn(), p = await panel({ prefs: DEFAULT_PANEL_PREFS, onPrefs: kept });
        await p.becomes(712);
        expect(p.at('[data-files-tree]')).not.toBeNull();
        await p.becomes(392);
        expect(p.at('[data-files-tree]')).toBeNull();
        expect(p.at('[data-action="toggle-tree"]')!.getAttribute('aria-pressed')).toBe('false');
        await p.press('[data-action="toggle-tree"]');
        expect(p.at('[data-files-tree]')!.getAttribute('data-over')).toBe('true');
        expect(p.at('[data-action="toggle-tree"]')!.getAttribute('aria-pressed')).toBe('true');
        await p.press('[data-action="toggle-tree"]');
        expect(p.at('[data-files-tree]')).toBeNull();
        await p.becomes(712);
        expect(p.at('[data-files-tree]')!.hasAttribute('data-over')).toBe(false);
        expect(kept).not.toHaveBeenCalled();
        // Shown while there was room, or asked for before: it does not lie over the file once it is narrow again.
        await p.press('[data-action="toggle-tree"]');
        expect(kept).toHaveBeenCalledWith({ treeHidden: true });
        await p.becomes(392);
        await p.press('[data-action="toggle-tree"]');
        await p.becomes(712);
        await p.becomes(392);
        expect(p.at('[data-files-tree]')).toBeNull();
    });

    it('the editor stays the same one, with what is typed in it, while the tree folds and comes', async () => {
        const p = await panel();
        await p.becomes(712);
        const field = p.at('[data-file-column] textarea');
        expect(field).not.toBeNull();
        await p.becomes(392);
        expect(p.at('[data-file-column] textarea')).toBe(field);
        await p.press('[data-action="toggle-tree"]');
        expect(p.at('[data-file-column] textarea')).toBe(field);
    });

    it('a file picked in it opens, and it folds again', async () => {
        const p = await panel({ filter: 'changed', state: CHANGED });
        await p.becomes(392);
        await p.press('[data-action="toggle-tree"]');
        await p.press(`[data-changed-file="${TEN[0]}"]`);
        expect(p.picked).toEqual([TEN[0]]);
        expect(p.at('[data-files-tree]')).toBeNull();
    });

    const esc = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

    it('ESC FOLDS IT, and the focus is on its button again', async () => {
        const p = await panel();
        await p.becomes(392);
        await p.press('[data-action="toggle-tree"]');
        const seen: boolean[] = [], other = (e: KeyboardEvent) => { seen.push(e.defaultPrevented); };
        window.addEventListener('keydown', other);
        await esc();
        expect(p.at('[data-files-tree]')).toBeNull();
        expect(document.activeElement).toBe(p.at('[data-action="toggle-tree"]'));
        // Taken: nothing else of the window closes by the same press. The next one is not the tree's.
        await esc();
        window.removeEventListener('keydown', other);
        expect(seen).toEqual([true, false]);
    });

    it('ESC CLOSES ONE THING: a menu over the tree first, then the tree', async () => {
        const p = await panel({ fileActions: { onAction: () => {}, external: false, reveal: false, edit: true } as unknown as FilesPanelProps['fileActions'] });
        await p.becomes(392);
        await p.press('[data-action="toggle-tree"]');
        const menu = () => document.querySelector('[data-react-fancy-context-menu]');
        await act(async () => { p.at('[data-files-tree] [data-file-menu="tree"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
        expect(menu()).not.toBeNull();
        await esc();
        await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(menu()).toBeNull(); });
        expect(p.at('[data-files-tree]')).not.toBeNull();
        await esc();
        expect(p.at('[data-files-tree]')).toBeNull();
    });

    it('nor with the preview that fills the window: that first, then the tree', async () => {
        const p = await panel();
        await p.becomes(392);
        await p.press('[data-action="preview-full"]');
        await p.press('[data-action="toggle-tree"]');
        const full = () => p.at('[data-preview-full]')?.dataset.previewFull;
        expect([full(), p.at('[data-files-tree]') !== null]).toEqual(['on', true]);
        await esc();
        expect([full(), p.at('[data-files-tree]') !== null]).toEqual(['off', true]);
        await esc();
        expect(p.at('[data-files-tree]')).toBeNull();
    });

    it('A CLICK IN THE FILE BESIDE IT folds it, and does what it was for', async () => {
        const saved = vi.fn(), p = await panel({ edit: { dirty: true, conflict: null, onChange: () => {}, onSave: saved, onKeepMine: () => {}, onTakeTheirs: () => {} } });
        await p.becomes(392);
        await p.press('[data-action="toggle-tree"]');
        expect(p.at('[data-files-tree]')).not.toBeNull();
        await p.press('[data-file-column] textarea');
        expect(p.at('[data-files-tree]')).toBeNull();
        await p.press('[data-action="toggle-tree"]');
        await p.press('[data-action="save-file"]');
        expect([p.at('[data-files-tree]'), saved.mock.calls.length]).toEqual([null, 1]);
    });

    it('where both have room, neither Esc nor a click takes it away', async () => {
        const kept = vi.fn(), p = await panel({ prefs: DEFAULT_PANEL_PREFS, onPrefs: kept });
        await p.becomes(712);
        await esc();
        await p.press('[data-file-column] textarea');
        expect(p.at('[data-files-tree]')).not.toBeNull();
        expect(kept).not.toHaveBeenCalled();
    });

    it('asked for the changed files, it comes and shows them', async () => {
        const asked: string[] = [], p = await panel({ state: CHANGED, onFilter: (f) => { asked.push(f); } });
        await p.becomes(392);
        await p.press('[data-action="show-changed"]');
        expect(asked).toEqual(['changed']);
        expect(p.at('[data-files-tree]')).not.toBeNull();
    });

    it('with no file open it is there: there is nothing else to pick from', async () => {
        const p = await panel({ open: null, tabs: [], edit: undefined });
        await p.becomes(392);
        expect(p.at('[data-files-tree]')).not.toBeNull();
    });

    it('a page that has no size yet is not a narrow one', async () => {
        const p = await panel();
        await p.becomes(0);
        expect(p.at('[data-files-tree]')).not.toBeNull();
    });
});

describe('the lines that broke', () => {
    it('the status line is one line, cut where it does not fit, and all of it is in its title', async () => {
        const p = await panel(), line = p.at('[data-file-status]')!, words = line.querySelector<HTMLElement>('[title]');
        expect(words?.title).toBe('TypeScript · LF · UTF-8 · you in this file');
        expect(words!.textContent).toBe(words!.title);
        expect(words!.className).toMatch(/\btruncate\b/);
        expect(p.at('[data-editor-cursor]')!.className).toMatch(/\bwhitespace-nowrap\b/);
    });

    it('“Changed” keeps its number beside it', async () => {
        const p = await panel({ state: CHANGED }), filter = p.at('[data-files-filter]')!;
        expect(filter.textContent).toContain('Changed 1');
        expect(filter.className).toMatch(/\bshrink-0\b.*\bwhitespace-nowrap\b/);
    });
});
