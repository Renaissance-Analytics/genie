import { linksOf } from './graph.js';
import { COMPLIANCE_KINDS, type Answer, type ComplianceContent, type ComplianceKind, type ComplianceRecord, type IsoDate, type ObligationId, type RecordId, type Source, type SourceId } from './types.js';

/**
 * A QUESTION TO THE COMPLIANCE CONTENT (Tynn #508), pure: from the question as somebody asks it to the records that carry
 * the answer, with their ids, their dates, what they distinguish and how far their sources go.
 *
 * Nothing here knows any one question. An answer is written on a record (`answers`), and is found when the question is
 * about the same thing: compared by MEANING words, so "hosted payment page" and "payment processor" are one. A question
 * nobody wrote an answer to gets none: the records that touch it, and a sentence that says so. A near miss is worse than
 * no answer, for it says "No." to something nobody asked, so ALL of the question has to be covered (`fit`): what it is about,
 * and the small words that turn it (can or must, always or ever, already, not). What is found says which question it answers.
 *
 * What the answer's TEXT speaks of covers nothing: "No." is often followed by what is so, and a question about that would get
 * the no. A word that a question may add and still be the same one is named beside it (`also_with`).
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
    // Whoever cannot read it has it encrypted.
    encrypt: ['encrypt', 'encryption', 'only encrypt', 'cannot read', 'cant read'],
    enough: ['enough', 'sufficient', 'suffice', 'only need', 'only have to', 'only require'],
    free: ['free', 'exempt', 'exemption', 'exception', 'remove', 'out of scope', 'get rid of', 'off the hook'],
    health_information: ['health information', 'health data', 'protected health information', 'patient data', 'phi', 'ephi'],
    law: ['law', 'laws', 'legal', 'legally', 'legislation', 'statute', 'statutory', 'in force', 'legally binding'],
    payment_provider: ['payment provider', 'payment processor', 'payment service provider', 'payment gateway', 'hosted payment page', 'hosted checkout'],
    penetration_test: ['penetration test', 'pen test', 'pentest'],
    personal_data: ['personal data', 'personal information'],
    product: ['product', 'service', 'saas', 'app', 'apps', 'application', 'software'],
    share: ['share', 'publish', 'hand out'],
    year: ['year', 'yearly', 'annual', 'annually', 'every year', 'each year', '12 months', 'twelve months'],
    // These say how strongly something is asked for, and of whom, not what the question is about (LIGHT).
    must: ['must', 'need', 'require', 'legally require', 'have to', 'has to', 'obligatory', 'mandatory', 'compulsory'],
    duty: ['duty', 'obligation', 'requirement'],
    everybody: ['everybody', 'everyone', 'universal', 'every company', 'every business', 'all companies', 'any company'],
};
/** "Must everybody ...?" and "Must we ...?" ask the same. Whether `must` may be missing, `forceOf` says. */
const LIGHT = ['must', 'duty', 'everybody'];

/** Words that turn a question into another one, whatever it is about: one of these too many or too few, and a yes is a no. */
const TURNS = {
    always: ['always'],
    only: ['only', 'solely', 'exclusively'],
    ever: ['ever', 'sometimes', 'occasionally'],
    already: ['already', 'yet', 'now', 'current', 'currently', 'today'],
    all: ['all', 'every', 'each', 'entire', 'whole'],
    some: ['some', 'any', 'anything', 'something', 'anybody', 'anyone', 'somebody', 'someone', 'partly'],
    there: ['is there', 'are there', 'was there', 'be there', 'exist'],
    not: ['not', 'no', 'never', 'none', 'nobody', 'without', 'cannot', 'cant', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'hasnt', 'havent', 'hadnt', 'wont', 'wouldnt', 'shouldnt', 'couldnt', 'mustnt', 'neednt'],
    instead: ['instead', 'rather than', 'replace', 'in place of'],
    except: ['except', 'unless', 'besides', 'apart from', 'other than', 'else', 'outside', 'beyond'],
    may: ['may', 'can', 'could', 'might', 'allow', 'permit'],
    should: ['should', 'ought', 'recommend', 'worth'],
} as const satisfies Readonly<Record<string, readonly string[]>>;
type Turn = keyof typeof TURNS;
/** A question may have these and the answer not: "Is it already ...?" asks what "Is it ...?" does. The other way round they count. */
const NEEDS_NO_COVER: readonly Turn[] = ['already', 'all'];

/** Said about an answer, and not a question about what may be done: "Can we tell customers that ...?" */
const SAYING = ['can we tell', 'can we say', 'can we call', 'could we say', 'may we tell', 'may we say', 'may we call'];

/** Words for whoever asks and for what they have. An answer need not have them to be about the question. */
const SETTING = ['customer', 'company', 'business', 'startup', 'team', 'data', 'rule', 'basis', 'status', 'checkout', 'host', 'satisfy'];

/** Words that say nothing about what is asked. */
const EMPTY = `a an the is are am be been was were isnt arent do does did done dont doesnt didnt has have had having havent hasnt can cannot cant could may might will wont would
    should shall i we us our ours you your yours they them their it its this that these those there here of for to in on at by from with without about into onto under over as and or but
    if then than so not no only just always ever never still yet already now new current currently also too else really actually use used using get gets got give say tell ask mean make
    want call thing own base based because while per any every each all some one what which who whom whose when where why how long much many`.split(/\s+/);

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

/** A question, read: what it is about, what turns it, and its words in their order (small ones too). */
interface Question {
    readonly terms: ReadonlySet<string>;
    readonly turns: ReadonlySet<Turn>;
    readonly line: readonly string[];
    readonly open: boolean;
}

interface WrittenAnswer extends Question {
    readonly at: ComplianceRecord;
    readonly kind: ComplianceKind;
    readonly written: Answer;
    /** What a question may add and still be this one, as the record names it (`also_with`). */
    readonly mayAdd: ReadonlySet<string>;
}

interface Entry {
    readonly record: ComplianceRecord;
    readonly kind: ComplianceKind;
    readonly title: ReadonlySet<string>;
    readonly terms: ReadonlySet<string>;
}

interface Index {
    read(question: string): Question;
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
const NOT_TEXT = new Set(['id', 'as_of', 'recheck_by', 'not_claims', 'source_ids', 'obligation_id', 'requirement_ids', 'form_id', 'refs', 'see', 'also_with', 'about', 'keys', 'key', 'type', 'nature']);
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
        ...Object.entries<readonly string[]>(TURNS).flatMap(([turn, said]) => said.map((s) => [spelled(s), `^${turn}`] as const)),
        ...SAYING.map((s) => [spelled(s), 'say'] as const),
    ].sort(([a], [b]) => b.split(' ').length - a.split(' ').length || b.length - a.length);

    const lineOf = (text: string): string[] => {
        let line = ` ${spelled(text)} `;
        // Two of one phrase in a row share a space, so a phrase is looked for until it is gone.
        for (const [said, meaning] of phrases) while (line.includes(` ${said} `)) line = line.replace(` ${said} `, ` ${meaning} `);
        return line.split(' ').filter((t) => t !== '').map((t) => t.replace(/^~/, ''));
    };
    const termsIn = (line: readonly string[]): ReadonlySet<string> => new Set(line.filter((t) => !t.startsWith('^') && !EMPTY_STEMS.has(t)));
    const termsOf = (text: string): ReadonlySet<string> => termsIn(lineOf(text));
    const read = (question: string): Question => {
        const line = lineOf(question);
        return { line, terms: termsIn(line), turns: new Set(line.filter((t) => t.startsWith('^')).map((t) => t.slice(1) as Turn)), open: isOpen(question) };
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
            for (const written of record.answers ?? []) answers.push({ at: record, kind, written, ...read(written.ask), mayAdd: new Set((written.also_with ?? []).flatMap((w) => [...termsOf(w)])) });
        }
    }
    return { read, knows: (word) => known.has(stem(word)), answers, entries };
}

/** The content is read once however often it is asked. */
const indexes = new WeakMap<ComplianceContent, Index>();
function indexed(content: ComplianceContent): Index {
    const index = indexes.get(content) ?? indexOf(content);
    indexes.set(content, index);
    return index;
}

const share = (part: ReadonlySet<string>, whole: ReadonlySet<string>): number => [...part].filter((t) => whole.has(t)).length / part.size;

const SETTING_STEMS: ReadonlySet<string> = new Set(SETTING.map(stem));

/** How strongly it asks. What "may only" be done with something must be done with it; whoever is free of a duty asks about no duty. */
function forceOf({ terms, turns }: Question): 'must' | 'should' | 'may' | null {
    if (terms.has('must') || (terms.has('duty') && !terms.has('free')) || (turns.has('may') && turns.has('only'))) return 'must';
    return turns.has('should') ? 'should' : turns.has('may') ? 'may' : null;
}

/** "Is it universal?" and "Is it always so?" ask about a rule without a "must"; "Do we have it?" asks what there is. */
function sameForce(asked: Question, a: Question): boolean {
    const [mine, its] = [forceOf(asked), forceOf(a)];
    return mine === its || (mine === null && its === 'must' && (asked.terms.has('everybody') || asked.turns.has('always')));
}

/** Nothing turns the question that does not turn the answer's, and the other way round. */
function sameTurns(asked: Question, a: Question): boolean {
    const has = ({ turns }: Question, turn: Turn): boolean => turns.has(turn) || (turn === 'always' && turns.has('only')) || (turn === 'only' && turns.has('always'));
    const count = (q: Question): Turn[] => [...q.turns].filter((t) => t !== 'may' && t !== 'should');
    return count(a).every((t) => has(asked, t)) && count(asked).every((t) => has(a, t) || NEEDS_NO_COVER.includes(t));
}

/**
 * Who asks what of whom, and what covers what: the two ends of such a question, and the words that turn it round ("X is
 * required BY Y", "X FOR Y"). Null where a question is about no such pair.
 */
function endsOf(a: Question): { readonly ends: readonly [string, string]; readonly back: readonly string[] } | null {
    const about = [...a.terms].filter((t) => !LIGHT.includes(t));
    const names = about.filter(isName);
    if (names.length > 1) return { ends: [names[0]!, names.at(-1)!], back: ['by', 'to', 'for', 'under', 'in', 'of'] };
    return a.terms.has('cover') && about.length > 1 ? { ends: [about[0]!, about.at(-1)!], back: ['by'] } : null;
}
function sameWayRound(asked: Question, a: Question): boolean {
    const pair = endsOf(a);
    if (pair === null) return true;
    const forward = ({ line }: Question): boolean => {
        const [from, to] = pair.ends.map((t) => line.indexOf(t)) as [number, number];
        return from < to !== line.slice(Math.min(from, to), Math.max(from, to)).some((w) => pair.back.includes(w));
    };
    return forward(asked) === forward(a);
}

/**
 * How well a written answer fits a question, or null when it does not. It fits when both are open questions or neither is,
 * all the answer is about is in the question, and ALL of the question is covered: every framework it names is the answer's,
 * it asks as strongly, the same words turn it, it is the same way round, and what else it speaks of is named on the answer (`also_with`).
 * More than half of it must be in the question the answer has.
 */
function fit(asked: Question, a: WrittenAnswer): number | null {
    if (asked.terms.size === 0 || a.open !== asked.open) return null;
    const heavy = [...a.terms].filter((t) => !LIGHT.includes(t));
    if (heavy.length === 0 || !heavy.every((t) => asked.terms.has(t))) return null;
    // "Is it changing?" on the HIPAA record is about HIPAA, whether or not it says so.
    const covers = new Set(a.terms);
    if ('questions' in a.at) covers.add(nameOf(a.at.id));
    if ('obligation_id' in a.at) covers.add(nameOf(a.at.obligation_id));
    if (![...asked.terms].every((t) => !isName(t) || covers.has(t))) return null;
    if (![...asked.terms].every((t) => isName(t) || covers.has(t) || LIGHT.includes(t) || SETTING_STEMS.has(t) || a.mayAdd.has(t))) return null;
    if (!sameForce(asked, a) || !sameTurns(asked, a) || !sameWayRound(asked, a)) return null;
    const taken = share(asked.terms, covers);
    return taken > 0.5 ? taken * share(a.terms, asked.terms) : null;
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
    const asked = index.read(question);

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
        .flatMap((a) => { const fits = fit(asked, a); return fits === null ? [] : [{ a, fits }]; })
        .sort((x, y) => y.fits - x.fits)
        .map(({ a }) => found(a));
    if (answers.length > 0) return { state: 'answered', answers };

    const records = touching(asked.terms, index.entries).map((e) => cite(e.record, e.kind));
    return {
        state: 'no_answer',
        says: records.length > 0
            ? 'Nobody has written an answer to this question. These records touch it: read them, and say that the answer is yours and not theirs.'
            : 'The compliance content has nothing about this. That is not a no: nobody looked at it.',
        records,
        unknown_words: [...new Set(wordsOf(question).filter((w) => !index.knows(w)))],
    };
}
