import type { FindingState, ReportId } from './report.js';
import type { ComplianceContent, ControlId, IsoDate } from './types.js';

/**
 * A REPORT AS THE PAGE SHOWS IT (Tynn #520), pure: each control by its id, with what changed since the last report of the same
 * review. The file is the repo's, so anybody can have changed it: what is shown is taken apart line by line
 * (report.ts `controlOf`), never drawn as the Markdown it is.
 */

export interface SeenReport {
    readonly report: ReportId;
    readonly bodies: ReadonlyMap<string, string>;
}

export interface ReportControl {
    readonly id: ControlId;
    readonly title: string;
    readonly state: FindingState;
    /** Against the last report; null when there is none, or it cannot be read. */
    readonly change: 'new' | 'changed' | 'same' | null;
    /** What it was, when that is another. */
    readonly was: FindingState | null;
    readonly seen: readonly string[];
    readonly missing: readonly string[];
    readonly ask: readonly string[];
    /** Lines that Genie did not write so. */
    readonly left_out: number;
    readonly may_be_out_of_date: boolean;
}

export interface ReportView {
    readonly report: ReportId;
    readonly path: string;
    readonly since: { readonly state: 'first' } | { readonly state: 'not_known' | 'known'; readonly on: IsoDate; readonly id: string };
    /** What changed first. */
    readonly controls: readonly ReportControl[];
    /** In the last one and not in this one. */
    readonly gone: readonly { readonly id: ControlId; readonly title: string }[];
    /** Controls in the file that this Genie does not have. */
    readonly others: number;
}

/** `before`: the last report of the same review; `'not_known'` when it is there and cannot be read. */
export function reportView(now: SeenReport & { readonly path: string }, _before: SeenReport | { readonly report: ReportId; readonly bodies: null } | null, _content: ComplianceContent, _today: IsoDate): ReportView {
    return { report: now.report, path: now.path, since: { state: 'first' }, controls: [], gone: [], others: 0 };
}
