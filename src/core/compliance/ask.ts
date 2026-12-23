import { linksOf } from './graph.js';
import { COMPLIANCE_KINDS, type Answer, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type IsoDate, type ObligationId, type RecordId, type Source, type SourceId } from './types.js';

/**
 * A QUESTION TO THE COMPLIANCE CONTENT (Tynn #508), pure: from the question as somebody asks it to the records that carry
 * the answer, with their ids, their dates, what they distinguish and how far their sources go.
 *
 * Nothing here knows any one question. An answer is written on a record (`answers`), and is found when the question is
 * about the same thing: compared by MEANING words, so "hosted payment page" and "payment processor" are one. A question
 * nobody wrote an answer to gets none: the records that touch it, and a sentence that says so. A near miss is worse than
 * no answer, so the rules are strict, and what is found says which question it answers.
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

/**
 * Words that mean the same in a question. Each line: the meaning, then how people say it. A framework's names are not
 * here: they are its record's title and `also_called`.
 */
const SAME: Readonly<Record<string, readonly string[]>> = {
    business_associate: ['business associate', 'ba'],
    certificate: ['certificate', 'certification', 'certify', 'cert'],
    change: ['change', 'amend', 'amendment', 'revise', 'revision'],
    cloud: ['cloud', 'cloud provider', 'cloud service provider', 'hosting provider', 'hosting company', 'aws', 'azure', 'google cloud', 'gcp'],
    draft: ['draft', 'propose', 'proposal', 'bill'],
    encrypt: ['encrypt', 'encryption'],
    free: ['free', 'exempt', 'exemption', 'remove', 'out of scope', 'get rid of', 'off the hook'],
    health_information: ['health information', 'health data', 'protected health information', 'patient data', 'phi', 'ephi'],
    law: ['law', 'laws', 'legal', 'legally', 'legislation', 'statute', 'statutory', 'in force', 'legally binding'],
    payment_provider: ['payment provider', 'payment processor', 'payment service provider', 'payment gateway', 'hosted payment page', 'hosted checkout'],
    penetration_test: ['penetration test', 'pen test', 'pentest'],
    personal_data: ['personal data', 'personal information'],
    product: ['product', 'service', 'saas', 'app', 'apps', 'application', 'software'],
    share: ['share', 'publish', 'hand out'],
    year: ['year', 'yearly', 'annual', 'annually', '12 months', 'twelve months'],
    // These two say how strongly something is asked for, not what the question is about (LIGHT).
    must: ['must', 'need', 'require', 'requirement', 'have to', 'has to', 'obligation', 'obligatory', 'mandatory', 'compulsory', 'duty'],
    everybody: ['everybody', 'everyone', 'universal', 'every company', 'every business', 'all companies', 'any company'],
};
/** An answer may have one of these and the question not: "Must everybody ...?" and "Do we ...?" ask the same. */
const LIGHT = ['must', 'everybody'];

/** Words that say nothing about what is asked. */
const EMPTY = `a an the is are am be been was were isnt arent do does did done dont doesnt didnt has have had having havent hasnt can cannot cant could may might will wont would
    should shall i we us our ours you your yours they them their it its this that these those there here of for to in on at by from with without about into onto under over as and or but
    if then than so not no only just always ever never still yet already now new current currently also too else really actually use used using get gets got give say tell ask mean make
    want call thing own base because while per any every each all some one what which who whom whose when where why how long much many`.split(/\s+/);

/** One spelling of a word for its plural and its forms: "tests", "tested" and "testing" are "test". Compared, never shown. */
function stem(word: string): string {
    if (word.length <= 4 || /\d/.test(word)) return word;
    const singular = word.replace(/ie[sd]$/, 'y').replace(/(?<![isu])s$/, '');
    const bare = singular.replace(/(?<=.{4})(?:ing|ed)$/, '');
    const single = bare === singular ? bare : bare.replace(/([bdgmnprt])\1$/, '$1');
    return single.length > 4 ? single.replace(/e$/, '') : single;
}

const wordsOf = (text: string): string[] => text.normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== '');
const spelled = (text: string): string => wordsOf(text).map(stem).join(' ');

const EMPTY_STEMS: ReadonlySet<string> = new Set(EMPTY.map(stem));
const isName = (term: string): boolean => term.startsWith('=');
const nameOf = (id: ObligationId): string => `=${id}`;

interface WrittenAnswer {
    readonly at: ComplianceRecord;
    readonly kind: ComplianceKind;
    readonly written: Answer;
    readonly terms: ReadonlySet<string>;
    readonly open: boolean;
}

interface Entry {
    readonly record: ComplianceRecord;
    readonly kind: ComplianceKind;
    readonly title: ReadonlySet<string>;
    readonly terms: ReadonlySet<string>;
}

interface Index {
    termsOf(text: string): ReadonlySet<string>;
    /** Whether any record, or the list above, has the word. */
    knows(word: string): boolean;
    readonly answers: readonly WrittenAnswer[];
    readonly entries: readonly Entry[];
}

/** A yes/no question and "how long?" are never the same one, however many words they share. */
function isOpen(question: string): boolean {
    const last = question.trim().toLowerCase().split(/(?<=[.!?])\s+/).at(-1) ?? '';
    return /(?:^|,\s*)(?:(?:how|what|which|who|whom|whose|why)\b|(?:when|where)\s+(?:do|does|did|is|are|was|were|will|must|can|could|should|has|have)\b)/.test(last);
}

/** Ids, dates and addresses are no words of a record. */
const NOT_TEXT = new Set(['id', 'as_of', 'recheck_by', 'not_claims', 'source_ids', 'obligation_id', 'requirement_ids', 'form_id', 'refs', 'see', 'about', 'keys', 'key', 'type', 'nature']);
function textIn(value: unknown): string {
    if (typeof value === 'string') return `${value}\n`;
    if (Array.isArray(value)) return value.map(textIn).join('');
    if (typeof value === 'object' && value !== null) return Object.entries(value).map(([key, v]) => (NOT_TEXT.has(key) ? '' : textIn(v))).join('');
    return '';
}

function indexOf(content: ComplianceContent): Index {
    const phrases = [
        ...content.obligations.flatMap((o) => [o.title, ...(o.also_called ?? [])].map((said) => [spelled(said), nameOf(o.id)] as const)),
        ...Object.entries(SAME).flatMap(([meaning, said]) => said.map((s) => [spelled(s), `~${meaning}`] as const)),
    ].sort(([a], [b]) => b.split(' ').length - a.split(' ').length || b.length - a.length);

    const termsOf = (text: string): ReadonlySet<string> => {
        let line = ` ${spelled(text)} `;
        // Two of one phrase in a row share a space, so a phrase is looked for until it is gone.
        for (const [said, meaning] of phrases) while (line.includes(` ${said} `)) line = line.replace(` ${said} `, ` ${meaning} `);
        return new Set(line.split(' ').filter((t) => t !== '' && !EMPTY_STEMS.has(t)).map((t) => t.replace(/^~/, '')));
    };

    const known = new Set([...EMPTY_STEMS, ...phrases.flatMap(([said]) => said.split(' '))]);
    const answers: WrittenAnswer[] = [];
    const entries: Entry[] = [];
    for (const kind of COMPLIANCE_KINDS) {
        for (const record of content[kind] as readonly ComplianceRecord[]) {
            // What a source says is in the records that cite it; its own title would only repeat a name.
            if ('origin' in record) continue;
            const text = textIn(record);
            for (const word of spelled(text).split(' ')) known.add(word);
            const names = 'questions' in record ? [nameOf(record.id)] : 'obligation_id' in record ? [nameOf(record.obligation_id)] : [];
            entries.push({ record, kind, title: termsOf(record.title), terms: new Set([...termsOf(text), ...names]) });
            for (const written of record.answers ?? []) answers.push({ at: record, kind, written, terms: termsOf(written.ask), open: isOpen(written.ask) });
        }
    }
    return { termsOf, knows: (word) => known.has(stem(word)), answers, entries };
}

/** The content is read once however often it is asked. */
const indexes = new WeakMap<ComplianceContent, Index>();
function indexed(content: ComplianceContent): Index {
    const index = indexes.get(content) ?? indexOf(content);
    indexes.set(content, index);
    return index;
}

const share = (part: ReadonlySet<string>, whole: ReadonlySet<string>): number => [...part].filter((t) => whole.has(t)).length / part.size;

/**
 * How well a written answer fits a question, or null when it does not. It fits when both are open questions or neither
 * is, all it is about is in the question, every framework the question names is its own, and it takes up more than half
 * of what the question says.
 */
function fit(asked: ReadonlySet<string>, open: boolean, a: WrittenAnswer): number | null {
    if (asked.size === 0 || a.open !== open) return null;
    const heavy = [...a.terms].filter((t) => !LIGHT.includes(t));
    if (heavy.length === 0 || !heavy.every((t) => asked.has(t))) return null;
    // "Is it changing?" on the HIPAA record is about HIPAA, whether or not it says so.
    const covers = new Set(a.terms);
    if ('questions' in a.at) covers.add(nameOf(a.at.id));
    if ('obligation_id' in a.at) covers.add(nameOf(a.at.obligation_id));
    if (![...asked].every((t) => !isName(t) || covers.has(t))) return null;
    const taken = share(asked, covers);
    return taken > 0.5 ? taken * share(a.terms, asked) : null;
}

const MOST = 5;
/** The records that touch a question, best first: those titled by a framework it names, then by how much of it they have. */
function touching(asked: ReadonlySet<string>, entries: readonly Entry[]): readonly Entry[] {
    const names = [...asked].filter(isName);
    return entries
        .map((entry) => ({ entry, titled: names.filter((n) => entry.title.has(n)).length, has: asked.size === 0 ? 0 : share(asked, entry.terms), inTitle: [...asked].filter((t) => entry.title.has(t)).length }))
        .filter(({ entry, titled, has }) => titled > 0 || (has >= 0.5 && (names.length === 0 || names.some((n) => entry.terms.has(n)))))
        .sort((a, b) => b.titled - a.titled || b.has - a.has || b.inTitle - a.inTitle)
        .slice(0, MOST)
        .map(({ entry }) => entry);
}

/** What a record says about itself in short. */
function inShort(record: ComplianceRecord): string {
    if ('origin' in record) return record.origin === 'genie' ? record.basis : record.title;
    if ('summary' in record) return record.summary;
    if ('implementation' in record) return record.implementation;
    return 'when' in record ? record.when : record.purpose;
}

/** `today` is a day, for the records that say when to look again. */
export function askCompliance(content: ComplianceContent, question: string, today: IsoDate): Asked {
    const index = indexed(content);
    const asked = index.termsOf(question);
    const open = isOpen(question);

    const cite = (record: ComplianceRecord, kind: ComplianceKind): CitedRecord => ({
        id: record.id, kind, title: record.title, as_of: record.as_of, recheck_by: record.recheck_by ?? null,
        may_be_out_of_date: record.volatile && record.recheck_by < today, says: inShort(record),
    });
    const citeSource = (s: Source): CitedSource => {
        const { id: _, says: __, ...dated } = cite(s, 'sources');
        return s.origin === 'published'
            ? { ...dated, id: s.id, own_judgement: false, url: s.url, read: s.read, limits: s.limits ?? null }
            : { ...dated, id: s.id, own_judgement: true, url: null, read: null, limits: null };
    };
    const found = ({ at, kind, written }: WrittenAnswer): FoundAnswer => {
        const see = new Set<RecordId>(written.see);
        const distinct = index.entries.filter((e) => see.has(e.record.id));
        const rests = new Set<RecordId>([...written.source_ids, ...[at, ...distinct.map((e) => e.record)].flatMap((r) => linksOf(r).filter((l) => l.type === 'cites').map((l) => l.to))]);
        return {
            asks: written.ask,
            answer: written.answer,
            limits: written.limits ?? null,
            record: cite(at, kind),
            distinctions: distinct.map((e) => cite(e.record, e.kind)),
            sources: content.sources.filter((s) => written.source_ids.includes(s.id)).map(citeSource),
            pending: content.sources.flatMap((s) => (s.origin === 'published' && s.amends?.some((id) => rests.has(id)) ? [{ ...citeSource(s), amends: s.amends }] : [])),
        };
    };

    const answers = index.answers
        .flatMap((a) => { const fits = fit(asked, open, a); return fits === null ? [] : [{ a, fits }]; })
        .sort((x, y) => y.fits - x.fits)
        .map(({ a }) => found(a));
    if (answers.length > 0) return { state: 'answered', answers };

    const records = touching(asked, index.entries).map((e) => cite(e.record, e.kind));
    return {
        state: 'no_answer',
        says: records.length > 0
            ? 'Nobody has written an answer to this question. These records touch it: read them, and say that the answer is yours and not theirs.'
            : 'The compliance content has nothing about this. That is not a no: nobody looked at it.',
        records,
        unknown_words: [...new Set(wordsOf(question).filter((w) => !index.knows(w)))],
    };
}
