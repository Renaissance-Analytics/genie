/**
 * PROGRAMS THAT RUN ANOTHER ONE, AS CLAUDE CODE SEES THROUGH THEM (Tynn #1189). Measured (Claude Code 2.1.356, Linux, runs
 * 1223-005228-50bf54 and 1223-015519-615fa4): a deny rule for `curl` stops `curl` behind each of these and behind `A=1`. It does not stop
 * `sh -c "curl …"` or `npx curl …`, and an allow rule for `find` or `watch` alone runs nothing behind them, so none of those is here.
 * `takes`: the options with a value in a word of its own. `then`: how many words come before the command.
 */
const WRAPPERS: ReadonlyMap<string, { readonly takes: RegExp; readonly then: number }> = new Map([
    ['timeout', { takes: /^(-[ks]|--signal|--kill-after)$/, then: 1 }],
    ['time', { takes: /^(-[fo]|--format|--output)$/, then: 0 }],
    ['nice', { takes: /^(-n|--adjustment)$/, then: 0 }],
    ['nohup', { takes: /^$/, then: 0 }],
    ['stdbuf', { takes: /^(-[ioe]|--input|--output|--error)$/, then: 0 }],
    ['xargs', { takes: /^(-[adEILnPs]|--arg-file|--delimiter|--max-args|--max-procs|--max-lines|--max-chars|--replace)$/, then: 0 }],
    ['env', { takes: /^(-[uC]|--unset|--chdir)$/, then: 0 }],
    ['command', { takes: /^$/, then: 0 }],
    ['sudo', { takes: /^(-[CDghpRrTtUu]|--(chdir|chroot|close-from|command-timeout|group|host|other-user|prompt|role|type|user))$/, then: 0 }],
]);

/**
 * What the command of an allow rule may be once the wrappers before it are taken off, outermost first: `timeout 5 env npm *` is
 * `env npm *` and `npm *`. `null`: anything, for its first `*` comes before a command is named. `says` is the rule's own text, a `*` for
 * whatever follows.
 */
export function unwrapped(says: string): readonly string[] | null {
    const words = says.trim().split(/\s+/), out: string[] = [], open = (word: string | undefined) => word?.includes('*') === true;
    for (let i = 0; i < words.length;) {
        const word = words[i]!;
        if (/^\w+=/.test(word)) { if (open(word)) return null; i += 1; }
        else {
            const name = word.slice(word.lastIndexOf('/') + 1), at = name.indexOf('*');
            if (at >= 0) return [...WRAPPERS.keys()].some((w) => w.startsWith(name.slice(0, at))) ? null : out;
            const wrapper = WRAPPERS.get(name);
            if (!wrapper) return out;
            i += 1;
            for (; words[i]?.startsWith('-'); i += 1) {
                const option = words[i]!;
                // It says where a program is, and runs none.
                if (name === 'command' && /^-p?[vV]/.test(option)) return out;
                // A whole command line in one option.
                if (open(option) || (name === 'env' && /^(-\w*S|--split-string)/.test(option))) return null;
                if (option === '--') { i += 1; break; }
                if (wrapper.takes.test(option)) { i += 1; if (open(words[i])) return null; }
            }
            for (let n = 0; n < wrapper.then; n += 1, i += 1) if (open(words[i])) return null;
        }
        if (i < words.length) out.push(words.slice(i).join(' '));
    }
    return out;
}
