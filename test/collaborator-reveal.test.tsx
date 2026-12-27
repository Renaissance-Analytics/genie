import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { dashboardAction } from '../src/core/keys.js';
import { revealOf } from '../src/core/reveal.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';

/**
 * THE COLLABORATOR REVEAL (§4.1) — in the table, never a popover. Hovering an agent's comms cell (or `C` on the row
 * cursor): its peers stay in place, the rest dims to .32, the flight paths (test/comms-arcs-dashboard.test.tsx) join the row to each peer — a 2px violet left border marks the row and each
 * peer. No cell changes what it holds, so no column changes its width (Tynn #1376). Peers come from the row's measured links
 * (AgentInbox); a row with no links reveals nothing. The global graph is never drawn.
 */
function row(over: Partial<AgentRow>): AgentRow {
    return {
        id: 'x', name: 'x', provider: 'claude', workspaceId: 'tynn', fidelity: 'declared', state: 'working', duration: '3m',
        ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null,
        collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null, links: [],
        ...over,
    };
}
const rows: AgentRow[] = [
    row({ id: 'kai', name: 'kai', collaborators: 2, commsAgeSeconds: 8, links: [{ peer: 'wren', count: 14, ageSeconds: 8 }, { peer: 'moth', count: 3, ageSeconds: 120 }] }),
    row({ id: 'atlas', name: 'atlas' }),
    row({ id: 'wren', name: 'wren', collaborators: 1, commsAgeSeconds: 8, links: [{ peer: 'kai', count: 14, ageSeconds: 8 }] }),
    row({ id: 'moth', name: 'moth', workspaceId: 'fancy', collaborators: 1, commsAgeSeconds: 120, links: [{ peer: 'kai', count: 3, ageSeconds: 120 }] }),
];

describe('revealOf', () => {
    it('the focus and its peers on the board, each with its link; live within 30 s', () => {
        expect(revealOf(rows, 'kai')).toEqual({ focus: 'kai', peers: { wren: { count: 14, ageSeconds: 8, live: true }, moth: { count: 3, ageSeconds: 120, live: false } } });
        expect(revealOf(rows, 'atlas')).toBeNull();
        expect(revealOf(rows, null)).toBeNull();
    });
});

describe('the board', () => {
    const render = (revealId: string | null) =>
        renderToStaticMarkup(<Dashboard rows={rows} workspaces={[{ id: 'tynn', path: '/w/tynn' }, { id: 'fancy', path: '/w/fancy' }]} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} revealId={revealId} />);

    it('marks the focus and its peers, dims the rest, and draws no gutter lanes (the flight paths replaced them, Tynn #750)', () => {
        const html = render('kai');
        expect(html).toMatch(/data-agent="kai"[^>]*data-reveal="focus"/);
        expect(html).toMatch(/data-agent="wren"[^>]*data-reveal="peer"/);
        expect(html).toMatch(/data-agent="atlas"[^>]*data-reveal="dim"[^>]*style="[^"]*opacity:0.32/);
        expect(html).not.toContain('data-lane=');
        expect(html).not.toMatch(/role="(dialog|tooltip)"/);
    });

    it('without a reveal nothing is dimmed, marked or drawn (positive control above)', () => {
        const html = render(null);
        expect(html).not.toContain('data-reveal=');
        expect(html).not.toContain('data-lane=');
    });

    it('no comms cell changes while it is shown: each keeps its icon and its number, so the table stays still (Tynn #1376)', () => {
        const cells = (html: string) => html.split('<div data-column="comms"').slice(1).map((rest) => rest.split('<div data-column=')[0]);
        const still = cells(render(null)), shown = cells(render('kai'));
        expect(still).toHaveLength(rows.length);
        expect(still.filter((cell) => cell!.includes('>2</span>'))).toHaveLength(1);
        expect(shown).toEqual(still);
    });

    it('C toggles the reveal on the row cursor; never while typing', () => {
        expect(dashboardAction({ key: 'c', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, typing: false })).toBe('reveal');
        expect(dashboardAction({ key: 'C', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, typing: false })).toBe('reveal');
        expect(dashboardAction({ key: 'c', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, typing: true })).toBeNull();
    });
});
