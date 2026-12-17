/**
 * THE TYNN TAB'S BOARD: Tynn's PULL board, natively in Genie (genie#1295; PM GC-1, Tynn #1099).
 *
 * Tynn's PM cutover replaced Stories and Versions with Slices and Releases, and the board with the pull board
 * (workspace-ux 0.15.0): Slices by state in five columns (ready, running, awaiting review, blocked, accepted for
 * acceptedDays), proposed collapsed apart, narrowed by a release and a lens, a WIP counter against the repository's limit,
 * and Pull next. A card moves only by a Slice verb, never by a drop. The owner's ruling: the PM refactor REPLACES the old,
 * so nothing of the old board (levels, drags, transitions, quick steps, legacy status) is kept here.
 *
 * EVERYTHING BELOW THAT DESCRIBES BEHAVIOUR IS DECLARED AGAINST contracts/workspace-ux.json, which tynn.ai declares
 * against too: test/workspace-ux-contract-board.test.ts fails when these declarations and the contract disagree. An action
 * Genie does not offer yet is named in BOARD_GAPS with the reason, and a state it does not draw in BOARD_STATE_GAPS.
 */

import { RELEASE_COLOURS, RELEASE_KINDS, type ReleaseColour } from './release-kind.js';
import type { TynnMismatchKind } from './tynn-api-version.js';
import { SLICE_STATE_LABEL, sliceStateOf, type ShownSliceState, type SliceState } from './slice-state.js';

// ── Declared against the contract (workspace-ux 0.15.0, surfaces[board]) ───────────────────────────────────────────

/** One repository's board. */
export const BOARD_DATA_API = { method: 'GET', path: '/repos/{repositoryId}/board' } as const;
/** The whole project's board (every repository's Slices on one board). */
export const BOARD_DATA_ALL = { method: 'GET', path: '/board', query: { repo: 'all' } } as const;
export const BOARD_QUERY = ['release', 'lens'] as const;
export const BOARD_LENSES = ['mine', 'attention', 'blocked'] as const;
export type BoardLens = (typeof BOARD_LENSES)[number];
export const BOARD_COLUMNS = ['ready', 'running', 'awaiting_review', 'blocked', 'accepted'] as const;
export type BoardColumnKey = (typeof BOARD_COLUMNS)[number];
export const BOARD_COLLAPSED = ['proposed'] as const;
export const BOARD_ACCEPTED_DAYS = 14;
export const BOARD_ANSWER = ['schema', 'project_id', 'repository_id', 'cursor', 'columns', 'proposed', 'claims', 'repository', 'wip', 'next', 'pull_url'] as const;
export const BOARD_SCHEMA = 'board.v1';

/** What the tab reads from Tynn's answer (the rest is ignored). */
export const BOARD_FIELDS = {
    repository: ['id', 'name', 'rules_url'],
    column: ['key', 'label', 'count', 'counted', 'items'],
    proposed: ['count', 'items'],
    card: ['id', 'number', 'slug', 'title', 'state', 'state_label', 'kind', 'url', 'release', 'hotfix', 'holder', 'age_hours', 'attempts', 'evidence', 'blocked_reason', 'pr_url', 'accepted_at', 'updated_at'],
    release: ['id', 'number', 'kind', 'colour'],
    holder: ['type', 'id', 'name'],
    evidence: ['pr', 'merged', 'gate', 'review'],
    task: ['id', 'task_number', 'title', 'status', 'order'],
} as const;

/** The WIP keys read (the contract's `hotfix` is a rule about the counts: Tynn already leaves hotfix Slices out). */
export const BOARD_WIP = ['count', 'limit', 'per_agent', 'counts'] as const;

/**
 * Claims: the answer's `claims` {mode, policy, can_assign}; a ready card's Run by claim mode (off or already mine: run;
 * optional: Claim + Run or Run; required: claim, then run); only the claimant releases (`claimed_by_me`); only a person
 * who may manage the project assigns (`can_assign`).
 */
export const BOARD_CLAIMS = {
    field: 'claims',
    keys: ['mode', 'policy', 'can_assign'],
    modes: ['off', 'optional', 'required'],
    policies: ['any', 'human', 'agent'],
    start: { off: 'start', optional: 'choose', required: 'claim-then-start', mine: 'start' },
    release: 'claimed_by_me',
    assign: 'can_assign',
} as const;
export type ClaimMode = (typeof BOARD_CLAIMS.modes)[number];
export type StartPlan = (typeof BOARD_CLAIMS.start)[keyof typeof BOARD_CLAIMS.start];

/** The actions the board offers, and the call behind each, under `/api/v1/projects/{projectId}`. */
export type BoardMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const post = (path: string) => ({ method: 'POST' as const, path });
export const BOARD_API: Readonly<Record<string, { readonly method: BoardMethod; readonly path: string }>> = {
    'slice.propose': post('/slices'),
    'slice.ready': post('/slices/{sliceId}/ready'),
    'slice.unready': post('/slices/{sliceId}/unready'),
    'slice.run': post('/slices/{sliceId}/run'),
    'slice.submit': post('/slices/{sliceId}/submit'),
    'slice.block': post('/slices/{sliceId}/block'),
    'slice.unblock': post('/slices/{sliceId}/unblock'),
    'slice.abandon': post('/slices/{sliceId}/abandon'),
    'slice.fail': post('/slices/{sliceId}/fail'),
    'slice.cancel': post('/slices/{sliceId}/cancel'),
    'slice.repropose': post('/slices/{sliceId}/repropose'),
    'slice.claim': post('/slices/{sliceId}/claim'),
    'slice.unclaim': post('/slices/{sliceId}/unclaim'),
    'slice.assign': post('/slices/{sliceId}/assign'),
    'slice.detail': { method: 'GET', path: '/slices/{sliceId}' },
    'release.accept': post('/releases/{releaseId}/accept'),
    'release.reject': post('/releases/{releaseId}/reject'),
    'release.activate': post('/releases/{releaseId}/activate'),
    'release.review': post('/releases/{releaseId}/review'),
    'release.release': post('/releases/{releaseId}/release'),
    'release.reopen': post('/releases/{releaseId}/reopen'),
    'release.archive': post('/releases/{releaseId}/archive'),
    'release.delete': { method: 'DELETE', path: '/releases/{releaseId}' },
    'task.start': post('/tasks/{taskId}/start'),
    'task.submit': post('/tasks/{taskId}/submit'),
    'task.done': post('/tasks/{taskId}/done'),
    'task.reopen': post('/tasks/{taskId}/reopen'),
    'task.block': post('/tasks/{taskId}/block'),
    'task.claim': post('/tasks/{taskId}/claim'),
    'task.unclaim': post('/tasks/{taskId}/unclaim'),
    'task.assign': post('/tasks/{taskId}/assign'),
    'task.delete': { method: 'DELETE', path: '/tasks/{taskId}' },
    'board.claimants': { method: 'GET', path: '/claimants' },
};

/** The contract's actions this board does not offer yet, and why. GC-2 (Tynn #1064) is the Slice panel. */
const GC2 = 'GC-2 (Tynn #1064)';
export const BOARD_GAPS: Readonly<Record<string, string>> = {
    'board.pull': 'Tynn gives the web\'s Pull next no API; the board\'s Pull next runs slice.run on the answer\'s `next` instead',
    'slice.delete': 'Tynn\'s contract gives deleting a Slice no API (only a proposed Slice with no history may go); cancel instead',
    'release.detail': 'Tynn\'s contract gives a release\'s page no API; the Releases page shows a release',
    'slice.accept': `Accepting needs the Slice evidence panel (its acceptance checklist and what is missing): ${GC2}`,
    'slice.reject': `Rejecting needs the Slice evidence panel (the changes requested): ${GC2}`,
    'slice.edit': `Editing a Slice's own fields is the Slice panel's: ${GC2}`,
    'slice.move': `Moving a Slice to another release (its release picker) is the Slice panel's: ${GC2}`,
    'release.create': `Creating and editing a release (its form) waits for the Releases page's realignment: ${GC2}`,
    'release.edit': `Creating and editing a release (its form) waits for the Releases page's realignment: ${GC2}`,
    'task.create': `A Slice's tasks are in its slice.v1 body, edited in the Slice panel: ${GC2}`,
    'task.edit': `A Slice's tasks are in its slice.v1 body, edited in the Slice panel: ${GC2}`,
    'task.detail': `A Slice's tasks are in its slice.v1 body; a task's own detail is the Slice panel's: ${GC2}`,
    'task.move': `A Slice's tasks are in its slice.v1 body, ordered in the Slice panel: ${GC2}`,
};

/**
 * The verbs a card offers by its state: the edges of Tynn's own state machine (SliceWorkflow::VERBS on tynn.ai
 * release/pm-cutover; `abandon` is its `release`, running → ready), less the ones that are gaps (accept, reject: GC-2).
 * Claim, unclaim and assign are the holder's controls, not state edges. A state with no edge offers nothing.
 */
export const SLICE_VERBS: Readonly<Partial<Record<SliceState, readonly string[]>>> = {
    proposed: ['ready', 'cancel'],
    ready: ['run', 'unready', 'block', 'cancel'],
    running: ['submit', 'abandon', 'fail', 'block', 'cancel'],
    awaiting_review: ['block', 'cancel'],
    blocked: ['unblock', 'cancel'],
    accepted: [],
};
/** Verbs Tynn refuses without a `reason` (SliceWorkflow::NEEDS_REASON; reject is GC-2). */
export const SLICE_VERB_NEEDS_REASON: readonly string[] = ['unready', 'fail', 'reject', 'block', 'cancel', 'repropose'];

/** Every state the tab draws (TynnBoardPanel), as the contract names them. */
export const BOARD_STATES = [
    'loading', 'repo-picker', 'empty-column', 'proposed-collapsed', 'wip-counter', 'wip-at-limit', 'pull-next', 'refused',
    'hotfix', 'lens', 'detail', 'read-only', 'claimed', 'assign', 'live', 'reconnecting', 'not-linked', 'signed-out',
] as const;
/** The contract's states the tab does not draw yet, and why. */
export const BOARD_STATE_GAPS: Readonly<Record<string, string>> = {
    'delete-proposed': `Tynn's contract gives deleting a Slice no API (slice.delete); the Delete is the Slice panel's: ${GC2}`,
};

/** The release kinds and colour tokens a card's release chip draws (release-kind.ts holds the contract's lists). */
export const BOARD_RELEASE_KINDS = RELEASE_KINDS;
export const BOARD_RELEASE_COLOURS = RELEASE_COLOURS;

// ── The view ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where the tab is: one repository (`repo`, or `all` for the project's), narrowed by a release and a lens; the open card. */
export interface BoardScope { readonly repo?: string; readonly release?: string; readonly lens?: BoardLens; readonly focus?: string }
export interface BoardIds { readonly sliceId?: string; readonly releaseId?: string; readonly taskId?: string }

export interface BoardStep { readonly verb: string; readonly actionId: string; readonly label: string; readonly icon: string; readonly needsReason: boolean }
export interface BoardClaim { readonly type: 'user' | 'agent'; readonly id: string; readonly name: string; readonly initials: string; readonly mine: boolean }
export interface BoardRelease { readonly id: string; readonly number: string; readonly kind: (typeof RELEASE_KINDS)[number]; readonly colour: ReleaseColour | null }
export interface BoardEvidence { readonly pr: string | null; readonly merged: boolean; readonly gate: boolean; readonly review: boolean }
export interface BoardCard {
    readonly id: string;
    /** `#12`. */
    readonly number: string | null;
    readonly title: string;
    readonly state: ShownSliceState;
    /** Tynn's own word for the state (SliceState::label()). */
    readonly stateLabel: string;
    readonly url: string | null;
    readonly release: BoardRelease | null;
    readonly hotfix: boolean;
    readonly holder: BoardClaim | null;
    /** Hours since it started running; null for work that never ran. */
    readonly ageHours: number | null;
    readonly attempts: number;
    readonly evidence: BoardEvidence;
    readonly blockedReason: string | null;
    readonly prUrl: string | null;
    readonly updatedAt: string | null;
    /** The verbs its state has an edge for; none on a read-only board. */
    readonly verbs: readonly BoardStep[];
}
/** The project's claim settings for this person; null from an answer without them (Run is then plain). */
export interface BoardClaims { readonly mode: ClaimMode; readonly policy: string; readonly canAssign: boolean }
export interface BoardColumnView { readonly key: BoardColumnKey; readonly label: string; readonly count: number; readonly counted: boolean; readonly cards: readonly BoardCard[] }
export interface BoardWip { readonly count: number; readonly limit: number | null; readonly perAgent: number | null; readonly counts: readonly string[] }
export interface BoardView {
    readonly projectId: string | null;
    /** The repository this board is; null on the whole project's. */
    readonly repositoryId: string | null;
    readonly repository: { readonly id: string; readonly name: string; readonly rulesUrl: string | null } | null;
    readonly columns: readonly BoardColumnView[];
    readonly proposed: { readonly count: number; readonly cards: readonly BoardCard[] };
    readonly claims: BoardClaims | null;
    readonly wip: BoardWip | null;
    /** The oldest ready Slice the person may pull (one repository's board only), or null. */
    readonly next: BoardCard | null;
    readonly pullUrl: string | null;
    /** A person who may read but not write: no verbs, no Pull next, no New. */
    readonly readOnly: boolean;
    /** The board is narrowed (a release or a lens): its counts are Tynn's, not recounted from the cards shown. */
    readonly narrowed: boolean;
    /** Where the live board's first "what changed since" starts. */
    readonly cursor: string | null;
}

export type TynnBoardState =
    | { readonly state: 'loading' }
    | { readonly state: 'not-linked' }
    | { readonly state: 'signed-out'; readonly reason: string }
    | { readonly state: 'error'; readonly reason: string }
    | {
        readonly state: 'ready';
        readonly view: BoardView;
        readonly refused?: string | null;
        /** The open card's Slice (the scope's focus), or null with why when Tynn would not show it. */
        readonly detail?: BoardDetail | null;
        readonly detailRefused?: string | null;
        /** The action in flight, or how the last one ended. */
        readonly op?: BoardOp | null;
    };

/** One action on the board: the contract's id, the item's ids, and its body (a propose's fields, a verb's reason, an assignee). */
export interface BoardActionInput { readonly action: string; readonly ids: BoardIds; readonly body?: Readonly<Record<string, unknown>> }
export type BoardRefusal =
    | { ok: false; state: 'not-linked' | 'signed-out' | 'transition-refused' | 'error'; reason: string }
    /** This Genie and this Tynn do not match (PM GC-1): who must update. Drawn as a notice, never a grey line. */
    | { ok: false; state: 'mismatch'; kind: TynnMismatchKind; reason: string };
/** What the tab needs from the host: the board at a scope, and one action — both for the WORKSPACE's own project. */
export interface TynnBoardHost {
    read(workspaceId: string, scope: BoardScope): Promise<{ ok: true; view: BoardView; detail?: BoardDetail | null; detailRefused?: string | null } | BoardRefusal>;
    /** One action; `board.claimants` answers the project's eligible claimants. */
    act(workspaceId: string, input: BoardActionInput): Promise<{ ok: true; claimants?: readonly Claimant[] } | BoardRefusal>;
    /** What changed on the board since a cursor (and the open card's Slice, when that card changed). */
    changes?(workspaceId: string, scope: BoardScope, cursor: string, ids: readonly string[]): Promise<{ ok: true; changes: BoardChanges; detail?: BoardDetail | null } | BoardRefusal>;
    /** Follow the workspace's board — its live state and its rings — until the answer is called. */
    watch?(workspaceId: string, listener: (signal: BoardLiveSignal) => void): () => void;
}

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A verb's button: few words, an icon each (the owner: icons over words, named for a screen reader). */
const STEP: Readonly<Record<string, { icon: string; label: string }>> = {
    ready: { icon: 'check', label: 'Ready' },
    unready: { icon: 'arrow-left', label: 'Back to proposed' },
    run: { icon: 'play', label: 'Run' },
    submit: { icon: 'arrow-up-to-line', label: 'Submit for review' },
    abandon: { icon: 'rotate-ccw', label: 'Abandon' },
    fail: { icon: 'circle-x', label: 'Fail' },
    block: { icon: 'ban', label: 'Block' },
    unblock: { icon: 'circle-play', label: 'Unblock' },
    cancel: { icon: 'archive-x', label: 'Cancel' },
    repropose: { icon: 'corner-left-up', label: 'Propose again' },
};

function stepsFor(state: ShownSliceState, readOnly: boolean): BoardStep[] {
    if (readOnly || state === 'unknown') return [];
    return (SLICE_VERBS[state] ?? []).map((verb) => {
        const look = STEP[verb] ?? { icon: 'arrow-right', label: verb };
        return { verb, actionId: `slice.${verb}`, label: look.label, icon: look.icon, needsReason: SLICE_VERB_NEEDS_REASON.includes(verb) };
    });
}

function releaseOf(raw: unknown): BoardRelease | null {
    if (!isRow(raw)) return null;
    const id = str(raw.id);
    const kind = RELEASE_KINDS.find((k) => k === raw.kind);
    if (id === null || kind === undefined) return null;
    return { id, number: str(raw.number) ?? '', kind, colour: RELEASE_COLOURS.find((c) => c === raw.colour) ?? null };
}

function holderOf(raw: unknown, mine: boolean): BoardClaim | null {
    if (!isRow(raw)) return null;
    const type = raw.type === 'agent' ? 'agent' : raw.type === 'user' ? 'user' : null;
    const id = str(raw.id);
    if (type === null || id === null) return null;
    const name = str(raw.name) ?? (type === 'agent' ? 'An agent' : 'Someone');
    return { type, id, name, initials: initialsOf(name), mine };
}

function evidenceOf(raw: unknown): BoardEvidence {
    const e = isRow(raw) ? raw : {};
    return { pr: str(e.pr), merged: e.merged === true, gate: e.gate === true, review: e.review === true };
}

function card(row: Row, readOnly: boolean): BoardCard | null {
    const id = str(row.id);
    if (id === null) return null;
    const state = sliceStateOf(row);
    const n = str(row.number);
    return {
        id,
        number: n === null ? null : `#${n}`,
        title: str(row.title) ?? '',
        state,
        stateLabel: str(row.state_label) ?? (state === 'unknown' ? 'Unknown' : SLICE_STATE_LABEL[state]),
        url: str(row.url),
        release: releaseOf(row.release),
        hotfix: row.hotfix === true,
        holder: holderOf(row.holder, row[BOARD_CLAIMS.release] === true),
        ageHours: num(row.age_hours),
        attempts: num(row.attempts) ?? 0,
        evidence: evidenceOf(row.evidence),
        blockedReason: str(row.blocked_reason),
        prUrl: str(row.pr_url),
        updatedAt: str(row.updated_at),
        verbs: stepsFor(state, readOnly),
    };
}

const cardsOf = (rows: unknown, readOnly: boolean): BoardCard[] =>
    (Array.isArray(rows) ? rows : []).filter(isRow).map((r) => card(r, readOnly)).filter((c): c is BoardCard => c !== null);

function wipOf(raw: unknown): BoardWip | null {
    if (!isRow(raw)) return null;
    return {
        count: num(raw.count) ?? 0,
        limit: num(raw.limit),
        perAgent: num(raw.per_agent),
        counts: Array.isArray(raw.counts) ? raw.counts.filter((s): s is string => typeof s === 'string') : [],
    };
}

/**
 * Tynn's board answer (board.v1) as the tab draws it; null when it is not one — never an empty board. Each card stays in
 * the column Tynn dealt it to. `scope` says whether the board is narrowed (a release or a lens).
 */
export function parseBoard(json: unknown, scope: BoardScope = {}): BoardView | null {
    if (!isRow(json) || json.schema !== BOARD_SCHEMA || !Array.isArray(json.columns)) return null;
    const repositoryRow = isRow(json.repository) ? json.repository : null;
    const repositoryId = str(json.repository_id);
    const pullUrl = str(json.pull_url);
    // Tynn's read-only board (PullBoard::readOnly): one repository's, with no pull door. The whole project's never has one.
    const readOnly = repositoryId !== null && pullUrl === null;
    const given = new Map(json.columns.filter(isRow).map((c) => [c.key, c]));
    const columns = BOARD_COLUMNS.map((key): BoardColumnView => {
        const c = given.get(key);
        const cards = cardsOf(c?.items, readOnly);
        return { key, label: str(c?.label) ?? SLICE_STATE_LABEL[key], count: num(c?.count) ?? cards.length, counted: c?.counted === true, cards };
    });
    const proposedRow = isRow(json.proposed) ? json.proposed : {};
    const proposedCards = cardsOf(proposedRow.items, readOnly);
    const nextRow = isRow(json.next) ? card(json.next, readOnly) : null;
    return {
        projectId: str(json.project_id),
        repositoryId,
        repository: repositoryRow && str(repositoryRow.id) !== null
            ? { id: str(repositoryRow.id)!, name: str(repositoryRow.name) ?? str(repositoryRow.id)!, rulesUrl: str(repositoryRow.rules_url) }
            : null,
        columns,
        proposed: { count: num(proposedRow.count) ?? proposedCards.length, cards: proposedCards },
        claims: parseClaims(json[BOARD_CLAIMS.field]),
        wip: wipOf(json.wip),
        next: readOnly ? null : nextRow,
        pullUrl,
        readOnly,
        narrowed: scope.release !== undefined || scope.lens !== undefined,
        cursor: str(json.cursor),
    };
}

/** The WIP counter against the limit: under it, at it, over it; null when the repository sets none. */
export function wipLevel(wip: BoardWip | null): 'under' | 'at' | 'over' | null {
    if (wip === null || wip.limit === null) return null;
    return wip.count > wip.limit ? 'over' : wip.count === wip.limit ? 'at' : 'under';
}

export function parseClaims(raw: unknown): BoardClaims | null {
    if (!isRow(raw)) return null;
    const mode = (BOARD_CLAIMS.modes as readonly unknown[]).includes(raw.mode) ? (raw.mode as ClaimMode) : null;
    if (mode === null) return null;
    return { mode, policy: str(raw.policy) ?? 'any', canAssign: raw.can_assign === true };
}

/** A person's initials for a claim badge: the first and last word's first letters ("Ada Lovelace" → AL). */
export function initialsOf(name: string): string {
    const words = name.trim().split(/\s+/).filter((w) => w !== '');
    if (words.length === 0) return '?';
    const first = words[0]!.charAt(0);
    const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : '';
    return (first + last).toUpperCase();
}

/** How a ready card's Run (or a task's Start) goes under the project's claim mode, as tynn.ai's Claim.jsx decides it. */
export function startPlan(item: { readonly holder?: BoardClaim | null; readonly claim?: { readonly mine: boolean } | null }, claims: BoardClaims | null): StartPlan {
    const mine = item.holder?.mine === true || item.claim?.mine === true;
    if (claims === null || mine) return BOARD_CLAIMS.start.mine;
    return BOARD_CLAIMS.start[claims.mode];
}

/** One of the project's eligible claimants (GET /claimants): a member or an agent. */
export interface Claimant { readonly type: 'user' | 'agent'; readonly id: string; readonly name: string }
export function parseClaimants(json: unknown): Claimant[] {
    const rows = isRow(json) && Array.isArray(json.claimants) ? json.claimants : [];
    return rows.filter(isRow).flatMap((r) => {
        const id = str(r.id);
        const name = str(r.name);
        return (r.type === 'user' || r.type === 'agent') && id !== null && name !== null ? [{ type: r.type, id, name }] : [];
    });
}

/** What an assign sends: the claimant's type and id, as Tynn names them; null without a person or an agent. */
export function assignBody(raw: unknown): { assignee_type: 'user' | 'agent'; assignee_id: string } | null {
    if (!isRow(raw)) return null;
    const id = str(raw.id);
    return (raw.type === 'user' || raw.type === 'agent') && id !== null ? { assignee_type: raw.type, assignee_id: id } : null;
}

/**
 * What a propose sends (POST /slices, SliceDoor's propose arguments): a title, a description when given, and a release —
 * the one named, else the one the board is narrowed to. Never a state: a Slice starts proposed. Null without a title.
 */
export function proposeBody(raw: unknown, scope: BoardScope): Record<string, string> | null {
    const b = isRow(raw) ? raw : {};
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (title === '') return null;
    const out: Record<string, string> = { title };
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    if (description !== '') out.description = description;
    const release = str(b.release_id) ?? scope.release ?? null;
    if (release !== null) out.release_id = release;
    return out;
}

/** What a verb sends: its reason when Tynn wants one (null without it: nothing is sent); otherwise nothing. */
export function verbBody(verb: string, raw: unknown): Record<string, string> | null {
    if (!SLICE_VERB_NEEDS_REASON.includes(verb)) return {};
    const reason = isRow(raw) && typeof raw.reason === 'string' ? raw.reason.trim() : '';
    return reason === '' ? null : { reason };
}

const base = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}`;
const isLens = (v: unknown): v is BoardLens => typeof v === 'string' && (BOARD_LENSES as readonly string[]).includes(v);
const oneRepo = (scope: BoardScope): string | null => (typeof scope.repo === 'string' && scope.repo !== '' && scope.repo !== 'all' ? scope.repo : null);

function narrowing(scope: BoardScope, q: URLSearchParams): void {
    if (typeof scope.release === 'string' && scope.release !== '') q.append('release', scope.release);
    if (isLens(scope.lens)) q.append('lens', scope.lens);
}

/** GET the board: one repository's, or the whole project's (`?repo=all`), narrowed — always the workspace's own project. */
export function boardQueryPath(projectId: string, scope: BoardScope): string {
    const repo = oneRepo(scope);
    const q = new URLSearchParams();
    if (repo === null) q.append('repo', BOARD_DATA_ALL.query.repo);
    narrowing(scope, q);
    const path = repo === null ? BOARD_DATA_ALL.path : BOARD_DATA_API.path.replace('{repositoryId}', encodeURIComponent(repo));
    const query = q.toString();
    return `${base(projectId)}${path}${query === '' ? '' : `?${query}`}`;
}

/** The call behind an offered action, its ids encoded; null for an action not offered or an id it needs and lacks. */
export function boardActionRequest(projectId: string, action: string, ids: BoardIds): { method: BoardMethod; path: string } | null {
    const api = BOARD_API[action];
    if (!api) return null;
    let missing = false;
    const path = api.path.replace(/\{(sliceId|releaseId|taskId)\}/g, (_m, key: keyof BoardIds) => {
        const value = ids[key];
        if (typeof value !== 'string' || value === '') { missing = true; return ''; }
        return encodeURIComponent(value);
    });
    return missing ? null : { method: api.method, path: `${base(projectId)}${path}` };
}

/** The ids an action on a card needs. */
export function idsOf(c: Pick<BoardCard, 'id'>): BoardIds {
    return { sliceId: c.id };
}

// ── A card's detail: its Slice (slice.v1), minimal until the Slice panel (GC-2) ───────────────────────────────────

export interface BoardDetail {
    readonly id: string;
    readonly number: string | null;
    readonly title: string;
    readonly description: string;
    readonly state: ShownSliceState;
    readonly stateLabel: string;
    readonly acceptanceCriteria: readonly string[];
    readonly tasks: ReadonlyArray<{ readonly id: string; readonly number: string | null; readonly title: string; readonly status: string }>;
    /** Run attempts. */
    readonly attempts: number;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const hash = (n: string | null) => (n === null ? null : `#${n}`);

/** Tynn's Slice answer (slice.v1, also a verb's 200) as the detail draws it; null when it is not one. */
export function parseDetail(json: unknown): BoardDetail | null {
    if (!isRow(json) || json.schema !== 'slice.v1' || !isRow(json.slice)) return null;
    const s = json.slice;
    const id = str(s.id);
    if (id === null) return null;
    const state = sliceStateOf(s);
    return {
        id,
        number: hash(str(s.number)),
        title: str(s.title) ?? '',
        description: typeof s.description === 'string' ? s.description : '',
        state,
        stateLabel: str(s.state_label) ?? (state === 'unknown' ? 'Unknown' : SLICE_STATE_LABEL[state]),
        acceptanceCriteria: strings(s.acceptance_criteria),
        tasks: Array.isArray(s.tasks)
            ? s.tasks.filter(isRow).flatMap((t) => {
                const tid = str(t.id);
                return tid === null ? [] : [{ id: tid, number: hash(str(t.task_number)), title: str(t.title) ?? '', status: str(t.status) ?? '' }];
            })
            : [],
        attempts: Array.isArray(s.runs) ? s.runs.length : 0,
    };
}

/** The detail call for a focus (`slice:<id>`); null for anything else. */
export function boardDetailRequest(projectId: string, focus: string | undefined): { method: BoardMethod; path: string } | null {
    const m = typeof focus === 'string' ? /^slice:(.+)$/.exec(focus) : null;
    const id = m?.[1];
    return id === undefined ? null : boardActionRequest(projectId, 'slice.detail', { sliceId: id });
}

/** An action, in flight or ended: what the tab says while it runs, and after. */
export interface BoardOp { readonly action: string; readonly phase: 'running' | 'done' | 'failed'; readonly reason?: string }

/** Run one action and say so: `running` first, then `done` or `failed` with the reason (never silent, never a hang). */
export async function performBoardAction(
    host: Pick<TynnBoardHost, 'act'>,
    workspaceId: string,
    input: BoardActionInput,
    report: (op: BoardOp) => void,
): Promise<{ ok: true } | BoardRefusal> {
    report({ action: input.action, phase: 'running' });
    let r: { ok: true } | BoardRefusal;
    try {
        r = await host.act(workspaceId, input);
    } catch (error) {
        r = { ok: false, state: 'error', reason: error instanceof Error ? error.message : String(error) };
    }
    report(r.ok ? { action: input.action, phase: 'done' } : { action: input.action, phase: 'failed', reason: r.reason });
    return r;
}

/**
 * tynn.ai's "Claim + Run" (a task's "Claim + Start"): claim, and run only once the claim has landed (a required-mode
 * project will not run an unclaimed Slice). One progress line for both (`<kind>.claim-start`).
 */
export async function performClaimThenStart(
    host: Pick<TynnBoardHost, 'act'>,
    workspaceId: string,
    kind: 'slice' | 'task',
    ids: BoardIds,
    report: (op: BoardOp) => void,
): Promise<{ ok: true } | BoardRefusal> {
    const action = `${kind}.claim-start`;
    report({ action, phase: 'running' });
    const run = async (step: string): Promise<{ ok: true } | BoardRefusal> => {
        try {
            const r = await host.act(workspaceId, { action: `${kind}.${step}`, ids });
            return r.ok ? { ok: true } : r;
        } catch (error) {
            return { ok: false, state: 'error', reason: error instanceof Error ? error.message : String(error) };
        }
    };
    let r = await run('claim');
    if (r.ok) r = await run(kind === 'slice' ? 'run' : 'start');
    report(r.ok ? { action, phase: 'done' } : { action, phase: 'failed', reason: r.reason });
    return r;
}

// ── The live board (workspace-ux 0.15.0 data.live) ──────────────────────────────────────────────────────────────────

/**
 * How the board goes live, as the contract's `data.live` declares it (its prose left out): the board's own channel, the
 * Slice, release and task events, the signing door, and what changed since a cursor (board_changes.v1).
 */
export const BOARD_LIVE = {
    channel: 'private-project-board.{projectId}',
    push: { method: 'GET', path: '/api/v1/broadcasting-config', scope: 'genie:discovery' },
    auth: { method: 'POST', path: '/broadcasting-auth', body: ['socket_id', 'channel_name'] },
    events: ['release.created', 'release.updated', 'release.deleted', 'slice.created', 'slice.updated', 'slice.deleted', 'task.created', 'task.updated', 'task.deleted'],
    cursor: 'cursor',
    changes: {
        method: 'GET',
        path: '/board/changes',
        query: ['since', 'repo'],
        schema: 'board_changes.v1',
        answer: ['schema', 'cursor', 'slices', 'ids'],
    },
} as const;

/** The live icon: following Tynn, getting there, the link dropped, or not live at all (no icon). */
export type LiveState = 'connecting' | 'live' | 'reconnecting' | 'off';
/** A ring: the ids an event named (the item and what it belongs to), or a catch-up after (re)subscribing. */
export interface BoardRing { readonly ids: readonly string[]; readonly catchUp: boolean }
export type BoardLiveSignal = { readonly state: LiveState } | { readonly ring: BoardRing };

/** What changed on the board since a cursor (board_changes.v1). */
export interface BoardChanges {
    /** The next ask's cursor. */
    readonly cursor: string;
    /** Every card on the board now; a card not among them is gone. */
    readonly ids: readonly string[];
    /** The cards that changed since the cursor. */
    readonly cards: readonly BoardCard[];
}

export function liveChannel(projectId: string): string {
    return BOARD_LIVE.channel.replace('{projectId}', projectId);
}

/** The pause before the next dial after `attempt` failed ones: 1 s, doubling, at most 30 s. */
export function liveReconnectDelay(attempt: number): number {
    return Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt));
}

/** The ids a board event names: the item, and what it belongs to (a task's Slice, a Slice's release). */
export function ringIds(event: string, data: unknown): string[] {
    const kind = event.split('.')[0] ?? '';
    const row = isRow(data) && isRow(data[kind]) ? (data[kind] as Row) : null;
    if (row === null) return [];
    const parent = kind === 'task' ? row.slice_id : kind === 'slice' ? row.release_id : null;
    return [str(row.id), str(parent)].filter((id): id is string => id !== null);
}

/** GET what changed since a cursor, for the board shown (the project's or one repository's, as narrowed). */
export function boardChangesPath(projectId: string, scope: BoardScope, cursor: string): string {
    const q = new URLSearchParams();
    q.append('since', cursor);
    q.append('repo', oneRepo(scope) ?? BOARD_DATA_ALL.query.repo);
    // The board narrowed by a release or a lens: Tynn's changes are read through the same narrowing, so `ids` is this board's.
    narrowing(scope, q);
    return `${base(projectId)}${BOARD_LIVE.changes.path}?${q.toString()}`;
}

/** Tynn's changes answer (board_changes.v1); null when it is not one. */
export function parseBoardChanges(json: unknown, readOnly = false): BoardChanges | null {
    if (!isRow(json)) return null;
    const cursor = str(json.cursor);
    if (cursor === null || !Array.isArray(json.ids) || !Array.isArray(json.slices)) return null;
    return {
        cursor,
        ids: json.ids.map(str).filter((id): id is string => id !== null),
        cards: cardsOf(json.slices, readOnly),
    };
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameCards = (a: readonly BoardCard[], b: readonly BoardCard[]) => a.length === b.length && a.every((c, i) => c === b[i]);

/**
 * Apply what changed to the board, touching only what changed: a card that did not change keeps its object, a column
 * whose cards did not change keeps its object, and when nothing changed the very same view comes back — so the tab
 * redraws only what changed (the owner's rule for live views). A card goes to the column its state names, in the order
 * of Tynn's `ids` (the board's own order); one whose state has no column here leaves. `missing` is the ids on the board
 * the view holds no card for and the answer did not carry: ask for them; never invent them.
 */
export function applyBoardChanges(view: BoardView, changes: BoardChanges): { view: BoardView; missing: string[] } {
    const held = new Map<string, BoardCard>();
    for (const c of [...view.columns.flatMap((col) => col.cards), ...view.proposed.cards]) held.set(c.id, c);
    if (view.next !== null && !held.has(view.next.id)) held.set(view.next.id, view.next);
    const fresh = new Map(changes.cards.map((c) => [c.id, view.readOnly ? { ...c, verbs: [] } : c]));
    const missing: string[] = [];
    const cards: BoardCard[] = [];
    for (const id of changes.ids) {
        const old = held.get(id);
        const now = fresh.get(id);
        const next = now !== undefined && (old === undefined || !sameJson(now, old)) ? now : old;
        if (next === undefined) missing.push(id);
        else cards.push(next);
    }

    const columns = view.columns.map((old) => {
        const mine = cards.filter((c) => c.state === old.key);
        return sameCards(mine, old.cards) ? old : { ...old, cards: mine, count: mine.length };
    });
    const proposedCards = cards.filter((c) => c.state === 'proposed');
    const proposed = sameCards(proposedCards, view.proposed.cards) ? view.proposed : { count: proposedCards.length, cards: proposedCards };

    // Pull next is the card it named, as it is now; once it is no longer ready (run elsewhere) or gone, there is none to pull.
    let next = view.next;
    if (next !== null) {
        const now = fresh.get(next.id) ?? (changes.ids.includes(next.id) ? next : null);
        next = now !== null && now.state === 'ready' ? (sameJson(now, view.next) ? view.next : now) : null;
    }

    // WIP follows the counted columns (a hotfix never counts) — unless the board is narrowed, when Tynn's count stands.
    let wip = view.wip;
    const columnsChanged = columns.some((c, i) => c !== view.columns[i]);
    if (wip !== null && columnsChanged && !view.narrowed) {
        const count = columns.filter((c) => c.counted).flatMap((c) => c.cards).filter((c) => !c.hotfix).length;
        if (count !== wip.count) wip = { ...wip, count };
    }

    const unchanged = !columnsChanged && proposed === view.proposed && next === view.next && wip === view.wip;
    return unchanged ? { view, missing } : { view: { ...view, columns, proposed, next, wip }, missing };
}

/** How long a burst of rings is gathered into one ask. */
export const LIVE_QUIET_MS = 300;

/** `C`: what an answer is — the board's changes unless named (never inferred); the Tynn tab's Issues name theirs (row I1). */
export interface BoardFollowerPorts<C = BoardChanges> {
    /** The cursor the board is up to: from its read, then each applied answer. Null: this board cannot follow. */
    cursor(): string | null;
    fetch(cursor: string, ids: readonly string[]): Promise<{ ok: true; changes: NoInfer<C> } | { ok: false; state: string; reason: string }>;
    /** Apply an answer (and take its cursor); answers the ids it named that the board holds no card for. */
    apply(changes: NoInfer<C>): readonly string[];
    refused(refusal: { state: string; reason: string }): void;
    schedule(fn: () => void, ms: number): () => void;
}

/**
 * RINGS IN, WHAT CHANGED OUT: one ask per burst of rings (LIVE_QUIET_MS), carrying every id they named; at once for a
 * catch-up; one ask at a time, so a ring while one is out is asked after it, from the cursor it returned; and one more
 * ask for rows an answer named but did not carry. It never re-reads the board.
 */
export class BoardFollower<C = BoardChanges> {
    readonly #ports: BoardFollowerPorts<C>;
    readonly #pending = new Set<string>();
    #cancel: (() => void) | null = null;
    #armedMs: number | null = null;
    #busy = false;
    #again = false;
    #urgent = false;
    #stopped = false;

    constructor(ports: BoardFollowerPorts<C>) {
        this.#ports = ports;
    }

    ring(ids: readonly string[], catchUp: boolean): void {
        if (this.#stopped) return;
        for (const id of ids) this.#pending.add(id);
        if (catchUp) this.#urgent = true;
        if (this.#busy) { this.#again = true; return; }
        this.#arm();
    }

    stop(): void {
        this.#stopped = true;
        this.#cancel?.();
        this.#cancel = null;
    }

    #arm(): void {
        const ms = this.#urgent ? 0 : LIVE_QUIET_MS;
        if (this.#cancel !== null && this.#armedMs !== null && this.#armedMs <= ms) return;
        this.#cancel?.();
        this.#armedMs = ms;
        this.#cancel = this.#ports.schedule(() => { this.#cancel = null; this.#armedMs = null; void this.#pull(); }, ms);
    }

    async #pull(): Promise<void> {
        if (this.#stopped) return;
        const cursor = this.#ports.cursor();
        const ids = [...this.#pending];
        this.#pending.clear();
        this.#urgent = false;
        if (cursor === null) return;
        this.#busy = true;
        let answer: Awaited<ReturnType<BoardFollowerPorts<C>['fetch']>>;
        try {
            answer = await this.#ports.fetch(cursor, ids);
        } catch (error) {
            answer = { ok: false, state: 'error', reason: error instanceof Error ? error.message : String(error) };
        }
        this.#busy = false;
        if (this.#stopped) return;
        if (answer.ok) {
            const asked = new Set(ids);
            for (const id of this.#ports.apply(answer.changes)) {
                if (!asked.has(id)) { this.#pending.add(id); this.#again = true; }
            }
        } else {
            this.#ports.refused({ state: answer.state, reason: answer.reason });
        }
        if (this.#again) { this.#again = false; this.#arm(); }
    }
}

