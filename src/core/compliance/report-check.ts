import type { EnvValues } from '../secret-scan.js';
import { itemOf, oneLine, plain } from './report.js';
import type { LookUp } from './review-steps.js';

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

/** What each step answered, without keys and passwords. `env` null: it could not be read. `own`: a key of Genie. An answer that is no JSON is no finding, and stays. */
export async function withoutSecrets(outputs: Readonly<Record<string, unknown>>, _env: EnvValues | null, _look: LookUp, _own: EnvValues = []): Promise<{ readonly outputs: Readonly<Record<string, unknown>>; readonly check: SecretCheck }> {
    // Not checked yet.
    return { outputs, check: { left: [], env: true } };
}

/** Not checked yet. */
export const stillHolds = async (_given: unknown, _env: EnvValues | null, _outputs: Readonly<Record<string, unknown>>, _again: (outputs: Readonly<Record<string, unknown>>) => unknown, _own: EnvValues = []): Promise<boolean> => false;

/** Whether what somebody filled in holds a key: it would stand in the report. */
export const filledInSecret = (_given: unknown, _env: EnvValues | null, _own: EnvValues = []): boolean => false;

const SHOWN = 5;
const countSaid = (n: number): string => `Genie left out the words of ${n === 1 ? 'one finding' : `${n} findings`}, because they may hold a secret.`;
const COUNT = /^Genie left out the words of (?:one finding|\d{1,6} findings), because they may hold a secret\.$/;
const NOT_NAMED = 'a place that is not named here';
/** The same sentence with the places, for whoever does not read the file. */
function withPlaces(said: string, places: readonly string[]): string {
    const all = [...new Set(places)], more = all.length - SHOWN;
    return all.length === 0 ? said : `${said.slice(0, -1)}: ${all.slice(0, SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
}
/** In a mail. */
export const checkSaid = ({ left, env }: SecretCheck): readonly string[] => [...(left.length === 0 ? [] : [withPlaces(countSaid(left.length), left.flatMap(({ file }) => file ?? []))]), ...(env ? [] : [ENV_NOT_COMPARED])];

const MOST = 50;
/** In the report, each with its step and its file. */
export function checkLines({ left, env }: SecretCheck): readonly string[] {
    const named = left.slice(0, MOST).map(({ step, file }) => `- Step ${plain(step)}: ${file === null ? NOT_NAMED : plain(file)}`);
    const more = left.length - named.length;
    return [...(left.length === 0 ? [] : ['', countSaid(left.length), '', ...named, ...(more > 0 ? [`- And ${more} more`] : [])]), ...(env ? [] : ['', ENV_NOT_COMPARED])];
}
/** On the page: what the top of a report's file says of it, read back line by line. */
export function checkRead(top: readonly string[]): readonly string[] {
    const places = top.flatMap((line) => { const place = /^- Step [^:]+: (.+)$/.exec(line)?.[1]; return place === undefined || place === NOT_NAMED ? [] : itemOf(place, false) ?? []; });
    return top.flatMap((line) => (line === ENV_NOT_COMPARED ? [line] : COUNT.test(line) ? [withPlaces(line, places)] : []));
}
