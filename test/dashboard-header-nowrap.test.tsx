import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';

const row: AgentRow = { id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'release-beta34', fidelity: 'declared', state: 'idle', duration: null,
    ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null };
const html = (rows: readonly AgentRow[] = [row]) => renderToStaticMarkup(<Dashboard rows={rows} workspaces={[{ id: 'release-beta34', name: 'release-beta34', path: 'C:/Users/genie/work/a-long-workspace-folder-name/release-beta34' }]} onOpenAgent={() => {}} onAddAgent={() => {}} onOpenWorkspace={() => {}} />);
/** The header row's labels, each a truncated span (the windows column's header is an icon). */
const labels = (markup: string) => {
    const header = /<div data-dashboard-columns=""[^>]* h-7[^>]*>([\s\S]*?)<div data-dashboard-list/.exec(markup);
    expect(header).not.toBeNull();
    return [...header![1]!.matchAll(/<span data-column-header="[a-z]+" class="truncate">([^<]+)<\/span>/g)].map((match) => match[1]);
};
describe('the flat Dashboard headers and workspace column hold one line', () => {
    it('has one truncated label per column the board draws, in one fixed-height header, with no grouping headers', () => {
        // Tynn #769: a column no row fills is not drawn. This agent fills Agent, Workspace and Status only.
        const markup = html();
        expect(labels(markup)).toEqual(['Agent', 'Workspace', 'Status']);
        expect(markup).not.toContain('data-workspace-head'); expect(markup).not.toContain('data-status-group');
        // CONTROL: a row that fills every column brings every label back.
        const full = html([row, { ...row, id: 'a2', name: 'wren', target: 'Ship it', delivery: { kind: 'commit', main: 'abc1234', sub: null, plus: null, minus: null, age: '1m' }, collaborators: 2, commsAgeSeconds: 8, contextUsed: 170_000, contextSize: 200_000 }]);
        expect(labels(full)).toEqual(['Agent', 'Workspace', 'Status', 'Current target', 'Latest delivery', 'Comms', 'Context']);
    });
    it('lets a long workspace label truncate while retaining its full tooltip', () => {
        const markup = html();
        expect(markup).toMatch(/data-column="workspace"[^>]*class="[^"]*min-w-0/);
        expect(markup).toContain('title="release-beta34"');
        expect(markup).toMatch(/data-open-workspace="release-beta34"[^>]*class="[^"]*min-w-0|class="[^"]*min-w-0[^>]*data-open-workspace="release-beta34"/);
    });
});
