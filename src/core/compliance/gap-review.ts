import { CONTROLS } from './content/controls.js';
import { findingOf, type ControlFindings, type Finding, type FindingState, type ReportInput } from './report.js';
import { asProposal, isProse, readReply, type LookUp, type ReviewStep } from './review-steps.js';
import type { Control } from './types.js';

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

A README, a policy or a comment that says something is a claim, and not a place where it is done: give it with "quotes". At most ${MOST} places of a kind for one control, those that matter most. Do not guess, and do not leave out a gap because something else is done well.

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
type Answer = ReadonlyMap<unknown, Record<string, unknown>>;

/** What one step answered, by control; null: nothing that can be read. */
function answerOf(output: unknown): Answer | null {
    try {
        const given = readReply((output as { reply: string }).reply);
        if (!isRecord(given) || !Array.isArray(given.controls)) return null;
        return new Map((given.controls as unknown[]).filter(isRecord).map((c) => [c.id, c]));
    } catch { return null; }
}

/** A sentence about people: a place in a repo does not show what they do. "The organization id" is a thing in the code. */
const ABOUT_PEOPLE = /(?<![a-z])(?:you|your|yours|we|our|ours|the (?:team|company|organi[sz]ation|business|developers?) (?:do(?:es)?|did|ha[sd]|have|never|can|cannot|must|should|needs?|fails?|lacks?|forgot|forgets?))(?![a-z])/i;

interface Place { readonly finding: Finding; /** A text says it, and nothing was seen to do it. */ readonly claim: boolean }

/** One place, looked up; null: it cannot be used. */
async function placeOf(kind: 'gaps' | 'seen', item: unknown, id: string, look: LookUp): Promise<Place | null> {
    if (!isRecord(item) || typeof item.text !== 'string' || typeof item.where !== 'string' || typeof item.line !== 'string' || ABOUT_PEOPLE.test(item.text)) return null;
    const place = await look(item.where, item.line);
    if (place === null) return null;
    // A comment does nothing, but one can be a gap: a check that was commented out.
    const { where } = place, claim = isProse(where) || item.quotes !== undefined || (kind === 'seen' && place.comment);
    const text = claim && item.quotes === undefined ? `${item.text.trim().replace(/\.$/, '')}. A text says so; nothing was seen to do it.` : item.text;
    const found = findingOf({ text, where, ...(item.quotes === undefined ? {} : { quotes: item.quotes }) }, id);
    return found.ok ? { finding: found.finding, claim } : null;
}

const byPlace = (a: Finding, b: Finding): number => (a.where === b.where ? 0 : a.where! < b.where! ? -1 : 1);

async function standing(c: Control, given: Answer | null, look: LookUp): Promise<ControlFindings> {
    const one = given?.get(c.id), gaps: Finding[] = [], seen: Finding[] = [], claims: Finding[] = [];
    let unused = 0;
    for (const [kind, into] of [['gaps', gaps], ['seen', seen]] as const) {
        const items = one?.[kind] ?? [];
        if (!Array.isArray(items)) { unused += 1; continue; }
        unused += Math.max(0, items.length - MOST);
        for (const item of items.slice(0, MOST) as unknown[]) {
            const place = await placeOf(kind, item, c.id, look);
            if (place === null) unused += 1; else (place.claim ? claims : into).push(place.finding);
        }
    }
    const numbers = new Set<unknown>(Array.isArray(one?.not_found) ? one.not_found : []);
    const missing = c.repo_signals.flatMap((text, i) => (numbers.has(i + 1) ? [{ text }] : []));
    const state: FindingState = gaps.length > 0 ? 'gap' : seen.length > 0 ? 'seen' : missing.length > 0 ? 'not_seen' : 'not_assessed';
    const silence = c.repo_signals.length === 0 ? 'There is nothing to look for in a repo.'
        : given === null ? 'The review gave no answer here that Genie can read.'
        : one === undefined ? 'The review said nothing about this.' : null;
    const ask: Finding[] = [
        ...claims.sort(byPlace),
        ...(unused > 0 ? [{ text: `Genie left out ${unused === 1 ? 'one finding' : `${unused} findings`} of the review: the place is not there as it was named, or it could not be used.` }] : []),
        ...(silence === null ? [] : [{ text: silence }]),
        ...c.not_in_a_repo.map((text) => ({ text: `A repo does not show: ${text}` })),
        { text: `What would show it: ${c.evidence}` },
    ];
    return { id: c.id, state, gaps: gaps.sort(byPlace), seen: seen.sort(byPlace), missing, ask };
}

/** The report, out of what each step answered. Every control of these families is in it. Throws when no step's answer can be read. */
export async function gapReport(outputs: Readonly<Record<string, unknown>>, look: LookUp, all: readonly Control[] = CONTROLS): Promise<ReportInput> {
    const answers = new Map<string, Answer | null>(FAMILIES.map((family) => [family, answerOf(outputs[stepOf(family)])]));
    if ([...answers.values()].every((a) => a === null)) throw new Error('no answer can be read');
    const controls: ControlFindings[] = [];
    for (const family of FAMILIES) for (const c of ofFamily(family, all)) controls.push(await standing(c, answers.get(family) ?? null, look));
    return { flow: GAP_REVIEW, controls };
}
