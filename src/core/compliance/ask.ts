import type { ComplianceContent, ComplianceKind, IsoDate, RecordId, SourceId } from './types.js';

/**
 * A QUESTION TO THE COMPLIANCE CONTENT (Tynn #508), pure.
 */

export interface Cited {
    readonly id: RecordId;
    readonly kind: ComplianceKind;
    readonly title: string;
    readonly as_of: IsoDate;
    readonly recheck_by: IsoDate | null;
    readonly may_be_out_of_date: boolean;
}

/** A record with what it says about itself in short; the whole of it is read by its id. */
export interface CitedRecord extends Cited {
    readonly says: string;
}

export interface CitedSource extends Cited {
    readonly id: SourceId;
    /** Nobody published it: it is what Genie would do itself. */
    readonly own_judgement: boolean;
    readonly url: string | null;
    readonly read: 'full' | 'part' | 'summary' | 'secondary' | null;
    readonly limits: string | null;
}

/** A change that does not count yet, to a text the answer or its distinctions rest on. */
export interface PendingChange extends CitedSource {
    readonly amends: readonly SourceId[];
}

export interface FoundAnswer {
    /** The question this is the answer to. It may not be word for word the one that was asked. */
    readonly asks: string;
    readonly answer: string;
    readonly limits: string | null;
    readonly record: CitedRecord;
    readonly distinctions: readonly CitedRecord[];
    readonly sources: readonly CitedSource[];
    readonly pending: readonly PendingChange[];
}

export type Asked =
    | { readonly state: 'answered'; readonly answers: readonly FoundAnswer[] }
    /** Nobody wrote an answer. `records` touch the question; `unknown_words` stand in no record at all. */
    | { readonly state: 'no_answer'; readonly says: string; readonly records: readonly CitedRecord[]; readonly unknown_words: readonly string[] };

export function askCompliance(_content: ComplianceContent, _question: string, _today: IsoDate): Asked {
    return { state: 'no_answer', says: '', records: [], unknown_words: [] };
}
