import { complianceGraph, linksOf } from './graph.js';
import type { AnsweredBy, Profile, ProfileAnswer } from './profile.js';
import { COMPLIANCE_KINDS, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type DecidingQuestion, type IsoDate, type Obligation, type ObligationId, type ObligationNature, type RecordId } from './types.js';

/**
 * WHAT OF THE CONTENT CONCERNS A WORKSPACE (Tynn #510), pure: the records against its answers. One no rules an obligation
 * out, and that no is the reason shown; every question must be a yes for it to apply; anything else is unresolved. An
 * open question never rules anything out, and neither does a profile that is not known.
 *
 * What belongs only to obligations that are ruled out is left out of the work, and LISTED as left out with the answer
 * that did it: nothing goes without a word. Whether the workspace meets anything is never said here.
 */

export type Standing = 'applies' | 'does_not_apply' | 'unresolved';

/** The answer that ruled an obligation out. */
export interface RuledOut {
    readonly obligation_id: ObligationId;
    readonly question_id: DecidingQuestion['id'];
    readonly ask: string;
    readonly no_means: string;
    readonly answered_by: AnsweredBy;
    readonly answered_on: IsoDate;
}

export interface OpenQuestion {
    readonly question_id: DecidingQuestion['id'];
    readonly ask: string;
}

/** A record's date, and whether the day to look at it again has passed. */
export interface Checked {
    readonly as_of: IsoDate;
    readonly may_be_out_of_date: boolean;
}

export interface ObligationStanding extends Checked {
    readonly id: ObligationId;
    readonly title: string;
    readonly nature: ObligationNature;
    readonly standing: Standing;
    /** Why it does not apply; empty in the other two. */
    readonly because: readonly RuledOut[];
    /** What must be answered first; empty unless it is unresolved. */
    readonly open: readonly OpenQuestion[];
}

/** A requirement or a control: it stands as the obligations it is there for do. */
export interface WorkStanding extends Checked {
    readonly id: RecordId;
    readonly kind: 'requirements' | 'controls';
    readonly title: string;
    readonly standing: Standing;
    readonly obligation_ids: readonly ObligationId[];
    readonly because: readonly RuledOut[];
}

export interface AnsweredQuestion extends ProfileAnswer, OpenQuestion {}

export interface ComplianceScope {
    readonly profile:
        | { readonly state: 'none' }
        | { readonly state: 'not_known'; readonly reason: string }
        /** `not_asked`: answers in the file to questions this Genie does not ask. They are kept, and decide nothing. */
        | { readonly state: 'known'; readonly answers: readonly AnsweredQuestion[]; readonly not_asked: readonly string[] };
    readonly obligations: readonly ObligationStanding[];
    /** The requirements and controls that concern this workspace, or may: some question is still open. */
    readonly work: readonly WorkStanding[];
    /** Those that do not, each with why. */
    readonly left_out: readonly WorkStanding[];
}

const checkedAt = (record: ComplianceRecord, today: IsoDate): Checked => ({ as_of: record.as_of, may_be_out_of_date: record.volatile && record.recheck_by < today });

/** Each question once, by its id: obligations may share one. */
export function questionsOf(content: ComplianceContent): ReadonlyMap<string, DecidingQuestion> {
    return new Map(content.obligations.flatMap((o) => o.questions.map((q) => [q.id, q] as const)));
}

function obligationStanding(o: Obligation, answers: ReadonlyMap<string, ProfileAnswer>, today: IsoDate): ObligationStanding {
    const because = o.questions.flatMap((q): RuledOut[] => {
        const given = answers.get(q.id);
        return given?.answer === 'no' ? [{ obligation_id: o.id, question_id: q.id, ask: q.ask, no_means: q.no_means, answered_by: given.by, answered_on: given.on }] : [];
    });
    const open = because.length > 0 ? [] : o.questions.filter((q) => !answers.has(q.id)).map((q) => ({ question_id: q.id, ask: q.ask }));
    // No question at all decides nothing either.
    const standing: Standing = because.length > 0 ? 'does_not_apply' : open.length > 0 || o.questions.length === 0 ? 'unresolved' : 'applies';
    return { id: o.id, title: o.title, nature: o.nature, standing, because, open, ...checkedAt(o, today) };
}

/** `today` is a day, for the records that say when to look again. */
export function scopeCompliance(content: ComplianceContent, profile: Profile, today: IsoDate): ComplianceScope {
    const answers = profile.state === 'known' ? profile.answers : new Map<string, ProfileAnswer>();
    const obligations = content.obligations.map((o) => obligationStanding(o, answers, today));
    const byId = new Map<RecordId, ObligationStanding>(obligations.map((o) => [o.id, o]));
    const graph = complianceGraph(content);
    const obligationsOf = (id: RecordId): readonly ObligationId[] => graph.from(id).filter((l) => l.type === 'part_of').map((l) => l.to as ObligationId);

    const stand = (kind: WorkStanding['kind'], record: ComplianceRecord, ids: readonly ObligationId[]): WorkStanding => {
        const obligation_ids = [...new Set(ids)];
        const of = obligation_ids.flatMap((id) => byId.get(id) ?? []);
        // Left out only when EVERY obligation it is there for is ruled out. One that is there for none is good practice.
        const out = of.length > 0 && of.length === obligation_ids.length && of.every((o) => o.standing === 'does_not_apply');
        const standing: Standing = out ? 'does_not_apply' : of.length === 0 || of.some((o) => o.standing === 'applies') ? 'applies' : 'unresolved';
        return { id: record.id, kind, title: record.title, standing, obligation_ids, because: out ? of.flatMap((o) => o.because) : [], ...checkedAt(record, today) };
    };
    const all = [
        ...content.requirements.map((r) => stand('requirements', r, [r.obligation_id])),
        ...content.controls.map((c) => stand('controls', c, graph.from(c.id).filter((l) => l.type === 'supports').flatMap((l) => obligationsOf(l.to)))),
    ];
    const questions = questionsOf(content);
    return {
        profile: profile.state !== 'known' ? profile : {
            state: 'known',
            answers: [...profile.answers].flatMap(([id, a]) => { const q = questions.get(id); return q ? [{ question_id: q.id, ask: q.ask, ...a }] : []; }),
            not_asked: [...profile.answers.keys()].filter((id) => !questions.has(id)),
        },
        obligations,
        work: all.filter((w) => w.standing !== 'does_not_apply'),
        left_out: all.filter((w) => w.standing === 'does_not_apply'),
    };
}

export interface ScopedRecord extends Checked {
    readonly kind: ComplianceKind;
    readonly record: ComplianceRecord;
    /** How it stands here; `null` for a guide, a form or a source, which no answer decides. */
    readonly standing: ObligationStanding | WorkStanding | null;
    /**
     * For a guide or a form: how each obligation, requirement and control it names stands here. A guide is for a task
     * somebody has, so it is never left out: who is about to take cards still answers no to having any.
     */
    readonly names: readonly (ObligationStanding | WorkStanding)[];
}

/** One record, whole, whether it applies here or not: "why is this left out?" is answered as readily as "what is this?". */
export function scopedRecord(content: ComplianceContent, scope: ComplianceScope, id: string, today: IsoDate): ScopedRecord | null {
    const standings = [...scope.obligations, ...scope.work, ...scope.left_out];
    for (const kind of COMPLIANCE_KINDS) {
        const record = (content[kind] as readonly ComplianceRecord[]).find((r) => r.id === id);
        if (!record) continue;
        const named = new Set<RecordId>(linksOf(record).filter((l) => l.type === 'uses' || l.type === 'about').map((l) => l.to));
        return { kind, record, standing: standings.find((s) => s.id === id) ?? null, names: standings.filter((s) => named.has(s.id)), ...checkedAt(record, today) };
    }
    return null;
}
