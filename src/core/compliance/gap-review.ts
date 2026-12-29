import { CONTROLS } from './content/controls.js';
import { findingOf, inOwnWords, type ControlFindings, type Finding, type FindingState, type ReportInput } from './report.js';
import { asProposal, isProse, NOT_LOOKED_UP, readReply, type LookUp, type ReviewStep } from './review-steps.js';
import type { Control } from './types.js';
import { WORDS_LEFT_OUT } from './report-check.js';

/**
 * THE REPO GAP REVIEW (Tynn #516), pure: what the review is asked about the controls a repo shows something of, and what of its
 * answer goes into the report.
 *
 * THE SESSION SAYS WHERE IT SAW SOMETHING, AND CODE DOES THE REST. A place counts only where its line is really there, with the
 * words the session copied from it. How a control stands follows from what is left, never from a word of the session's. What was
 * not found is told in the record's own words, as what was looked for. What no repo shows, and what would show it, comes from
 * the record too.
 */
export const GAP_REVIEW = 'repo-gap-review';
const FAMILIES = ['APP', 'TENANT', 'DATA', 'IAM', 'AI', 'DETECT'] as const;
const ofFamily = (family: string, all: readonly Control[]): readonly Control[] => all.filter((c) => c.id.startsWith(`CTRL-${family}-`));
const stepOf = (family: string): string => family.toLowerCase();
/** Places of one kind for one control. */
const MOST = 15;

const RULES = `Find what this repo shows about each control below. Search the code and the settings, and follow a finding to where it is decided.

For each control give:
- "id": its id.
- "gaps": places where the code or a setting leaves open what the control is about.
- "seen": places where the code or a setting does something of it.
- "not_found": the numbers of the things to look for that you searched the whole repo for and found nowhere. Leave out what you did not search for.

Each of "gaps" and "seen" is one place:
- "text": one short sentence in your own words about what is in that place. Never about a company or its people: a repo does not show what they do elsewhere.
- "where": the file with its line, like src/file.ts:12.
- "line": some words copied exactly from that line. Genie looks them up, and leaves out a place where they are not. Never take a key, a password or a person's data: take other words of the line.
- "quotes": only for what a comment or a text claims, in its own words.

A README, a policy or a comment that says something is a claim, and not a place where it is done: give it with "quotes". At most ${MOST} places of a kind for one control, those that matter most. Do not guess, and do not leave out a gap because something else is done well. When the same kind of thing is done in one place and missing in another, name both places: the one under "seen", the other under "gaps".

${NOT_LOOKED_UP}

Answer with JSON and nothing else:
{"controls": [{"id": "CTRL-ID", "gaps": [{"text": "What is there", "where": "src/file.ts:12", "line": "words of line 12"}], "seen": [], "not_found": [2]}]}

## The controls`;

const asked = (c: Control): string => [
    `### ${c.id}: ${c.title}`,
    asProposal(c.implementation),
    'Things to look for:',
    ...c.repo_signals.map((signal, i) => `${i + 1}. ${signal}`),
].join('\n');

/** One step for each family of controls. A control that names nothing to look for is not asked about. */
export const gapSteps = (all: readonly Control[] = CONTROLS): readonly ReviewStep[] => FAMILIES.flatMap((family) => {
    const controls = ofFamily(family, all).filter((c) => c.repo_signals.length > 0);
    return controls.length === 0 ? [] : [{ id: stepOf(family), prompt: [RULES, ...controls.map(asked)].join('\n\n') }];
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export type Answer = ReadonlyMap<unknown, Record<string, unknown>>;

/** What one step answered: its list of this name, by what each is about; null: nothing that can be read. */
export function answersBy(output: unknown, list: string, key: string): Answer | null {
    try {
        const given = readReply((output as { reply: string }).reply);
        if (!isRecord(given) || !Array.isArray(given[list])) return null;
        return new Map((given[list] as unknown[]).filter(isRecord).map((one) => [one[key], one]));
    } catch { return null; }
}

/** A sentence about people: a place in a repo does not show what they do. "The organization id" is a thing in the code. */
const ABOUT_PEOPLE = /(?<![a-z])(?:you|your|yours|we|our|ours|the (?:team|company|organi[sz]ation|business|developers?) (?:do(?:es)?|did|ha[sd]|have|never|can|cannot|must|should|needs?|fails?|lacks?|forgot|forgets?))(?![a-z])/i;

interface Place { readonly finding: Finding; /** A text says it, and nothing was seen to do it. */ readonly claim: boolean }

/** "README.md:5: "Every export is logged."": a quote that names its own place first, with quotation marks around the words or without. */
const PLACED = /^\s*([^\s:][^:]*:\d{1,7}(?:-\d{1,7})?):\s+(\S.*)$/s;
const MARKED = /^(?:"(.+)"|'(.+)'|`(.+)`|“(.+)”|‘(.+)’)$/s;
/**
 * A file's words as they go into the report, or null where they do not stand: they are looked up in the file of the finding, and where
 * they name another place, there (Tynn #1432: a right finding was left out for its README's place). A place is one by the same rules.
 */
async function quoteOf(words: string, where: string, look: LookUp): Promise<string | null> {
    if (await look(where, words) !== null) return words;
    const placed = PLACED.exec(words);
    if (placed === null) return null;
    const told = placed[2]!.trim(), only = MARKED.exec(told)?.slice(1).find((w) => w !== undefined) ?? told;
    const there = await look(placed[1]!, only);
    return there === null || there.genies === true ? null : `${there.where}: ${only}`;
}

/** One place, looked up, or why it cannot be used: told to nobody but whoever tests a review (scripts/real-compliance.mjs). */
export async function placeOf(kind: 'gaps' | 'seen', item: unknown, id: string, look: LookUp): Promise<Place | { readonly unused: 'shape' | 'people' | 'place' | { readonly reason: string } }> {
    if (!isRecord(item) || typeof item.text !== 'string' || typeof item.where !== 'string' || typeof item.line !== 'string') return { unused: 'shape' };
    if (ABOUT_PEOPLE.test(item.text)) return { unused: 'people' };
    const place = await look(item.where, item.line);
    if (place === null || (kind === 'gaps' && place.genies === true)) return { unused: 'place' };
    // A comment does nothing, but one can be a gap: a check that was commented out. A text quoted beside a gap in the code takes nothing
    // from it (Tynn #1324: a README that says the opposite made a gap a claim); beside what is "seen" it is all there is.
    const { where } = place, quotes = item.quotes !== undefined;
    const claim = isProse(where) || (kind === 'seen' ? quotes || place.comment : quotes && place.comment);
    const own = inOwnWords(item.text), text = claim && !quotes && own !== WORDS_LEFT_OUT ? `${own.trim().replace(/\.$/, '')}. A text says so; nothing was seen to do it.` : own;
    const written = (given: unknown) => findingOf({ text, where, ...(quotes ? { quotes: given } : {}) }, id, !claim);
    let found = written(item.quotes);
    // A list of a file's words is looked up word for word (Tynn #1432).
    if (found.ok && Array.isArray(item.quotes)) {
        const told: string[] = [];
        for (const words of item.quotes as string[]) {
            const quote = await quoteOf(words, item.where, look);
            if (quote === null) return { unused: { reason: 'it quotes words that are not in that file' } };
            told.push(quote);
        }
        found = written(told);
    }
    return found.ok ? { finding: found.finding, claim } : { unused: { reason: found.reason } };
}

const byPlace = (a: Finding, b: Finding): number => (a.where === b.where ? 0 : a.where! < b.where! ? -1 : 1);

/** The places in a list of the session's: what is there, what only a text says, and how many cannot be used. */
export interface Places { readonly real: readonly Finding[]; readonly claims: readonly Finding[]; readonly unused: number }
export async function placesOf(kind: 'gaps' | 'seen', items: unknown, id: string, look: LookUp): Promise<Places> {
    const real: Finding[] = [], claims: Finding[] = [], list = items ?? [];
    if (!Array.isArray(list)) return { real, claims, unused: 1 };
    let unused = Math.max(0, list.length - MOST);
    for (const item of list.slice(0, MOST) as unknown[]) {
        const place = await placeOf(kind, item, id, look);
        if ('unused' in place) unused += 1; else (place.claim ? claims : real).push(place.finding);
    }
    return { real: real.sort(byPlace), claims: claims.sort(byPlace), unused };
}
/** What is said of those that cannot be used. */
export const leftOut = (unused: number): readonly string[] => (unused === 0 ? [] : [`Genie left out ${unused === 1 ? 'one finding' : `${unused} findings`} of the review: the place is not there as it was named, or it could not be used.`]);
export const UNREAD = 'The review gave no answer here that Genie can read.';

async function standing(c: Control, given: Answer | null, look: LookUp): Promise<ControlFindings> {
    const one = given?.get(c.id), open = await placesOf('gaps', one?.gaps, c.id, look), done = await placesOf('seen', one?.seen, c.id, look);
    const gaps = open.real, seen = done.real;
    const numbers = new Set<unknown>(Array.isArray(one?.not_found) ? one.not_found : []);
    const missing = c.repo_signals.flatMap((text, i) => (numbers.has(i + 1) ? [{ text }] : []));
    const state: FindingState = gaps.length > 0 ? 'gap' : seen.length > 0 ? 'seen' : missing.length > 0 ? 'not_seen' : 'not_assessed';
    const silence = c.repo_signals.length === 0 ? 'There is nothing to look for in a repo.'
        : given === null ? UNREAD
        : one === undefined ? 'The review said nothing about this.' : null;
    const ask: Finding[] = [
        ...[...open.claims, ...done.claims].sort(byPlace),
        ...leftOut(open.unused + done.unused).map((text) => ({ text })),
        ...(silence === null ? [] : [{ text: silence }]),
        ...c.not_in_a_repo.map((text) => ({ text: `A repo does not show: ${text}` })),
        { text: `What would show it: ${c.evidence}` },
    ];
    return { id: c.id, state, gaps, seen, missing, ask };
}

/** The report, out of what each step answered. Every control of these families is in it. Throws when no step's answer can be read. */
export async function gapReport(outputs: Readonly<Record<string, unknown>>, look: LookUp, all: readonly Control[] = CONTROLS): Promise<ReportInput> {
    const answers = new Map<string, Answer | null>(FAMILIES.map((family) => [family, answersBy(outputs[stepOf(family)], 'controls', 'id')]));
    if ([...answers.values()].every((a) => a === null)) throw new Error('no answer can be read');
    const controls: ControlFindings[] = [];
    for (const family of FAMILIES) for (const c of ofFamily(family, all)) controls.push(await standing(c, answers.get(family) ?? null, look));
    return { flow: GAP_REVIEW, controls };
}
