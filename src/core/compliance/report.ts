import type { ComplianceContent, ControlId, IsoDate } from './types.js';

export const REPORTS_FOLDER = 'reports';
export const FINDING_STATES = {
    seen: 'Seen in the repo',
    not_seen: 'Not seen in the repo',
    not_assessed: 'Not assessed: needs a person',
} as const;
export type FindingState = keyof typeof FINDING_STATES;

/** One thing found. `where`: a file, with a line if there is one ("src/auth.ts:12"). */
export interface Finding {
    readonly text: string;
    readonly where?: string;
}

export interface ControlFindings {
    readonly id: ControlId;
    readonly state: FindingState;
    readonly seen: readonly Finding[];
    readonly missing: readonly Finding[];
    /** What no repo shows, to ask somebody. */
    readonly ask: readonly Finding[];
}

export interface ReportInput {
    /** The review it is of, as part of the file's name ("gap-review"). */
    readonly flow: string;
    readonly controls: readonly ControlFindings[];
}

/** An earlier report, as the next one needs it. */
export type EarlierReport =
    | { readonly state: 'none' }
    /** Each control's part, by its id. */
    | { readonly state: 'known'; readonly name: string; readonly bodies: ReadonlyMap<string, string> }
    | { readonly state: 'not_known'; readonly name: string };


export function reportInputOf(_given: unknown, _content: ComplianceContent): { readonly ok: true; readonly input: ReportInput } | { readonly ok: false; readonly reason: string } {
    return { ok: false, reason: 'not built' };
}
export const readReport = (_name: string, _text: string | null): EarlierReport => ({ state: 'none' });
export const reportText = (_input: ReportInput, _on: IsoDate, _earlier: EarlierReport, _content: ComplianceContent): string => '';
export const reportPlace = (_names: readonly string[], _flow: string, _on: IsoDate): { readonly name: string; readonly reads: string | null } => ({ name: 'x.md', reads: null });
