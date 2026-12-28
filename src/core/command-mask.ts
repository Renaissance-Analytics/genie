import { secretIn, type EnvValues } from './secret-scan.js';

/**
 * A COMMAND LINE TO SHOW (Tynn #1439): what `computerLoad` names a program by, with every secret in it hidden. Done in the host
 * before the line is kept, logged or answered, so no unmasked one exists outside the reading itself.
 *
 * core/secret-scan.ts does not redact, "because a redaction that misses is a leak". So this one ends by asking it: whatever it still
 * recognises hides the whole line but the program's name.
 */
export const HIDDEN = '[hidden]';
const MOST = 400;

const NAME = String.raw`[\w.-]*(?:password|passwd|passphrase|passcode|secret|token|credentials?|api[_-]?key|access[_-]?key|private[_-]?key|app[_-]?key|auth[_-]?key|(?<![a-z])pwd|(?<![a-z])pass)`;
/** A value: quoted, or up to the next space, quote or what joins two commands. */
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'&|;]+)`;
const RULES: ReadonlyArray<readonly [RegExp, string]> = [
    // A header, to the end of its quotes.
    [/\b((?:proxy-)?authorization|cookie|x-[\w-]*(?:key|token|secret|auth))(\s*[:=]\s*)[^"'\r\n]+/gi, `$1$2${HIDDEN}`],
    [/\b(bearer|basic)\s+[A-Za-z0-9+/_.~=-]{8,}/gi, `$1 ${HIDDEN}`],
    // Somebody's sign-in in an address.
    [/(:\/\/)[^\s/@"']+@/g, `$1${HIDDEN}@`],
    // name=value, name:value and $env:NAME = 'value'; then --name value.
    [new RegExp(String.raw`(${NAME}s?)(\s*=\s*|:)${VALUE}`, 'gi'), `$1$2${HIDDEN}`],
    [new RegExp(String.raw`((?:^|\s)--?${NAME})(\s+)(?!-)${VALUE}`, 'gi'), `$1$2${HIDDEN}`],
    // The programs whose short option is a sign-in.
    [new RegExp(String.raw`(\bcurl(?:\.exe)?\b[^|;]*?\s(?:-u|--user|--proxy-user))(\s*=?\s*)${VALUE}`, 'gi'), `$1$2${HIDDEN}`],
    [/(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)(?:\.exe)?\b[^|;]*?\s-p)[^\s"']+/gi, `$1${HIDDEN}`],
    [new RegExp(String.raw`(\bredis-cli(?:\.exe)?\b[^|;]*?\s-a)(\s+)${VALUE}`, 'gi'), `$1$2${HIDDEN}`],
    [new RegExp(String.raw`(\bsshpass\b[^|;]*?\s-p)(\s*)${VALUE}`, 'gi'), `$1$2${HIDDEN}`],
];

/** A word a machine made: long, letters of both cases and digits together. Paths, versions, digests and session ids are not. */
const MADE = /(?<![\w+/=.-])(?=[\w+=-]*[a-z])(?=[\w+=-]*[A-Z])(?=[\w+=-]*\d)[\w+=-]{32,}(?![\w/.-])/g;

/** The program alone: what is in quotes at the start, or the first word. */
const program = (line: string): string => /^\s*("[^"]*"|\S+)/.exec(line)?.[1] ?? '';

export function maskCommand(line: string, env: EnvValues = []): string {
    let shown = line;
    for (const [shape, by] of RULES) shown = shown.replace(shape, by);
    shown = shown.replace(MADE, HIDDEN);
    for (const [name, value] of env) if (value.length > 0 && secretIn(value, [[name, value]]) !== null) shown = shown.split(value).join(HIDDEN);
    if (secretIn(shown, env) !== null) {
        const first = program(shown);
        shown = secretIn(first, env) === null ? `${first} ${HIDDEN}` : HIDDEN;
    }
    return shown.length > MOST ? `${shown.slice(0, MOST)}…` : shown;
}
