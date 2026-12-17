import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import * as view from '../src/core/dashboard-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';

/**
 * THE DASHBOARD TABLE GIVES ITS WIDTH TO WHAT IS THERE (Tynn #769; the owner, 2026-11-29, a ~1130 px window with ~20 agents:
 * "this is poor design, so much wasted space and cutoff data"). The AGENT column cut every name to a letter because the
 * account's address sat beside it on every row; Latest delivery and Context were empty on every row; Comms was a column of
 * zeros; Workspace and Current target were cut.
 *
 * The contract, as markup (react-dom/server: no browser on this desktop). Whether a name really fits at 1130 px is a LAYOUT
 * claim, measured in a real window on an Azure VM by scripts/dashboard-table-cdp.mjs; what is checked here is what makes it
 * true: the name's track is sized to its content (`max-content`) on ONE grid that the header and every row share (subgrid),
 * nothing else in the name's cell is text, and a column no row fills is not drawn. Fixture names only: no person, no address.
 */

const ACCOUNT = 'work-account@example.test';
const NAMES = [
    'release-captain', 'migration-shepherd', 'billing-reconciler', 'docs-gardener', 'flaky-test-hunter',
    'perf-budget-keeper', 'dependency-wrangler', 'onboarding-guide', 'security-sentinel', 'api-contract-keeper',
    'design-system-steward', 'localization-scout', 'search-indexer', 'payments-auditor', 'mobile-shell-builder',
    'changelog-writer', 'infra-cost-watcher', 'accessibility-checker', 'schema-cartographer', 'incident-scribe',
];
const WORKSPACES = [
    { id: 'northwind', name: 'Operation Northwind Platform', path: '/work/northwind' },
    { id: 'storefront', name: 'Atlas Web Storefront Rewrite', path: '/work/storefront' },
    { id: 'docs', name: 'lumen-docs-and-guides', path: '/work/docs' },
    { id: 'api', name: 'orbit-api', path: '/work/api' },
];

function row(i: number, over: Partial<AgentRow> = {}): AgentRow {
    return {
        id: `agent_${i}`, name: NAMES[i % NAMES.length]!, provider: 'claude', workspaceId: WORKSPACES[i % WORKSPACES.length]!.id,
        fidelity: 'declared', state: 'working', duration: '3m', ask: null, reason: null, fixes: [], step: '2/9',
        target: `NOW: engine release notes for the ${NAMES[i % NAMES.length]} lane, then the changelog`,
        activity: null, delivery: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: 200_000,
        account: { label: ACCOUNT },
        ...over,
    };
}
/** The owner's board: twenty agents, nothing delivered, no context warning, no collaborators. */
const BOARD = NAMES.map((_, i) => row(i));

const render = (rows: readonly AgentRow[]) => renderToStaticMarkup(
    <Dashboard rows={rows} workspaces={WORKSPACES} onOpenAgent={() => {}} onAddAgent={() => {}} onOpenWorkspace={() => {}} onOpenTerminalWindow={() => {}} />,
);
/** One element's markup, by an attribute that starts it, to its matching close tag. */
function element(html: string, marker: string, from = 0): string {
    const at = html.indexOf(marker, from);
    expect(at, `${marker} is in the markup`).toBeGreaterThan(-1);
    const root = html.lastIndexOf('<', at);
    const tag = /^<(\w+)/.exec(html.slice(root))![1]!;
    const tags = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'g'); tags.lastIndex = root;
    let depth = 0;
    for (let t = tags.exec(html); t; t = tags.exec(html)) {
        if (!t[0].endsWith('/>')) depth += t[0].startsWith('</') ? -1 : 1;
        if (depth === 0) return html.slice(root, tags.lastIndex);
    }
    throw new Error(`${marker} did not close`);
}
// The text between the tags, its entities decoded in one pass (React's static markup escapes `<` in text, so every `<` opens a
// tag). Not a sanitizer: it reads markup this test rendered itself.
const text = (html: string) => html.split('<').map((part, i) => (i === 0 ? part : part.slice(part.indexOf('>') + 1))).join('')
    .replace(/&(amp|#x27);/g, (_, entity: string) => (entity === 'amp' ? '&' : "'")).trim();
const headers = (html: string) => [...html.matchAll(/data-column-header="([a-z]+)"/g)].map((m) => m[1]);
const cells = (html: string, column: string) => html.split(`data-column="${column}"`).length - 1;

describe('the agent NAME gets the width first (Tynn #769)', () => {
    it('the name column is sized to its content, on one grid the header and all twenty rows share', () => {
        const html = render(BOARD);
        const table = element(html, 'data-dashboard-table');
        // ONE template, on the table; the header and every row take its tracks (subgrid), so a content-sized column lines up.
        expect(table.match(/grid-template-columns:/g)).toHaveLength(1);
        expect(/grid-template-columns:([^;"]+)/.exec(table)![1]!.trim().split(/\s+(?![^(]*\))/)[0]).toBe('max-content');
        expect(html.split('grid-cols-subgrid').length - 1).toBe(1 /* header */ + 1 /* the list */ + BOARD.length);
    });

    it('the name cell holds the whole name and no other words: the account is its provider logo, the address on hover', () => {
        const html = render(BOARD);
        for (const r of BOARD) {
            const agent = element(html, 'data-column="agent"', html.indexOf(`data-agent="${r.id}"`));
            expect(text(agent)).toBe(r.name);
            expect(agent).toMatch(new RegExp(`data-agent-name=""[^>]*title="${r.name}"|title="${r.name}"[^>]*data-agent-name=""`));
            expect(agent).toMatch(/data-provider-logo="claude"[^>]*title="[^"]*work-account@example\.test|title="[^"]*work-account@example\.test[^"]*"[^>]*data-provider-logo="claude"/);
        }
        // The address is nowhere on the board as text.
        expect(text(html)).not.toContain(ACCOUNT);
    });

    it('an account the agent moves off (or stays on) is the logo in the warning colour, the words in its tooltip', () => {
        const html = render([row(0, { account: { label: ACCOUNT, movesTo: 'other@example.test' } }), row(1)]);
        const moving = element(html, 'data-column="agent"', html.indexOf('data-agent="agent_0"'));
        // The logo's own opening tag, whatever order React writes its attributes in.
        const logo = /<span[^>]*data-provider-logo="claude"[^>]*>/.exec(moving)![0];
        expect(logo).toMatch(/title="[^"]*On work-account@example\.test until idle, then other@example\.test"/);
        expect(logo).toMatch(/class="[^"]*text-\[var\(--warning\)\]/);
        // CONTROL: the agent that stays put is not in the warning colour.
        expect(element(html, 'data-column="agent"', html.indexOf('data-agent="agent_1"'))).not.toContain('--warning');
        expect(text(html)).not.toContain('other@example.test');
    });
});

describe('a column no row fills is not drawn (Tynn #769)', () => {
    it("the owner's board: no Latest delivery, no Comms, no Context column, and no cell for them", () => {
        const html = render(BOARD);
        expect(headers(html)).toEqual(['agent', 'workspace', 'status', 'target', 'windows']);
        expect(text(element(html, 'data-dashboard-columns'))).not.toMatch(/Latest delivery|Comms|Context/);
        for (const column of ['delivery', 'comms', 'context']) expect(cells(html, column), column).toBe(0);
        // CONTROL: the columns that ARE filled have a cell on every row.
        for (const column of ['agent', 'workspace', 'status', 'target']) expect(cells(html, column), column).toBe(BOARD.length);
        expect(/grid-template-columns:([^;"]+)/.exec(html)![1]!.trim().split(/\s+(?![^(]*\))/)).toHaveLength(5);
    });

    it('CONTROL: one row with a delivery, collaborators and a context warning brings each column back, a cell on every row', () => {
        const filled = row(3, {
            delivery: { kind: 'commit', main: 'a1b2c3d', sub: 'Release notes', plus: 12, minus: 3, age: '4m' },
            collaborators: 3, commsAgeSeconds: 10, contextUsed: 170_000,
        });
        const html = render([...BOARD.slice(0, 3), filled, ...BOARD.slice(4)]);
        expect(headers(html)).toEqual(['agent', 'workspace', 'status', 'target', 'delivery', 'comms', 'context', 'windows']);
        for (const column of ['delivery', 'comms', 'context']) expect(cells(html, column), column).toBe(BOARD.length);
        expect(/grid-template-columns:([^;"]+)/.exec(html)![1]!.trim().split(/\s+(?![^(]*\))/)).toHaveLength(8);
    });

    it('a zero count shows nothing: no "0" in any Comms cell, while a real count still shows', () => {
        const html = render([row(0, { collaborators: 0 }), row(1, { collaborators: 4, commsAgeSeconds: 10 })]);
        expect(text(element(html, 'data-column="comms"', html.indexOf('data-agent="agent_0"')))).toBe('');
        expect(text(element(html, 'data-column="comms"', html.indexOf('data-agent="agent_1"')))).toBe('4');
        expect(view.commsOf(row(0, { collaborators: 0 }))).toBeNull();
        expect(view.commsOf(row(0, { collaborators: 4, commsAgeSeconds: 10 }))).toEqual({ count: 4, level: 'live' });
    });

    it('no window opener on any row: no windows column either', () => {
        const html = renderToStaticMarkup(<Dashboard rows={BOARD} workspaces={WORKSPACES} onOpenAgent={() => {}} onAddAgent={() => {}} scopeWorkspaceId="elsewhere" />);
        expect(headers(html)).toEqual(['agent', 'workspace', 'status', 'target']);
        expect(cells(html, 'windows')).toBe(0);
    });
});

describe('Workspace and Current target take the freed width, and say the whole text where they still cut (Tynn #769)', () => {
    it('the target column takes the largest share; workspace grows to its name up to a cap', () => {
        const tracks = view.dashboardGridTemplate(view.dashboardColumns(BOARD, { windows: true })).split(/\s+(?![^(]*\))/);
        // Workspace never collapses to nothing while it is drawn (the first Azure run measured it at 0 px): a 6rem floor, then
        // as wide as its name; the name itself is capped at 16rem in the cell, with its tooltip.
        expect(tracks[1]).toBe('minmax(6rem,max-content)');
        const fr = (t: string) => Number(/([\d.]+)fr/.exec(t)?.[1] ?? 0);
        expect(fr(tracks[3]!)).toBeGreaterThan(fr(tracks[2]!));
        expect(element(render(BOARD), 'data-open-workspace=')).toMatch(/max-w-\[16rem\]/);
    });

    it('every workspace name and every target text has its whole text as a tooltip', () => {
        const html = render(BOARD);
        for (const r of BOARD) {
            const at = html.indexOf(`data-agent="${r.id}"`);
            const ws = WORKSPACES.find((w) => w.id === r.workspaceId)!;
            expect(element(html, 'data-column="workspace"', at)).toContain(`title="${ws.name}"`);
            expect(element(html, 'data-column="target"', at)).toContain(`title="${r.target}"`);
        }
    });
});

/**
 * THE BOARD BESIDE GENIE'S CHAT (Tynn #769, found by the first Azure run): genie's chat pane is on every page, so at a
 * 1130 px window the board itself is about 400 px wide. The fixed grid overflowed it by 368 px; a whole name plus every
 * column cannot fit. So the board measures its own width and draws the columns that fit, dropping the least needed first
 * (Latest delivery, Context, Comms, the windows menu; below ~600 px Current target, then Workspace). Agent and Status always stay. Unknown
 * width (server render, a test with no layout) = every filled column.
 */
describe('a narrow board drops columns rather than cut the name or scroll sideways (Tynn #769)', () => {
    const ALL = ['agent', 'workspace', 'status', 'target', 'delivery', 'comms', 'context', 'windows'] as const;
    const names = NAMES;
    it('wide enough: every filled column stays', () => {
        expect(view.fitColumns(ALL, { width: 1400, names })).toEqual(ALL);
    });
    it('beside the chat (~400 px): agent and status, nothing that would not fit', () => {
        const fit = view.fitColumns(ALL, { width: 402, names });
        expect(fit.slice(0, 1)).toEqual(['agent']);
        expect(fit).toContain('status');
        expect(fit).not.toContain('delivery');
        expect(fit).not.toContain('comms');
        expect(fit).not.toContain('context');
        // What is drawn fits: the agent's estimate, each kept column's minimum, the gaps and the row's padding.
        expect(view.columnsMinPx(fit, names)).toBeLessThanOrEqual(402);
    });
    it("the owner's board (~1130 px): every filled column stays; at ~600 px Workspace, Status and Current target all still stay", () => {
        expect(view.fitColumns(ALL, { width: 1130, names })).toEqual(ALL);
        for (const width of [600, 620, 700]) {
            const fit = view.fitColumns(ALL, { width, names });
            for (const kept of ['agent', 'workspace', 'status', 'target']) expect(fit, `${kept} at ${width}`).toContain(kept);
        }
    });
    it('the drop order: delivery first, then context, comms, windows; below ~600 px Current target, then Workspace', () => {
        const widths = [2000, 1000, 900, 800, 700, 600, 500, 450, 400, 350, 300];
        const seen = widths.map((width) => view.fitColumns(ALL, { width, names }));
        const order = ['delivery', 'context', 'comms', 'windows', 'target', 'workspace'];
        // As the board narrows, a column once dropped stays dropped, and none goes before one earlier in the order.
        for (let i = 1; i < seen.length; i++) for (const c of seen[i]!) expect(seen[i - 1]).toContain(c);
        for (const fit of seen) {
            const dropped = order.filter((c) => !fit.includes(c as never));
            expect(dropped).toEqual(order.slice(0, dropped.length));
        }
        // CONTROL: the range really does drop all six somewhere.
        expect(seen.at(-1)).toEqual(['agent', 'status']);
    });
    it('a column the board does not draw is not brought back by fitting', () => {
        expect(view.fitColumns(['agent', 'workspace', 'status'], { width: 2000, names })).toEqual(['agent', 'workspace', 'status']);
    });
    it('width unknown: every filled column (the server render above)', () => {
        expect(view.fitColumns(ALL, { width: null, names })).toEqual(ALL);
    });
});

describe('a dropped column is dropped from every row too (Tynn #769, found by the Azure run: rows wrapped)', () => {
    const at = (boardWidth: number) => renderToStaticMarkup(
        <Dashboard rows={BOARD} workspaces={WORKSPACES} onOpenAgent={() => {}} onAddAgent={() => {}} onOpenWorkspace={() => {}} onOpenTerminalWindow={() => {}} boardWidth={boardWidth} />,
    );
    /** Each row's own cells: the direct children of its opening tag, by their data-column. */
    const rowColumns = (html: string, id: string) => {
        const row = element(html, `data-agent="${id}"`);
        const inner = row.slice(row.indexOf('>') + 1, -'</div>'.length);
        const out: string[] = [];
        let depth = 0;
        for (const tag of inner.matchAll(/<\/?div\b[^>]*>/g)) {
            if (tag[0].startsWith('</')) { depth -= 1; continue; }
            if (depth === 0) out.push(/data-column="([a-z]+)"/.exec(tag[0])?.[1] ?? '?');
            if (!tag[0].endsWith('/>')) depth += 1;
        }
        return out;
    };
    it('beside the chat (402 px): the header and every row draw the same columns, and no workspace cell', () => {
        const html = at(402);
        expect(headers(html)).toEqual(['agent', 'status']);
        for (const r of BOARD) expect(rowColumns(html, r.id), r.id).toEqual(['agent', 'status']);
        expect(cells(html, 'workspace')).toBe(0);
    });
    it('CONTROL: wider (620 px), Workspace comes back, on the header and on every row', () => {
        const html = at(620);
        expect(headers(html)).toContain('workspace');
        for (const r of BOARD) expect(rowColumns(html, r.id), r.id).toEqual(headers(html));
    });
});

describe('the edge tracks hold the row edge (Tynn #769, found by the Azure run at 1130 px)', () => {
    it('the first and the last track are sized to their content, so the row padding the subgrid hands them fits', () => {
        // In a subgrid the row's own padding (pl-7 + its border, pr-5) is added to the items in its FIRST and LAST tracks. A
        // fixed last track (1.75rem) could not grow for it: the windows cell measured 8 px with its button spilling out.
        for (const windows of [true, false]) {
            const tracks = view.dashboardGridTemplate(view.dashboardColumns(BOARD, { windows })).split(/\s+(?![^(]*\))/);
            expect(tracks[0], `first, windows=${windows}`).toBe('max-content');
            // Content-sized, or a share of what is left (its text truncates in it): never a fixed length.
            expect(tracks.at(-1), `last, windows=${windows}`).toMatch(/max-content|\dfr/);
            expect(tracks.at(-1), `last, windows=${windows}`).not.toMatch(/^[\d.]+(px|rem)$/);
        }
        // CONTROL: a middle track is still a share of what is left.
        expect(view.dashboardGridTemplate(view.dashboardColumns(BOARD, { windows: true }))).toMatch(/\dfr/);
    });
});
