import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import type { AgentRow } from '../src/core/dashboard-view.js';

/**
 * THE DASHBOARD AS MARKUP.
 *
 * ## What this can and cannot prove — stated first, because the last build got this wrong
 *
 * It renders the real component with `react-dom/server` and asserts the string. That is a
 * claim about MARKUP: which cells exist, which are absent, the grid template, the row
 * heights, the order rows come out in. **It is not a claim that the surface looks right, fits
 * a 900px screen, or that clicking a row opens anything.** Those belong to the smoke path on
 * a VM — and four releases shipped on green suites exactly because somebody read a passing
 * render as a working window.
 *
 * No browser, no Electron, no jsdom. The house rule is absolute: nothing GUI runs on the
 * owner's desktop, and `renderToStaticMarkup` needs none of it.
 *
 * ## Every absence claim here carries a positive control
 *
 * "The context cell is absent" passes identically on a build that renders no context cell
 * ever. So each absence is asserted against a render that ALSO contains the present case —
 * usually the same render, two rows — and the assertions are COUNTS, because a spot-check on
 * one row passes while another row still leaks a zero.
 */

function row(over: Partial<AgentRow> = {}): AgentRow {
    return {
        id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'tynn',
        fidelity: 'declared', state: 'working', duration: '12m',
        ask: null, reason: null, fixes: [], step: '4/7', target: 'Passkey enrolment endpoint',
        activity: null, delivery: null, collaborators: 4, commsAgeSeconds: 8,
        contextUsed: null, contextSize: 200_000,
        ...over,
    };
}

const WORKSPACES = [{ id: 'tynn', path: 'C:/_Projects/tynn.ai' }, { id: 'fancy', path: 'C:/_Projects/fancy' }];

function render(rows: readonly AgentRow[], workspaces = WORKSPACES): string {
    return renderToStaticMarkup(
        <Dashboard rows={rows} workspaces={workspaces} onOpenAgent={() => {}} onAddAgent={() => {}} />,
    );
}

/** The markup of one agent row, sliced out so an assertion cannot accidentally read a sibling's. */
function rowHtml(html: string, id: string): string {
    const start = html.indexOf(`data-agent="${id}"`);
    expect(start, `row ${id} is in the markup`).toBeGreaterThan(-1);
    const root = html.lastIndexOf('<div', start);
    const tags = /<\/?div\b[^>]*>/g; tags.lastIndex = root;
    let depth = 0;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
        depth += tag[0].startsWith('</') ? -1 : 1;
        if (depth === 0) return html.slice(root, tags.lastIndex);
    }
    throw new Error(`row ${id} did not close`);
}

describe('the grid is the board\u2019s, exactly', () => {
    it('uses one column template for the header and for every agent row', () => {
        // The template is a single constant on purpose. Transcribing it twice is how a header
        // and its body drift by a few pixels and nobody can say when it started.
        // Tynn #769: the template is set ONCE, on the table, and the header, the list and every row are its subgrids - the
        // only way a content-sized name column lines up across rows.
        const html = render([row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })]);

        // ONE template. COUNT, not "contains" — a row carrying a template of its own would pass a `toContain`.
        expect(html.split('grid-template-columns:').length - 1).toBe(1);
        // 3 agent rows + the list + 1 column header, each a subgrid.
        expect(html.split('grid-cols-subgrid').length - 1).toBe(5);
    });

    it('keeps 32px agent rows and one 28px column header; the view header has its fixed lines, and the empty CTA may wrap', () => {
        const html = render([row({ id: 'a' }), row({ id: 'b' })]);

        expect(html).toMatch(/data-view-header=""[^>]*><div class="grid [^"]*grid-rows-\[2\.5rem_1\.75rem\] [^"]*@min-\[880px\]:flex @min-\[880px\]:h-10"/);
        expect(html.split(' h-8 ').length - 1).toBe(2);
        expect(html.split(' h-7 ').length - 1).toBe(1);
        expect(html).toContain('data-empty-workspace="fancy"');
        expect(html).not.toMatch(/class="[^"]*row[^"]*"(?![^>]*h-)/);
    });
});

describe('the sort order reaches the DOM', () => {
    it('emits all states in alphabetical agent-name order', () => {
        // The view-model is tested for this separately. This asserts the component does not
        // re-order, re-group or stably-sort it back to insertion order on the way out.
        const html = render([
            row({ id: 'idle-one', name: 'Charlie', state: 'idle' }),
            row({ id: 'remote-one', name: 'Bravo', state: 'remote', fidelity: 'remote' }),
            row({ id: 'working-one', name: 'Echo', state: 'working' }),
            row({ id: 'broken-one', name: 'Alpha', state: 'broken', fixes: ['Sign in to kimi'] }),
            row({ id: 'waiting-one', name: 'Delta', state: 'waiting', ask: 'Allow migrate --force?' }),
        ]);

        const order = [...html.matchAll(/data-agent="([^"]+)"/g)].map((m) => m[1]);
        expect(order).toEqual(['broken-one', 'remote-one', 'idle-one', 'waiting-one', 'working-one']);
    });
});

describe('a cell Genie cannot see is ABSENT, and the control proves the cell exists at all', () => {
    it('renders the context cell at 182k and nothing at 38k', () => {
        const html = render([
            row({ id: 'hot', contextUsed: 182_000 }),
            row({ id: 'cool', contextUsed: 38_000 }),
        ]);

        // PRESENT — the positive control. Without it, "cool has no context" passes on a build
        // that never renders context for anybody.
        expect(rowHtml(html, 'hot')).toContain('182k');
        expect(rowHtml(html, 'hot')).toContain('data-context-bar="bad"');

        // ABSENT — and absent means no bar and no label, not a dash and not a zero.
        expect(rowHtml(html, 'cool')).not.toContain('data-context-bar');
        expect(rowHtml(html, 'cool')).not.toMatch(/\d+k</);
    });

    it('renders no comms cell when the count could not be attributed, beside one that could', () => {
        const html = render([
            row({ id: 'known', collaborators: 4, commsAgeSeconds: 8 }),
            row({ id: 'unknown', collaborators: null }),
        ]);

        // PRESENT: the count, and the ActivityLight for a live edge.
        expect(rowHtml(html, 'known')).toContain('>4</span>');
        expect(rowHtml(html, 'known')).toContain('data-react-fancy-activity-light="live"');

        // ABSENT: no light, and above all no `0`.
        expect(rowHtml(html, 'unknown')).not.toContain('data-react-fancy-activity-light');
        expect(rowHtml(html, 'unknown')).not.toMatch(/>0</);
    });

    it('keeps the count and drops the LIGHT when the edge\u2019s recency is unobservable', () => {
        // The subtle one, and the reason `ActivityLight` takes `level: null` at all. A grey dot
        // would assert "quiet", which is a claim about a thing we did not see.
        const html = render([row({ id: 'undatable', collaborators: 4, commsAgeSeconds: null })]);
        const cell = rowHtml(html, 'undatable');

        expect(cell).toContain('>4</span>');
        expect(cell).not.toContain('data-react-fancy-activity-light');
    });

    it('gives an OBSERVED agent no comms cell, no context cell, and the word Active', () => {
        const html = render([
            row({ id: 'declared', state: 'working', contextUsed: 182_000 }),
            row({
                id: 'observed', fidelity: 'observed', state: 'working', target: null,
                activity: [3, 6, 4, 9], collaborators: 3, contextUsed: 190_000,
            }),
        ]);
        const observed = rowHtml(html, 'observed');

        expect(observed).toContain('Active');
        expect(observed).not.toContain('Working');
        // Activity bars instead of a target: a measurement where the other is a claim.
        expect(observed).toContain('data-activity="bars"');

        // Both cells absent even though the fixture HANDS IT numbers — a stale value from
        // elsewhere must not be able to present itself as a live reading.
        expect(observed).not.toContain('data-react-fancy-activity-light');
        expect(observed).not.toContain('data-context-bar');
        expect(observed).not.toContain('190k');

        // POSITIVE CONTROL in the same render: the declared row has both.
        expect(rowHtml(html, 'declared')).toContain('data-react-fancy-activity-light');
        expect(rowHtml(html, 'declared')).toContain('data-context-bar');
    });

    it('renders no zero ANYWHERE for an agent that has reported nothing', () => {
        // Not a spot-check: scan the whole row for a standalone zero in any cell. The failure
        // this guards against is a cell nobody thought about — a cost, a count, a diff stat —
        // quietly defaulting to 0 and reading as a measurement.
        const bare = render([row({
            id: 'fresh', state: 'idle', duration: null, step: null, target: null,
            collaborators: null, contextUsed: null, delivery: null,
        })]);

        expect([...rowHtml(bare, 'fresh').matchAll(/>\s*0\s*</g)]).toEqual([]);
        expect(rowHtml(bare, 'fresh')).not.toContain('\u2014');  // and no em-dash, which reads as zero

        // A measured zero is not drawn either (Tynn #769: a Comms column of zeros held the column open for nothing), while a
        // real count beside it IS: the positive control that the cell is there to hold one.
        const measured = render([row({ id: 'alone', collaborators: 0, commsAgeSeconds: null }), row({ id: 'pair', collaborators: 2, commsAgeSeconds: 8 })]);
        expect([...rowHtml(measured, 'alone').matchAll(/>\s*0\s*</g)]).toEqual([]);
        expect(rowHtml(measured, 'pair')).toContain('>2</span>');
    });
});

describe('the Dashboard resolves nothing', () => {
    it('carries no approve, deny or answer control \u2014 while still carrying fix buttons', () => {
        const html = render([
            row({ id: 'waiting-one', state: 'waiting', ask: 'Allow php artisan migrate --force?' }),
            row({ id: 'broken-one', state: 'broken', reason: 'Provider sign-in expired', fixes: ['Sign in to kimi'] }),
        ]);

        // The question is SHOWN, as the status detail. It is answered on its toast or its agent's row.
        expect(rowHtml(html, 'waiting-one')).toContain('Allow php artisan migrate --force?');
        // The only button on a row is the windows menu (Tynn #706): it opens windows, it resolves nothing.
        const withoutWindows = rowHtml(html, 'waiting-one').replace(/<button\b[^>]*data-windows-menu[\s\S]*?<\/button>/, '');
        expect(withoutWindows).not.toContain('<button');
        expect(rowHtml(html, 'waiting-one')).toContain('data-windows-menu="waiting-one"');

        // POSITIVE CONTROL: the surface does render buttons, so "no approve button" is not
        // passing on a build that renders no buttons at all. A broken row's fix route is not a
        // resolution — it repairs the agent, it does not answer for the human.
        expect(rowHtml(html, 'broken-one')).toContain('data-fix="Sign in to kimi"');
        expect(html).not.toMatch(/>(Approve|Deny|Allow|Answer)</);
    });
});

describe('workspaces', () => {
    it('offers Add agent on an empty workspace rather than leaving a blank', () => {
        const html = render([row({ id: 'a', workspaceId: 'tynn' })]);

        expect(html).toContain('data-add-agent="fancy"');
        expect(html).toContain('has no agents yet');
        // The populated one does not get the offer.
        expect(html).not.toContain('data-add-agent="tynn"');
    });

    it('names the workspace in each agent row and keeps nonzero census chips', () => {
        const html = render([
            row({ id: 'a', workspaceId: 'tynn' }),
            row({ id: 'b', workspaceId: 'tynn', state: 'waiting', ask: 'ok?' }),
        ]);

        expect(rowHtml(html, 'a')).toContain('tynn.ai');
        expect(rowHtml(html, 'b')).toContain('tynn.ai');
        expect(html).toMatch(/data-chip="waiting"[^>]*>[\s\S]*?1 waiting/);
        expect(html).not.toContain('0 broken');
    });

    it('renders twenty agents without collapsing any into a \u201c+n more\u201d', () => {
        // The density budget, asserted on the markup: a census that hides members is not a
        // census, so the count of rendered rows must equal the count handed in.
        const rows = Array.from({ length: 20 }, (_, i) =>
            row({ id: `a${i}`, workspaceId: i % 2 === 0 ? 'tynn' : 'fancy' }));
        const html = render(rows);

        expect([...html.matchAll(/data-agent="/g)]).toHaveLength(20);
        expect(html).not.toMatch(/\+\d+ more/);
    });
});

describe('header chips', () => {
    it('emits a chip per populated state and none for an empty one', () => {
        const html = render([
            row({ id: '1', state: 'waiting', ask: 'ok?' }),
            row({ id: '2', state: 'working' }),
            row({ id: '3', state: 'working' }),
        ]);

        expect(html).toContain('data-chip="waiting"');
        expect(html).toContain('1 waiting on you');
        expect(html).toContain('2 working');
        expect(html).not.toContain('data-chip="broken"');
    });
});

describe('the first run \u2014 found by opening the window, not by a test', () => {
    /**
     * The smoke path put a real window on a virtual screen and I looked at the screenshot. The
     * Dashboard rendered its header and its column headers over **a completely blank body**:
     * no workspaces, so no groups, so nothing at all.
     *
     * Every markup test here passed. They all handed the Dashboard workspaces, because that is
     * what a test author thinks to write — and the one state every new user sees first is the
     * one nobody fixtures.
     *
     * It fails the owner's acceptance bar outright: *"a person who has never used Genie, given
     * no instructions, reaches the Dashboard and opens an agent within 30 seconds."* There was
     * nothing on the screen to click.
     */
    it('offers a way IN when there are no workspaces at all', () => {
        const html = render([], []);

        expect(html).toContain('data-dashboard="first-run"');
        // It says what is true, and offers the one action that leads anywhere.
        expect(html).toContain('data-add-workspace');

        // And it does NOT draw a table with nothing in it: column headers over a void read as
        // a list that failed to load.
        expect(html).not.toContain('data-column-header');
    });

    it('draws the table the moment there IS a workspace, even an empty one', () => {
        // POSITIVE CONTROL. Without it, "first run shows no table" passes on a build that
        // never draws a table. An empty workspace is a different state: Genie knows where to
        // work, and the per-workspace row offers Add agent.
        const html = render([], [{ id: 'tynn', path: 'C:/_Projects/tynn.ai' }]);

        expect(html).not.toContain('data-dashboard="first-run"');
        // The columns every board has (no agent fills a target yet, so that column is not drawn: Tynn #769).
        expect([...html.matchAll(/data-column-header="([a-z]+)"/g)].map((m) => m[1])).toEqual(['agent', 'workspace', 'status']);
        expect(html).toContain('data-add-agent="tynn"');
    });

    it('says nothing about agent counts on a first run', () => {
        // No chips, no zeros, no "0 agents". There is nothing to count yet, and a strip of
        // zeros is furniture that teaches people to stop reading the strip.
        const html = render([], []);

        expect(html).not.toContain('data-chip=');
        expect([...html.matchAll(/>\s*0\s*</g)]).toEqual([]);
    });
});

describe('the column headers cannot spill out of their row', () => {
    it('truncates every one of them', () => {
        /**
         * Found by looking at a 1024px-wide Windows window: "Current target" wrapped onto two
         * lines, and the header row is a fixed 28px, so the second line spilled over the first
         * agent beneath it.
         *
         * Invisible at the 1440px the design board is drawn at — which is the only width I had
         * been looking at, and the reason this is a COUNT rather than a check on the one header
         * that happened to break. Any two-word label in a narrow column has the same problem.
         */
        const html = render([row()], [{ id: 'tynn', path: 'C:/x' }]);

        // The windows column's header is an icon (Tynn #706), not a label: its own cell, asserted in dashboard-windows-706.test.tsx.
        const headerRow = html.slice(html.indexOf('uppercase'), html.indexOf('data-dashboard-list=')).replace(/<div[^>]*data-column-header="windows"[\s\S]*?<\/div>/, '');
        const spans = [...headerRow.matchAll(/<span[^>]*>/g)];

        // One label per column the board draws (Tynn #769: this row fills Agent, Workspace, Status, Current target, Comms).
        expect(spans.map((s) => /data-column-header="([a-z]+)"/.exec(s[0])?.[1])).toEqual(['agent', 'workspace', 'status', 'target', 'comms']);
        expect(spans.filter((s) => !s[0].includes('truncate'))).toEqual([]);
    });

    it('keeps the header row at its stated 28px', () => {
        // The height is the other half: truncating is what KEEPS it at 28px under a label that
        // would otherwise wrap, so asserting the class without the height would miss the point.
        const html = render([row()], [{ id: 'tynn', path: 'C:/x' }]);
        expect(html).toContain(' h-7 ');
    });
});
