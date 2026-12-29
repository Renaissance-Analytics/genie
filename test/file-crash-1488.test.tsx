// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesInFront } from '../src/renderer/files-in-front.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A FILE THAT WAS OPEN WHEN THE WINDOW CRASHED IS NOT OPENED AGAIN BY ITSELF (Tynn #1488). A 3 MB text ran the window out of memory;
 * Genie reloaded it, the same file opened, and it ended again, three times over. A page that ends by a crash says no goodbye
 * (`pagehide`), so what it had in front is still written down when the next page starts.
 */
registerAppIcons();
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const roots: Root[] = [];
let shelf = memory();
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; shelf = memory(); window.localStorage.clear(); });
afterEach(() => { for (const r of roots.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; });

const files = (): GenieBridge['files'] => ({ ...NO_FILES, open: vi.fn(async (_ws: string, path: string) => ({ ok: true as const, path, text: `text of ${path}`, sha: 'a' })) }) as unknown as GenieBridge['files'];
type Props = Partial<Parameters<typeof FilesPanelContainer>[0]>;
/** A page: its own reading of what the last one left, and its own document part. */
async function page(over: Props = {}, front = new FilesInFront(shelf)) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const draw = async (next: Props) => { await act(async () => { root.render(<FilesPanelContainer workspace={{ id: 'tynn', path: '/w/tynn' }} files={files()} pinned={false} onClose={() => {}} front={front} {...next} />); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    await draw(over);
    const at = (sel: string) => host.querySelector<HTMLElement>(sel);
    return {
        front, at, draw,
        text: () => at('[data-file-column] textarea') as HTMLTextAreaElement | null,
        press: async (sel: string) => { await act(async () => { at(sel)!.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); },
        /** What a crash is: nothing is unmounted and nothing is said; the document is just gone. */
        crash: () => { roots.splice(roots.indexOf(root), 1); host.remove(); },
        /** A page that is reloaded says goodbye and is gone: nothing of it is unmounted either, so the goodbye alone must do it. */
        goodbye: () => { front.goodbye(); roots.splice(roots.indexOf(root), 1); host.remove(); },
    };
}
const HELD = '[data-file-held]', AGAIN = '[data-action="open-file-again"]';

describe('after the window crashed', () => {
    it('THE FILE THAT WAS OPEN IS NOT OPENED: its tab says why, and Open again opens it', async () => {
        const first = await page({ routeFile: 'big.txt' });
        expect(first.text()?.value).toBe('text of big.txt');
        first.crash();

        const next = await page({ routeFile: 'big.txt' });
        expect(next.text()).toBeNull();
        expect(next.at('[data-file-tab="big.txt"]')).not.toBeNull();
        expect(next.at(HELD)?.textContent).toContain('Genie’s window crashed while this file was open, so Genie did not open it again.');
        await next.press(AGAIN);
        expect(next.at(HELD)).toBeNull();
        expect(next.text()?.value).toBe('text of big.txt');
    });

    it('nor from the tabs that come back, with no file in the address', async () => {
        const first = await page({ routeFile: null, onRouteChange: () => {} });
        await first.draw({ routeFile: 'big.txt', onRouteChange: () => {} });
        expect(first.text()?.value).toBe('text of big.txt');
        first.crash();
        const next = await page();
        expect(next.at('[data-file-tab="big.txt"]')).not.toBeNull();
        expect([next.text(), next.at(HELD) !== null]).toEqual([null, true]);
    });

    it('another page of Genie and back does not open it either; another file opens as always', async () => {
        const first = await page({ routeFile: 'big.txt' });
        first.crash();
        const next = await page({ routeFile: 'big.txt' });
        await next.draw({ routeFile: 'small.txt' });
        expect(next.text()?.value).toBe('text of small.txt');
        const back = await page({ routeFile: 'big.txt' }, next.front);
        expect([back.text(), back.at(HELD) !== null]).toEqual([null, true]);
    });

    it('it crashes again once opened again: held again, by the next page', async () => {
        (await page({ routeFile: 'big.txt' })).crash();
        const second = await page({ routeFile: 'big.txt' });
        await second.press(AGAIN);
        second.crash();
        const third = await page({ routeFile: 'big.txt' });
        expect([third.text(), third.at(HELD) !== null]).toEqual([null, true]);
    });

    it('a crash while it waits to be opened again: the page after that holds it still', async () => {
        (await page({ routeFile: 'big.txt' })).crash();
        const second = await page({ routeFile: 'big.txt' });
        // Another file is looked at meanwhile, so what is written down is written anew.
        await second.draw({ routeFile: 'small.txt' });
        second.crash();
        const third = await page({ routeFile: 'big.txt' });
        expect([third.text(), third.at(HELD) !== null]).toEqual([null, true]);
    });

    it('a file in a pane of its own is held in the same way', async () => {
        (await page({ single: 'big.txt' })).crash();
        const next = await page({ single: 'big.txt' });
        expect([next.text(), next.at(HELD) !== null]).toEqual([null, true]);
        await next.press(AGAIN);
        expect(next.text()?.value).toBe('text of big.txt');
    });

    it('UNSAVED TEXT OF ANOTHER FILE is left alone by the tab that waits: looked at, opened again, closed', async () => {
        (await page({ routeFile: 'big.txt' })).crash();
        const shared = files(), p = await page({ routeFile: 'big.txt', files: shared });
        const goTo = (routeFile: string) => p.draw({ routeFile, files: shared });
        await goTo('small.txt');
        const typed = 'typed, not saved';
        await act(async () => { const t = p.text()!; t.value = typed; t.dispatchEvent(new Event('input', { bubbles: true })); });
        const whole = () => [p.text()?.value, p.at('[data-file-tab="small.txt"]')?.dataset.dirty];
        expect(whole()).toEqual([typed, 'true']);
        await goTo('big.txt');
        expect(p.at(HELD)).not.toBeNull();
        await goTo('small.txt');
        expect(whole()).toEqual([typed, 'true']);
        await goTo('big.txt');
        await p.press(AGAIN);
        expect(p.text()?.value).toBe('text of big.txt');
        await goTo('small.txt');
        expect(whole()).toEqual([typed, 'true']);
    });

    it('closing the tab that waits ends the waiting, and the unsaved text of another is whole', async () => {
        (await page({ routeFile: 'big.txt' })).crash();
        const shared = files(), p = await page({ routeFile: 'big.txt', files: shared });
        await p.draw({ routeFile: 'small.txt', files: shared });
        await act(async () => { const t = p.text()!; t.value = 'typed'; t.dispatchEvent(new Event('input', { bubbles: true })); });
        await p.press('[aria-label="close big.txt"]');
        expect(p.at('[data-file-tab="big.txt"]')).toBeNull();
        expect(p.front.held('tynn', 'big.txt')).toBe(false);
        expect(p.text()?.value).toBe('typed');
    });

    it('it is written down before its text is drawn', async () => {
        const front = new FilesInFront(shelf);
        const seen: boolean[] = [];
        const slow = { ...files(), open: async (_ws: string, path: string) => { seen.push(new FilesInFront(shelf).held('tynn', path)); return { ok: true as const, path, text: 'x', sha: 'a' }; } } as unknown as GenieBridge['files'];
        const p = await page({ routeFile: 'big.txt', files: slow }, front);
        await p.draw({ routeFile: 'big.txt', files: slow });
        expect(new FilesInFront(shelf).held('tynn', 'big.txt')).toBe(true);
        expect(seen.length).toBeGreaterThan(0);
    });
});

describe('CONTROL: no crash', () => {
    it('a page that is reloaded or closed says goodbye: its file opens again', async () => {
        (await page({ routeFile: 'big.txt' })).goodbye();
        const next = await page({ routeFile: 'big.txt' });
        expect(next.at(HELD)).toBeNull();
        expect(next.text()?.value).toBe('text of big.txt');
    });

    it('a crash with another page of Genie in front holds nothing', async () => {
        const first = await page({ routeFile: 'big.txt' });
        await first.draw({ routeFile: 'big.txt', visible: false });
        first.crash();
        expect((await page({ routeFile: 'big.txt' })).text()?.value).toBe('text of big.txt');
    });

    it('the same path in another workspace is another file', () => {
        const front = new FilesInFront(shelf);
        front.show('one', 'tynn', 'big.txt');
        const next = new FilesInFront(shelf);
        expect([next.held('tynn', 'big.txt'), next.held('fancy', 'big.txt')]).toEqual([true, false]);
    });

    it('nothing to write to, or nonsense there: nothing is held and nothing throws', () => {
        expect(new FilesInFront(null).held('tynn', 'big.txt')).toBe(false);
        for (const bad of ['{', '[]', 'null', '{"held":3,"shown":[1]}', '"x"']) expect(new FilesInFront({ getItem: () => bad, setItem: () => { throw new Error('full'); } }).held('tynn', 'big.txt'), bad).toBe(false);
        const full = new FilesInFront({ getItem: () => null, setItem: () => { throw new Error('full'); } });
        expect(() => { full.show('one', 'tynn', 'big.txt'); full.goodbye(); }).not.toThrow();
    });
});
