import { isAnsweredBy, type AnsweredBy } from './profile.js';
import type { ReportId } from './report.js';
import type { IsoDate } from './types.js';

/**
 * THE RUNS OF THE REVIEWS (Tynn #520), pure. A report is a file in the workspace's repo, so it is there on every machine; a
 * run that left none is known only to the Genie it ran on, and is kept in Genie's home (main/compliance-runs.ts). The
 * history is both, each once.
 */

export type RunEnd =
    | { readonly kind: 'report'; readonly report: string }
    /**
     * It handed in answers about the workspace and no report: how many the repo gave, and how many Genie asks a person (Tynn #515).
     * `waits`: the repo's are not saved yet, a person chooses first. `not_saved`: they never were, and why. Neither: they are saved.
     */
    | { readonly kind: 'answers'; readonly found: number; readonly asked: number; readonly waits?: true; readonly not_saved?: string }
    /** It ended, and the report waits for a person: git would commit it (Tynn #511). */
    | { readonly kind: 'waits' }
    /** `fix`: where a person mends what kept it from starting (Tynn #1461). */
    | { readonly kind: 'no_report'; readonly reason: string; readonly fix?: 'toolchain' }
    /** A person stopped it: nobody else can. */
    | { readonly kind: 'stopped' }
    /** Genie stopped under it. */
    | { readonly kind: 'interrupted'; readonly reason: string };

export interface ReviewRun {
    readonly id: string;
    /** The Flow it is a run of. */
    readonly flow: string;
    readonly title: string;
    readonly by: AnsweredBy;
    /** The agent that did the review, by its name then. */
    readonly agent: string;
    readonly started: string;
    /** Null while it is under way. */
    readonly end: RunEnd | null;
}

/** How far a run is. Only in memory. */
export interface RunProgress {
    readonly done: number;
    readonly total: number;
    readonly stopping: boolean;
}

export interface HistoryRow {
    readonly key: string;
    readonly on: IsoDate;
    /** When this Genie started it; null for a report that came from elsewhere, of which only the day is known. */
    readonly started: string | null;
    /** The Flow, where this Genie knows it. */
    readonly flow: string | null;
    readonly title: string;
    /** Null for a report that came from elsewhere. */
    readonly by: AnsweredBy | null;
    readonly end: RunEnd;
}

/** A Flow's reports have its name: `builtin:gap-review` writes `2026-12-23-gap-review.md`. */
export const reviewOf = (flow: string): string => flow.replace(/^builtin:/, '');

/** What is kept of each workspace. */
export const KEPT_RUNS = 50;

const isText = (v: unknown, most: number): v is string => typeof v === 'string' && v !== '' && v.length <= most;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `undefined`: not an end. */
function endOf(given: unknown): RunEnd | null | undefined {
    if (given === null) return null;
    if (!isObject(given)) return undefined;
    switch (given.kind) {
        case 'waits': case 'stopped': return { kind: given.kind };
        case 'report': return isText(given.report, 200) ? { kind: 'report', report: given.report } : undefined;
        case 'answers': {
            const { found, asked, waits, not_saved } = given;
            if (!isCount(found) || !isCount(asked) || (waits !== undefined && waits !== true) || (not_saved !== undefined && !isText(not_saved, 20_000))) return undefined;
            return { kind: 'answers', found, asked, ...(waits ? { waits } : {}), ...(not_saved !== undefined ? { not_saved } : {}) };
        }
        case 'no_report': return isText(given.reason, 20_000) ? { kind: 'no_report', reason: given.reason, ...(given.fix === 'toolchain' ? { fix: 'toolchain' } : {}) } : undefined;
        case 'interrupted': return isText(given.reason, 20_000) ? { kind: 'interrupted', reason: given.reason } : undefined;
        default: return undefined;
    }
}

function runOf(given: unknown): readonly ReviewRun[] {
    if (!isObject(given)) return [];
    const { id, flow, title, by, agent, started } = given, end = endOf(given.end);
    return isText(id, 100) && isText(flow, 200) && isText(title, 200) && isAnsweredBy(by) && isText(agent, 200) && isText(started, 40) && !Number.isNaN(Date.parse(started)) && end !== undefined
        ? [{ id, flow, title, by, agent, started, end }] : [];
}

const VERSION = 1;
export const keptRuns = (runs: ReadonlyMap<string, readonly ReviewRun[]>): unknown => ({ version: VERSION, runs: Object.fromEntries(runs) });

/** The file as it is kept, read back: what is not a run is no run. Null: not a file of ours. */
export function keptRunsOf(raw: unknown): Map<string, ReviewRun[]> | null {
    if (!isObject(raw) || raw.version !== VERSION || !isObject(raw.runs)) return null;
    return new Map(Object.entries(raw.runs).map(([workspaceId, runs]) => [workspaceId, Array.isArray(runs) ? runs.flatMap(runOf) : []]));
}

/**
 * The runs that ended and the reports there are, the newest first. `reports` null: they cannot be listed now. `titles`: the
 * Flows this Genie knows, by their id.
 */
export function historyOf(runs: readonly ReviewRun[], reports: readonly ReportId[] | null, titles: ReadonlyMap<string, string>): readonly HistoryRow[] {
    const there = new Map(reports?.map((r) => [r.id, r]) ?? []);
    const flowOf = new Map([...titles.keys()].map((flow) => [reviewOf(flow), flow]));
    const rows: { readonly row: HistoryRow; readonly n: number }[] = [];
    const told = new Set<string>();
    // The newest first, so that a report's name that was used twice is the later run's.
    [...runs].forEach((run, i) => {
        if (run.end === null) return;
        const id = run.end.kind === 'report' ? run.end.report : null;
        const mine = id !== null && !told.has(id) && (reports === null || there.has(id));
        if (id !== null && mine) told.add(id);
        const end: RunEnd = id === null || mine ? run.end : { kind: 'no_report', reason: 'Its report is not in the repo any more.' };
        rows.push({ row: { key: mine ? id! : run.id, on: there.get(id ?? '')?.on ?? run.started.slice(0, 10), started: run.started, flow: run.flow, title: run.title, by: run.by, end }, n: runs.length - i });
    });
    for (const r of reports ?? []) {
        if (told.has(r.id)) continue;
        const flow = flowOf.get(r.review) ?? null;
        rows.push({ row: { key: r.id, on: r.on, started: null, flow, title: flow === null ? r.review : titles.get(flow)!, by: null, end: { kind: 'report', report: r.id } }, n: 0 });
    }
    // Of one day, the runs of this Genie in their order, then what came from elsewhere.
    return rows.sort((a, b) => (a.row.on === b.row.on ? b.n - a.n : a.row.on < b.row.on ? 1 : -1)).map(({ row }) => row);
}
