/**
 * PROGRAMS THAT RUN ANOTHER ONE, AS CLAUDE CODE SEES THROUGH THEM (Tynn #1189). Measured (Claude Code 2.1.356, Linux, runs
 * 1223-005228-50bf54 and 1223-015519-615fa4): a deny rule for `curl` stops `curl` behind each of these and behind `A=1`. It does not stop
 * `sh -c "curl …"` or `npx curl …`, and an allow rule for `find` or `watch` alone runs nothing behind them, so none of those is here.
 * `setsid`, `ionice`, `exec`, `builtin` and `doas` run another one too (Tynn #1197). What Claude Code makes of those is not measured, so a
 * rule for one of them is held back where it can get to the denied program.
 *
 * The options are from their manuals (GNU, BSD, sudo). `next`: the letters with a value, which is the rest of their word or else the next
 * word. `own`: those whose value only ever comes in their own word. `flags`: those without one. `nextWords` and `flagWords`: the long
 * ones. `none`: with one of these it runs no command. `then`: how many words come before the command.
 */
interface Wrapper { readonly next?: string; readonly own?: string; readonly flags?: string; readonly nextWords?: string; readonly flagWords?: string; readonly none?: RegExp; readonly then?: number }
const WRAPPERS: ReadonlyMap<string, Wrapper> = new Map<string, Wrapper>([
    ['timeout', { next: 'ks', flags: 'fpv', nextWords: 'signal kill-after', flagWords: 'foreground preserve-status verbose', then: 1 }],
    ['time', { next: 'fo', flags: 'ahlpqvV', nextWords: 'format output', flagWords: 'append portability quiet verbose' }],
    ['nice', { next: 'n', nextWords: 'adjustment' }],
    ['nohup', {}],
    ['stdbuf', { next: 'ioe', nextWords: 'input output error' }],
    ['xargs', { next: 'adEIJLnPRsS', own: 'eil', flags: '0oprtx', nextWords: 'arg-file delimiter max-args max-procs max-chars process-slot-var', flagWords: 'null eof replace max-lines open-tty interactive no-run-if-empty show-limits verbose exit' }],
    ['env', { next: 'uCaP', flags: 'i0v', nextWords: 'unset chdir argv0', flagWords: 'ignore-environment null debug block-signal default-signal ignore-signal list-signal-handling' }],
    // `-v` says where a program is.
    ['command', { flags: 'p', none: /^-p*[vV]/ }],
    ['exec', { next: 'a', flags: 'cl' }],
    // Itself it runs what the shell has built in, `command` and `exec` among them.
    ['builtin', {}],
    ['setsid', { flags: 'cfw', flagWords: 'ctty fork wait' }],
    // `-p 1` sets it for one that runs already.
    ['ionice', { next: 'cn', flags: 't', nextWords: 'class classdata', flagWords: 'ignore', none: /^-t*[pPu]|^--(pid|pgid|uid)(=|$)/ }],
    ['doas', { next: 'aCu', flags: 'ns', none: /^-n*L/ }],
    ['sudo', { next: 'CDghpRrTtUu', flags: 'ABbEeHiKklNnPSsVv', nextWords: 'close-from chdir group host prompt chroot role command-timeout type other-user user', flagWords: 'askpass bell background preserve-env edit set-home login remove-timestamp reset-timestamp list no-update non-interactive preserve-groups stdin shell validate' }],
]);

/**
 * What an option of a wrapper takes: `itself` only, the `next` word too, or `unknown`, where Genie cannot tell what the command is
 * (`env -S` holds a whole command line). `nothing`: with it no command is run.
 */
function optionTakes(name: string, wrapper: Wrapper, option: string): 'itself' | 'next' | 'unknown' | 'nothing' {
    const [word = '', value] = option.replace(/^--/, '').split('=');
    if (/^--(help|version)$/.test(option) || wrapper.none?.test(option)) return 'nothing';
    if (name === 'nice' && /^--?\d+$/.test(option)) return 'itself';
    if (option.startsWith('--')) return wrapper.nextWords?.split(' ').includes(word) ? (value === undefined ? 'next' : 'itself') : wrapper.flagWords?.split(' ').includes(word) ? 'itself' : 'unknown';
    for (let i = 1; i < option.length; i += 1) {
        const letter = option[i]!;
        if (wrapper.next?.includes(letter)) return i === option.length - 1 ? 'next' : 'itself';
        if (wrapper.own?.includes(letter)) return 'itself';
        if (!wrapper.flags?.includes(letter)) return 'unknown';
    }
    return 'itself';
}

/** The words of a rule as a shell reads them, quotes and backslashes taken off. One that is never closed may hold anything: `*`. */
function wordsOf(says: string): string[] {
    const out: string[] = [], word = /\s*((?:[^\s"'\\]|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*')+)/y;
    const text = says.trim();
    for (let at = 0; at < text.length; at = word.lastIndex) {
        word.lastIndex = at;
        const found = word.exec(text);
        if (!found) return [...out, '*'];
        out.push(found[1]!.replace(/\\([\s\S])|"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'/g, (_all, one?: string, double?: string, single?: string) => one ?? double?.replace(/\\(["\\$`])/g, '$1') ?? single ?? ''));
    }
    return out;
}

/**
 * What the command of an allow rule may be once the wrappers before it are taken off, outermost first: `timeout 5 env npm *` is
 * `env npm *` and `npm *`. `null`: anything, for its first `*` comes before a command is named, or an option is one Genie
 * does not know. `says` is the rule's own text, a `*` for whatever follows.
 */
export function unwrapped(says: string): readonly string[] | null {
    const words = wordsOf(says), out: string[] = [], open = (word: string | undefined) => word?.includes('*') === true;
    for (let i = 0; i < words.length;) {
        const word = words[i]!;
        if (/^\w+=/.test(word)) { if (open(word)) return null; i += 1; }
        else {
            const name = word.slice(word.lastIndexOf('/') + 1), at = name.indexOf('*');
            if (at >= 0) return [...WRAPPERS.keys()].some((w) => w.startsWith(name.slice(0, at))) ? null : out;
            const wrapper = WRAPPERS.get(name);
            // Written with quotes or a backslash it is the same program.
            if (!wrapper) return i === 0 && !says.trimStart().startsWith(word) ? [words.join(' ')] : out;
            i += 1;
            for (; words[i]?.startsWith('-'); i += 1) {
                const option = words[i]!;
                if (option === '--') { i += 1; break; }
                const takes = open(option) ? 'unknown' : optionTakes(name, wrapper, option);
                if (takes === 'nothing') return out;
                if (takes === 'unknown') return null;
                if (takes === 'next') { i += 1; if (open(words[i])) return null; }
            }
            for (let n = 0; n < (wrapper.then ?? 0); n += 1, i += 1) if (open(words[i])) return null;
        }
        if (i < words.length) out.push(words.slice(i).join(' '));
    }
    return out;
}
