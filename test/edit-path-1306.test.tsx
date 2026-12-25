// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileEditFact, StreamEvent } from '../src/core/stream-event.js';
import { LedgerRowCache, ledgerRow, type TimedEvent } from '../src/core/stream-view.js';
import { activityFeed } from '../src/core/activity-feed.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { workspaceDashboard } from '../src/core/workspace-dashboard.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import { Stream } from '../src/renderer/components/Stream.js';
import { TurnCards } from '../src/renderer/components/TurnCards.js';
import { WorkspaceDashboard } from '../src/renderer/components/WorkspaceDashboard.js';

/**
 * AN EDITED FILE IS SAID BY ITS PATH FROM THE WORKSPACE, AND ITS NAME IS NEVER CUT (Tynn #1306). At 1440 px the row of an edit
 * said `D:\projects\gen…`: the same words for every file. The drawn pixels are measured in the real app
 * (scripts/agent-narrow-cdp.mjs).
 */
const edit = (over: { file?: string; edits?: readonly Partial<FileEditFact>[] }): TimedEvent => ({
    id: 'e1', at: 1_000,
    event: {
        kind: 'tool', toolCallId: 't1', name: 'Edit', title: 'Edit', toolKind: 'edit', status: 'completed',
        rawInput: over.file === undefined ? null : { file_path: over.file, old_string: 'one', new_string: 'two' },
        ...(over.edits ? { edits: over.edits.map((e) => ({ kind: 'update', plus: 1, minus: 0, diff: '', ...e })) } : {}),
    } as unknown as StreamEvent,
});
/** What the row says: its words, the part of them that is never cut, and what hovering says. */
const said = (row: TimedEvent, root?: string) => { const r = ledgerRow(row, { root }); return [r.main, r.main.slice(r.fileAt), r.title]; };

describe('what an edit is called', () => {
    it('a file in the workspace: its path from there; the whole path on hover', () => {
        expect(said(edit({ file: '/w/docs/src/core/agent-columns.ts' }), '/w/docs')).toEqual(['src/core/agent-columns.ts', 'agent-columns.ts', '/w/docs/src/core/agent-columns.ts']);
        expect(said(edit({ file: 'C:\\w\\docs\\src\\notes.md' }), 'C:\\w\\docs')).toEqual(['src\\notes.md', 'notes.md', 'C:\\w\\docs\\src\\notes.md']);
        expect(said(edit({ file: '/w/docs/notes.md' }), '/w/docs')).toEqual(['notes.md', 'notes.md', '/w/docs/notes.md']);
    });

    it('a file outside it keeps its whole path, also one that only begins like it or climbs out of it', () => {
        for (const file of ['/etc/hosts', '/w/docs-old/notes.md', '/w/docs/../other/notes.md']) expect(said(edit({ file }), '/w/docs').slice(0, 1)).toEqual([file]);
    });

    it('with no workspace known it is the whole path, and its name is still the part that stays', () => {
        expect(said(edit({ file: '/w/docs/notes.md' }))).toEqual(['/w/docs/notes.md', 'notes.md', '/w/docs/notes.md']);
    });

    it('an edit reported as a list of files: each path from the workspace, how many more, and a move to its new name', () => {
        expect(said(edit({ edits: [{ path: '/w/docs/src/a.ts' }, { path: '/w/docs/src/b.ts' }] }), '/w/docs').slice(0, 2)).toEqual(['src/a.ts and 1 more file', 'a.ts and 1 more file']);
        expect(said(edit({ edits: [{ path: '/w/docs/src/a.ts', movePath: '/w/docs/lib/b.ts' }] }), '/w/docs').slice(0, 2)).toEqual(['src/a.ts → lib/b.ts', 'b.ts']);
    });

    it('an edit that names no file says what it said', () => {
        const row = ledgerRow(edit({}), { root: '/w/docs' });
        expect([row.main, row.fileAt, row.title]).toEqual(['Edit', undefined, undefined]);
    });

    it('a kept row is said anew once the workspace is known', () => {
        const cache = new LedgerRowCache(), row = edit({ file: '/w/docs/src/a.ts' });
        expect(cache.row(row, {}).main).toBe('/w/docs/src/a.ts');
        const now = cache.row(row, { root: '/w/docs' });
        expect(now.main).toBe('src/a.ts');
        expect(cache.row(row, { root: '/w/docs' })).toBe(now);
    });
});

describe('how it is drawn', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const classes = (selector: string) => (host.querySelector(selector)?.getAttribute('class') ?? '').split(/\s+/);
    const row = edit({ file: '/w/docs/src/core/agent-columns.ts' });
    const parts = () => [host.querySelector('[data-folder]')?.textContent, host.querySelector('[data-file]')?.textContent, host.querySelector('[data-main]')?.getAttribute('title')];

    it('in the Stream: the folder gives way, the file’s name does not', () => {
        act(() => root.render(<Stream rows={[row]} lanes={null} at={null} selectedId={null} onSelect={() => {}} root="/w/docs" />));
        expect(parts()).toEqual(['src/core/', 'agent-columns.ts', '/w/docs/src/core/agent-columns.ts']);
        expect(classes('[data-folder]')).toEqual(expect.arrayContaining(['truncate', 'min-w-0']));
        // It gives up nothing while the folder still can (a hair less, and it broke at its hyphen); longer than the whole column it goes on to a second line, never out of sight.
        expect(classes('[data-file]')).toEqual(expect.arrayContaining(['shrink-0', 'max-w-full', 'whitespace-normal', '[overflow-wrap:anywhere]']));
        expect(classes('[data-file]')).not.toContain('truncate');
        expect(classes('[data-main]')).not.toContain('truncate');
    });

    it('in a turn’s card the same', () => {
        act(() => root.render(<TurnCards cards={[{ n: 1, title: 'Turn 1', meta: '', at: 1_000, open: true, chips: [], rowIds: ['e1'] }] as never} rows={[row]} activity={[row]} durations={new Map()} agentName="atlas" selectedId={null} onSelect={() => {}} root="/w/docs" />));
        expect(parts()[0]).toBe('src/core/');
    });

    it('under Files touched the same, the whole path of the workspace on hover', () => {
        const turn: TimedEvent = { id: 't1', at: 900, event: { kind: 'turn', n: 1, by: 'you' } as StreamEvent };
        act(() => root.render(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/docs', instructions: null }} session={null} rows={[turn, row]} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 2_000} workspace={{ id: 'docs', name: 'docs', path: '/w/docs' }} />));
        const card = host.querySelector('[data-index-item="file:src/core/agent-columns.ts"]')!;
        expect([card.querySelector('[data-folder]')?.textContent, card.querySelector('[data-file]')?.textContent, card.querySelector('[title]')?.getAttribute('title')]).toEqual(['src/core/', 'agent-columns.ts', 'src/core/agent-columns.ts']);
        expect(card.querySelector('[data-file]')!.className).not.toContain('truncate');
        // A turn is no path: it is drawn as it was.
        expect(host.querySelector('[data-index-item="turn:1"] [data-file]')).toBeNull();
    });

    const agent = { id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'docs', fidelity: 'declared', state: 'idle', duration: '1m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null, delivery: null } as AgentRow;

    it('on the Dashboard: Latest delivery says the same words, the whole path on hover; a message is left as it was written', () => {
        const draw = (kind: 'file' | 'answer', main: string) => act(() => root.render(<Dashboard rows={[{ ...agent, delivery: { kind, main, sub: null, plus: 1, minus: null, age: 'now' } }]} workspaces={[{ id: 'docs', path: '/w/docs' }]} onOpenAgent={() => {}} onAddAgent={() => {}} />));
        const cell = () => { const el = host.querySelector('[data-delivery]')!; return [el.querySelector('.truncate')!.textContent, el.getAttribute('title')]; };
        draw('file', '/w/docs/src/a.ts → /w/docs/lib/b.ts');
        expect(cell()).toEqual(['src/a.ts → lib/b.ts', '/w/docs/src/a.ts → /w/docs/lib/b.ts']);
        draw('file', '/etc/hosts');
        expect(cell()[0]).toBe('/etc/hosts');
        draw('answer', '/w/docs/src/a.ts');
        expect(cell()[0]).toBe('/w/docs/src/a.ts');
    });

    it('in its lane on the workspace’s Dashboard: the same words, the whole path on hover', () => {
        const feeds = { a1: activityFeed({ agentId: 'a1', rows: [row], session: null, now: 2_000 }) };
        const view = workspaceDashboard({ rows: [agent], workspaceId: 'docs', deckItems: [], feeds, now: 2_000 });
        act(() => root.render(<WorkspaceDashboard name="docs" workspaceId="docs" root="/w/docs" view={view} onOpenAgent={() => {}} onOpenDeckItem={() => {}} onAddAgent={() => {}} />));
        const said = host.querySelector('[data-feed-item="edit"] .truncate')!;
        expect([said.textContent, said.getAttribute('title')]).toEqual(['src/core/agent-columns.ts', '/w/docs/src/core/agent-columns.ts']);
    });
});
