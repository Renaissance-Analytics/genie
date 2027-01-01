// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBoard, parseDetail, type TynnBoardHost } from '../src/core/tynn-board.js';
import { parseIssueQueue } from '../src/core/tynn-issues.js';
import { parseSpikeGroup } from '../src/core/tynn-spikes.js';
import { TynnBoardPanel, TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { TynnIssuesPanel } from '../src/renderer/components/TynnIssuesPanel.js';
import { TynnSlicePanel } from '../src/renderer/components/TynnSlicePanel.js';
import { TynnSpikesPanel } from '../src/renderer/components/TynnSpikesPanel.js';
import { boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * THE TYNN TAB SAYS WHAT IS TRUE (Tynn #1816). A person who may only read sees no button that changes something: not on
 * one repository's board, not on the whole project's, and not in a Slice opened from either. Tynn says so with `can_act`;
 * a Tynn that does not send it is read as before. A delete is asked for first, and its words say whether Tynn can bring
 * the thing back.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = (sel: string) => host.querySelector(sel);
const click = (sel: string) => act(() => { ($(sel) as HTMLElement).click(); });
const draw = (ui: React.ReactElement) => act(async () => { root.render(ui); await new Promise((r) => setTimeout(r, 0)); });

/** Everything on the board or in a Slice that changes something in Tynn, or opens a form that does. */
const CHANGES = [
    '[data-tynn-verb]', '[data-tynn-pull-next]', '[data-tynn-new]', '[data-tynn-new-release]', '[data-tynn-release-edit]',
    '[data-tynn-slice-edit]', '[data-tynn-slice-move]', '[data-tynn-slice-delete]', '[data-tynn-accept]', '[data-tynn-reject]',
    '[data-tynn-task-new]', '[data-tynn-task-edit]', '[data-tynn-task-verb]', '[data-tynn-assign]',
];
const offered = () => CHANGES.filter((sel) => $(sel) !== null);
const REVIEW = { open: true, checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }], can_review: true, review_problem: null, urls: { accept: 'https://tynn.test/a', reject: 'https://tynn.test/r' } };
const WAITING = { state: 'awaiting_review', state_label: 'Awaiting review', acceptance: REVIEW, tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'doing', order: 1 }] };
const noop = () => undefined;
const cards = () => [card('a', 'ready'), card('b', 'running'), card('c', 'awaiting_review')];
const boardOf = (over: Record<string, unknown>, slice: Record<string, unknown> | null = null) => {
    const view = parseBoard(boardJson(cards(), over), { release: 'r1' })!;
    const detail = slice === null ? null : parseDetail(sliceJson('c', slice))!;
    return <TynnBoardPanel state={{ state: 'ready', view, detail }} scope={{ release: 'r1' }} onScope={noop} onAction={noop} onRefresh={noop} releases={[]} />;
};

describe('a person who may only read', () => {
    it('on the whole project\'s board: nothing that changes something, and it says Read only', async () => {
        await draw(boardOf({ can_act: false }, WAITING));
        expect(offered()).toEqual([]);
        expect($('[data-tynn-read-only]')).not.toBeNull();
        // The Slice is still all there to read.
        expect($('[data-tynn-detail="c"]')?.textContent).toContain('Columns');
        expect($('[data-tynn-check="tasks"]')).not.toBeNull();
    });

    it('CONTROL: a person who may change it has every one of them, on the same board and Slice', async () => {
        await draw(boardOf({ can_act: true }, WAITING));
        expect(offered()).toEqual(CHANGES.filter((c) => c !== '[data-tynn-pull-next]' && c !== '[data-tynn-slice-delete]'));
        expect($('[data-tynn-read-only]')).toBeNull();
    });

    it('a Tynn that does not say is read as before: one repository with no pull door is read only, its Slice too', async () => {
        await draw(boardOf({ repository_id: 'repo1', repository: { id: 'repo1', name: 'app', rules_url: null }, pull_url: null }, WAITING));
        expect(offered()).toEqual([]);
        await draw(boardOf({}, WAITING));
        expect(offered()).toContain('[data-tynn-slice-edit]');
    });

    it('a card that asked why closes its question when Tynn says read only', async () => {
        await draw(boardOf({ can_act: true }));
        const asks = ['[data-tynn-card="b"] [data-tynn-verb="slice.block"]', 'input[aria-label^="Why: "]'] as const;
        click(asks[0]);
        expect($(asks[1])).not.toBeNull();
        await draw(boardOf({ can_act: false }));
        expect($(asks[1])).toBeNull();
    });

    it('a Slice Tynn says is not theirs to change offers nothing, whatever the board said', async () => {
        await draw(boardOf({ can_act: true }, { ...WAITING, can_act: false }));
        expect(offered().filter((sel) => $('[data-tynn-detail]')!.querySelector(sel) !== null)).toEqual([]);
    });

    it('a proposed Slice offers no Delete to them, and an open form goes when Tynn says read only', async () => {
        const proposed = { state: 'proposed', state_label: 'Proposed', acceptance: { ...REVIEW, open: false } };
        const panel = (can: boolean) => <TynnSlicePanel detail={parseDetail(sliceJson('s1', { ...proposed, can_act: can }))!} releases={[]} op={null} onAction={noop} onClose={noop} />;
        await draw(panel(true));
        click('[data-tynn-slice-edit]');
        expect($('[data-tynn-edit-form]')).not.toBeNull();
        await draw(panel(false));
        expect($('[data-tynn-edit-form]')).toBeNull();
        expect($('[data-tynn-slice-delete]')).toBeNull();
    });

    it('a Slice that reads itself again keeps to it: the tab passes the board\'s word on', async () => {
        const view = parseBoard(boardJson(cards(), { can_act: false }))!;
        const tab: TynnBoardHost = { read: async (_ws, scope) => ({ ok: true, view, ...(scope.focus ? { detail: parseDetail(sliceJson('a'))! } : {}) }) as never, act: async () => ({ ok: true }) };
        await draw(<TynnBoardTab workspaceId="w1" host={tab} />);
        await act(async () => { ($('[data-tynn-open="a"]') as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)); });
        expect($('[data-tynn-detail="a"]')).not.toBeNull();
        expect(offered()).toEqual([]);
    });
});

describe('a Spike group, for a person who may only read', () => {
    const group = (over: Record<string, unknown>) => parseSpikeGroup({ spike_group: {
        id: 'g7', number: 7, question: 'Which one keeps up?', state: 'open', revision: 4, hidden_spikes: 0, memo: null, signoff: { label: 'the project owner', url: null },
        spikes: [{ id: 's61', number: 61, title: 'Watcher', state: 'awaiting_review', state_label: 'Awaiting review', results: [{ id: 'e1', note: 'Rescan 1.4 s', url: null, at: null }] }], ...over,
    } })!;
    const withList = (over: Record<string, unknown>) => draw(<TynnSpikesPanel state={{ state: 'ready', view: {
        groups: [{ id: 'g7', number: 7, question: 'Which one keeps up?', state: 'open', timeboxEndsAt: null, overdue: false, spikeCount: 1, hiddenSpikes: 0, awaitingReview: 1 }], chosen: 7, group: group(over), groupRefused: null,
    } }} decide={null} onGroup={noop} onDecide={noop} />);

    it('offers no Decide, says Read only, and the Spikes are still there to read', async () => {
        await withList({ can_act: false });
        expect($('[data-spike-decide-open]')).toBeNull();
        expect($('[data-spike-read-only]')?.textContent).toMatch(/Read only/);
        expect($('[data-spike-group="7"]')?.textContent).toContain('Rescan 1.4 s');
    });

    it('CONTROL: offers Decide to a person who may, and where Tynn does not say', async () => {
        for (const over of [{ can_act: true }, {}]) {
            await withList(over);
            expect($('[data-spike-decide-open]'), JSON.stringify(over)).not.toBeNull();
            expect($('[data-spike-read-only]')).toBeNull();
        }
    });

    it('an open Decide form goes when Tynn says read only', async () => {
        await withList({ can_act: true });
        click('[data-spike-decide-open]');
        expect($('[data-spike-decide-form]')).not.toBeNull();
        await withList({ can_act: false });
        expect($('[data-spike-decide-form]')).toBeNull();
    });
});

describe('deleting a proposed Slice', () => {
    it('says it goes to the Archive and can be restored, never that it cannot be undone', async () => {
        const detail = parseDetail(sliceJson('s1', { state: 'proposed', state_label: 'Proposed' }))!;
        await draw(<TynnSlicePanel detail={detail} releases={[]} op={null} onAction={noop} onClose={noop} />);
        click('[data-tynn-slice-delete]');
        const words = $('[data-tynn-delete-confirm]')?.textContent ?? '';
        expect(words).toMatch(/Archive/);
        expect(words).toMatch(/restored/);
        expect(words).not.toMatch(/cannot be undone/i);
        // Tynn refuses to delete one with history and cancels nothing by itself.
        expect(words).toContain("A Slice with history can't be deleted; cancel it instead.");
    });
});

describe('deleting an issue', () => {
    const issue = (id: string, n: number) => ({
        id, issue_number: n, title: `Issue ${id}`, description: 'x', status: 'open', type: 'fix', priority: 'normal', source: 'issue', context_url: null, from: 'Ada',
        release_number: null, feature_ids: [], solutions: [], actions: [], links: [], slices: [], spike_group: null, github: null, created_at: '2026-10-31T10:00:00+00:00',
    });
    const view = parseIssueQueue({
        project_id: 'p1', cursor: 'c1', issues: [issue('i1', 7), issue('i2', 8)], filters: { status: 'open', source: null, q: '' }, statuses: ['open'], features: [], triage_releases: [], can_triage: true,
    })!;
    const draws = async (open: string, onAction: (i: unknown) => void) => draw(<TynnIssuesPanel state={{ state: 'ready', view }} onFilters={noop} onAction={onAction} open={open} onOpen={noop} />);

    it('asks first, and says it is for good: Tynn cannot bring an issue back', async () => {
        const onAction = vi.fn();
        await draws('i1', onAction);
        click('[data-issue-action="delete"]');
        expect(onAction).not.toHaveBeenCalled();
        expect($('[data-issue-delete-confirm]')?.textContent).toMatch(/for good/i);
        click('[data-issue-delete-yes]');
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(onAction).toHaveBeenCalledWith({ action: 'issue.delete', issueId: 'i1' });
    });

    it('Keep closes the question and deletes nothing', async () => {
        const onAction = vi.fn();
        await draws('i1', onAction);
        click('[data-issue-action="delete"]');
        click('[data-issue-delete-keep]');
        expect($('[data-issue-delete-confirm]')).toBeNull();
        expect($('[data-issue-action="delete"]')).not.toBeNull();
        expect(onAction).not.toHaveBeenCalled();
    });

    it('by keyboard: the question takes the focus, on Keep; Escape keeps, and the focus goes back to Delete', async () => {
        const onAction = vi.fn();
        for (const leave of ['escape', 'keep']) {
            await draws('i1', onAction);
            click('[data-issue-action="delete"]');
            expect(document.activeElement, leave).toBe($('[data-issue-delete-keep]'));
            if (leave === 'keep') click('[data-issue-delete-keep]');
            else {
                const outside = vi.fn();
                window.addEventListener('keydown', outside);
                act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
                window.removeEventListener('keydown', outside);
                // The Escape was the question's own: nothing behind it hears it.
                expect(outside).not.toHaveBeenCalled();
            }
            expect($('[data-issue-delete-confirm]'), leave).toBeNull();
            expect($('[data-issue-form="i1"]')).not.toBeNull();
            expect(document.activeElement, leave).toBe($('[data-issue-action="delete"]'));
        }
        expect(onAction).not.toHaveBeenCalled();
    });

    it('a question asked about one issue is not there for the next one opened', async () => {
        const onAction = vi.fn();
        await draws('i1', onAction);
        click('[data-issue-action="delete"]');
        await draws('i2', onAction);
        expect($('[data-issue-form="i2"]')).not.toBeNull();
        expect($('[data-issue-delete-confirm]')).toBeNull();
    });
});
