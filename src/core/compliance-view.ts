import type { YesNo } from './compliance/profile.js';
import type { ComplianceScope, ObligationStanding, RuledOut, ScopedRecord } from './compliance/scope.js';
import type { IsoDate } from './compliance/types.js';

/**
 * WHAT THE COMPLIANCE PAGE DRAWS (Tynn #518), pure: the host's scope arranged for a person. The page is a client: it reads no
 * file and decides nothing about what applies. `core/compliance/scope.ts` does that, on the host.
 */

type Refused = { readonly ok: false; readonly reason: string };

export type ScopeReply = { readonly ok: true; readonly scope: ComplianceScope } | Refused;
export type RecordReply = ({ readonly ok: true } & ScopedRecord) | Refused;
/** `held`: nothing is wrong with the answer; it waits for something to be settled about the repo. */
export type AnswerReply = { readonly ok: true; readonly changed: boolean } | (Refused & { readonly held?: string });

/** The host's Compliance, as a page on any machine reaches it. */
export interface ComplianceBridge {
    scope(workspaceId: string): Promise<ScopeReply>;
    record(workspaceId: string, id: string): Promise<RecordReply>;
    answer(workspaceId: string, given: Readonly<Record<string, YesNo | null>>): Promise<AnswerReply>;
}

/** An open question, once, with what it decides. */
export interface AskedQuestion {
    readonly id: string;
    readonly ask: string;
    readonly decides: readonly string[];
}

/** Work left out for the same reason. */
export interface LeftOutGroup {
    readonly titles: readonly string[];
    readonly because: readonly RuledOut[];
    readonly work: readonly { readonly id: string; readonly title: string }[];
}

export interface ComplianceView {
    readonly applies: readonly ObligationStanding[];
    readonly unresolved: readonly ObligationStanding[];
    readonly doesNotApply: readonly ObligationStanding[];
    readonly questions: readonly AskedQuestion[];
    readonly answered: number;
    /** The days the content was checked: the first and the last of its records'. */
    readonly checked: { readonly from: IsoDate; readonly to: IsoDate } | null;
    readonly outOfDate: number;
    readonly leftOut: readonly LeftOutGroup[];
}

export function complianceView(_scope: ComplianceScope): ComplianceView {
    return { applies: [], unresolved: [], doesNotApply: [], questions: [], answered: 0, checked: null, outOfDate: 0, leftOut: [] };
}

/** The question to ask now: the first that was not skipped; when all were, the first again. */
export function nextQuestion(questions: readonly AskedQuestion[], _skipped: ReadonlySet<string>): AskedQuestion | null {
    return questions[0] ?? null;
}

/** The workspace the page shows: the one its address names, else the one last visited, else the first. A hibernated one is in no list. */
export function complianceWorkspace(_asked: string | null, _last: string | null, _workspaces: readonly { readonly id: string; readonly asleep?: boolean | undefined }[]): string | null {
    return null;
}
