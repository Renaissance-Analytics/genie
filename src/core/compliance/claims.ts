import type { NotAClaim } from './types.js';

/**
 * THE WORDS GENIE NEVER CLAIMS WITH (Tynn #504), pure. Genie never says that anything is compliant, certified, audited,
 * exempt or secure. Every use of one of these words is refused, except:
 *
 * 1. inside a TERM below: a name or a technical term, where the word judges nothing ("Secure Software Standard",
 *    "secure cookie");
 * 2. in a sentence the record itself declares as no claim, with its reason (`not_claims`, NotAClaim).
 *
 * Whether a sentence claims something is not guessed from its grammar: "this is compliant, not just documented" has a
 * "not" in it too. A wrong refusal costs one declared line, which a reviewer reads; a wrong pass ships a claim. The
 * nouns are no claim and are not looked at ("SOC 2 is not a certification", "an audit log", "compliance work").
 */

const WORD = /(?<![a-z])(?:noncompliant|compliant|complies|certified|audited|exempted|exempt|secured|securely|secure)(?![a-z])/gi;

/**
 * Whole phrases only. A phrase that can judge a thing by itself does not belong here: "secure by design" and "secure
 * configuration" are said OF a product, so a record that needs them declares the sentence.
 */
const TERMS: readonly string[] = [
    'PCI Secure Software Standard',
    'Secure Software Standard',
    'Secure Software Development Framework',
    'secure software development',
    'secure development',
    'secure coding',
    'secure cookie',
    'secure cookies',
    'Secure attribute',
    'Secure flag',
    'certified public accountant',
    'certified public accountants',
];

const TERM = new RegExp(`(?<![a-z])(?:${[...TERMS].sort((a, b) => b.length - a.length).map((t) => t.split(' ').join('[\\s-]+')).join('|')})(?![a-z])`, 'gi');

export interface Claim {
    readonly word: string;
    readonly sentence: string;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A sentence ends at its mark, at an empty line, or where a list item begins. */
const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?]["”’')\]]*)\s+|\n\s*(?=\n|[-*•]\s)/).map(oneLine).filter((s) => s !== '');

const wordsIn = (sentence: string): { word: string; at: number }[] =>
    [...sentence.replace(TERM, (term) => '·'.repeat(term.length)).matchAll(WORD)].map((m) => ({ word: m[0], at: m.index }));

/** Every claim in a text, whoever wrote it: a record's field, a report, an answer. */
export function claimsIn(text: string, notClaims: readonly NotAClaim[] = []): readonly Claim[] {
    const declared = new Set(notClaims.map((n) => oneLine(n.sentence)));
    return sentencesOf(text)
        .filter((sentence) => !declared.has(sentence))
        .flatMap((sentence) => wordsIn(sentence).map(({ word }) => ({ word, sentence })));
}

/** How Genie refuses a word an agent wrote: it names that word, one, back to its writer, and repeats nothing else. */
const REFUSED_WORD = /(?:uses|has) "[a-z]{1,20}"(?: in it)?, which reads as a result/gi;

/**
 * A reason, as an agent may be told it, by the tool or in a mail: one that claims something (it can name what somebody wrote
 * in the file) is not passed on, and `instead` is said.
 */
export function reasonForAgent(reason: string, instead = 'What is in the file cannot be read. Nothing was done, and it is left as it is.'): string {
    return claimsIn(reason.replace(REFUSED_WORD, '')).length > 0 ? instead : reason;
}

const NEGATION = /(?<![a-z])(?:not|never|no|nor|neither|none|nobody|nothing|cannot|without|[a-z]+n['’]t)(?![a-z])/i;
const QUOTED = /"[^"]*"|“[^”]*”/g;
const ABOUT_SOMEBODY = /(?<![a-z])(?:you|your|yours|we|our|ours|genie|(?:this|the) (?:repo|repository|project|workspace|codebase|app|application|product|service|software|system|site|platform|company))(?![a-z])/i;

/**
 * Why a declared reason does not hold, or null. It stops the plain mistakes, not a determined writer: "nobody doubts it
 * is certified" passes as a denial, and is there in the diff for the reviewer to refuse.
 */
export function wrongReason({ sentence, because }: NotAClaim): string | null {
    const first = wordsIn(sentence)[0];
    if (first === undefined) return 'the sentence uses none of the words, so it needs no declaration';
    switch (because) {
        case 'denies':
            return NEGATION.test(sentence.slice(0, first.at)) ? null : `nothing is denied before "${first.word}"`;
        case 'asks':
            return /\?["”’')\]]*$/.test(sentence.trim()) ? null : 'it is not a question';
        case 'quotes':
            return wordsIn(sentence.replace(QUOTED, '')).length === 0 ? null : 'a word stands outside the quotes';
        case 'rule':
            return ABOUT_SOMEBODY.test(sentence) ? 'it speaks of the reader, Genie or one product, not of what a law or scheme says' : null;
    }
}
