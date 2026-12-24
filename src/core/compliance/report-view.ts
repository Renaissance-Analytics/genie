import { controlOf, type FindingState, type ReportId } from './report.js';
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
    readonly gaps: readonly string[];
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
    /** What changed first, and in that a gap before the rest. */
    readonly controls: readonly ReportControl[];
    /** In the last one and not in this one. */
    readonly gone: readonly { readonly id: ControlId; readonly title: string }[];
    /** Controls in the file that this Genie does not have. */
    readonly others: number;
}

const ORDER: readonly ReportControl['change'][] = ['changed', 'new', 'same', null];

/** `before`: the last report of the same review; its `bodies` null when it is there and cannot be read. */
export function reportView(now: SeenReport & { readonly path: string }, before: { readonly report: ReportId; readonly bodies: SeenReport['bodies'] | null } | null, content: ComplianceContent, today: IsoDate): ReportView {
    const last = before?.bodies ?? null;
    const controls = content.controls.flatMap((c): ReportControl[] => {
        const body = now.bodies.get(c.id);
        const read = body === undefined ? null : controlOf(body);
        if (read === null) return [];
        const was = last?.get(c.id);
        const change = last === null ? null : was === undefined ? 'new' : was === body ? 'same' : 'changed';
        const state = change === 'changed' ? controlOf(was!)?.state ?? null : null;
        return [{ id: c.id, title: c.title, change, was: state === read.state ? null : state, ...read, may_be_out_of_date: c.volatile && c.recheck_by < today }];
    });
    return {
        report: now.report, path: now.path,
        since: before === null ? { state: 'first' } : { state: last === null ? 'not_known' : 'known', on: before.report.on, id: before.report.id },
        controls: controls.map((c, i) => ({ c, i })).sort((a, b) => ORDER.indexOf(a.c.change) - ORDER.indexOf(b.c.change) || Number(b.c.state === 'gap') - Number(a.c.state === 'gap') || a.i - b.i).map(({ c }) => c),
        gone: last === null ? [] : content.controls.filter((c) => last.has(c.id) && !now.bodies.has(c.id)).map((c) => ({ id: c.id, title: c.title })),
        others: [...now.bodies.keys()].filter((id) => !content.controls.some((c) => c.id === id)).length,
    };
}
