import type { AnsweredBy } from './profile.js';
import type { ReportId } from './report.js';
import type { IsoDate } from './types.js';

/**
 * THE RUNS OF THE REVIEWS (Tynn #520), pure. A report is a file in the workspace's repo, so it is there on every machine; a
 * run that left none is known only to the Genie it ran on, and is kept in Genie's home (main/compliance-runs.ts). The
 * history is both, each once.
 */

export type RunEnd =
    | { readonly kind: 'report'; readonly report: string }
    /** It ended, and the report waits for a person: git would commit it (Tynn #511). */
    | { readonly kind: 'waits' }
    | { readonly kind: 'no_report'; readonly reason: string }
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
    /** Its agent is at its provider's limit: when that ends, or null when that is not known. */
    readonly paused: { readonly until: number | null } | null;
    readonly stopping: boolean;
}

export interface HistoryRow {
    readonly key: string;
    readonly on: IsoDate;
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

/** The file as it is kept, read back: what is not a run is no run. Null: not a file of ours. */
export function keptRunsOf(_raw: unknown): Map<string, ReviewRun[]> | null {
    return new Map();
}

/** The runs that ended and the reports there are, the newest first. `reports` null: they cannot be listed now. */
export function historyOf(_runs: readonly ReviewRun[], _reports: readonly ReportId[] | null, _titles: ReadonlyMap<string, string>): readonly HistoryRow[] {
    return [];
}
