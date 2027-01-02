import { describe, expect, it } from 'vitest';
import { BOARD_API, BOARD_GAPS, BOARD_STATE_GAPS, BOARD_STATES, parseBoard, parseDetail, SLICE_VERBS } from '../src/core/tynn-board.js';
import { runTynnBoardAction, type TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * PM GC-2 (Tynn #1064): THE BOARD WRITES. Accept and reject from the Slice evidence panel, a Slice's edit and its move to
 * another release, a release's create and edit, a task's create, edit and move, and the bodies the run path needs
 * (branch, PR, head commit, revision) — each to the door workspace-ux 0.15.0 names, with the body Tynn's own rules take
 * (tynn.ai SlicesController::EDIT_RULES, BoardItems::taskCreateRules/taskEditRules/releaseCreateRules,
 * GenieBoardController::moveInput). A body Tynn would refuse is refused here, before anything is sent.
 */
type Call = { path: string; method: string; body: unknown };
function ports(answers: Array<{ status: number; body: unknown }> = [{ status: 200, body: {} }]) {
    const calls: Call[] = [];
    let i = 0;
    const p: TynnBoardPorts = {
        signedIn: () => true,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method, body: init.body ?? null });
            const a = answers[Math.min(i++, answers.length - 1)]!;
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
const P = '/api/v1/projects/p1';
const run = (p: TynnBoardPorts, action: string, ids: Record<string, string>, body?: unknown) => runTynnBoardAction(p, 'ws1', { action, ids, body });

describe('the Slice evidence panel\'s verbs reach Tynn', () => {
    it('accept: POST /slices/{id}/accept, with the revision the person read when one is given', async () => {
        const { p, calls } = ports();
        expect(await run(p, 'slice.accept', { sliceId: 's1' }, { expected_revision: 4 })).toEqual({ ok: true });
        expect(calls).toEqual([{ path: `${P}/slices/s1/accept`, method: 'POST', body: { expected_revision: 4 } }]);
        const bare = ports();
        await run(bare.p, 'slice.accept', { sliceId: 's1' });
        expect(bare.calls[0]).toEqual({ path: `${P}/slices/s1/accept`, method: 'POST', body: null });
    });

    it('reject: needs a reason (refused here without one), and says whether changes are requested', async () => {
        const { p, calls } = ports();
        expect(await run(p, 'slice.reject', { sliceId: 's1' }, { reason: '  ' })).toMatchObject({ ok: false, state: 'error' });
        expect(calls).toEqual([]);
        await run(p, 'slice.reject', { sliceId: 's1' }, { reason: ' The gate is red. ', changes_requested: true });
        expect(calls[0]).toEqual({ path: `${P}/slices/s1/reject`, method: 'POST', body: { reason: 'The gate is red.', changes_requested: true } });
    });
});

describe('a Slice\'s edit and move', () => {
    it('edit: PATCH /slices/{id} with only the fields Tynn edits; a state is never an edit', async () => {
        const { p, calls } = ports();
        await run(p, 'slice.edit', { sliceId: 's1' }, { title: ' New title ', description: 'Why', acceptance_criteria: ['a', ' ', 'b'], status: 'accepted', release_id: 'r2' });
        expect(calls).toEqual([{ path: `${P}/slices/s1`, method: 'PATCH', body: { title: 'New title', description: 'Why', acceptance_criteria: ['a', 'b'] } }]);
    });

    it('edit with nothing Tynn edits, or an empty title, is refused here', async () => {
        const { p, calls } = ports();
        expect(await run(p, 'slice.edit', { sliceId: 's1' }, { status: 'accepted' })).toMatchObject({ ok: false, state: 'error' });
        expect(await run(p, 'slice.edit', { sliceId: 's1' }, { title: '   ' })).toMatchObject({ ok: false, state: 'error' });
        expect(calls).toEqual([]);
    });

    it('move: POST /slices/{id}/move with the release it goes to; none named is refused here', async () => {
        const { p, calls } = ports();
        expect(await run(p, 'slice.move', { sliceId: 's1' }, {})).toMatchObject({ ok: false, state: 'error' });
        await run(p, 'slice.move', { sliceId: 's1' }, { release_id: 'r2' });
        expect(calls).toEqual([{ path: `${P}/slices/s1/move`, method: 'POST', body: { release_id: 'r2' } }]);
    });
});

describe('proposing: a Slice needs a title, a description and a release (SliceDoor::propose)', () => {
    it('sends all three, and a Spike\'s group when it is one', async () => {
        const { p, calls } = ports([{ status: 201, body: sliceJson('n1', { state: 'proposed' }) }]);
        await run(p, 'slice.propose', {}, { title: 'Dark mode', description: 'The app, dark.', release_id: 'r1' });
        await run(p, 'slice.propose', {}, { title: 'Which cache', description: 'Measure two.', release_id: 'r1', spike_group: 7 });
        expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
            ['POST', `${P}/slices`, { title: 'Dark mode', description: 'The app, dark.', release_id: 'r1' }],
            ['POST', `${P}/slices`, { title: 'Which cache', description: 'Measure two.', release_id: 'r1', spike_group: 7 }],
        ]);
    });

    it('without a release or a description it is refused here, saying which (an un-narrowed board sent none: a 422)', async () => {
        const { p, calls } = ports();
        const noRelease = await run(p, 'slice.propose', {}, { title: 'Dark mode', description: 'The app, dark.' });
        expect(noRelease).toMatchObject({ ok: false, state: 'error' });
        expect((noRelease as { reason: string }).reason).toMatch(/release/i);
        const noWhy = await run(p, 'slice.propose', {}, { title: 'Dark mode', release_id: 'r1' });
        expect((noWhy as { reason: string }).reason).toMatch(/description/i);
        expect(calls).toEqual([]);
    });
});

describe('the run path carries what Tynn records', () => {
    it('run sends the branch and the TMS job; submit sends the PR and its head; any verb sends the revision read', async () => {
        const { p, calls } = ports();
        await run(p, 'slice.run', { sliceId: 's1' }, { branch: 'pm/x', tms_job_id: 'j1', expected_revision: 2 });
        await run(p, 'slice.submit', { sliceId: 's1' }, { pr_url: 'https://github.com/o/r/pull/9', head_commit: 'abc123', stray: 'x' });
        await run(p, 'slice.block', { sliceId: 's1' }, { reason: 'Waiting', expected_revision: 5 });
        expect(calls.map((c) => c.body)).toEqual([
            { branch: 'pm/x', tms_job_id: 'j1', expected_revision: 2 },
            { pr_url: 'https://github.com/o/r/pull/9', head_commit: 'abc123' },
            { reason: 'Waiting', expected_revision: 5 },
        ]);
    });
});

describe('releases and tasks are written from the board', () => {
    it('release create: POST /releases with a title and a why (both required, refused here without them)', async () => {
        const { p, calls } = ports([{ status: 201, body: {} }]);
        expect(await run(p, 'release.create', {}, { title: '0.5.0' })).toMatchObject({ ok: false, state: 'error' });
        await run(p, 'release.create', {}, { title: '0.5.0', why: 'Dark mode ships.', what: '', release_kind: 'roadmap', colour: 'teal', status: 'released' });
        expect(calls).toEqual([{ path: `${P}/releases`, method: 'POST', body: { title: '0.5.0', why: 'Dark mode ships.', release_kind: 'roadmap', colour: 'teal' } }]);
    });

    it('release edit: PATCH /releases/{id}; its kind is fixed once made, so it is never sent', async () => {
        const { p, calls } = ports();
        await run(p, 'release.edit', { releaseId: 'r1' }, { title: '0.5.1', release_kind: 'hotfix', how: 'Ship it.' });
        expect(calls).toEqual([{ path: `${P}/releases/r1`, method: 'PATCH', body: { title: '0.5.1', how: 'Ship it.' } }]);
    });

    it('task create: POST /tasks with its Slice, a title and a description (all required)', async () => {
        const { p, calls } = ports([{ status: 201, body: {} }]);
        expect(await run(p, 'task.create', {}, { slice_id: 's1', title: 'Columns' })).toMatchObject({ ok: false, state: 'error' });
        await run(p, 'task.create', {}, { slice_id: 's1', title: 'Columns', description: 'Five of them.' });
        expect(calls).toEqual([{ path: `${P}/tasks`, method: 'POST', body: { slice_id: 's1', title: 'Columns', description: 'Five of them.' } }]);
    });

    it('task edit: PATCH /tasks/{id} with only the fields Tynn edits; a status is a step, never an edit', async () => {
        const { p, calls } = ports();
        await run(p, 'task.edit', { taskId: 't1' }, { title: 'Columns', verification_steps: ['open the board'], code_area: 'src/board', status: 'done' });
        expect(calls).toEqual([{ path: `${P}/tasks/t1`, method: 'PATCH', body: { title: 'Columns', verification_steps: ['open the board'], code_area: 'src/board' } }]);
    });

    it('an action with no button is not sent (Tynn #1816): task.move reaches nobody', async () => {
        const { p, calls } = ports();
        expect(await run(p, 'task.move', { taskId: 't1' }, { status: 'doing', order: 2 })).toMatchObject({ ok: false });
        expect(calls).toEqual([]);
    });
});

describe('deleting a proposed Slice', () => {
    it('sends DELETE /slices/{id} with no body', async () => {
        const { p, calls } = ports([{ status: 204, body: null }]);
        expect(await run(p, 'slice.delete', { sliceId: 's1' }, { reason: 'x' })).toEqual({ ok: true });
        expect(calls).toEqual([{ path: `${P}/slices/s1`, method: 'DELETE', body: null }]);
    });

    it('a Slice with history is refused in Tynn\'s words, naming cancel or abandon', async () => {
        const body = { refused: true, code: 'state', message: 'Only a proposed Slice with no history is deleted; cancel it instead.', rule: { scope: 'workflow', key: 'slice.delete' }, missing: [], fix: { who: 'anyone' } };
        const { p } = ports([{ status: 422, body }]);
        expect(await run(p, 'slice.delete', { sliceId: 's1' })).toMatchObject({ ok: false, state: 'transition-refused', reason: 'Only a proposed Slice with no history is deleted; cancel it instead.', rule: { scope: 'workflow', key: 'slice.delete' } });
    });
});

describe('a refusal keeps everything Tynn said (slice.refusal: code, rule, missing, fix)', () => {
    it('the panel can name the rule, list what is missing and say who can fix it', async () => {
        const body = { refused: true, code: 'evidence_missing', message: 'Accepting needs a gate pass at the merged commit.', rule: { scope: 'repo', key: 'accept.gate' }, missing: ['gate_run', 'review'], fix: { who: 'maintainer' } };
        const { p } = ports([{ status: 422, body }]);
        expect(await run(p, 'slice.accept', { sliceId: 's1' })).toEqual({
            ok: false,
            state: 'transition-refused',
            reason: 'Accepting needs a gate pass at the merged commit.',
            code: 'evidence_missing',
            rule: { scope: 'repo', key: 'accept.gate' },
            missing: ['gate_run', 'review'],
            fix: { who: 'maintainer' },
        });
    });
});

describe('the core: what the board now offers', () => {
    it('accept, reject, edit, move, delete and the release and task writes are offered, not gaps', () => {
        for (const id of ['slice.accept', 'slice.reject', 'slice.edit', 'slice.move', 'slice.delete', 'release.create', 'release.edit', 'task.create', 'task.edit']) {
            expect(BOARD_API[id], id).toBeDefined();
            expect(BOARD_GAPS[id], id).toBeUndefined();
        }
    });

    it('delete: DELETE /slices/{id} (workspace-ux 0.15.0 as corrected in tynn.ai #533), and delete-proposed is drawn', () => {
        expect(BOARD_API['slice.delete']).toEqual({ method: 'DELETE', path: '/slices/{sliceId}' });
        expect(BOARD_STATES as readonly string[]).toContain('delete-proposed');
        expect(BOARD_STATE_GAPS['delete-proposed']).toBeUndefined();
    });

    it('awaiting review takes accept and reject; rejected and failed take repropose and cancel (SliceWorkflow::VERBS)', () => {
        expect(SLICE_VERBS.awaiting_review).toEqual(['accept', 'reject', 'block', 'cancel']);
        expect(SLICE_VERBS.rejected).toEqual(['repropose', 'cancel']);
        expect(SLICE_VERBS.failed).toEqual(['repropose', 'cancel']);
    });

    it('a card awaiting review offers no accept or reject button: those are the evidence panel\'s, as the person', () => {
        const view = parseBoard(boardJson([card('w', 'awaiting_review')]))!;
        const steps = view.columns.find((c) => c.key === 'awaiting_review')!.cards[0]!.verbs.map((s) => s.verb);
        expect(steps).not.toContain('accept');
        expect(steps).not.toContain('reject');
    });
});

describe('the core: the Slice evidence panel reads slice.v1', () => {
    const evidence = [
        { id: 'e1', kind: 'gate_run', outcome: 'pass', gate_name: 'scripts/azure/q.sh gate', commit: 'abc1234', url: 'https://ci.test/1', note: null, source: 'asserted', actor: { type: 'agent', id: 'a1', name: 'Builder Bot' }, at: '2026-12-01T11:00:00+00:00' },
        { id: 'e2', kind: 'review', outcome: 'changes_requested', gate_name: null, commit: null, url: null, note: 'Tighten it', source: 'asserted', actor: { type: 'user', id: 'u1', name: 'Ada Lovelace' }, at: '2026-12-01T12:00:00+00:00' },
    ];
    const acceptance = {
        open: true,
        checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }, { key: 'gate', label: 'A gate pass at the merged commit', met: false }],
        can_review: false,
        review_problem: 'You ran this Slice; a review needs someone who did not.',
        urls: { accept: 'https://tynn.test/a', reject: 'https://tynn.test/r' },
    };

    it('its revision, release, evidence, checklist, whether this person may review and why not', () => {
        const d = parseDetail(sliceJson('s1', { state: 'awaiting_review', evidence, acceptance }))!;
        expect(d.revision).toBe(3);
        expect(d.releaseId).toBe('r1');
        expect(d.evidence).toEqual([
            { id: 'e1', kind: 'gate_run', outcome: 'pass', gate: 'scripts/azure/q.sh gate', commit: 'abc1234', url: 'https://ci.test/1', note: null, by: 'Builder Bot', agent: true, source: 'asserted', contains: null, at: '2026-12-01T11:00:00+00:00' },
            { id: 'e2', kind: 'review', outcome: 'changes_requested', gate: null, commit: null, url: null, note: 'Tighten it', by: 'Ada Lovelace', agent: false, source: 'asserted', contains: null, at: '2026-12-01T12:00:00+00:00' },
        ]);
        expect(d.acceptance).toEqual({
            open: true,
            checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }, { key: 'gate', label: 'A gate pass at the merged commit', met: false }],
            missing: ['A gate pass at the merged commit'],
            canReview: false,
            reviewProblem: 'You ran this Slice; a review needs someone who did not.',
        });
    });

    it('its runs (attempt, outcome, PR) and its history (each step, who, why)', () => {
        const d = parseDetail(sliceJson('s1', {
            runs: [{ id: 'run1', attempt_no: 1, actor: { type: 'agent', id: 'a1', name: 'Builder Bot' }, outcome: 'submitted', started_at: '2026-12-01T09:00:00+00:00', ended_at: '2026-12-01T10:00:00+00:00', pr_url: 'https://github.com/o/r/pull/9', head_commit: 'abc1234', cost_known: false, cost_usd: null, cost_source: null }],
            transitions: [{ id: 'tr1', from: 'running', to: 'awaiting_review', verb: 'submit', actor: { type: 'agent', id: 'a1', name: 'Builder Bot' }, via: 'mcp', reason: null, at: '2026-12-01T10:00:00+00:00' }],
        }))!;
        expect(d.attempts).toBe(1);
        expect(d.runs).toEqual([{ id: 'run1', attempt: 1, outcome: 'submitted', by: 'Builder Bot', pr: 'https://github.com/o/r/pull/9', head: 'abc1234', agent: true, startedAt: '2026-12-01T09:00:00+00:00', endedAt: '2026-12-01T10:00:00+00:00', cost: 'cost unknown' }]);
        expect(d.history).toEqual([{ id: 'tr1', verb: 'submit', agent: true, from: 'running', to: 'awaiting_review', by: 'Builder Bot', reason: null, at: '2026-12-01T10:00:00+00:00' }]);
    });

    it('a Slice with no review open has an empty checklist and nothing missing; an old body with no acceptance reads the same', () => {
        expect(parseDetail(sliceJson('s1'))!.acceptance).toEqual({ open: false, checklist: [], missing: [], canReview: false, reviewProblem: null });
        expect(parseDetail(sliceJson('s1', { acceptance: undefined, evidence: undefined }))!.evidence).toEqual([]);
    });
});
