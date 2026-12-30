// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { PageFootContext } from '../src/renderer/components/PageRefusal.js';
import { PutAwayContext, usePutAwayOf } from '../src/renderer/put-away.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData, type ToolchainRefusal } from '../src/renderer/features.js';

/**
 * WHY A VERSION WAS NOT REMOVED, OR NOT MADE THE DEFAULT, LIES OVER THE PAGE (Tynn #1285): it names the version, it stays until it is
 * put away, and the panel is drawn exactly as it is without it, so no row below is pushed down.
 */
type Tc = NonNullable<FeatureData['toolchain']>;
const NONE = { node: null, go: null, php: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
const tc = (...refusals: ToolchainRefusal[]): Tc => ({ tools: [{ tool: 'git', installed: '2.51.0', latest: '2.51.0', tone: 'up-to-date' }], checkedAt: 1, defaults: { ...NONE, node: '24.1.0' },
    node: { managed: ['24.1.0', '22.1.0', '20.1.0'].map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] }, ...(refusals.length > 0 ? { refusals } : {}) }) as unknown as Tc;
const NO_LINK = 'the Node default could not be set to 22.1.0: the link is a folder';
const notDefault: ToolchainRefusal = { tool: 'node-default', version: '22.1.0', reason: NO_LINK };
const notRemoved: ToolchainRefusal = { tool: 'node', version: '22.1.0', reason: 'something still uses its files' };

let root: Root; let box: HTMLElement; let answer: () => Promise<unknown>;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); answer = async () => ({ ok: true }); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });
const draw = (toolchain: Tc, selected = 'node') => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={((_a: FeatureAction) => answer()) as never} onNavigate={() => {}} selected={selected} />); });
const over = () => box.querySelector<HTMLElement>('[data-version-refusals]');
const said = () => [...(over()?.querySelectorAll('[role="alert"]') ?? [])].map((one) => one.textContent ?? '');
const press = (selector: string) => act(async () => { box.querySelector<HTMLElement>(selector)!.click(); });
const DISMISS = '[data-version-refusals] [data-action="version-refusal-dismiss"]', PANEL = '[data-toolchain-panel="node"]', MAIN = '[data-toolchain-main]';
const drawnOf = () => [PANEL, MAIN].map((part) => box.querySelector(part)!.outerHTML);

describe('a refusal about one version', () => {
    it.each([
        ['not made the default', notDefault, 'Node 22.1.0 was not made the default'],
        ['the system’s own not made the default', { tool: 'node-default', reason: 'the link is a folder' }, 'The system’s Node was not made the default'],
        ['not made the default, and its row is gone', { ...notDefault, version: '18.1.0' }, 'Node 18.1.0 was not made the default'],
        ['not removed', notRemoved, 'Node 22.1.0 was not removed'],
    ] as Array<[string, ToolchainRefusal, string]>)('%s: over the page, once, with its version, and the panel and the tools are drawn as without it', async (_what, refusal, names) => {
        await draw(tc()); const before = drawnOf(); expect(over()).toBeNull();
        await draw(tc(refusal));
        expect(said()).toHaveLength(1);
        expect(said()[0]).toContain(names);
        expect(said()[0]).toContain(refusal.reason);
        expect(drawnOf()).toEqual(before);
        // Under the part that scrolls, at the right: it lies on nothing of the page, and is not wider than it nor higher than a part of it.
        const classes = over()!.className.split(' ');
        expect(classes).not.toContain('absolute'); expect(classes).not.toContain('fixed');
        expect(classes).toEqual(expect.arrayContaining(['shrink-0', 'items-end', 'overflow-y-auto', 'max-h-[40vh]']));
        expect(over()!.previousElementSibling!.hasAttribute('data-toolchain-body')).toBe(true);
        expect(over()!.parentElement!.getAttribute('data-surface')).toBe('toolchain');
        expect(over()!.closest(`${PANEL}, ${MAIN}, [data-toolchain-aside]`)).toBeNull();
    });
    it('in a window it is at the foot of the page, which nothing of the page is under, and is put away there', async () => {
        const foot = document.createElement('div'); document.body.append(foot);
        await act(async () => { root.render(<PageFootContext.Provider value={foot}><ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc(notRemoved) }} onAction={((_a: FeatureAction) => answer()) as never} onNavigate={() => {}} selected="node" /></PageFootContext.Provider>); });
        expect(over()).toBeNull();
        expect(foot.textContent).toContain('Node 22.1.0 was not removed');
        await act(async () => { foot.querySelector<HTMLElement>(DISMISS)!.click(); });
        expect(foot.childElementCount).toBe(0);
        expect(box.querySelector(PANEL)).not.toBeNull();
        foot.remove();
    });
    it('a removal says first that nothing was removed, also when its reason names the version itself', async () => {
        await draw(tc({ ...notRemoved, reason: 'Node 22.1.0 is pinned by shop.gen' }));
        expect(said()[0]).toMatch(/^Node 22[.]1[.]0 was not removed/); expect(said()[0]).toContain('Node 22.1.0 is pinned by shop.gen');
    });
    it('one that is the default: what uses it and what to do first, in the page’s own words, and the row says so too', async () => {
        const reason = 'Node 22.1.0 is the default; make another version the default (or use the system’s) first, then remove it'.replace('’', "'");
        await draw({ ...tc({ ...notRemoved, reason }), defaults: { ...NONE, node: '22.1.0' } } as Tc);
        expect(said()[0]).toContain('Node 22.1.0 was not removed');
        expect(said()[0]).toContain('Genie’s terminals and agents use it. Choose another version first, then remove it.');
        expect(box.querySelector('[data-node-version="22.1.0"]')!.getAttribute('data-default')).toBe('true');
        expect(box.querySelector('[data-node-version="22.1.0"] [data-remove-held]')).not.toBeNull();
    });
    it('the row that is the default says so on the line it has: in a narrow one the word alone, and all of it when pointed at', async () => {
        await draw({ ...tc(), defaults: { ...NONE, node: '22.1.0' } } as Tc);
        const row = box.querySelector('[data-node-version="22.1.0"]')!, held = row.querySelector('[data-remove-held]')!;
        expect(row.className.split(' ')).toContain('@container');
        expect(held.textContent).toBe('Default: choose another first');
        const rest = held.querySelector('span')!;
        expect(rest.textContent).toBe(': choose another first');
        expect(rest.className.split(' ')).toEqual(expect.arrayContaining(['hidden', '@min-[500px]:inline']));
        expect(held.getAttribute('title')).toBe('Node 22.1.0 is the default: make another version the default first');
    });
    it('no answer came to a removal: that too, until it is put away', async () => {
        answer = async () => { throw new Error('the connection to this machine was lost'); };
        await draw(tc()); const before = drawnOf();
        await press('[aria-label="Remove Node 22.1.0"]');
        expect(said()).toHaveLength(1);
        expect(said()[0]).toContain('Node 22.1.0 was not removed'); expect(said()[0]).toContain('the connection to this machine was lost');
        expect(drawnOf()).toEqual(before);
        await press(DISMISS);
        expect(over()).toBeNull();
        expect(drawnOf()).toEqual(before);
    });
    it('two of them: both are said, and each is put away by itself', async () => {
        await draw(tc(notDefault, { ...notRemoved, version: '20.1.0' }));
        expect(said()).toHaveLength(2);
        await press(DISMISS);
        expect(said()).toHaveLength(1);
        expect(said()[0]).toContain('Node 20.1.0');
    });
    it('stays while the page is drawn anew, is gone once it is put away, and is said again when the same press is refused again', async () => {
        await draw(tc(notDefault)); await draw(tc({ ...notDefault }));
        expect(said()).toHaveLength(1);
        await press(DISMISS);
        await draw(tc({ ...notDefault }));
        expect(over()).toBeNull();
        await press('[data-make-default="node:22.1.0"]');
        expect(said()).toHaveLength(1);
    });
    it('put away here, over on the host, and there again: it is said', async () => {
        await draw(tc(notDefault)); await press(DISMISS);
        await draw(tc());
        await draw(tc(notDefault));
        expect(said()).toHaveLength(1);
    });
    it('with another tool’s panel open it is said, and that panel stays', async () => {
        await draw(tc(notDefault), 'git');
        expect(said()).toHaveLength(1);
        expect(box.querySelector('[data-toolchain-panel="git"]')).not.toBeNull();
        expect(box.querySelector('[data-tool-refusal]')).toBeNull();
    });
    it('a click on its words leaves the panel open', async () => {
        await draw(tc(notDefault));
        await press('[data-version-refusals] [role="alert"]');
        expect(box.querySelector(PANEL)).not.toBeNull();
    });
    it('CONTROL: an install that was refused, which has its own button, stays in the panel', async () => {
        await draw(tc({ tool: 'node', version: '26.0.0', reason: 'the current Node 26.0 build is 26.0.1, not 26.0.0' }));
        expect(over()).toBeNull();
        expect(box.querySelector(`${PANEL} [data-node-refusal="26.0.0"] [data-refusal-install="26.0.1"]`)).not.toBeNull();
    });
});

describe('put away, and the page is left', () => {
    /** A window: it holds what was put away, and shows the page or another one. */
    function Window({ at, toolchain, page }: { at: string; toolchain: Tc | null; page: boolean }) {
        const away = usePutAwayOf(at, toolchain);
        return <PutAwayContext.Provider value={away}>{page ? <ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={((_a: FeatureAction) => answer()) as never} onNavigate={() => {}} selected="node" /> : null}</PutAwayContext.Provider>;
    }
    const show = (toolchain: Tc | null, page = true, at = '') => act(async () => { root.render(<Window at={at} toolchain={toolchain} page={page} />); });
    it('another page and back: it stays put away', async () => {
        await show(tc(notDefault)); expect(said()).toHaveLength(1);
        await press(DISMISS); await show(tc(notDefault), false); await show(tc(notDefault));
        expect(box.querySelector(PANEL)).not.toBeNull();
        expect(over()).toBeNull();
    });
    it('over on the host while another page is open, and there again: it is said', async () => {
        await show(tc(notDefault)); await press(DISMISS);
        await show(tc(notDefault), false); await show(tc(), false); await show(tc(notDefault), false); await show(tc(notDefault));
        expect(said()).toHaveLength(1);
    });
    it('another computer says the same: it is said, and stays put away on the first', async () => {
        await show(tc(notDefault)); await press(DISMISS);
        await show(null, true, 'other'); await show(tc(notDefault), true, 'other');
        expect(said()).toHaveLength(1);
        await show(null); await show(tc(notDefault));
        expect(over()).toBeNull();
    });
});
