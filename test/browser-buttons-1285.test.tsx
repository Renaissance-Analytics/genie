// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openYours, pressOfFeature } from '../src/core/feature-press.js';
import type { BrowserSnapshot } from '../src/main/genie-browser-window.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { SitePanel, type SitePanelLive } from '../src/renderer/components/SitePanel.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { popBackInto, popOutOf, siteWebviewLayer } from '../src/renderer/site-webview-layer.js';

/** THE BROWSER SAYS WHAT IT DOES (Tynn #1285): a site's own bar in its panel, and each window of the Genie browser. */
registerAppIcons();
const find = <E extends HTMLElement = HTMLButtonElement>(selector: string) => document.querySelector<E>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
const works = (selector: string) => [find(selector)?.getAttribute('aria-busy') ?? null, find(selector)?.disabled ?? null];
const WORKS = ['true', true], FREE = [null, false];
/** Work that answers when the test says. */
function later<A extends readonly unknown[], R>() {
    const asked: A[] = [], open: { yes: (r: R) => void; no: (e: Error) => void }[] = [];
    return { asked, run: (...args: A) => { asked.push(args); return new Promise<R>((yes, no) => { open.push({ yes, no }); }); }, yes: (r: R, at = 0) => act(async () => { open[at]!.yes(r); }), no: (why: string, at = 0) => act(async () => { open[at]!.no(new Error(why)); }) };
}
type Answer = { ok: true } | { ok: false; error: string };
const YOURS = '[data-site-action="open-in-your-browser"]', POP = '[data-site-action="pop"]', BACK = '[data-site-action="pop-back"]', PICK = '[data-site-pick] button';

beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

describe('a site in its panel', () => {
    let root: Root, box: HTMLElement, panels = 0;
    beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); vi.useRealTimers(); box.remove(); document.body.innerHTML = ''; });
    const nothing = () => {};
    async function panel(over: Partial<SitePanelLive> = {}, host: string | null = 'moic.gen', onPick: (host: string) => unknown = nothing) {
        const live: SitePanelLive = { panelKey: `ws:t:${++panels}`, onBounds: nothing, onHide: nothing, onReload: nothing, onBack: nothing, onForward: nothing, onState: () => nothing, onOpenInWindow: nothing, ...over };
        const draw = (to: string | null) => act(async () => { root.render(<SitePanel host={to} live={live} onPick={onPick} />); });
        await draw(host);
        return { live, draw };
    }

    it('Open in your browser works until its answer, takes one press, and says at the button why not', async () => {
        const open = later<[string], Answer>(), yours = pressOfFeature(openYours([{ id: 'site_a', host: 'moic.gen' }], 'moic.gen'));
        await panel({ onOpenInYourBrowser: open.run, yours });
        expect(works(YOURS)).toEqual(FREE);
        await click(YOURS); await click(YOURS);
        expect([open.asked, works(YOURS), text(YOURS)]).toEqual([[['moic.gen']], WORKS, 'Opening…']);
        await open.yes({ ok: false, error: 'You did not allow the change.' });
        expect(works(YOURS)).toEqual(FREE);
        expect(text('[data-action-refused="feature.act"]')).toContain('You did not allow the change.');
        await click(YOURS);
        expect(find('[data-action-refused]')).toBeNull();
        await open.yes({ ok: true }, 1);
        expect([works(YOURS), find('[data-action-refused]')]).toEqual([FREE, null]);
    });
    it('and shows that it is under way when it was asked at the site’s row, or in another window', async () => {
        const open = later<[string], Answer>(), sites = [{ id: 'site_b', host: 'moic.gen' }];
        await panel({ onOpenInYourBrowser: open.run, yours: pressOfFeature(openYours(sites, 'moic.gen')) });
        await act(async () => { hostSays({ featuresAtWork: [pressOfFeature({ kind: 'hosting.openInYourBrowser', siteId: 'site_b' })] }); });
        expect(works(YOURS)).toEqual(WORKS);
        await click(YOURS);
        expect(open.asked).toEqual([]);
        await act(async () => { hostSays({ featuresAtWork: [] }); });
        expect(works(YOURS)).toEqual(FREE);
    });
    it('Pop out works until the host has answered, and says why the site stays in its panel', async () => {
        const out = later<[string], void>();
        await panel({ onOpenInWindow: out.run });
        await click(POP); await click(POP);
        expect([out.asked, works(POP)]).toEqual([[['moic.gen']], WORKS]);
        await out.no('This Genie has no browser');
        expect(works(POP)).toEqual(FREE);
        expect(text('[data-action-refused="site.pop-out"]')).toContain('This Genie has no browser');
    });
    it('Back to the panel does too', async () => {
        const back = later<[string], void>(), { live } = await panel({ popped: true, onPopBack: (key) => back.run(key) });
        await click(BACK); await click(BACK);
        expect([back.asked, works(BACK)]).toEqual([[[live.panelKey]], WORKS]);
        await back.no('Genie’s host is not connected');
        expect(works(BACK)).toEqual(FREE);
        expect(text('[data-action-refused="site.pop-back"]')).toContain('Genie’s host is not connected');
    });
    it('the site that is chosen works until it is kept, and is sent once', async () => {
        const pick = later<[string], void>();
        await panel({}, null, pick.run);
        const field = find<HTMLInputElement>('#site-host')!, send = () => act(async () => { find<HTMLFormElement>('[data-site-pick]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Moic.gen'); field.dispatchEvent(new Event('input', { bubbles: true })); });
        await send(); await send();
        expect([pick.asked, works(PICK)]).toEqual([[['moic.gen']], WORKS]);
        await pick.yes(undefined);
        expect(works(PICK)).toEqual(FREE);
    });
});

describe('the page of a panel, when its site goes out and comes back', () => {
    const layer = () => siteWebviewLayer({ doc: { body: { appendChild() {} }, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, remove() {} }) } as never, prepare: async () => ({ ok: true }) });
    it('stays until the host has let it out: its button is there to work, and to say why not', async () => {
        const at = layer(), out = later<[], void>(), root = createRoot(document.body.appendChild(document.createElement('div'))), nothing = () => {};
        const live: SitePanelLive = { panelKey: 'ws:t:0', onBounds: nothing, onHide: nothing, onReload: nothing, onBack: nothing, onForward: nothing, onState: () => nothing, onOpenInWindow: () => popOutOf(at, 'ws:t:0', out.run), onPopped: (key, listener) => at.onPopped(key, listener) };
        await act(async () => { root.render(<SitePanel host="moic.gen" live={live} onPick={nothing} />); });
        await click(POP);
        expect([works(POP), at.isPopped('ws:t:0')]).toEqual([WORKS, false]);
        await out.no('This Genie has no browser');
        expect([works(POP), at.isPopped('ws:t:0')]).toEqual([FREE, false]);
        expect(text('[data-action-refused="site.pop-out"]')).toContain('This Genie has no browser');
        await click(POP);
        await out.yes(undefined, 1);
        expect([at.isPopped('ws:t:0'), find(POP), works(BACK)]).toEqual([true, null, FREE]);
        await act(async () => { root.unmount(); });
        document.body.innerHTML = '';
    });
    it('is back when the host has answered, also when that host knew of no window', async () => {
        const at = layer();
        at.setPopped('ws:t:0', true);
        await expect(popBackInto(at, 'ws:t:0', () => Promise.reject(new Error('Genie’s host is not connected')))).rejects.toThrow('not connected');
        expect(at.isPopped('ws:t:0')).toBe(true);
        await popBackInto(at, 'ws:t:0', async () => null);
        expect(at.isPopped('ws:t:0')).toBe(false);
    });
});

/** The window's own page (renderer/browser-main.tsx), as it is started, over a main process that answers when it is told to. */
describe('a window of the Genie browser', () => {
    const SHOP = { id: 't1', machine: 'local', url: 'https://moic.gen/cart', title: 'Shop', loading: false, canGoBack: true, canGoForward: true, error: null };
    const snapshot = (over: Partial<BrowserSnapshot> = {}): BrowserSnapshot => ({ notice: null, tabs: [SHOP], active: 't1', presetId: 'fit', presets: [{ id: 'fit', label: 'Fit' }], sites: ['moic.gen'], ...over });
    const OPEN = '[data-browser-nav="open-in-your-browser"]', SAID = '[data-browser-error], [data-browser-refusal]', AWAY = '[data-action="browser-refusal-dismiss"]';
    let push: (s: BrowserSnapshot) => void = () => {};
    let room = 1200;
    // The sites row shows what its width has room for, and nothing is laid out here.
    const wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    beforeEach(() => { Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => room }); room = 1200; });
    afterEach(() => { if (wide) Object.defineProperty(HTMLElement.prototype, 'clientWidth', wide); else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });
    async function start(over: Record<string, unknown> = {}, first = snapshot(), search = '') {
        vi.resetModules();
        window.history.replaceState(null, '', `/browser.html${search}`);
        document.body.innerHTML = '<div id="root"></div>';
        const yes = async () => {}, done = async (): Promise<Answer> => ({ ok: true }), yours = later<[string], Answer>();
        (window as { genieBrowser?: unknown }).genieBrowser = {
            state: async () => first, navigate: done, open: done, showSite: done, newTab: done, newWindow: yes, activate: yes, close: yes, back: yes, forward: yes, reload: yes, setPreset: yes, chooseMachine: done, answer: yes,
            sitesMenu: async () => null, popBack: yes, openInYourBrowser: yours.run, restart: yes, setBounds: yes, overlay: false, setOverlayColors: async () => true,
            onState: (listener: (s: BrowserSnapshot) => void) => { push = listener; return () => {}; }, ...over,
        };
        await act(async () => { await import('../src/renderer/browser-main.js'); });
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        return { yours, says: (s: BrowserSnapshot) => act(async () => { push(s); }) };
    }
    afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; delete (window as { genieBrowser?: unknown }).genieBrowser; });

    it('Open in your browser works until its answer; why not is said in the window’s own line, which the page does not cover', async () => {
        const w = await start();
        await click(OPEN); await click(OPEN);
        expect([w.yours.asked, works(OPEN), text(OPEN)]).toEqual([[['moic.gen']], WORKS, 'Opening…']);
        await w.yours.yes({ ok: false, error: 'You did not allow the change.' });
        expect([works(OPEN), text(SAID)]).toEqual([FREE, 'You did not allow the change.']);
        expect(find('[data-react-fancy-popover]')).toBeNull();
        // Over the page's box, never in it.
        expect(find('[data-browser-page]')!.contains(find(SAID))).toBe(false);
        await click(AWAY);
        expect(find(SAID)).toBeNull();
    });
    it('and shows that it is under way when another window asked', async () => {
        const w = await start();
        await w.says(snapshot({ openingYours: ['moic.gen'] }));
        expect(works(OPEN)).toEqual(WORKS);
        await click(OPEN);
        expect(w.yours.asked).toEqual([]);
        await w.says(snapshot({ openingYours: ['docs.gen'] }));
        expect(works(OPEN)).toEqual(FREE);
    });
    it('no answer after 30 seconds is said in the button itself, and it can be asked again', async () => {
        const w = await start();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await click(OPEN);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([works(OPEN), text(OPEN), find('[data-react-fancy-popover]')]).toEqual([FREE, 'No answer yet', null]);
        await click(OPEN);
        expect(w.yours.asked).toHaveLength(2);
    });

    const failing = (why: string) => async () => { throw new Error(why); };
    it.each([
        ['a site', 'showSite', '[data-action="open-site"]'],
        ['a new tab', 'newTab', '[data-browser-new-tab]'],
        ['another window', 'newWindow', '[data-browser-new-window]'],
        ['a tab', 'activate', '[data-browser-tab]'],
        ['closing a tab', 'close', '[data-browser-close]'],
        ['back', 'back', '[data-browser-nav="back"]'],
        ['forward', 'forward', '[data-browser-nav="forward"]'],
        ['a reload', 'reload', '[data-browser-nav="reload"]'],
        ['a restart', 'restart', '[data-browser-restart]'],
    ])('%s that could not be done is said, never nothing', async (_what, call, press) => {
        await start({ [call]: failing('That did not work.') }, snapshot({ notice: 'Locked', noticeRestart: true }));
        await click(press);
        expect(text(SAID)).toBe('That did not work.');
    });
    it('and so is a list of the other sites that did not open', async () => {
        room = 5;
        await start({ sitesMenu: failing('That did not work.') });
        await click('[data-action="more-sites"]');
        expect(text(SAID)).toBe('That did not work.');
    });
    it('and so is the answer to its question', async () => {
        await start({ answer: failing('That did not work.') }, snapshot({ question: { id: 3, name: 'studio', pages: ['Payroll'] } }));
        await click('[data-browser-answer="close"]');
        expect(text(SAID)).toBe('That did not work.');
    });
    it('what was done takes away why the one before it was not; and beside a page that failed both are said', async () => {
        let ok = false;
        const w = await start({ showSite: async (): Promise<Answer> => (ok ? { ok: true } : { ok: false, error: 'moic.gen is not served.' }) });
        await click('[data-action="open-site"]');
        await w.says(snapshot({ tabs: [{ ...SHOP, error: 'The page did not load.' }] }));
        expect([text('[data-browser-error]'), text('[data-browser-refusal]')]).toEqual(['The page did not load.', 'moic.gen is not served.']);
        ok = true;
        await click('[data-action="open-site"]');
        expect(find('[data-browser-refusal]')).toBeNull();
    });

    describe('with one site alone', () => {
        const one = (over: Record<string, unknown> = {}, first = snapshot()) => start(over, first, '?single=1');
        it('Open in your browser works until its answer, and why not is said in a line of its own, whole', async () => {
            const w = await one(), why = `You did not allow the change. ${'It is needed once. '.repeat(12)}`.trim();
            await click(YOURS);
            expect(works(YOURS)).toEqual(WORKS);
            await w.yours.yes({ ok: false, error: why });
            expect([works(YOURS), text('[data-browser-refusal]'), find('[data-react-fancy-popover]')]).toEqual([FREE, why, null]);
            expect(find('[data-browser-refusal]')!.className).not.toMatch(/truncate|line-clamp/);
            await click(AWAY);
            expect(find('[data-browser-refusal]')).toBeNull();
        });
        it('and shows that it is under way when another window asked', async () => {
            await one({}, snapshot({ openingYours: ['moic.gen'] }));
            expect(works(YOURS)).toEqual(WORKS);
        });
        it('back to the panel that could not be done is said', async () => {
            await one({ popBack: failing('That did not work.') });
            await click(POP);
            expect([works(POP), text('[data-browser-refusal]')]).toEqual([FREE, 'That did not work.']);
        });
    });
});
