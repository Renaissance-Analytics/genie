/**
 * TYNN'S BOARD BODIES, AS contracts/tynn-rest/2026-12-01/shapes.json SAYS THEY ARE (PM GC-1, Tynn #1099).
 *
 * board.v1 (GET /board?repo=all, GET /repos/{id}/board), board_changes.v1 (GET /board/changes) and slice.v1
 * (GET /slices/{id}). test/workspace-ux-contract-board.test.ts holds these builders to the fixture key for key, so a
 * board test cannot pass on a body Tynn never sends.
 */

export const LABEL: Readonly<Record<string, string>> = {
    proposed: 'Proposed', ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', accepted: 'Accepted',
    blocked: 'Blocked', rejected: 'Rejected', cancelled: 'Cancelled', failed: 'Failed',
};
export const COLUMN_KEYS = ['ready', 'running', 'awaiting_review', 'blocked', 'accepted'] as const;
/** Tynn's default wip.counts (SliceState::wipStates). */
export const COUNTED = ['running', 'blocked', 'awaiting_review'];

export const ROADMAP = { id: 'r1', number: '0.4.0', kind: 'roadmap', colour: 'blue' };
export const HOTFIX = { id: 'r9', number: '0.4.1', kind: 'hotfix', colour: 'red' };
export const ADA = { type: 'user', id: 'u1', name: 'Ada Lovelace' };
export const BOT = { type: 'agent', id: 'a1', name: 'Builder Bot' };

let n = 0;
export type CardJson = Record<string, unknown> & { id: string; state: string };

/** One card of the board (PullBoard::card). */
export function card(id: string, state: string, over: Record<string, unknown> = {}): CardJson {
    n += 1;
    return {
        id, number: n, slug: `slice-${id}`, title: `Slice ${id}`, state, state_label: LABEL[state] ?? state, kind: 'slice',
        url: `https://tynn.test/slice/${id}`, release: ROADMAP, hotfix: false, holder: null, age_hours: null, attempts: 0,
        evidence: { pr: null, merged: false, gate: false, review: false }, blocked_reason: null, pr_url: null, accepted_at: null,
        updated_at: '2026-12-01T10:00:00+00:00', ...over,
    };
}

/** A board.v1 answer: the cards dealt into their columns by state, proposed apart, Tynn's counts. */
export function boardJson(cards: readonly CardJson[], over: Record<string, unknown> = {}): Record<string, unknown> {
    const columns = COLUMN_KEYS.map((key) => {
        const items = cards.filter((c) => c.state === key);
        return { key, label: LABEL[key], count: items.length, counted: COUNTED.includes(key), items };
    });
    const proposed = cards.filter((c) => c.state === 'proposed');
    return {
        schema: 'board.v1', project_id: 'p1', repository_id: null, cursor: '2026-12-01T12:00:00.000000Z', columns,
        proposed: { count: proposed.length, items: proposed },
        claims: { mode: 'optional', policy: 'any', can_assign: true },
        repository: null,
        wip: { count: cards.filter((c) => COUNTED.includes(c.state) && c.hotfix !== true).length, limit: null, per_agent: null, counts: COUNTED },
        next: null, pull_url: null, ...over,
    };
}

/** One repository's board (GET /repos/{id}/board): its repository, its Pull next door, a limit. */
export function repoBoardJson(cards: readonly CardJson[], over: Record<string, unknown> = {}): Record<string, unknown> {
    const base = boardJson(cards);
    return {
        ...base, repository_id: 'repo1', repository: { id: 'repo1', name: 'genie', rules_url: 'https://tynn.test/rules/wip' },
        wip: { ...(base.wip as object), limit: 3, per_agent: 1 }, pull_url: 'https://tynn.test/p/board/pull', ...over,
    };
}

/** A board_changes.v1 answer. */
export function changesJson(slices: readonly CardJson[], ids: readonly string[], cursor = '2026-12-01T12:05:00.000000Z'): Record<string, unknown> {
    return { schema: 'board_changes.v1', cursor, slices, ids };
}

/** A slice.v1 answer (GET /slices/{id}). */
export function sliceJson(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
    const actor = { type: 'user', id: 'u1', name: 'Ada Lovelace' };
    return {
        schema: 'slice.v1',
        slice: {
            id, number: 12, state: 'running', state_label: 'Running', kind: 'slice', spike_group: null, revision: 3,
            merged_commit: null, merged_at: null, accepted_at: null,
            transitions: [{ id: 'tr1', from: 'ready', to: 'running', verb: 'run', actor, via: 'web', reason: null, at: '2026-12-01T09:00:00+00:00' }],
            runs: [{
                id: 'run1', attempt_no: 1, actor, outcome: 'open', started_at: '2026-12-01T09:00:00+00:00', ended_at: null, pr_url: null,
                head_commit: null, cost_known: false, cost_usd: null, cost_source: null,
            }],
            receipts: { handoffs: [], corrections: [], urls: { correction: 'https://tynn.test/c' } },
            evidence: [],
            acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: { accept: 'https://tynn.test/a', reject: 'https://tynn.test/r' } },
            source_issue: null, refusal: null, slug: `slice-${id}`, title: 'Pull <the> board', description: 'The board, pulled.',
            negative_case: null, acceptance_criteria: [], release_id: 'r1', order: 1, claimed_by: null,
            tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'done', order: 1 }],
            updated_at: '2026-12-01T10:00:00+00:00',
            ...over,
        },
    };
}

/**
 * A body's key paths as shapes.json writes them: `a.b` for an object's key, `a[]` for a list's rows; a scalar, a null and
 * an empty list or object end a path.
 */
export function keyPaths(value: unknown, path = '', out = new Set<string>()): Set<string> {
    if (Array.isArray(value)) {
        if (value.length === 0) { out.add(path); return out; }
        for (const row of value) keyPaths(row, `${path}[]`, out);
        return out;
    }
    if (typeof value === 'object' && value !== null) {
        const keys = Object.keys(value);
        if (keys.length === 0) { out.add(path); return out; }
        for (const k of keys) keyPaths((value as Record<string, unknown>)[k], path === '' ? k : `${path}.${k}`, out);
        return out;
    }
    out.add(path);
    return out;
}

/** The paths a shapes.json body names: every key but a list's own (its rows are named), unless its rows are scalars. */
export function shapePaths(shape: Readonly<Record<string, string>>): Set<string> {
    const keys = Object.keys(shape);
    return new Set(keys.filter((k) => shape[k] !== 'list' || !keys.some((o) => o.startsWith(`${k}.`))));
}

/**
 * The board the GC-1 screenshots photograph (shot 02 and on): two proposed, two ready (one a hotfix), two running (one a
 * hotfix), one awaiting review, one blocked, one accepted. Counted toward WIP by Tynn's rule: running 1 (the hotfix does
 * not count) + awaiting review 1 + blocked 1 = 3. Numbered explicitly so the pictures and the tests agree.
 */
export function shotCards(): CardJson[] {
    return [
        card('p1', 'proposed', { number: 1, title: 'Export the board as CSV' }),
        card('p2', 'proposed', { number: 2, title: 'Keyboard: J/K between cards' }),
        card('r1', 'ready', { number: 3, title: 'Pull next from the tray' }),
        card('r2', 'ready', { number: 4, title: 'Release chip opens the release', release: HOTFIX, hotfix: true }),
        card('u1', 'running', { number: 5, title: 'Board reads board.v1', holder: ADA, age_hours: 30, attempts: 2 }),
        card('u2', 'running', { number: 6, title: 'Hotfix: WIP counter overflow', release: HOTFIX, hotfix: true, holder: BOT, age_hours: 3 }),
        card('w1', 'awaiting_review', { number: 7, title: 'Live board follows slice events', holder: BOT, age_hours: 52, evidence: { pr: 'https://github.com/acme/app/pull/12', merged: true, gate: true, review: false }, pr_url: 'https://github.com/acme/app/pull/12' }),
        card('b1', 'blocked', { number: 8, title: 'Assign from the eligible list', blocked_reason: 'Waiting on Tynn: GET /claimants for agents' }),
        card('a1', 'accepted', { number: 9, title: 'Columns by Slice state', accepted_at: '2026-12-10T11:00:00+00:00', evidence: { pr: 'https://github.com/acme/app/pull/9', merged: true, gate: true, review: true } }),
    ];
}

/** One repository's board of `cards` with WIP limit `limit`: Tynn's count, only the limit set. */
export function repoBoardWithLimit(cards: readonly CardJson[], limit: number | null, over: Record<string, unknown> = {}): Record<string, unknown> {
    const json = repoBoardJson(cards, over);
    return { ...json, wip: { ...(json.wip as Record<string, unknown>), limit } };
}
