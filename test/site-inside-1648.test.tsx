// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SitePanelViews, type Bounds } from '../src/core/site-panel-views.js';
import { DesignedTab } from '../src/renderer/components/DesignedTab.js';
import { SitePanel, type SitePanelLive } from '../src/renderer/components/SitePanel.js';
import { SingleSiteBar, NO_SITE_STATE } from '../src/renderer/components/SingleSiteBar.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { workspacePress } from '../src/core/feature-press.js';
import { siteWebviewLayer, type Prepared } from '../src/renderer/site-webview-layer.js';

/**
 * A SITE IN A WORKSPACE TAB STAYS INSIDE ITS PANEL (Tynn #1648). Its page is a layer of its own over the panel's box, so nothing in
 * the window cuts it: it is cut to what of the box can be seen, and goes with the box when the tab is scrolled. How it looks and what
 * can be pressed beside it is held by scripts/site-inside-cdp.mjs in the real app.
 */
registerAppIcons();
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); document.body.innerHTML = ''; });

const KEY = 'ws:t:0', SITE = 'storefront.gen';
const BOX: Bounds = { x: -10, y: 150, width: 500, height: 600 }, SEEN = { x: 48, y: 150, width: 392, height: 500 };
const layerOf = (prepare: () => Promise<Prepared> = async () => ({ ok: true })) => siteWebviewLayer({ doc: document as never, prepare });
const page = () => document.querySelector<HTMLElement>('webview')!;
/** Where the page is and what cuts it, both in the window. */
const placed = () => {
    const px = (e: HTMLElement, at: 'left' | 'top' | 'width' | 'height') => parseFloat(e.style[at]);
    const cut = page().parentElement!, of = (e: HTMLElement) => ({ x: px(e, 'left'), y: px(e, 'top'), width: px(e, 'width'), height: px(e, 'height') });
    const at = of(page());
    return { page: { ...at, x: at.x + px(cut, 'left'), y: at.y + px(cut, 'top') }, cut: of(cut), cuts: cut.style.overflow, shown: page().style.visibility };
};

describe('the page of a site in a tab', () => {
    it('lies over its box, cut to what of the box can be seen', async () => {
        await layerOf().show(KEY, SITE, { ...BOX, seen: SEEN });
        expect(placed()).toEqual({ page: BOX, cut: SEEN, cuts: 'hidden', shown: 'visible' });
    });
    it('CONTROL: a box that can be seen whole is not cut', async () => {
        const whole = { x: 48, y: 150, width: 392, height: 500 };
        await layerOf().show(KEY, SITE, { ...whole, seen: { x: 0, y: 0, width: 480, height: 900 } });
        expect([placed().page, placed().cut]).toEqual([whole, whole]);
    });
    it('of a box that is scrolled out of sight nothing is shown, and its page is kept', async () => {
        const layer = layerOf();
        await layer.show(KEY, SITE, { ...BOX, seen: SEEN });
        const was = page();
        layer.move(KEY, { ...BOX, x: -460, seen: SEEN }); expect(placed().shown).toBe('hidden');
        layer.move(KEY, { ...BOX, seen: SEEN }); expect([placed().shown, page() === was]).toEqual(['visible', true]);
    });
    it('goes with its box at once: scrolled, it waits for nothing and asks nobody', async () => {
        const prepare = vi.fn(async (): Promise<Prepared> => ({ ok: true })), layer = layerOf(prepare);
        await layer.show(KEY, SITE, { ...BOX, seen: SEEN });
        layer.move(KEY, { ...BOX, x: 48, seen: SEEN });
        expect([placed().page.x, prepare.mock.calls.length]).toEqual([48, 1]);
    });
    it('and when its box gets another size, before main has answered', async () => {
        let answer: ((to: Prepared) => void) | null = null;
        const layer = layerOf(() => (page() ? new Promise((r) => { answer = r; }) : Promise.resolve({ ok: true })));
        await layer.show(KEY, SITE, { ...BOX, seen: SEEN });
        const asked = layer.show(KEY, SITE, { ...BOX, width: 300, seen: SEEN });
        expect(placed().page.width).toBe(300);
        answer!({ ok: true }); await asked;
    });
    it('a tab scrolled while main is asked: its page comes up where the box is by then', async () => {
        let answer: (to: Prepared) => void = () => {};
        const layer = layerOf(() => new Promise((r) => { answer = r; }));
        const asked = layer.show(KEY, SITE, { ...BOX, seen: SEEN });
        layer.move(KEY, { ...BOX, x: 48, seen: SEEN }); expect(page()).toBeNull();
        answer({ ok: true }); await asked;
        expect(placed().page.x).toBe(48);
    });
    it('a page that is hidden stays so, however its box moves', async () => {
        const layer = layerOf();
        await layer.show(KEY, SITE, { ...BOX, seen: SEEN }); layer.hide(KEY);
        layer.move(KEY, { ...BOX, x: 48, seen: SEEN }); expect(placed().shown).toBe('hidden');
    });
    it('a box that begins left of the window is not pushed into it', () => {
        const at: unknown[] = [];
        new SitePanelViews({ enabledHosts: () => [SITE], createView: () => ({ load() {}, reload() {}, setBounds: (b) => { at.push(b); }, setVisible() {}, destroy() {} }) }).show(KEY, SITE, { ...BOX, seen: SEEN });
        expect(at).toEqual([{ ...BOX, seen: SEEN }]);
    });
});

describe('a panel says where its box is', () => {
    const rects = new Map<string, [number, number, number, number]>([['[data-site-panel-box]', [-10, 150, 500, 600]], ['[data-pane]', [48, 100, 392, 550]]]);
    const at = (e: Element) => [...rects].find(([sel]) => e.matches(sel))?.[1] ?? [0, 0, 480, 900];
    beforeEach(() => {
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { const [x, y, w, h] = at(this); return new DOMRect(x, y, w, h); });
        for (const [name, n] of [['clientWidth', 2], ['clientHeight', 3]] as const) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: Element) { return at(this)[n]; } });
        Object.assign(window, { innerWidth: 480, innerHeight: 900 });
    });
    afterEach(() => { vi.restoreAllMocks(); for (const name of ['clientWidth', 'clientHeight']) Reflect.deleteProperty(HTMLElement.prototype, name); });
    const no = () => {};
    async function panel() {
        const said: unknown[][] = [];
        const live: SitePanelLive = { panelKey: KEY, onBounds: (...args) => { said.push(args); }, onHide: no, onReload: no, onBack: no, onForward: no, onState: () => no, onOpenInWindow: no };
        await act(async () => { root.render(<div data-pane="" style={{ overflow: 'auto' }}><SitePanel host={SITE} onPick={no} live={live} /></div>); });
        return said;
    }
    const WHERE = { ...BOX, seen: { x: 48, y: 150, width: 392, height: 500 } };
    it('and how much of it can be seen, between the edges of all that cuts it', async () => {
        expect((await panel())[0]).toEqual([KEY, SITE, WHERE, false]);
    });
    it('and again as anything it is in is scrolled, until it is gone; not for what is scrolled beside it', async () => {
        const said = await panel(), n = said.length, pane = document.querySelector('[data-pane]')!;
        rects.set('[data-site-panel-box]', [40, 150, 500, 600]);
        pane.dispatchEvent(new Event('scroll'));
        expect(said.slice(n)).toEqual([[KEY, SITE, { ...WHERE, x: 40 }, true]]);
        const beside = document.createElement('div'); document.body.append(beside); beside.dispatchEvent(new Event('scroll')); expect(said).toHaveLength(n + 1);
        const off = vi.spyOn(document, 'removeEventListener');
        await act(async () => { root.render(null); });
        document.dispatchEvent(new Event('scroll')); expect([said.length, off.mock.calls.filter(([what]) => what === 'scroll').length]).toEqual([n + 1, 1]);
        rects.set('[data-site-panel-box]', [-10, 150, 500, 600]);
    });
});

describe('a tab in a narrow window', () => {
    const NAMES = ['Open in your browser', 'Pop out'];
    /** The bar on the page, as wide as the test says. */
    async function bar() {
        let width = 600, told = () => {};
        vi.stubGlobal('ResizeObserver', class { constructor(tell: () => void) { told = tell; } observe() {} disconnect() {} });
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 28));
        await act(async () => { root.render(<SingleSiteBar host={SITE} state={NO_SITE_STATE} where="panel" onBack={() => {}} onForward={() => {}} onReload={() => {}} onPop={() => {}} onOpenInYourBrowser={async () => ({ ok: true })} />); });
        const both = () => ['open-in-your-browser', 'pop'].map((action) => document.querySelector(`[data-site-action="${action}"]`)!);
        return {
            wide: (w: number) => { width = w; act(() => { told(); }); },
            words: () => both().map((b) => b.textContent), named: () => both().map((b) => b.getAttribute('aria-label')), titled: () => both().every((b) => (b.getAttribute('title') ?? '') !== ''),
        };
    }
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
    const classes = (html: string, mark: string) => (new RegExp(`<[a-z]+[^>]*${mark}[^>]*>`).exec(html)?.[0].match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
    it('its bar takes another line, so that nothing of it is out at the side', () => {
        const tab = { id: 't', name: 'Storefront', layout: 'single' as const, cells: [null] };
        const bar = classes(renderToStaticMarkup(<DesignedTab tab={tab} tabs={{ tabs: [tab] }} renderPanel={() => null} press={workspacePress('workspace.setting', 'w1', 'workspace_tabs')} onSave={() => {}} />), 'data-designer-bar');
        expect(bar).toContain('flex-wrap'); expect(bar).not.toContain('h-9');
    });
    it('the head of a panel is one line: a long name of a site is cut, and whole in its title', () => {
        const tab = { id: 't', name: 'Storefront', layout: 'single' as const, cells: [{ kind: 'site' as const, ref: 'handbook-of-the-storefront.gen' }] };
        const html = renderToStaticMarkup(<DesignedTab tab={tab} tabs={{ tabs: [tab] }} renderPanel={() => null} press={workspacePress('workspace.setting', 'w1', 'workspace_tabs')} onSave={() => {}} />);
        expect(classes(html, 'title="Genie site · handbook-of-the-storefront.gen"')).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    });
    it('and so does the bar over the site', () => {
        const bar = classes(renderToStaticMarkup(<SingleSiteBar host={SITE} state={NO_SITE_STATE} where="panel" onBack={() => {}} onForward={() => {}} onReload={() => {}} onPop={() => {}} />), 'data-site-bar');
        expect(bar).toContain('flex-wrap'); expect(bar).not.toContain('h-7');
    });
    it('whose buttons are their icons alone in a narrow panel, each with its name and what it does', async () => {
        const at = await bar();
        at.wide(400); expect([at.words(), at.named(), at.titled()]).toEqual([['', ''], NAMES, true]);
        at.wide(600); expect([at.words(), at.named(), at.titled()]).toEqual([NAMES, [null, null], true]);
    });
    it('dragged back and forth about that width, they change once each way, not at every pixel', async () => {
        const at = await bar(), seen = (widths: readonly number[]) => widths.map((w) => { at.wide(w); return at.words()[1] === '' ? 'icons' : 'words'; });
        expect(seen([600, 480, 471, 469, 471, 480, 489, 469])).toEqual(['words', 'words', 'words', 'icons', 'icons', 'icons', 'icons', 'icons']);
        expect(seen([491, 489, 471, 480, 491, 469])).toEqual(['words', 'words', 'words', 'words', 'words', 'icons']);
        expect(seen([0])).toEqual(['icons']);
    });
});
