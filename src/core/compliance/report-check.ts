import { secretIn, type EnvValues } from '../secret-scan.js';
import { itemOf, oneLine, plain } from './report.js';
import { readReply, type LookUp } from './review-steps.js';

/**
 * A REPORT IS CHECKED FOR KEYS BEFORE IT IS SAVED (Tynn #514), and so is what Genie says of it. A finding with a key or a password in
 * it keeps its place and loses its words; where the file's own name holds one, the whole finding goes. Each is counted, by its step
 * and its file, and never repeated. It is checked before anything is cut: a piece of a key is not known as one.
 */

/** In place of a finding's words. No dot at its end: its file comes after it. */
export const WORDS_LEFT_OUT = 'Genie left out what the review wrote about this place, because it may hold a secret';
export const ENV_NOT_COMPARED = 'Not checked: whether a value of the workspace\'s env stands in here. Genie could not read that env.';

export interface SecretCheck {
    /** `file`: where it is, once Genie found that place in the repo; null: it is not named. */
    readonly left: readonly { readonly step: string; readonly file: string | null }[];
    /** Whether the values of the workspace's env were compared too. */
    readonly env: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const GONE = Symbol('gone');

/** What each step answered, without keys and passwords. `env` null: it could not be read. `own`: a key the host knows. An answer that is no JSON is no finding, and stays. */
export async function withoutSecrets(outputs: Readonly<Record<string, unknown>>, env: EnvValues | null, look: LookUp, own: EnvValues = []): Promise<{ readonly outputs: Readonly<Record<string, unknown>>; readonly check: SecretCheck }> {
    const left: { step: string; file: string | null }[] = [];
    /** A finding that several steps give is one, and is counted once. */
    const counted = new Set<string>();
    /** As it was written, and as a report writes it: a character that shows nothing can split a key. */
    const holds = (said: unknown): boolean => {
        const texts = (Array.isArray(said) ? said : [said]).filter((t) => typeof t === 'string');
        return secretIn(texts.flatMap((t) => [t, oneLine(t), oneLine(t.normalize('NFKC'))]), [...own, ...(env ?? [])]) !== null;
    };
    const clean = async (value: unknown, step: string, of: unknown): Promise<unknown> => {
        if (Array.isArray(value)) {
            const kept: unknown[] = [];
            for (const item of value) { const now = await clean(item, step, of); if (now !== GONE) kept.push(now); }
            return kept;
        }
        if (!isRecord(value)) return value;
        const now: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) { const read = await clean(item, step, value.id ?? of); now[key] = read === GONE ? null : read; }
        // What has no text is no finding, and no review writes it.
        if (typeof value.text !== 'string') return now;
        const { where } = value, named = holds(where);
        if (!named && !holds(value.text) && !holds(value.quotes)) return now;
        const there = named || typeof where !== 'string' ? null : (await look(where, typeof value.line === 'string' ? value.line : '').catch(() => null))?.where ?? null;
        const finding = JSON.stringify([of, value]);
        if (!counted.has(finding)) left.push({ step, file: there === null || holds(there) ? null : there });
        counted.add(finding);
        // A quote stays one: a place that only a text speaks of is no place where it is done.
        return named ? GONE : { ...now, text: WORDS_LEFT_OUT, ...(value.quotes === undefined ? {} : { quotes: '…' }) };
    };
    const all: Record<string, unknown> = {};
    for (const [step, output] of Object.entries(outputs)) {
        all[step] = output;
        let said: unknown;
        try { said = readReply((output as { reply: string }).reply); } catch { continue; }
        const now = await clean(said, step, null);
        if (JSON.stringify(now) !== JSON.stringify(said)) all[step] = { ...(output as object), reply: JSON.stringify(now) };
    }
    return { outputs: all, check: { left, env: env !== null } };
}

/** Every string in it, as it is and as a report writes it; the names of its fields too. */
const stringsIn = (value: unknown): string[] => (typeof value === 'string' ? [value, oneLine(value), oneLine(value.normalize('NFKC'))]
    : Array.isArray(value) ? value.flatMap(stringsIn) : isRecord(value) ? Object.entries(value).flatMap(([key, item]) => [...stringsIn(key), ...stringsIn(item)]) : []);
const X = 'x';
/** The same, with each string that holds one gone. A field keeps its name: no review writes that. */
const blank = (value: unknown, holds: (text: string) => boolean): unknown => (typeof value === 'string' ? (holds(value) ? X : value)
    : Array.isArray(value) ? value.map((item) => blank(item, holds)) : isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, blank(item, holds)])) : value);

/**
 * What is about to be saved, checked once more, whatever field it is in. `outputs`: the answers it was made of; `again` makes it of
 * others. A value of the env can be a plain word that Genie's own sentences have, so it counts only where it came from the answers.
 */
export async function stillHolds(given: unknown, env: EnvValues | null, outputs: Readonly<Record<string, unknown>>, again: (outputs: Readonly<Record<string, unknown>>) => unknown, own: EnvValues = []): Promise<boolean> {
    const all = stringsIn(given);
    if (secretIn(all, own) !== null) return true;
    const there = (env ?? []).filter((entry) => secretIn(all, [entry]) !== null);
    if (there.length === 0) return false;
    const holds = (text: string): boolean => text !== WORDS_LEFT_OUT && secretIn(stringsIn(text), there) !== null;
    const bare = Object.fromEntries(Object.entries(outputs).map(([step, output]): [string, unknown] => {
        if (!isRecord(output) || typeof output.reply !== 'string') return [step, blank(output, holds)];
        let said: unknown;
        try { said = readReply(output.reply); } catch { return [step, blank(output, holds)]; }
        return [step, { ...(blank({ ...output, reply: '' }, holds) as object), reply: JSON.stringify(blank(said, holds)) }];
    }));
    const left = stringsIn(await again(bare));
    return there.some((entry) => secretIn(left, [entry]) === null);
}

/** Whether what somebody filled in holds a key: it would stand in the report. */
export const filledInSecret = (given: unknown, env: EnvValues | null, own: EnvValues = []): boolean => given !== undefined && secretIn(given, [...own, ...(env ?? [])]) !== null;

const SHOWN = 5;
const countSaid = (n: number): string => `Genie left out the words of ${n === 1 ? 'one finding' : `${n} findings`}, because they may hold a secret.`;
const COUNT = /^Genie left out the words of (?:one finding|\d{1,6} findings), because they may hold a secret\.$/;
const NOT_NAMED = 'a place that is not named here';
/** The same sentence with the places, for whoever does not read the file. `says` has no dot; `more`: places that are not listed. */
export interface LeftOut { readonly says: string; readonly places: readonly string[]; readonly more: number }
function withPlaces(said: string, places: readonly string[]): LeftOut {
    const all = [...new Set(places)];
    return { says: said.slice(0, -1), places: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN) };
}
export const leftOutWords = (left: LeftOut | null | undefined): string => (left == null ? '' : `${left.says}${left.places.length === 0 ? '' : `: ${left.places.join(', ')}`}${left.more > 0 ? ` and ${left.more} more` : ''}.`);
/** In a mail. */
export const checkSaid = ({ left, env }: SecretCheck): readonly string[] => [...(left.length === 0 ? [] : [leftOutWords(withPlaces(countSaid(left.length), left.flatMap(({ file }) => file ?? [])))]), ...(env ? [] : [ENV_NOT_COMPARED])];

const MOST = 50;
/** In the report, each with its step and its file. */
export function checkLines({ left, env }: SecretCheck): readonly string[] {
    const named = left.slice(0, MOST).map(({ step, file }) => `- Step ${plain(step)}: ${file === null ? NOT_NAMED : plain(file)}`);
    const more = left.length - named.length;
    return [...(left.length === 0 ? [] : ['', countSaid(left.length), '', ...named, ...(more > 0 ? [`- And ${more} more`] : [])]), ...(env ? [] : ['', ENV_NOT_COMPARED])];
}
/** On the page: what the top of a report's file says of it, read back line by line. */
export function checkRead(top: readonly string[]): { readonly left_out: LeftOut | null; readonly notes: readonly string[] } {
    const places = top.flatMap((line) => { const place = /^- Step [^:]+: (.+)$/.exec(line)?.[1]; return place === undefined || place === NOT_NAMED ? [] : itemOf(place, false) ?? []; });
    const said = top.find((line) => COUNT.test(line));
    return { left_out: said === undefined ? null : withPlaces(said, places), notes: top.filter((line) => line === ENV_NOT_COMPARED) };
}
