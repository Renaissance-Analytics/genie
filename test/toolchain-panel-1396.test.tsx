// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';

/*
 * A TOOL'S PANEL IS IN NOBODY'S WAY (Tynn #1396). Where there is no room beside the cards the panel takes their place, and "Use them
 * outside Genie too" went with them: no scrolling reached it. That it can be pressed in a real window is scripts/composer-page-cdp.mjs's.
 */
const composer: ToolStatus = { tool: 'composer', installed: '2.11.4', latest: '2.11.4', source: 'getcomposer.org', tone: 'up-to-date' };
const toolchain: NonNullable<FeatureData['toolchain']> = {
    tools: [composer], checkedAt: 1, composer: { version: '2.11.4', newest: '2.11.4', others: [], aliases: [] },
    machinePath: { applied: false, where: [], entries: ['/g/current/bin'], targets: ['/h/.profile'] },
};
let host: HTMLDivElement, root: Root, sent: FeatureAction[];
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host); sent = [];
    act(() => root.render(<><textarea /><ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={async (a) => { sent.push(a); }} onNavigate={() => {}} selected="composer" /></>));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const at = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const open = () => at('[data-toolchain-panel="composer"]') !== null;
const escape = (from: HTMLElement) => { const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); act(() => { from.dispatchEvent(e); }); return e; };
const click = (on: HTMLElement) => act(() => { on.click(); });

describe('an open tool', () => {
    it('has the terminals\' button under it where it takes the cards\' place, and there alone', () => {
        const own = at('[data-toolchain-aside] [data-machine-path]');
        expect(own).not.toBeNull();
        expect(own.closest('[data-toolchain-aside-path]')!.className).toContain('@min-[860px]:hidden');
        // The page asks for a scan of its own when it opens.
        sent = [];
        click(own.querySelector<HTMLElement>('[data-machine-path-apply]')!);
        expect(sent).toEqual([{ kind: 'toolchain.machinePath', apply: true, consent: true }]);
        expect(open()).toBe(true);
    });
    it('closes with Escape', () => {
        expect(open()).toBe(true);
        expect(escape(document.body).defaultPrevented).toBe(true);
        expect(open()).toBe(false);
        // Nothing is open: the key is somebody else's.
        expect(escape(document.body).defaultPrevented).toBe(false);
    });
    it('not with an Escape that was for something else: a text being written, a menu that closed', () => {
        escape(at('textarea'));
        expect(open()).toBe(true);
        const menu = (e: Event) => e.preventDefault();
        host.addEventListener('keydown', menu);
        escape(at('[data-surface="toolchain"]'));
        expect(open()).toBe(true);
    });
    it('closes with a click beside it', () => {
        click(at('[data-toolchain-main]'));
        expect(open()).toBe(false);
    });
    it('not with a click on another part of Genie, nor with the end of a selection of its text', () => {
        click(at('textarea'));
        click(document.body);
        expect(open()).toBe(true);
        vi.stubGlobal('getSelection', () => ({ toString: () => 'some words' }));
        try { click(at('[data-toolchain-main]')); } finally { vi.unstubAllGlobals(); }
        expect(open()).toBe(true);
    });
    it('not with a click in it, nor with one on a button or a card', () => {
        for (const on of ['[data-toolchain-panel] h4', '[data-action="toolchain-check-updates"]', '[data-tool-card="composer"]']) {
            expect([on, at(on) !== null]).toEqual([on, true]);
            click(at(on));
            expect([on, open()]).toEqual([on, true]);
        }
    });
});
