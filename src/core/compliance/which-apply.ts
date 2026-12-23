import type { Question } from '../attention.js';
import { OBLIGATIONS } from './content/obligations.js';
import { isPlace } from './profile.js';
import { findingOf, plain } from './report.js';
import type { DecidingQuestion, Obligation, ObligationNature } from './types.js';

/**
 * WHICH OBLIGATIONS APPLY (Tynn #515), pure: what the review of a repo is asked, what of its answer counts, and what the
 * person is asked for the rest.
 *
 * THE QUESTIONS ARE ABOUT A COMPANY, AND A REPO SHOWS ONLY A PART OF ONE. So a yes is taken from it where its code shows the
 * whole of it, in files that are there. A no is never taken: that a repo has no health data does not say who the customers
 * are. It is told to the person, beside the question. Nor does a text decide anything: a README that says how to answer, or
 * that something is so, is somebody's word.
 */

/** Each question once, with the obligation it decides. */
const QUESTIONS: readonly { readonly question: DecidingQuestion; readonly of: Obligation }[] =
    [...new Map(OBLIGATIONS.flatMap((of) => of.questions.map((question) => [question.id as string, { question, of }] as const))).values()];

export const WHICH_APPLY_PROMPT = `Find what this repo shows about the questions below. They are about the company behind it, so a repo answers few of them. A person is asked the rest.

For each question you found something for, give:
- "question": its id.
- "shows": "yes" only when code or settings show that every part of a yes is so. "no" when what is there speaks for a no; a person still decides. "unclear" for anything else worth telling them.
- "seen": at most 5 findings. "text" is one short sentence in your own words, "where" is the file with its line (src/file.ts:12), and "quotes" holds a file's own words.

A README, a policy or a comment that says something is a claim, and makes no "yes". For a "no", say what you looked at. Leave out a question you found nothing for. Do not guess.

Answer with JSON and nothing else:
{"found": [{"question": "Q-ID", "shows": "yes", "seen": [{"text": "What you found", "where": "src/file.ts:12"}]}]}
With nothing found: {"found": []}

## The questions

${QUESTIONS.map(({ question }) => `- ${question.id}: ${question.ask}`).join('\n')}`;

/** The review's answer, also with a fence or a word around it. Throws when there is none. */
export function readReply(reply: string): unknown {
    return JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)) as unknown;
}

/** What the repo shows about one question. */
export interface About {
    readonly id: string;
    /** The files a yes rests on; empty when it is for the person. Whether they are there is still to be looked at. */
    readonly rests_on: readonly string[];
    /** What to tell the person with the question, as Markdown that shows it as it is; '' for nothing. */
    readonly told: string;
}

const MAX = { found: 200, seen: 5, told: 2 } as const;
const SHOWS: readonly unknown[] = ['yes', 'no', 'unclear'];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A file that is written for people, or by agents about the work. What it says is a claim. */
const PROSE = /(?:^|\/)\.(?:ai|agents|claude)\/|(?:\.(?:md|mdx|markdown|rst|txt|adoc|org|pdf|docx?)|(?:^|\/)(?:readme|licen[cs]e|notice|changelog|authors|contributing|security|agents|claude)(?:\.[a-z]+)?)$/i;
/** The file in "src/file.ts:12", with `/` on every system. */
export const fileOf = (where: string): string => where.replace(/[\x5c]/g, '/').replace(/:\d+(?:[-:]\d+)*$/, '');

/** What a caller gave as findings. What cannot be used is counted, and its question goes to the person like any other. */
export function foundIn(given: unknown): { readonly about: readonly About[]; readonly unused: number } | null {
    if (!isRecord(given) || !Array.isArray(given.found) || given.found.length > MAX.found) return null;
    const known = new Set<string>(QUESTIONS.map((q) => q.question.id)), about = new Map<string, About>();
    let unused = 0;
    for (const one of given.found as unknown[]) {
        const id = isRecord(one) ? one.question : null;
        if (!isRecord(one) || typeof id !== 'string' || !known.has(id) || about.has(id) || !SHOWS.includes(one.shows) || !Array.isArray(one.seen)) { unused += 1; continue; }
        const rests_on: string[] = [], told: string[] = [];
        for (const item of one.seen.slice(0, MAX.seen) as unknown[]) {
            const found = findingOf(item, id);
            if (!found.ok) { unused += 1; continue; }
            const { text, where } = found.finding;
            told.push(`${plain(text)}${where === undefined ? '' : ` (${plain(where)})`}`);
            if (where === undefined || (item as Record<string, unknown>).quotes !== undefined) continue;
            const place = where.replace(/[\x5c]/g, '/');
            // Only what can be written down beside the answer: a yes without its reason is no answer.
            if (isPlace(place) && !PROSE.test(fileOf(place))) rests_on.push(place);
        }
        about.set(id, { id, rests_on: one.shows === 'yes' ? rests_on : [], told: told.slice(0, MAX.told).join('; ') });
    }
    return { about: [...about.values()], unused };
}

/** A question for the person, and what the repo showed about it. */
export interface ToAsk {
    readonly id: string;
    readonly told: string;
}

/** As a chip on a card, so at most 12 characters. */
export const CHIPS: Readonly<Record<string, string>> = {
    'Q-SOC2-ASKED': 'SOC 2', 'Q-ISO27001-ASKED': 'ISO 27001', 'Q-ISO27701-ASKED': 'ISO 27701', 'Q-ISO42001-ASKED': 'ISO 42001', 'Q-ISO-CLOUD-ASKED': 'ISO cloud',
    'Q-HITRUST-ASKED': 'HITRUST', 'Q-US-AGENCY': 'FedRAMP', 'Q-NIST-CSF-CHOSEN': 'NIST CSF', 'Q-SSDF-CHOSEN': 'NIST SSDF', 'Q-ASVS-CHOSEN': 'OWASP ASVS', 'Q-CIS-CHOSEN': 'CIS Controls',
    'Q-CARD-DATA': 'PCI DSS', 'Q-US-DEFENSE': 'CMMC', 'Q-EU-PERSONAL-DATA': 'GDPR', 'Q-NIS2-ENTITY': 'NIS2', 'Q-EU-FINANCE': 'DORA', 'Q-EU-CLOUD-CUSTOMERS': 'EU Data Act',
    'Q-EU-PRODUCT': 'EU CRA', 'Q-CALIFORNIA': 'CCPA', 'Q-CALIFORNIA-DATA': 'CA breaches', 'Q-HEALTH-PHI': 'HIPAA', 'Q-HEALTH-APP': 'FTC health', 'Q-US-FINANCE-FTC': 'FTC finance',
    'Q-US-BANK': 'US banks', 'Q-US-SECURITIES': 'SEC Reg S-P', 'Q-CIRCIA-IN-FORCE': 'CIRCIA rule', 'Q-US-CRITICAL': 'CIRCIA who',
};

const NATURES: readonly ObligationNature[] = ['law', 'contract', 'attestation', 'certification', 'voluntary'];

/** The open ones in the order they are asked: what the repo showed something about, then laws and contracts, then what one chooses. */
export function toAsk(open: ReadonlySet<string>, about: readonly About[]): readonly ToAsk[] {
    const told = new Map(about.map((a) => [a.id, a.told]));
    return QUESTIONS.filter((q) => open.has(q.question.id))
        .map(({ question, of }) => ({ id: question.id as string, told: told.get(question.id) ?? '', nature: NATURES.indexOf(of.nature) }))
        .sort((a, b) => (a.told === '' ? a.nature : -1) - (b.told === '' ? b.nature : -1))
        .map(({ id, told: seen }) => ({ id, told: seen }));
}

export const ON_A_CARD = 4;
const YES = 'Yes', NO = 'No', NOT_SURE = 'Not sure';

/** One card: at most four questions, each with a way to leave it open. */
export function cardOf(ask: readonly ToAsk[]): readonly Question[] {
    return ask.map(({ id, told }) => {
        const { question } = QUESTIONS.find((q) => q.question.id === id)!;
        return {
            header: CHIPS[id] ?? 'Question',
            question: told === '' ? question.ask : `${question.ask}\n\n**Seen in the repo:** ${told}`,
            options: [{ label: YES }, { label: NO, description: question.no_means }, { label: NOT_SURE, description: 'It stays open.' }],
        };
    });
}

/** What the person chose on a card. A question without one yes or no stays open. */
export function answersOn(ids: readonly string[], selections: readonly (readonly string[])[]): Readonly<Record<string, 'yes' | 'no'>> {
    return Object.fromEntries(ids.flatMap((id, i) => {
        const [chosen, ...more] = selections[i] ?? [];
        return more.length > 0 || (chosen !== YES && chosen !== NO) ? [] : [[id, chosen === YES ? 'yes' : 'no'] as const];
    }));
}
