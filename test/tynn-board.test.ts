import { describe, expect, it } from 'vitest';
import {
    assignBody,
    boardActionRequest,
    boardDetailRequest,
    boardQueryPath,
    initialsOf,
    parseBoard,
    parseClaimants,
    parseDetail,
    performClaimThenStart,
    proposeBody,
    SLICE_VERBS,
    startPlan,
    verbBody,
    wipLevel,
    type BoardActionInput,
    type BoardOp,
    type TynnBoardHost,
} from '../src/core/tynn-board.js';
import { sliceStateOf } from '../src/core/slice-state.js';
import { ADA, BOT, boardJson, card, HOTFIX, repoBoardJson, sliceJson } from './tynn-board-fixture.js';

/** A row as Tynn sends it: any keys (a legacy `status` included), only `state` read. */
const tynnRow = (row: Record<string, unknown>): Record<string, unknown> => row;

/**
 * THE PULL BOARD'S MODEL (workspace-ux 0.15.0, PM GC-1 Tynn #1099): Tynn's board.v1 answer read as the tab draws it.
 * Five columns (ready, running, awaiting review, blocked, accepted) with Tynn's counts and whether each counts toward
 * WIP; proposed collapsed apart; each card's Slice state, its release (kind, colour, hotfix), its holder, its age and
 * evidence; the verbs its state has an edge for (Tynn's SliceWorkflow::VERBS); Pull next; claims. No levels, no drags.
 */

describe('reading the board (board.v1)', () => {
    const view = parseBoard(boardJson([
        card('p1', 'proposed'), card('r1', 'ready'), card('u1', 'running', { holder: ADA, age_hours: 5, attempts: 2 }),
        card('w1', 'awaiting_review', { holder: BOT, evidence: { pr: 'https://gh/pr/1', merged: true, gate: true, review: false }, pr_url: 'https://gh/pr/1' }),
        card('b1', 'blocked', { blocked_reason: 'Waiting on the API' }), card('h1', 'running', { release: HOTFIX, hotfix: true }),
        card('a1', 'accepted', { accepted_at: '2026-12-01T11:00:00+00:00' }),
    ]))!;

    it('draws the five columns in the contract\'s order, with Tynn\'s labels, counts and counted flags', () => {
        expect(view.columns.map((c) => [c.key, c.label, c.count, c.counted, c.cards.map((x) => x.id)])).toEqual([
            ['ready', 'Ready', 1, false, ['r1']],
            ['running', 'Running', 2, true, ['u1', 'h1']],
            ['awaiting_review', 'Awaiting review', 1, true, ['w1']],
            ['blocked', 'Blocked', 1, true, ['b1']],
            ['accepted', 'Accepted', 1, false, ['a1']],
        ]);
    });

    it('keeps proposed apart, collapsed: its count and its cards', () => {
        expect(view.proposed.count).toBe(1);
        expect(view.proposed.cards.map((c) => c.id)).toEqual(['p1']);
    });

    it('a card carries its number, title, state and Tynn\'s label for it, release, holder, age, attempts and evidence', () => {
        const u = view.columns[1]!.cards[0]!;
        expect(u).toMatchObject({ id: 'u1', title: 'Slice u1', state: 'running', stateLabel: 'Running', ageHours: 5, attempts: 2, hotfix: false });
        expect(u.number).toMatch(/^#\d+$/);
        expect(u.release).toEqual({ id: 'r1', number: '0.4.0', kind: 'roadmap', colour: 'blue' });
        expect(u.holder).toEqual({ type: 'user', id: 'u1', name: 'Ada Lovelace', initials: 'AL', mine: false });
        const w = view.columns[2]!.cards[0]!;
        expect(w.holder).toMatchObject({ type: 'agent', name: 'Builder Bot' });
        expect(w.evidence).toEqual({ pr: 'https://gh/pr/1', merged: true, gate: true, review: false });
        expect(view.columns[3]!.cards[0]!.blockedReason).toBe('Waiting on the API');
        const h = view.columns[1]!.cards[1]!;
        expect(h).toMatchObject({ hotfix: true, release: { kind: 'hotfix', colour: 'red', number: '0.4.1' } });
    });

    it('reads the cursor, the claims, WIP and the board\'s repository (none on the whole project\'s board)', () => {
        expect(view.cursor).toBe('2026-12-01T12:00:00.000000Z');
        expect(view.claims).toEqual({ mode: 'optional', policy: 'any', canAssign: true });
        expect(view.wip).toEqual({ count: 3, limit: null, perAgent: null, counts: ['running', 'blocked', 'awaiting_review'] });
        expect(view.repository).toBeNull();
        expect(view.next).toBeNull();
        expect(view.readOnly).toBe(false);
    });

    it('a state Tynn sends that Genie does not know is unknown, never guessed; Tynn\'s own label still shows', () => {
        // A card stays in the column Tynn dealt it to, whatever Genie makes of its state.
        const raw = boardJson([]);
        (raw.columns as Array<{ key: string; items: unknown[]; count: number }>)[1]!.items.push(card('x', 'paused', { state_label: 'Paused' }));
        const w = parseBoard(raw)!;
        expect(w.columns[1]!.cards[0]).toMatchObject({ state: 'unknown', stateLabel: 'Paused' });
    });

    it('a card with no release (work outside one) has no release chip', () => {
        expect(parseBoard(boardJson([card('n', 'ready', { release: null })]))!.columns[0]!.cards[0]!.release).toBeNull();
    });

    it('refuses what is not a board.v1 answer, rather than drawing an empty one', () => {
        expect(parseBoard(null)).toBeNull();
        expect(parseBoard({ level: 'stories', stories: [] })).toBeNull();
        expect(parseBoard({ ...boardJson([]), schema: 'board.v0' })).toBeNull();
        expect(parseBoard({ ...boardJson([]), columns: 'x' })).toBeNull();
    });
});

describe('one repository\'s board: Pull next, the WIP counter, read-only', () => {
    it('Pull next is the answer\'s `next` card; the repository and its limits are read', () => {
        const next = card('r2', 'ready');
        const v = parseBoard(repoBoardJson([next, card('u', 'running')], { next }))!;
        expect(v.next?.id).toBe('r2');
        expect(v.repository).toEqual({ id: 'repo1', name: 'genie', rulesUrl: 'https://tynn.test/rules/wip' });
        expect(v.wip).toMatchObject({ count: 1, limit: 3, perAgent: 1 });
        expect(v.readOnly).toBe(false);
    });

    it('the WIP counter is under, at or over its limit; no limit, no level', () => {
        const at = (count: number, limit: number | null) => wipLevel({ count, limit, perAgent: null, counts: [] });
        expect([at(1, 3), at(3, 3), at(4, 3), at(4, null)]).toEqual(['under', 'at', 'over', null]);
    });

    it('a person who may read but not write (Tynn sends no pull door and no rules link) gets a read-only board: no verbs', () => {
        const v = parseBoard(repoBoardJson([card('r', 'ready')], { pull_url: null, repository: { id: 'repo1', name: 'genie', rules_url: null } }))!;
        expect(v.readOnly).toBe(true);
        expect(v.columns[0]!.cards[0]!.verbs).toEqual([]);
    });
});

describe('a card\'s verbs: the edges its state has (Tynn\'s SliceWorkflow::VERBS), never a drop', () => {
    const verbsOf = (state: string) => parseBoard(boardJson([card('c', state)]))!;
    const cardOf = (state: string) => {
        const v = verbsOf(state);
        return [...v.columns.flatMap((c) => c.cards), ...v.proposed.cards][0]!;
    };

    it('by state', () => {
        expect(SLICE_VERBS).toEqual({
            proposed: ['ready', 'cancel'],
            ready: ['run', 'unready', 'block', 'cancel'],
            running: ['submit', 'abandon', 'fail', 'block', 'cancel'],
            // Accept and reject are the Slice evidence panel's (PANEL_VERBS, GC-2): the card below draws neither.
            awaiting_review: ['accept', 'reject', 'block', 'cancel'],
            blocked: ['unblock', 'cancel'],
            rejected: ['repropose', 'cancel'],
            failed: ['repropose', 'cancel'],
            accepted: [],
        });
        expect(cardOf('awaiting_review').verbs.map((s) => s.verb)).toEqual(['block', 'cancel']);
        expect(cardOf('proposed').verbs.map((s) => s.actionId)).toEqual(['slice.ready', 'slice.cancel']);
        expect(cardOf('running').verbs.map((s) => s.verb)).toEqual(['submit', 'abandon', 'fail', 'block', 'cancel']);
        expect(cardOf('accepted').verbs).toEqual([]);
    });

    it('a verb Tynn wants a reason for says so (unready, fail, block, cancel)', () => {
        const need = Object.fromEntries(cardOf('ready').verbs.map((s) => [s.verb, s.needsReason]));
        expect(need).toEqual({ run: false, unready: true, block: true, cancel: true });
        expect(cardOf('running').verbs.find((s) => s.verb === 'fail')!.needsReason).toBe(true);
    });

    it('each verb has a label a person reads', () => {
        expect(cardOf('running').verbs.map((s) => s.label)).toEqual(['Submit for review', 'Abandon', 'Fail', 'Block', 'Cancel']);
    });
});

describe('the requests', () => {
    it('the whole project\'s board, or one repository\'s, narrowed by release and lens — always the workspace\'s project', () => {
        expect(boardQueryPath('p 1', {})).toBe('/api/v1/projects/p%201/board?repo=all');
        expect(boardQueryPath('p1', { repo: 'all', lens: 'mine' })).toBe('/api/v1/projects/p1/board?repo=all&lens=mine');
        expect(boardQueryPath('p1', { repo: 'repo 1', release: 'r1', lens: 'blocked', focus: 'slice:s1' })).toBe('/api/v1/projects/p1/repos/repo%201/board?release=r1&lens=blocked');
    });

    it('an action: the contract\'s method and path, ids encoded; one not offered, or missing its id, is null', () => {
        expect(boardActionRequest('p1', 'slice.run', { sliceId: 's/1' })).toEqual({ method: 'POST', path: '/api/v1/projects/p1/slices/s%2F1/run' });
        expect(boardActionRequest('p1', 'slice.propose', {})).toEqual({ method: 'POST', path: '/api/v1/projects/p1/slices' });
        expect(boardActionRequest('p1', 'release.activate', { releaseId: 'r1' })).toEqual({ method: 'POST', path: '/api/v1/projects/p1/releases/r1/activate' });
        expect(boardActionRequest('p1', 'release.delete', { releaseId: 'r1' })).toEqual({ method: 'DELETE', path: '/api/v1/projects/p1/releases/r1' });
        expect(boardActionRequest('p1', 'task.submit', { taskId: 't1' })).toEqual({ method: 'POST', path: '/api/v1/projects/p1/tasks/t1/submit' });
        expect(boardActionRequest('p1', 'board.claimants', {})).toEqual({ method: 'GET', path: '/api/v1/projects/p1/claimants' });
        // GC-2 offers accept (the panel's); board.pull is still a gap, so it has no request.
        expect(boardActionRequest('p1', 'slice.accept', { sliceId: 's1' })).toEqual({ method: 'POST', path: '/api/v1/projects/p1/slices/s1/accept' });
        expect(boardActionRequest('p1', 'board.pull', {})).toBeNull();
        expect(boardActionRequest('p1', 'story.start', { sliceId: 's1' })).toBeNull();
        expect(boardActionRequest('p1', 'slice.run', {})).toBeNull();
    });

    it('a card\'s detail is its Slice (`slice:<id>`, GET /slices/{id}); nothing else is a focus', () => {
        expect(boardDetailRequest('p1', 'slice:s1')).toEqual({ method: 'GET', path: '/api/v1/projects/p1/slices/s1' });
        expect(boardDetailRequest('p1', 'story:s1')).toBeNull();
        expect(boardDetailRequest('p1', undefined)).toBeNull();
    });
});

describe('the bodies', () => {
    it('propose: a title, a description and a release (the one named, else the board\'s); nothing else, never a state', () => {
        expect(proposeBody({ title: '  Pull  ', description: ' d ', state: 'running' }, { release: 'r1' })).toEqual({ title: 'Pull', description: 'd', release_id: 'r1' });
        // PM GC-2: SliceDoor::propose requires all three, so a propose missing one is never sent (it was a 422).
        expect(proposeBody({ title: 'Pull' }, {})).toBeNull();
        expect(proposeBody({ title: 'Pull', description: 'd' }, {})).toBeNull();
        expect(proposeBody({ title: '  ' }, {})).toBeNull();
        expect(proposeBody(null, {})).toBeNull();
    });

    it('a verb Tynn wants a reason for carries one; without it nothing is sent; the others send no body', () => {
        expect(verbBody('block', { reason: ' Waiting ' })).toEqual({ reason: 'Waiting' });
        expect(verbBody('block', {})).toBeNull();
        expect(verbBody('cancel', { reason: '' })).toBeNull();
        expect(verbBody('run', { reason: 'x', state: 'accepted' })).toEqual({});
    });

    it('assign: the claimant\'s type and id as Tynn names them', () => {
        expect(assignBody({ type: 'agent', id: 'a1', name: 'Bot' })).toEqual({ assignee_type: 'agent', assignee_id: 'a1' });
        expect(assignBody({ type: 'team', id: 'x' })).toBeNull();
    });

    it('the claimant list: only people and agents with an id and a name', () => {
        expect(parseClaimants({ claimants: [ADA, BOT, { type: 'team', id: 't', name: 'T' }, { type: 'user', id: '', name: 'X' }] })).toEqual([ADA, BOT]);
    });
});

describe('claims', () => {
    it('a ready card\'s Run follows the claim mode: off runs, optional chooses, required claims first; already mine runs', () => {
        const ready = { holder: null };
        expect(startPlan(ready, { mode: 'off', policy: 'any', canAssign: false })).toBe('start');
        expect(startPlan(ready, { mode: 'optional', policy: 'any', canAssign: false })).toBe('choose');
        expect(startPlan(ready, { mode: 'required', policy: 'any', canAssign: false })).toBe('claim-then-start');
        expect(startPlan({ holder: { type: 'user', id: 'u1', name: 'A', initials: 'A', mine: true } }, { mode: 'required', policy: 'any', canAssign: false })).toBe('start');
        expect(startPlan(ready, null)).toBe('start');
    });

    it('a card Tynn says is mine (`claimed_by_me`) may be released by me', () => {
        const v = parseBoard(boardJson([card('u', 'running', { holder: ADA, claimed_by_me: true })]))!;
        expect(v.columns[1]!.cards[0]!.holder?.mine).toBe(true);
    });

    it('initials: first and last word, upper case', () => {
        expect(initialsOf('ada king lovelace')).toBe('AL');
        expect(initialsOf('Bot')).toBe('B');
    });

    it('claim, then run: the run waits for the claim; a refused claim does not run', async () => {
        const calls: string[] = [];
        const host = (refuse: string | null): Pick<TynnBoardHost, 'act'> => ({
            act: async (_ws: string, input: BoardActionInput) => {
                calls.push(input.action);
                return input.action === refuse ? { ok: false, state: 'transition-refused', reason: 'Claimed by someone else' } : { ok: true };
            },
        });
        const ops: BoardOp[] = [];
        expect((await performClaimThenStart(host(null), 'ws', 'slice', { sliceId: 's1' }, (o) => ops.push(o))).ok).toBe(true);
        expect(calls).toEqual(['slice.claim', 'slice.run']);
        expect(ops.map((o) => [o.action, o.phase])).toEqual([['slice.claim-start', 'running'], ['slice.claim-start', 'done']]);
        calls.length = 0;
        const r = await performClaimThenStart(host('slice.claim'), 'ws', 'slice', { sliceId: 's1' }, () => {});
        expect(calls).toEqual(['slice.claim']);
        expect(!r.ok && r.reason).toBe('Claimed by someone else');
    });
});

describe('a Slice\'s detail (slice.v1), minimal until the Slice panel (GC-2)', () => {
    it('reads its number, title, state, description, criteria, tasks and run attempts', () => {
        const d = parseDetail(sliceJson('s1', { acceptance_criteria: ['It pulls'] }))!;
        expect(d).toMatchObject({ id: 's1', number: '#12', title: 'Pull <the> board', state: 'running', stateLabel: 'Running', description: 'The board, pulled.', acceptanceCriteria: ['It pulls'], attempts: 1 });
        expect(d.tasks).toEqual([{ id: 't1', number: '#1', title: 'Columns', status: 'done' }]);
    });

    it('refuses what is not a slice.v1 answer', () => {
        expect(parseDetail({ kind: 'story', id: 's1', status: 'qa' })).toBeNull();
        expect(parseDetail({ schema: 'slice.v1', slice: { title: 'x' } })).toBeNull();
    });
});

describe('a Slice\'s state is Tynn\'s `state`, and only that (no legacy status: the PM cutover removed it)', () => {
    it('a known state is itself; anything else, or none, is unknown — never mapped from a status', () => {
        expect(sliceStateOf({ state: 'ready' })).toBe('ready');
        expect(sliceStateOf({ state: 'nonsense' })).toBe('unknown');
        expect(sliceStateOf(tynnRow({ status: 'qa' }))).toBe('unknown');
        expect(sliceStateOf({})).toBe('unknown');
    });
});
