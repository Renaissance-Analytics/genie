import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_WORDS } from '../src/core/address.js';
import { parseRoute, WORKSPACE_VIEWS } from '../src/core/route.js';
import { NAV_GROUPS } from '../src/core/settings-nav.js';
import { parseTabs } from '../src/core/workspace-tabs.js';
import { AccountsHost } from '../src/main/accounts-host.js';
import { NO_PAGE, PAGES, WIDTHS } from '../scripts/lived-in/pages.mjs';
import { AGENTS, SECOND_ID, seedLivedIn, SHOP, TABS } from '../scripts/lived-in/world.mjs';

/** The walk shows every page Genie has (Tynn #1665): one that is not in its list is looked at by nobody. */
const routes = PAGES.map((p) => parseRoute(p.route));

describe('the list of the walk', () => {
    it('has every word of an address that is a page', () => {
        // Genie's own agent has a page under its name.
        const shown = new Set([...routes.map((r) => r.surface as string), 'genie', ...Object.keys(NO_PAGE)]);
        expect(PAGE_WORDS.filter((word) => !shown.has(word))).toEqual([]);
        expect(PAGES.some((p) => p.route.startsWith('genie://agent/genie'))).toBe(true);
    });
    it('has every section of Settings', () => {
        const shown = new Set(routes.flatMap((r) => (r.surface === 'settings' ? [r.section] : [])));
        expect(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id)).filter((id) => !shown.has(id))).toEqual([]);
    });
    it('has every view of a workspace, and a tab of its own', () => {
        const shown = new Set(routes.flatMap((r) => (r.surface === 'workspace' ? [r.view] : [])));
        expect(WORKSPACE_VIEWS.filter((view) => !shown.has(view))).toEqual([]);
        expect([...shown].filter((view) => view.startsWith('tab:')).map((view) => view.slice(4)).every((id) => TABS.tabs.some((t) => t.id === id))).toBe(true);
    });
    it('names each once, and none leads to the Dashboard by mistake', () => {
        expect(new Set(PAGES.map((p) => p.id)).size).toBe(PAGES.length);
        expect(PAGES.filter((p) => parseRoute(p.route).surface === 'dashboard' && !p.route.startsWith('genie://dashboard')).map((p) => p.id)).toEqual([]);
    });
    it('is walked at the four sizes, on both systems', () => {
        expect(WIDTHS.map(([width]) => width)).toEqual([480, 760, 1000, 1440]);
        for (const file of ['scripts/ci/linux.sh', 'scripts/ci/windows.ps1']) expect(readFileSync(file, 'utf8')).toContain('node scripts/lived-in-pages-cdp.mjs');
    });
    it('takes its widths from the window itself, and says which it could not', () => {
        const walk = readFileSync('scripts/lived-in-pages-cdp.mjs', 'utf8') + readFileSync('scripts/lived-in/open.mjs', 'utf8');
        expect(walk).not.toContain('setDeviceMetricsOverride');
        expect(walk).toMatch(/sizer[(][{].*, screen [}][)]/);
        // The screen is that large before Genie starts: a window that is up while it changes keeps to the small one for a while.
        expect(walk.indexOf('const screen = screenFor(1920, 1080);')).toBeGreaterThan(0);
        expect(walk.indexOf('const screen = screenFor(1920, 1080);')).toBeLessThan(walk.indexOf('app = launch('));
        expect(walk).toMatch(/check[(]widths[.]ok, 'real-widths'/);
    });
});

describe('the workspace it walks through', () => {
    it('has tabs Genie takes as they are, and more agents than fit a bar', () => {
        expect(parseTabs(JSON.stringify(TABS))).toEqual(TABS);
        expect(Object.values(AGENTS)).toHaveLength(10);
        expect(PAGES.filter((p) => p.route.includes(`workspace/${SHOP}`)).length).toBeGreaterThan(8);
    });
    it('has accounts Genie reads: its host does not start with one it cannot', async () => {
        const root = mkdtempSync(join(tmpdir(), 'lived-in-')), home = join(root, 'home'), genie = join(home, '.genie');
        try {
            mkdirSync(join(genie, 'runtime'), { recursive: true });
            seedLivedIn({ root, home, genie, env: {} });
            const host = await AccountsHost.open({ root: genie, legacyHomes: { claude: join(home, '.claude'), codex: join(home, '.codex') } });
            expect(host.get(SECOND_ID)?.provider).toBe('claude');
        } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    });
});
