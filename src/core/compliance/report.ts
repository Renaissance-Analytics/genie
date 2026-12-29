import { claimsIn } from './claims.js';
import type { ComplianceContent, ControlId, IsoDate } from './types.js';
import { realDay } from './validate.js';

/**
 * A GAP REPORT (Tynn #511), pure: what was found about each control in a repo on one day, as Markdown a person reads and
 * the next run reads back. One file a run; what changed since the last is told by the controls' ids.
 *
 * It says what was seen, what was not, and what needs a person. It never gives a result: a finding that claims one is
 * refused. A finding is written by an agent out of a repo's text, so it is DATA: one line, with nothing in it that Markdown
 * would read as a heading, a link or an image.
 */

export const REPORTS_FOLDER = 'reports';
const VERSION = 1;
const MARK = /^<!-- genie compliance report, version (\d{1,6}) -->$/;
export const REPORT_END = '<!-- end of the report -->';
export const REPORT_MARK = `<!-- genie compliance report, version ${VERSION} -->`;

/** Whether a file is a report Genie wrote, of any version. */
export const isGenieReport = (text: string): boolean => MARK.test(text.slice(0, 100).split(/\r?\n/)[0]!);

/** In a report whose places Genie looked up itself (main/repo-places.ts), and there only (Tynn #1432). */
export const NOT_LOOKED_AT = 'Not looked at: files that git ignores, and what Genie writes for itself.';
/** The review of the controls' gaps; the others that look places up are tables (tables.ts). */
const LOOKS_UP = 'repo-gap-review';

export const FINDING_STATES = {
    gap: 'Gap seen in the repo',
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
    /** What is there and leaves open what the control is about. */
    readonly gaps: readonly Finding[];
    readonly seen: readonly Finding[];
    /** What was looked for and not found. That is no word on whether somebody does it. */
    readonly missing: readonly Finding[];
    /** What no repo shows, to ask somebody. */
    readonly ask: readonly Finding[];
}

export interface ReportInput {
    /** The review it is of, as part of the file's name ("gap-review"). */
    readonly flow: string;
    readonly controls: readonly ControlFindings[];
}

type Refused = { readonly ok: false; readonly reason: string };
const refuse = (reason: string): Refused => ({ ok: false, reason: `${reason} Nothing was written.` });

/** A file's own words, in a finding: any word in them that gives a result is left out, so no report says it. */
function masked(words: string): string {
    const all = oneLine(words.normalize('NFKC'));
    // Cut before it is masked: a cut can make a word.
    let text = all.length > MAX.quote ? `${all.slice(0, MAX.quote)}…` : all;
    for (let word = resultWord(text); word !== null; word = resultWord(text)) {
        const without = text.replace(new RegExp(`(?<![a-z])${word}(?![a-z])`, 'gi'), '[…]');
        // Never for ever on a file's words. The finding is refused then, for that word.
        if (without === text) break;
        text = without;
    }
    return `"${text}"`;
}
/** `beside`: the finding stands without them, and they are only what a text says of it. */
const quoted = (words: readonly string[], beside: boolean): string => {
    const all = words.map(masked).join(', ');
    return beside ? `A text says: ${all}.` : `The file says: ${all}. That is the file's word, and this review does not show it.`;
};
/** One text, or some short ones: a session gives both (Tynn #1432). */
const quotesOf = (given: unknown): readonly string[] | null => (typeof given === 'string' ? [given]
    : Array.isArray(given) && given.length > 0 && given.length <= MAX.quotes && given.every((q): q is string => typeof q === 'string' && oneLine(q) !== '' && q.length <= MAX.quote) ? given : null);

const FLOW = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const LISTS = [['gaps', 'Gaps seen:'], ['seen', 'Seen:'], ['missing', 'Looked for, not found in the repo:'], ['ask', 'Ask a person:']] as const;
const LIST_OF: Readonly<Record<FindingState, (typeof LISTS)[number][0]>> = { gap: 'gaps', seen: 'seen', not_seen: 'missing', not_assessed: 'ask' };
const MAX = { controls: 500, items: 50, text: 500, where: 300, quote: 200, quotes: 5 } as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line, without the characters that show nothing and could hide or split a word. */
export const oneLine = (text: string): string => text.replace(/\p{Cf}/gu, '').replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** What is passed when something is reviewed, at the end of what is said or before a word that goes on about it. */
const REVIEWED = String.raw`(?:the|a|an|its|this|that|all|every)\s+(?:[a-z'’-]+\s+){0,2}(?:reviews?|audits?|checks?|tests?|scans?|inspections?|assessments?|validations?)(?=\s*(?:$|[^a-z\s])|\s+(?:and|or|but|in|on|of|for|by|with|is|are|was|were|has|have|can|cannot|must|may|will|gets|stays)(?![a-z]))`;
/** Words that give a result. "passed as an argument" and "is passed the user" give none; "passed the review" does. */
const RESULT = new RegExp(String.raw`(?<![a-z])(?:scor(?:e|es|ed|ing)|grade[sd]?|pass(?:ed)?(?!\s+(?!${REVIEWED})(?:to|as|in|on|through|into|via|from|over|by|along|around|the|a|an|it)(?![a-z])))(?![a-z])`, 'i');

/**
 * "once its expiry time has passed": a time that is over, no result (Tynn #1432; a right finding was left out for it). The time itself
 * is what has passed: it is named first ("the check of the expiry date" is a check), it "has" passed, or has not, and nothing follows
 * that it passed.
 */
const timeIsOver = (of: string, then = '') => String.raw`(?<!(?<![a-z])(?:of|at|for|in|on|by|with|against|to)\s+)(?<![a-z])(?:${of})\s+(?:(?!(?:of|at|for|in|on|by|with|against|to|and|or)\s)[a-z'’-]+\s+){0,2}(?:expiry|expiration|deadline|date|day|time|period)\s+(?:has|have|had)\s+(?:not\s+(?:yet\s+)?)?passed(?=\s*(?:$|[.,;:!?)])|\s+(?:and|or|but|when|while|so${then})(?![a-z]))`;
/** Of a thing "whose" time it is, the sentence goes on: "a session whose expiry time has passed is refused". */
const TIME_IS_OVER = new RegExp(`${timeIsOver('its|the|this|that|their|an?|each')}|${timeIsOver('whose', '|is|are|was|were|can|cannot|must|may|will|gets|stays')}`, 'gi');

/** The word in a finding that gives a result, however it is written, or null. */
export const resultWord = (text: string): string | null => { const read = oneLine(text.normalize('NFKC')); return claimsIn(read)[0]?.word ?? RESULT.exec(read.replace(TIME_IS_OVER, (over) => '·'.repeat(over.length)))?.[0] ?? null; };

/**
 * A reviewer's own sentence, before it is checked (Tynn #1432): "audited" said of code means that a line is written to a log, and a
 * finding does not turn on that one word. A name in the code ("audited_at") is left as it is, and so is a text's own word.
 */
export const inOwnWords = (text: string): string => text.replace(/(?<![\p{L}\p{N}_.])audited(?![\p{L}\p{N}_(])/giu, (word) => (word === 'AUDITED' ? 'LOGGED' : word.startsWith('A') ? 'Logged' : 'logged'));

/** One finding, checked: the same for every review. */
export function findingOf(given: unknown, id: string, beside = false): { readonly ok: true; readonly finding: Finding } | Refused {
    if (!isRecord(given) || typeof given.text !== 'string') return refuse(`${id} has a finding without a text.`);
    const quotes = given.quotes === undefined ? [] : quotesOf(given.quotes);
    if (quotes === null) return refuse(`A finding of ${id} has quotes that are no text.`);
    const own = oneLine(given.text), text = quotes.length === 0 || own === '' ? own : `${own.replace(/\.$/, '')}. ${quoted(quotes, beside)}`;
    if (text === '' || text.length > MAX.text) return refuse(`A finding of ${id} is empty or longer than ${MAX.text} characters.`);
    const word = resultWord(text);
    if (word !== null) return refuse(`A finding of ${id} uses "${word}", which reads as a result. Say what is there and what is not, and put a file's own words in "quotes".`);
    if (given.where === undefined) return { ok: true, finding: { text } };
    if (typeof given.where !== 'string' || given.where.length > MAX.where || oneLine(given.where) !== given.where || !/[./\\]/.test(given.where)) return refuse(`A finding of ${id} does not say where as a file.`);
    return { ok: true, finding: { text, where: given.where } };
}

/** What a caller gave as a report, checked: controls Genie has, each once, each with what its state rests on. */
export function reportInputOf(given: unknown, content: ComplianceContent): { readonly ok: true; readonly input: ReportInput } | Refused {
    if (!isRecord(given) || typeof given.flow !== 'string' || given.flow.length > 40 || !FLOW.test(given.flow)) return refuse('A report names its review in small letters, like gap-review.');
    if (!Array.isArray(given.controls) || given.controls.length === 0 || given.controls.length > MAX.controls) return refuse('A report has at least one control.');
    const known = new Set<string>(content.controls.map((c) => c.id));
    const controls: ControlFindings[] = [];
    for (const one of given.controls as unknown[]) {
        const id = isRecord(one) ? one.id : null;
        if (!isRecord(one) || typeof id !== 'string' || !known.has(id)) return refuse('A report names a control that Genie does not have.');
        if (controls.some((c) => c.id === id)) return refuse(`${id} is in the report twice.`);
        if (typeof one.state !== 'string' || !Object.hasOwn(FINDING_STATES, one.state)) return refuse(`${id} is gap, seen, not_seen or not_assessed.`);
        const state = one.state as FindingState;
        const lists: Record<(typeof LISTS)[number][0], Finding[]> = { gaps: [], seen: [], missing: [], ask: [] };
        for (const [key] of LISTS) {
            const items = one[key] ?? [];
            if (!Array.isArray(items) || items.length > MAX.items) return refuse(`${id}: ${key} is a list of at most ${MAX.items}.`);
            for (const item of items) {
                const found = findingOf(item, id);
                if (!found.ok) return found;
                lists[key].push(found.finding);
            }
        }
        if (lists[LIST_OF[state]].length === 0) return refuse(`${id} is ${state} and does not say what that rests on (${LIST_OF[state]}).`);
        controls.push({ id: id as ControlId, state, ...lists });
    }
    return { ok: true, input: { flow: given.flow, controls } };
}

/** Text that Markdown shows as it is, whatever is in it. */
export const plain = (text: string): string => text
    .replace(/[\\`*_[\]<>#|~&!@$]/g, '\\$&')
    .replace(/:(?=\/\/)/g, '\\:')
    .replace(/\bwww\./gi, (w) => `${w.slice(0, -1)}\\.`)
    .replace(/^[-+=]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2');

const bodyOf = (c: ControlFindings): string => [
    FINDING_STATES[c.state],
    ...LISTS.flatMap(([key, label]) => (c[key].length === 0 ? [] : ['', label, ...c[key].map((f) => `- ${plain(f.text)}${f.where === undefined ? '' : ` (${plain(f.where)})`}`)])),
].join('\n');

/** An earlier report, as the next one needs it. */
export type EarlierReport =
    | { readonly state: 'none' }
    /** Each control's part, by its id. */
    | { readonly state: 'known'; readonly name: string; readonly bodies: ReadonlyMap<string, string> }
    | { readonly state: 'not_known'; readonly name: string };

const CHECKED = 'Content checked ';

/** A report read back. Not whole, not ours, newer, or in conflict is not known, never "nothing was in it". */
export function readReport(name: string, text: string | null): EarlierReport {
    const notKnown: EarlierReport = { state: 'not_known', name };
    if (text === null) return notKnown;
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n');
    if (Number(MARK.exec(lines[0] ?? '')?.[1] ?? Infinity) !== VERSION || lines.at(-1) !== REPORT_END || lines.some((l) => /^(?:<{7}|={7}|>{7})(?: |$)/.test(l))) return notKnown;
    const bodies = new Map<string, string>();
    for (const section of lines.slice(0, -1).join('\n').split(/\n(?=## )/).slice(1)) {
        const [heading = '', ...rest] = section.split('\n');
        const id = /^## (CTRL-[A-Z0-9]+-\d+)(?: |$)/.exec(heading)?.[1];
        if (id === undefined) continue;
        const body = rest.filter((l) => !l.startsWith(CHECKED)).join('\n').trim();
        if (bodies.has(id) || !(Object.values(FINDING_STATES) as string[]).includes(body.split('\n')[0]!)) return notKnown;
        bodies.set(id, body);
    }
    return { state: 'known', name, bodies };
}

/** The place a finding ends with. A file's name may be a word that judges ("src/secure.ts:3") and says nothing. */
const PLACE = / \([^\s()]+:\d+\)$/;

/** One control in a report read back, for whoever asks what a review found. */
export interface ReadControl {
    readonly state: FindingState;
    readonly gaps: readonly string[];
    readonly seen: readonly string[];
    readonly missing: readonly string[];
    readonly ask: readonly string[];
    /** Lines that are not as Genie writes them, or give a result. They are counted and not repeated. */
    readonly left_out: number;
}

/** One item as Genie writes it (`plain`), read back; null: somebody else's hand is in it. `judged` false: words that give a result may stand in it. */
export function itemOf(written: string, judged = true, most: number = MAX.text + MAX.where + 3): string | null {
    const text = written.replace(/\\([^A-Za-z0-9\s])/g, '$1');
    // Genie escapes every mark: one that stands bare is somebody else's.
    const marked = /[\\`*_[\]<>#|~&!@$]/.test(written.replace(/\\[^A-Za-z0-9\s]/g, ''));
    return marked || oneLine(text) !== text || text.length > most || (judged && resultWord(text.replace(PLACE, '')) !== null) ? null : text;
}

/**
 * A control's part of a report, taken apart. The file is in a repo, so anybody can have changed it since: only a line in
 * the shape Genie writes is passed on, and what a finding may not say when it is written, it may not say here.
 */
export function controlOf(body: string): ReadControl | null {
    const [first, ...lines] = body.split('\n');
    const state = (Object.keys(FINDING_STATES) as FindingState[]).find((s) => FINDING_STATES[s] === first);
    if (state === undefined) return null;
    const lists: Record<(typeof LISTS)[number][0], string[]> = { gaps: [], seen: [], missing: [], ask: [] };
    let into: string[] | null = null, left_out = 0;
    for (const line of lines) {
        if (line.trim() === '') continue;
        const label = LISTS.find(([, said]) => said === line);
        if (label) { into = lists[label[0]]; continue; }
        const text = into !== null && line.startsWith('- ') ? itemOf(line.slice(2)) : null;
        if (into === null || text === null) left_out += 1;
        else into.push(text);
    }
    return { state, ...lists, left_out };
}

/** What changed since the last report, by the controls' ids. Both are a control's part as it is written; `how` tells the two apart. */
export function sinceThen(controls: ReadonlyMap<string, string>, earlier: EarlierReport, content: ComplianceContent, how: (was: string, now: string) => string): string[] {
    if (earlier.state === 'none') return ['This is the first report of this review.'];
    if (earlier.state === 'not_known') return [`What changed is not known: ${earlier.name} cannot be read.`];
    const fresh: string[] = [], changed: string[] = [], same: string[] = [];
    for (const [id, now] of controls) {
        const before = earlier.bodies.get(id);
        if (before === undefined) fresh.push(id);
        else if (before === now) same.push(id);
        else changed.push(`- Changed: ${id}, ${how(before, now)}`);
    }
    const known = new Set<string>(content.controls.map((c) => c.id));
    const gone = [...earlier.bodies.keys()].filter((id) => !controls.has(id));
    // An id only the earlier file knows is that file's word, and is not repeated.
    const named = gone.filter((id) => known.has(id));
    const row = (label: string, ids: readonly string[]): string[] => (ids.length === 0 ? [] : [`- ${label}: ${ids.join(', ')}`]);
    return [`Compared with ${earlier.name}, by the controls' ids.`, '', ...changed, ...row('New', fresh), ...row('Not in this one', named), ...(gone.length > named.length ? ['- The last one also has controls that Genie does not have.'] : []), ...row('The same', same)];
}

/** `notes`: what else its top says, as Markdown (report-check.ts). */
export function reportText(input: ReportInput, on: IsoDate, earlier: EarlierReport, content: ComplianceContent, notes: readonly string[] = []): string {
    const records = new Map(content.controls.map((c) => [c.id, c]));
    return [
        REPORT_MARK,
        `# Compliance report: ${input.flow}, ${on}`,
        '',
        'What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.',
        ...(input.flow === LOOKS_UP ? ['', NOT_LOOKED_AT] : []),
        ...notes,
        '',
        '## Since the last report',
        '',
        ...sinceThen(new Map(input.controls.map((c) => [c.id, bodyOf(c)])), earlier, content, (was, now) => {
            const [before, is] = [was.split('\n')[0]!, now.split('\n')[0]!];
            return before === is ? 'with other findings' : `from "${before}" to "${is}"`;
        }),
        ...input.controls.flatMap((c) => {
            const record = records.get(c.id)!;
            const late = record.volatile && record.recheck_by < on;
            return ['', `## ${c.id} ${oneLine(record.title)}`, '', bodyOf(c), '', `${CHECKED}${record.as_of}${late ? '; it may be out of date' : ''}.`];
        }),
        '',
        REPORT_END,
        '',
    ].join('\n');
}

/** A report by its file: `id` is the file's name without its ending. */
export interface ReportId {
    readonly id: string;
    readonly review: string;
    readonly on: IsoDate;
    readonly n: number;
}

/** The reports in the folder, the newest first, and how many files are none by their name (or by a name that gives a result). */
export function reportsIn(names: readonly string[]): { readonly reports: readonly ReportId[]; readonly others: number } {
    const reports = names.flatMap((name): ReportId[] => {
        const m = /^((\d{4}-\d{2}-\d{2})-([a-z0-9-]+)(?:\.([1-9]\d{0,5}))?)\.md$/.exec(name);
        return m && FLOW.test(m[3]!) && realDay(m[2]) && resultWord(m[3]!.replaceAll('-', ' ')) === null ? [{ id: m[1]!, review: m[3]!, on: m[2]!, n: Number(m[4] ?? 1) }] : [];
    }).sort((a, b) => (a.on !== b.on ? (a.on < b.on ? 1 : -1) : a.review !== b.review ? (a.review < b.review ? -1 : 1) : b.n - a.n));
    return { reports, others: names.length - reports.length };
}

/** `2026-12-23-gap-review.md`, then `2026-12-23-gap-review.2.md`: a review's name has no dot, so neither is read as another's. */
const nameOf = (on: IsoDate, flow: string, n: number): string => `${on}-${flow}${n === 1 ? '' : `.${n}`}.md`;

/** The next report's name, and the last one of the same review, out of what is in the folder. */
export function reportPlace(names: readonly string[], flow: string, on: IsoDate): { readonly name: string; readonly reads: string | null } {
    const mine = names.flatMap((name) => {
        const m = /^(\d{4}-\d{2}-\d{2})-([a-z0-9-]+)(?:\.([1-9]\d{0,5}))?\.md$/i.exec(name);
        return m && m[2]!.toLowerCase() === flow && realDay(m[1]) ? [{ name, on: m[1]!, n: Number(m[3] ?? 1) }] : [];
    }).sort((a, b) => (a.on === b.on ? a.n - b.n : a.on < b.on ? -1 : 1));
    const today = mine.filter((r) => r.on === on).map((r) => r.n);
    return { name: nameOf(on, flow, today.length === 0 ? 1 : Math.max(...today) + 1), reads: mine.at(-1)?.name ?? null };
}
