// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { partsAt, RAIL_FOLDED, RAIL_WIDTH } from '../src/core/narrow-window.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';

/**
 * THE SMOKE MEASURES THE RAIL, not something inside it (genie#1430 follow-up, 2026-11-02).
 *
 * `scripts/smoke-cdp.mjs` step 10 proves the stylesheet applied by measuring the rail at 208px (`w-52`). It used to read
 * the first `<nav>` — the rail itself, until the rail became react-fancy's Sidebar (#1430): now the rail is a container
 * (`data-rail`, `w-52`, a 1px right border, 8px padding each side) and the first `<nav>` is Sidebar's own landmark INSIDE
 * it, 208 − 1 − 16 = 191px. The rail did not shrink; the smoke measured the wrong element. The 208 stays.
 *
 * This reads the selector the smoke actually uses and checks, on the real rail, that it lands on the w-52 container.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

/**
 * A script, read by PATH: under happy-dom `URL` is happy-dom's, and `readFileSync(new URL(…, import.meta.url))` threw
 * "The URL must be of scheme file" on CI (ERR_INVALID_URL_SCHEME). test/mobile-scroll.test.tsx reads the same way.
 */
const script = (name: string) => readFileSync(join(__dirname, '../scripts', name), 'utf8');

/** The selector step 10 passes to querySelector, read from the smoke itself. */
function smokeRailSelector(): string {
    const smoke = script('smoke-cdp.mjs');
    const line = smoke.split('\n').find((l) => l.includes('const railWidth'));
    expect(line, 'the smoke still measures the rail (const railWidth)').toBeDefined();
    const sel = /querySelector\((["'])(.+?)\1\)/.exec(line!.replace(/\\"/g, '"'))?.[2];
    expect(sel, 'step 10 queries one selector').toBeDefined();
    return sel!;
}

/** The rail in a window of this width, from the app's own rule. */
const railAt = (width: number): number => (partsAt(null, width, { rail: true, chatInUse: false }).sidebarFolded ? RAIL_FOLDED : RAIL_WIDTH);
/** The rail as its icons, drawn. */
const drawFolded = (): void => act(() => root.render(
    <Sidebar route="genie://dashboard" deckCount={0} workspaces={[]} available={['dashboard', 'settings']} onNavigate={() => {}} railStorage={{ getItem: () => '1', setItem: () => {} }} />,
));

describe('step 10 of the smoke', () => {
    it('measures the rail container (w-52, 208px) — not a nav inside it', () => {
        act(() => root.render(
            <Sidebar route="genie://dashboard" deckCount={0} workspaces={[]} available={['dashboard', 'settings']} onNavigate={() => {}} railStorage={{ getItem: () => '0', setItem: () => {} }} />,
        ));
        const measured = host.querySelector(smokeRailSelector());
        expect(measured, 'the smoke’s selector finds an element in the rail').not.toBeNull();
        expect(measured!.classList.contains('w-52'), `the smoke measures <${measured!.tagName.toLowerCase()} class="${measured!.className}">`).toBe(true);
        // CONTROL: the element the old selector took is narrower than the rail — Sidebar's nav, inside the padding.
        const firstNav = host.querySelector('nav');
        expect(firstNav).not.toBeNull();
        expect(firstNav!.classList.contains('w-52')).toBe(false);
    });

    it('measures the rail as its icons too (w-12, 48px)', () => {
        drawFolded();
        expect(host.querySelector(smokeRailSelector())!.classList.contains('w-12')).toBe(true);
    });

    it('asserts exactly the width the rail has in its window: 208, or 48 as its icons below 1068 (never loosened)', () => {
        const smoke = script('smoke-cdp.mjs');
        expect(smoke).toContain('RAIL = windowWidth < 1068 ? 48 : 208;');
        expect(smoke).toMatch(/check\(railWidth === RAIL, `10\. the rail is /);
        for (const width of [720, 1024, 1067, 1068, 1280]) expect([width, width < 1068 ? 48 : 208]).toEqual([width, railAt(width)]);
    });
});

/*
 * THE LAYOUT SWEEP MEASURES THE SAME RAIL (scripts/layout-sweep.mjs, run right after the smoke in "a real window"): it read
 * the first <nav> too, and failed "the rail keeps its 208px — 191px" at every width on #1442's first CI run, after the smoke
 * itself had passed.
 */
describe('the layout sweep', () => {
    it('measures the rail container (w-52), the element its railWidth reads', () => {
        const line = script('layout-sweep.mjs').split('\n').find((l) => /const rail = document\.querySelector\(/.test(l));
        expect(line, 'the sweep still measures the rail (const rail = document.querySelector(…))').toBeDefined();
        const sel = /querySelector\((["'])(.+?)\1\)/.exec(line!)?.[2];
        expect(sel, 'the sweep queries one selector').toBeDefined();
        act(() => root.render(
            <Sidebar route="genie://dashboard" deckCount={0} workspaces={[]} available={['dashboard', 'settings']} onNavigate={() => {}} railStorage={{ getItem: () => '0', setItem: () => {} }} />,
        ));
        const measured = host.querySelector(sel!);
        expect(measured, 'the sweep’s selector finds an element in the rail').not.toBeNull();
        expect(measured!.classList.contains('w-52'), `the sweep measures <${measured!.tagName.toLowerCase()} class="${measured!.className}">`).toBe(true);
    });

    it('asserts exactly the width the rail has at each width it looks at (never loosened)', () => {
        const sweep = script('layout-sweep.mjs');
        const at = Object.fromEntries([.../const RAIL_AT = \{(.+?)\};/.exec(sweep)![1]!.matchAll(/(\d+): (\d+)/g)].map((m) => [m[1], Number(m[2])]));
        expect(Object.keys(at)).toEqual(/const WIDTHS = \[(.+?)\];/.exec(sweep)![1]!.split(', '));
        expect(at).toEqual(Object.fromEntries(Object.keys(at).map((width) => [width, railAt(Number(width))])));
        expect(sweep).toMatch(/check\(result\.railWidth === RAIL_AT\[width\], /);
    });
});
