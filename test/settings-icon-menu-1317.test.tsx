// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS } from '../src/core/settings.js';
import { SETTINGS_MENU_FOLDS_BELOW, SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/**
 * SETTINGS' MENU, FOLDED TO ITS ICONS, FITS ITS COLUMN (Tynn #1317): Fancy's folded sidebar is 64 px unless it is told to be as
 * wide as what it stands in; the column had 43 px for it, so the icons stood at the right and the menu scrolled sideways. The
 * widths themselves are measured in the real app by scripts/title-bar-cdp.mjs settings.
 */
let host: HTMLDivElement; let root: Root; let width: number;
const rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.getBoundingClientRect = function () { return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 600, width, height: 600, toJSON: () => ({}) } as DOMRect; };
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); HTMLElement.prototype.getBoundingClientRect = rect; });
const draw = (px: number) => {
    width = px;
    const values = Object.fromEntries(SETTINGS.map((s) => [s.key, s.default]));
    act(() => root.render(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values } }} onAction={() => {}} onNavigate={() => {}} section={null} workspaces={[]} />));
    const classes = (sel: string) => host.querySelector(sel)!.className.split(/\s+/);
    return { menu: host.querySelector('[data-settings-menu]')!.getAttribute('data-settings-menu'), column: classes('[data-settings-sidebar]'), sidebar: classes('[data-settings-sidebar] [data-react-fancy-sidebar]') };
};

describe('the folded menu', () => {
    it('is as wide as its column, whatever width Fancy gives a folded one', () => {
        const { menu, sidebar } = draw(SETTINGS_MENU_FOLDS_BELOW - 1);
        expect(menu).toBe('icons');
        expect(sidebar).toContain('w-full');
        expect(sidebar).not.toContain('w-16');
    });

    it('has the same room on both sides of its icons, also when it scrolls down', () => {
        const { column } = draw(SETTINGS_MENU_FOLDS_BELOW - 1);
        expect(column).toContain('[scrollbar-gutter:stable_both-edges]');
        expect(column.filter((c) => /^p[xlr]-/.test(c))).toEqual([]);
    });

    it('CONTROL: with room it is the whole menu, as it was', () => {
        const { menu, column, sidebar } = draw(SETTINGS_MENU_FOLDS_BELOW + 1);
        expect(menu).toBe('full');
        expect(column).toEqual(expect.arrayContaining(['w-64', 'px-2']));
        expect(sidebar).toContain('w-full');
    });
});
