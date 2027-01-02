// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBoard, parseDetail, performBoardAction, refusalRule, taskSteps, type BoardActionInput, type BoardOp, type BoardScope, type TynnBoardHost } from '../src/core/tynn-board.js';
import { runTynnBoardAction, type TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { TynnBoardPanel, TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { TynnSlicePanel, type ReleaseOption } from '../src/renderer/components/TynnSlicePanel.js';
import { boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * PM GC-2 (Tynn #1064): A CARD'S SLICE. It opens over the board, as its page (Tynn #1828), with what a review needs: Tynn's
 * acceptance checklist and what is still missing, the evidence recorded (gate runs, reviews), the runs and the history.
 * The person accepts or rejects there (never from a card); a review Tynn will not let this person give says why instead
 * of offering the buttons. A refusal names its rule and lists what is missing. The Slice is edited, moved to another
 * release, and its tasks added, edited and stepped, from the same panel. Proposing needs a description and a release.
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
const $$ = (sel: string) => [...host.querySelectorAll(sel)];
const click = (el: Element | null) => act(() => { (el as HTMLElement).click(); });
const type = (el: Element | null, value: string) => act(() => {
    const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const proto = Object.getPrototypeOf(input) as object;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const submit = (form: Element | null) => act(() => { (form as HTMLFormElement).requestSubmit(); });

const RELEASES: ReleaseOption[] = [
    { id: 'r1', number: '0.4.0', title: 'Board', status: 'active', kind: 'roadmap' },
    { id: 'r2', number: '0.5.0', title: 'Dark mode', status: 'draft', kind: 'roadmap' },
];
const REVIEW = {
    open: true,
    checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }, { key: 'gate', label: 'A gate pass at the merged commit', met: false }],
    can_review: true,
    review_problem: null,
    urls: { accept: 'https://tynn.test/a', reject: 'https://tynn.test/r' },
};
const EVIDENCE = [{ id: 'e1', kind: 'gate_run', outcome: 'fail', gate_name: 'scripts/azure/q.sh gate', commit: 'abc1234', url: 'https://ci.test/1', note: null, source: 'asserted', actor: { type: 'agent', id: 'a1', name: 'Builder Bot' }, at: '2026-12-01T11:00:00+00:00' }];

function panel(over: Record<string, unknown> = {}, props: { op?: BoardOp | null; onAction?: (i: BoardActionInput) => void } = {}) {
    const detail = parseDetail(sliceJson('s1', { state: 'awaiting_review', state_label: 'Awaiting review', acceptance: REVIEW, evidence: EVIDENCE, ...over }))!;
    const onAction = props.onAction ?? vi.fn();
    act(() => root.render(<TynnSlicePanel detail={detail} op={props.op ?? null} releases={RELEASES} onAction={onAction} onClose={() => undefined} />));
    return onAction as ReturnType<typeof vi.fn>;
}

describe('review: the checklist, what is missing, and accept or reject as the person', () => {
    it('lists Tynn\'s checklist with each item met or not, and what is still missing', () => {
        panel();
        expect($$('[data-tynn-check]').map((li) => [li.getAttribute('data-tynn-check'), li.getAttribute('data-met'), li.textContent?.trim()])).toEqual([
            ['tasks', 'true', 'All tasks done or archived'],
            ['gate', 'false', 'A gate pass at the merged commit'],
        ]);
        expect($('[data-tynn-missing]')?.textContent).toContain('a gate pass at the merged commit');
    });

    it('Accept waits while anything is missing (it says so); with nothing missing it accepts at the revision read', () => {
        const onAction = panel();
        expect(($('[data-tynn-accept]') as HTMLButtonElement).disabled).toBe(true);
        expect($('[data-tynn-missing]')?.textContent).toMatch(/^Accept waits for: /);
        const ready = panel({ acceptance: { ...REVIEW, checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }] } });
        click($('[data-tynn-accept]'));
        expect(ready).toHaveBeenCalledWith({ action: 'slice.accept', ids: { sliceId: 's1' }, body: { expected_revision: 3 } });
        expect(onAction).not.toHaveBeenCalled();
    });

    it('Request changes and Reject are two buttons, as on tynn.ai; each asks why and sends only with a reason', () => {
        const onAction = panel();
        click($('[data-tynn-request-changes]'));
        const form = $('[data-tynn-reject-form]');
        expect(form).not.toBeNull();
        submit(form);
        expect(onAction).not.toHaveBeenCalled();
        type($('[data-tynn-reject-form] textarea'), 'The gate is red.');
        submit($('[data-tynn-reject-form]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'slice.reject', ids: { sliceId: 's1' }, body: { reason: 'The gate is red.', changes_requested: true, expected_revision: 3 } });
    });

    it('a review this person may not give says why, and offers no Accept or Reject', () => {
        panel({ acceptance: { ...REVIEW, can_review: false, review_problem: 'You ran this Slice; a review needs someone who did not.' } });
        expect($('[data-tynn-review-problem]')?.textContent).toBe('Your review cannot count: You ran this Slice; a review needs someone who did not.');
        expect($('[data-tynn-accept]')).toBeNull();
        expect($('[data-tynn-reject]')).toBeNull();
    });

    it('no review open: no review section', () => {
        panel({ state: 'running', acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: null } });
        expect($('[data-tynn-review]')).toBeNull();
    });
});

describe('a refusal names its rule, what is missing and who can fix it', () => {
    it('drawn in the panel from the last action\'s refusal', () => {
        panel({}, { op: { action: 'slice.accept', phase: 'failed', reason: 'Accepting needs a gate pass at the merged commit.', refusal: { code: 'evidence_missing', rule: { scope: 'repo', key: 'accept.gate' }, missing: ['gate_run', 'review'], fix: { who: 'maintainer' } } } });
        const r = $('[data-tynn-refusal]')!;
        expect(r.getAttribute('role')).toBe('alert');
        expect(r.textContent).toContain('Accepting needs a gate pass at the merged commit.');
        expect($('[data-tynn-refusal-rule]')?.textContent).toContain('accept.gate');
        expect($$('[data-tynn-refusal-missing] li').map((li) => li.textContent)).toEqual(['Gate run', 'Review']);
        expect($('[data-tynn-refusal-fix]')?.textContent).toMatch(/maintainer/);
    });
});

describe('what was recorded: evidence, runs, history', () => {
    it('each piece of evidence with its kind, outcome, gate, commit, link and who', () => {
        panel();
        const row = $('[data-tynn-evidence="e1"]')!;
        expect(row.getAttribute('data-outcome')).toBe('fail');
        expect(row.textContent).toContain('scripts/azure/q.sh gate');
        expect(row.textContent).toContain('abc1234');
        expect(row.textContent).toContain('Builder Bot');
        expect(row.querySelector('a[href="https://ci.test/1"]')).not.toBeNull();
    });

    it('the run attempts and the history', () => {
        panel();
        expect($('[data-tynn-run="run1"]')).not.toBeNull();
        expect($('[data-tynn-history="tr1"]')?.textContent).toMatch(/Ready.*Running.*Started/);
    });
});

describe('edit and move the Slice', () => {
    it('Edit opens a form with its fields; Save sends only what Tynn edits', () => {
        const onAction = panel();
        click($('[data-tynn-slice-edit]'));
        type($('[data-tynn-edit-form] input[aria-label="Title"]'), 'Pull the board, live');
        type($('[data-tynn-edit-form] textarea[aria-label="Acceptance criteria"]'), 'It pulls\nIt is live');
        submit($('[data-tynn-edit-form]'));
        expect(onAction).toHaveBeenCalledWith({
            action: 'slice.edit', ids: { sliceId: 's1' },
            body: { title: 'Pull the board, live', description: 'The board, pulled.', acceptance_criteria: ['It pulls', 'It is live'] },
        });
    });

    it('Move picks another release (not the one it is in) and moves it there', () => {
        const onAction = panel();
        click($('[data-tynn-slice-move]'));
        const options = $$('[data-tynn-move-form] option').map((o) => (o as HTMLOptionElement).value).filter(Boolean);
        expect(options).toEqual(['r2']);
        type($('[data-tynn-move-form] select'), 'r2');
        submit($('[data-tynn-move-form]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'slice.move', ids: { sliceId: 's1' }, body: { release_id: 'r2' } });
    });
});

describe('deleting a proposed Slice (delete-proposed)', () => {
    it('a proposed Slice offers Delete, apart and danger-toned; it asks once, then deletes', () => {
        const onAction = panel({ state: 'proposed', state_label: 'Proposed', acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: null } });
        const del = $('[data-tynn-slice-delete]')!;
        expect(del.getAttribute('aria-label')).toBe('Delete this proposed Slice');
        click(del);
        expect(onAction).not.toHaveBeenCalled();
        expect($('[data-tynn-delete-confirm]')?.textContent).toMatch(/can be restored/i);
        click($('[data-tynn-delete-confirm] [data-tynn-delete-yes]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'slice.delete', ids: { sliceId: 's1' } });
    });

    it('a Slice past proposed offers no Delete (cancel or abandon is its way out)', () => {
        panel();
        expect($('[data-tynn-slice-delete]')).toBeNull();
    });

    it('a deleted Slice closes its panel: the board is read again without it, never as "Tynn did not show this Slice"', async () => {
        const view = parseBoard(boardJson([card('p1', 'ready')]))!;
        const reads: BoardScope[] = [];
        const acts: string[] = [];
        const tab: TynnBoardHost = {
            read: async (_ws, scope) => {
                reads.push(scope);
                return scope.focus === 'slice:p1' && !acts.includes('slice.delete')
                    ? { ok: true, view, detail: parseDetail(sliceJson('p1', { state: 'proposed', state_label: 'Proposed' }))! }
                    : { ok: true, view };
            },
            act: async (_ws, input) => { acts.push(input.action); return { ok: true }; },
        };
        const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
        act(() => root.render(<TynnBoardTab workspaceId="ws1" host={tab} />));
        await flush();
        click($('[data-tynn-open="p1"]'));
        await flush();
        expect($('[data-tynn-detail="p1"]')).not.toBeNull();
        click($('[data-tynn-slice-delete]'));
        click($('[data-tynn-delete-confirm] [data-tynn-delete-yes]'));
        await flush();
        expect(acts.filter((a) => !a.endsWith('.list'))).toEqual(['slice.delete']);
        expect(reads.at(-1)?.focus).toBeUndefined();
        expect($('[data-tynn-detail]')).toBeNull();
        expect($('[data-tynn-detail-refused]')).toBeNull();
    });

    it('when Tynn refuses, the confirm closes and its refusal shows in its place; Delete is not offered again, the rest stays', () => {
        const proposed = { state: 'proposed', state_label: 'Proposed', acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: null } };
        const onAction = vi.fn<(i: BoardActionInput) => void>();
        panel(proposed, { onAction });
        click($('[data-tynn-slice-delete]'));
        click($('[data-tynn-delete-confirm] [data-tynn-delete-yes]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'slice.delete', ids: { sliceId: 's1' } });
        panel(proposed, { op: { action: 'slice.delete', phase: 'running' }, onAction });
        expect($('[data-tynn-delete-confirm]')).not.toBeNull();
        panel(proposed, { op: { action: 'slice.delete', phase: 'failed', reason: 'Slice #1 has history, so it is not deleted: cancel it instead.', refusal: { code: 'has_history', rule: { scope: 'workflow', key: 'slice.delete' }, missing: [], fix: { who: 'anyone' } } }, onAction });
        expect($('[data-tynn-delete-confirm]')).toBeNull();
        expect($('[data-tynn-refusal]')?.textContent).toContain('cancel it instead');
        expect($('[data-tynn-refusal-rule]')?.textContent).toContain('slice.delete');
        expect($('[data-tynn-slice-delete]')).toBeNull();
        expect($('[data-tynn-slice-edit]')).not.toBeNull();
        expect($('[data-tynn-slice-move]')).not.toBeNull();
        // Another action replaces the refusal: Delete is still not offered on this Slice, nor does the confirm come back.
        panel(proposed, { op: { action: 'slice.edit', phase: 'done' }, onAction });
        expect($('[data-tynn-slice-delete]')).toBeNull();
        expect($('[data-tynn-delete-confirm]')).toBeNull();
    });

    it('Tynn\'s refusal shows like the others', () => {
        panel({ state: 'proposed', state_label: 'Proposed' }, { op: { action: 'slice.delete', phase: 'failed', reason: 'Only a proposed Slice with no history is deleted; cancel it instead.', refusal: { code: 'state', rule: { scope: 'workflow', key: 'slice.delete' }, missing: [], fix: { who: 'anyone' } } } });
        expect($('[data-tynn-refusal]')?.textContent).toContain('cancel it instead');
        expect($('[data-tynn-refusal-rule]')?.textContent).toContain('slice.delete');
    });
});

describe('the Slice\'s tasks', () => {
    it('each task offers the steps its status has (Tynn\'s task rules)', () => {
        expect(taskSteps('backlog')).toEqual(['start', 'block']);
        expect(taskSteps('doing')).toEqual(['submit', 'block']);
        expect(taskSteps('qa')).toEqual(['done', 'reopen']);
        expect(taskSteps('done')).toEqual(['reopen']);
        expect(taskSteps('archived')).toEqual([]);
    });

    it('a task\'s step button sends task.<verb>; Add task sends task.create on this Slice', () => {
        const onAction = panel({ tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'backlog', order: 1 }] });
        click($('[data-tynn-task="t1"] [data-tynn-task-verb="start"]'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'task.start', ids: { taskId: 't1' } });
        click($('[data-tynn-task-new]'));
        type($('[data-tynn-task-form] input[aria-label="Title"]'), 'Counts');
        type($('[data-tynn-task-form] textarea[aria-label="Description"]'), 'Each column counts.');
        submit($('[data-tynn-task-form]'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'task.create', ids: {}, body: { slice_id: 's1', title: 'Counts', description: 'Each column counts.' } });
    });

    it('a task is edited in place', () => {
        const onAction = panel({ tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'doing', order: 1 }] });
        click($('[data-tynn-task="t1"] [data-tynn-task-edit]'));
        type($('[data-tynn-task="t1"] input[aria-label="Task title"]'), 'Five columns');
        submit($('[data-tynn-task="t1"] form'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'task.edit', ids: { taskId: 't1' }, body: { title: 'Five columns' } });
    });
});

describe('proposing and releases from the board', () => {
    const view = parseBoard(boardJson([card('a', 'ready')]))!;
    const board = (onAction: (i: BoardActionInput) => void, scope = {}) => act(() => root.render(
        <TynnBoardPanel state={{ state: 'ready', view }} scope={scope} onScope={() => undefined} onAction={onAction} releases={RELEASES} />,
    ));

    it('Propose needs a title, a description and a release; the board\'s release is picked when it is narrowed', () => {
        const onAction = vi.fn();
        board(onAction);
        click($('[data-tynn-new="slice"]'));
        const send = () => $('[data-tynn-new-form="slice"] button[type="submit"]') as HTMLButtonElement;
        type($('[data-tynn-new-form="slice"] input[aria-label="Title"]'), 'Dark mode');
        expect(send().disabled).toBe(true);
        type($('[data-tynn-new-form="slice"] textarea[aria-label="Description"]'), 'The app, dark.');
        expect(send().disabled).toBe(true);
        type($('[data-tynn-propose-release]'), 'r2');
        expect(send().disabled).toBe(false);
        submit($('[data-tynn-new-form="slice"]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'slice.propose', ids: {}, body: { title: 'Dark mode', description: 'The app, dark.', release_id: 'r2' } });
        act(() => root.unmount());
        root = createRoot(host);
        // Nobody said yes to it, so it is there as it was left, its release too (Tynn #1287). Cancelled, it starts as the board stands.
        const release = () => ($('[data-tynn-propose-release]') as HTMLSelectElement).value;
        board(vi.fn(), { release: 'r1' });
        click($('[data-tynn-new="slice"]'));
        expect(release()).toBe('r2');
        click($('[data-tynn-new-form="slice"] [data-tynn-cancel]'));
        click($('[data-tynn-new="slice"]'));
        expect(release()).toBe('r1');
    });

    it('New release: a title, why it ships, and its kind', () => {
        const onAction = vi.fn();
        board(onAction);
        click($('[data-tynn-new-release]'));
        type($('[data-tynn-release-form] input[aria-label="Title"]'), '0.6.0');
        type($('[data-tynn-release-form] textarea[aria-label="Why"]'), 'Live boards.');
        type($('[data-tynn-release-form] select[aria-label="Kind"]'), 'hotfix');
        submit($('[data-tynn-release-form]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'release.create', ids: {}, body: { title: '0.6.0', why: 'Live boards.', release_kind: 'hotfix' } });
    });

    it('a board narrowed to a release can edit it (never its kind)', () => {
        const onAction = vi.fn();
        board(onAction, { release: 'r1' });
        click($('[data-tynn-release-edit]'));
        expect($('[data-tynn-release-form] select[aria-label="Kind"]')).toBeNull();
        type($('[data-tynn-release-form] input[aria-label="Title"]'), 'Board, live');
        submit($('[data-tynn-release-form]'));
        expect(onAction).toHaveBeenCalledWith({ action: 'release.edit', ids: { releaseId: 'r1' }, body: { title: 'Board, live' } });
    });
});

describe('a card step refused by a rule (a WIP limit) shows the rule on the board, not only the words', () => {
    it('refusalRule names it; a refusal with no rule has none', () => {
        expect(refusalRule({ ok: false, state: 'transition-refused', reason: 'At its limit.', rule: { scope: 'repo', key: 'wip.limit' } })).toBe('repo · wip.limit');
        expect(refusalRule({ ok: false, state: 'transition-refused', reason: 'No.' })).toBeNull();
        expect(refusalRule({ ok: false, state: 'mismatch', kind: 'update-genie', reason: 'Update.' })).toBeNull();
    });

    it('the board\'s refused line carries the rule beside Tynn\'s words', () => {
        const view = parseBoard(boardJson([card('a', 'ready')]))!;
        act(() => root.render(<TynnBoardPanel state={{ state: 'ready', view, refused: 'genie is at its WIP limit (3 of 3).', refusedRule: 'repo · wip.limit' }} onScope={() => undefined} onAction={() => undefined} />));
        expect($('[data-tynn-board-refused]')?.textContent).toContain('genie is at its WIP limit (3 of 3).');
        expect($('[data-tynn-board-refused] [data-tynn-board-refused-rule]')?.textContent).toContain('repo · wip.limit');
    });
});

describe('the wiring under the panel', () => {
    it('a failed action\'s op carries the refusal Tynn gave, so the panel can draw it', async () => {
        const ops: BoardOp[] = [];
        const refusal = { ok: false as const, state: 'transition-refused' as const, reason: 'No.', code: 'rule', rule: { scope: 'repo', key: 'k' }, missing: ['m'], fix: { who: 'owner' } };
        await performBoardAction({ act: async () => refusal }, 'ws1', { action: 'slice.accept', ids: { sliceId: 's1' } }, (op) => ops.push(op));
        expect(ops.at(-1)).toEqual({ action: 'slice.accept', phase: 'failed', reason: 'No.', refusal: { code: 'rule', rule: { scope: 'repo', key: 'k' }, missing: ['m'], fix: { who: 'owner' } } });
    });

    it('releases.list reads GET /releases (release.list) for the pickers, through the board\'s own door', async () => {
        const calls: string[] = [];
        const p: TynnBoardPorts = {
            signedIn: () => true,
            projectFor: () => 'p1',
            request: async (path) => {
                calls.push(path);
                return { ok: true, status: 200, json: async () => ({ ok: true, type: 'release.list', version: '1', meta: { count: 1 }, data: [{ id: 'r1', number: '0.4.0', title: 'Board', status: 'active', release_kind: 'roadmap', updated_at: 'x' }] }) };
            },
        };
        expect(await runTynnBoardAction(p, 'ws1', { action: 'releases.list', ids: {} })).toEqual({ ok: true, releases: [{ id: 'r1', number: '0.4.0', title: 'Board', status: 'active', kind: 'roadmap', releasedAt: null }] });
        expect(calls).toEqual(['/api/v1/projects/p1/releases?limit=100']);
    });
});
