import { SLICE_STATE_LABEL, sliceStateLabel, type ShownSliceState, type SliceState } from './slice-state.js';

/**
 * A SLICE'S PAGE, IN TYNN.AI'S WORDS (Tynn #1828). tynn.ai's Slice page (Pages/v2/Project/Slice.jsx, _lib/SlicePanel.jsx and
 * _lib/slice/*.js) says what a move did, what a button does and what an attempt cost; the Tynn tab says the same. Nothing here
 * shows a value as Tynn stores it: `awaiting_review` and `backlog` are for programs.
 */

/** What tynn.ai's Slice page has and this one does not yet, and the Slice that brings it. */
const NEEDS_TYNN = 'Tynn’s API does not send it, or has no door for it, yet (Tynn #1823)';
export const SLICE_PAGE_GAPS: Readonly<Record<string, string>> = {
    repository: NEEDS_TYNN,
    'why-a-step-rests': NEEDS_TYNN,
    'moves-between-releases': NEEDS_TYNN,
    'who-approved': NEEDS_TYNN,
    approve: NEEDS_TYNN,
    'acknowledge-a-handoff': NEEDS_TYNN,
    'report-a-correction': NEEDS_TYNN,
    'decide-a-correction': NEEDS_TYNN,
    'delete-a-finished-slice': NEEDS_TYNN,
    'who-holds-the-limit': NEEDS_TYNN,
};

/** A value Tynn stores, as words: `gate_run` is "Gate run". */
export function inWords(value: string): string {
    const words = value.replace(/[_-]+/g, ' ').trim();
    return words === '' ? '' : words[0]!.toUpperCase() + words.slice(1);
}

/** A state as a person reads it, one a newer Tynn added included. */
export const stateInWords = (state: string): string => (Object.hasOwn(SLICE_STATE_LABEL, state) ? sliceStateLabel(state as SliceState) : inWords(state));

const DID: Readonly<Record<string, string>> = {
    propose: 'Added',
    ready: 'Marked ready',
    unready: 'Moved back to proposed',
    run: 'Started',
    submit: 'Sent for review',
    abandon: 'Given back',
    fail: 'Marked as failed',
    block: 'Blocked',
    unblock: 'Unblocked',
    cancel: 'Cancelled',
    repropose: 'Proposed again',
    accept: 'Accepted',
    reject: 'Sent back',
    restore: 'Restored',
};
/** What a move did; null for one from before moves had a verb, whose two states say it all. */
export function moveSaid(verb: string | null, to: string | null): string | null {
    if (verb === null || verb === '' || verb === 'backfill') return null;
    if (verb === 'reject' && to === 'rejected') return 'Rejected';
    return DID[verb] ?? inWords(verb);
}

export type StepField = 'reason' | 'pr_url' | 'head_commit';
export interface SliceStepWords { readonly verb: string; readonly label: string; readonly icon: string; readonly title: string; readonly danger?: boolean; readonly needs: readonly StepField[] }
/** The steps of the action row, in tynn.ai's order. Accept and reject are the review's. */
export const SLICE_STEPS: readonly SliceStepWords[] = [
    { verb: 'ready', label: 'Ready', icon: 'circle-dot', title: 'Mark ready to be pulled', needs: [] },
    { verb: 'run', label: 'Run', icon: 'play', title: 'Start a run attempt', needs: [] },
    { verb: 'submit', label: 'Submit', icon: 'send', title: 'Submit for review, with the pull request', needs: ['pr_url', 'head_commit'] },
    { verb: 'unblock', label: 'Unblock', icon: 'circle-play', title: 'Back to where it was', needs: [] },
    { verb: 'repropose', label: 'Repropose', icon: 'rotate-ccw', title: 'Back to proposed, as a new revision', needs: ['reason'] },
    { verb: 'unready', label: 'Unready', icon: 'undo-2', title: 'Back to proposed: the scope changed', needs: ['reason'] },
    { verb: 'abandon', label: 'Abandon', icon: 'log-out', title: 'Give it back: the attempt closes, the Slice is ready again', needs: [] },
    { verb: 'block', label: 'Block', icon: 'octagon-alert', title: 'Blocked: say on what', needs: ['reason'] },
    { verb: 'fail', label: 'Fail', icon: 'triangle-alert', title: 'The approach does not hold', danger: true, needs: ['reason'] },
    { verb: 'cancel', label: 'Cancel', icon: 'ban', title: 'Cancel this Slice', danger: true, needs: ['reason'] },
];
export const STEP_FIELDS: Readonly<Record<StepField, { readonly label: string; readonly placeholder: string; readonly required: boolean }>> = {
    reason: { label: 'Reason', placeholder: 'Why', required: true },
    pr_url: { label: 'Pull request', placeholder: 'https://…/pull/12', required: false },
    head_commit: { label: 'Head commit', placeholder: 'optional', required: false },
};
/** The steps that move the work forward: the first open one is the button that stands out. */
const FORWARD: readonly string[] = ['ready', 'run', 'submit', 'unblock', 'repropose'];
export function stepsInOrder(verbs: readonly string[]): readonly (SliceStepWords & { readonly primary: boolean })[] {
    const open = SLICE_STEPS.filter((s) => verbs.includes(s.verb));
    const first = open.find((s) => FORWARD.includes(s.verb));
    return open.map((s) => ({ ...s, primary: s === first }));
}

/** An attempt's cost. What nobody metered is unknown, never nothing; what its own machine reported says so. */
export function runCost(run: { readonly cost_known?: unknown; readonly cost_source?: unknown; readonly cost_usd?: unknown }): string {
    if (run.cost_known !== true || typeof run.cost_usd !== 'number' || !Number.isFinite(run.cost_usd)) return 'cost unknown';
    const usd = `$${run.cost_usd.toFixed(2)}`;
    return run.cost_source === 'attested' ? usd : run.cost_source === 'reported' ? `${usd} reported` : 'cost unknown';
}

export type LookColour = 'green' | 'red' | 'amber' | 'sky' | 'blue' | 'slate';
const CORRECTION: Readonly<Record<string, { readonly label: string; readonly colour: LookColour }>> = {
    candidate: { label: 'Candidate', colour: 'amber' },
    adjudicated_error: { label: 'Error', colour: 'red' },
    adjudicated_preference: { label: 'Preference', colour: 'sky' },
    rejected: { label: 'Rejected', colour: 'slate' },
};
export const correctionLook = (status: string): { readonly label: string; readonly colour: LookColour } => CORRECTION[status] ?? { label: inWords(status), colour: 'slate' };

interface TaskLook { readonly label: string; readonly icon: string; readonly tone: string }
/** Tynn's own labels (TaskStatus::label()), with tynn.ai's icons. */
const TASK: Readonly<Record<string, TaskLook>> = {
    backlog: { label: 'Backlog', icon: 'circle', tone: 'text-[var(--fg-3)]' },
    doing: { label: 'Doing', icon: 'circle-play', tone: 'text-[var(--accent)]' },
    qa: { label: 'QA', icon: 'eye', tone: 'text-[var(--warning)]' },
    done: { label: 'Done', icon: 'circle-check', tone: 'text-[var(--success,#22c55e)]' },
    blocked: { label: 'Blocked', icon: 'octagon-alert', tone: 'text-[var(--danger,#ef4444)]' },
    archived: { label: 'Archived', icon: 'archive', tone: 'text-[var(--fg-3)]' },
};
export const taskLook = (status: string): TaskLook => TASK[status] ?? { label: inWords(status), icon: 'circle', tone: 'text-[var(--fg-3)]' };
/** An archived task is out of the plan, so it counts as done. */
export const tasksDone = (tasks: readonly { readonly status: string }[]): number => tasks.filter((t) => t.status === 'done' || t.status === 'archived').length;

const STATE_LOOK: Readonly<Record<SliceState, { readonly icon: string; readonly colour: LookColour }>> = {
    proposed: { icon: 'lightbulb', colour: 'slate' },
    ready: { icon: 'circle-dot', colour: 'sky' },
    running: { icon: 'circle-play', colour: 'blue' },
    awaiting_review: { icon: 'eye', colour: 'amber' },
    blocked: { icon: 'octagon-alert', colour: 'red' },
    accepted: { icon: 'circle-check', colour: 'green' },
    rejected: { icon: 'circle-x', colour: 'red' },
    cancelled: { icon: 'ban', colour: 'slate' },
    failed: { icon: 'triangle-alert', colour: 'red' },
};
export const stateLook = (state: string): { readonly icon: string; readonly colour: LookColour } => (Object.hasOwn(STATE_LOOK, state) ? STATE_LOOK[state as SliceState] : { icon: 'circle', colour: 'slate' });
export type { ShownSliceState };

interface EvidenceRow {
    readonly id: string; readonly kind: string; readonly outcome: string | null; readonly gate: string | null; readonly commit: string | null; readonly url: string | null;
    readonly note: string | null; readonly by: string | null; readonly at: string | null; readonly agent?: boolean; readonly source?: string | null;
    readonly contains?: { readonly text: string; readonly verified: boolean } | null;
}
interface RunRow {
    readonly id: string; readonly attempt: number; readonly outcome: string | null; readonly by: string | null; readonly pr: string | null; readonly head: string | null;
    readonly agent?: boolean; readonly startedAt?: string | null; readonly endedAt?: string | null;
}
/** The evidence as tynn.ai lists it: the pull requests that were submitted, newest first and each once, then what was recorded. */
export function evidenceRows(runs: readonly RunRow[], recorded: readonly EvidenceRow[]): readonly EvidenceRow[] {
    const seen = new Set<string>();
    const prs = [...runs].sort((a, b) => b.attempt - a.attempt).flatMap((r): EvidenceRow[] => {
        if (r.pr === null || seen.has(r.pr)) return [];
        seen.add(r.pr);
        return [{ id: `pr-${r.id}`, kind: 'pull_request', outcome: r.outcome ?? 'submitted', gate: null, commit: r.head, url: r.pr, note: null, by: r.by, agent: r.agent === true, at: r.endedAt ?? r.startedAt ?? null, source: 'run' }];
    });
    return [...prs, ...recorded];
}

/** The Slice a tynn.ai link is about (`…/slice/<id>`); null for any other page. */
export function sliceIdOf(url: string | null): string | null {
    if (url === null) return null;
    try { return /^[/]slice[/]([^/]+)[/]?$/.exec(new URL(url).pathname)?.[1] ?? null; } catch { return null; }
}
/** The issue a tynn.ai link is about (`…/issues?issue=<id>`). */
export function issueIdOf(url: string | null): string | null {
    if (url === null) return null;
    try { return new URL(url).searchParams.get('issue') || null; } catch { return null; }
}
/** The Slice's own page on tynn.ai, from what Tynn named for it: same site, `/slice/<id>`. Only https. */
export function slicePageUrl(id: string, named: readonly unknown[]): string | null {
    for (const url of named) {
        if (typeof url !== 'string') continue;
        try { const at = new URL(url); if (at.protocol === 'https:') return `${at.origin}/slice/${encodeURIComponent(id)}`; } catch { /* not a link */ }
    }
    return null;
}
