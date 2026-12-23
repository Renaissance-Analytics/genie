/**
 * WHICH PART OF A FILE'S LINES IS A COMMENT (Tynn #516), pure. What starts one depends on the kind of file: "#" does in Python and
 * YAML, and in C, Rust and CSS it does not. A file of a kind that is not named here has "#" comments: most have, and a
 * line that is wrongly taken for a comment is shown to a person, where one that is wrongly taken for code says that
 * something works.
 *
 * This is no parser. Not looked at: a string over several lines, except Python's; a pattern (`/["']/`) with a quote in it;
 * code that is never reached; blocks of the template languages, except Blade's; and a line longer than LONGEST, which is code.
 */
const set = (words: string): ReadonlySet<string> => new Set(words.split(' '));
/** `//` and `/* *\/`, and no "#". */
const SLASHES = set('c h cc cpp cxx hpp hh m mm cs rs js mjs cjs jsx ts mts cts tsx go java kt kts swift scala dart groovy gradle scss sass less proto jsonc json5 sol zig prisma');
/** The same, and "#" too. */
const BOTH = set('php tf tfvars hcl');
/** Text with code in it: `//` counts only at the start of a line, for an address has one too. */
const MARKUP = set('html htm xml svg vue svelte astro');
const DASHES = set('sql psql pgsql lua hs elm');
const SEMICOLONS = set('ini cfg conf npmrc clj cljs lisp el');
const NO_HASH = set('css json md mdx markdown txt csv lua hs elm clj cljs lisp el');
const PYTHON = set('py pyi');
const LONGEST = 5_000;

interface Block {
    readonly close: string;
    /** A string that is used: what looks like a comment in it is none. */
    readonly code: boolean;
}

/** Each line with a space for every character of a comment, so that what is left stands where it stood. */
export function withoutComments(file: string, lines: readonly string[]): readonly string[] {
    const name = file.toLowerCase().split('/').at(-1)!, kind = name === 'jenkinsfile' ? 'groovy' : name.includes('.') ? name.split('.').at(-1)! : '';
    const slashes = SLASHES.has(kind) || BOTH.has(kind), hash = !SLASHES.has(kind) && !MARKUP.has(kind) && !NO_HASH.has(kind);
    const blocks: (readonly [string, string])[] = [
        ...(slashes || MARKUP.has(kind) || DASHES.has(kind) || kind === 'css' ? [['/*', '*/'] as const] : []),
        ['<!--', '-->'], ['{{--', '--}}'],
    ];
    // A block that is never closed is none: something else was read as its start.
    const lastWith = new Map([...blocks.map(([, close]) => close), '"""', "'''"].map((close) => [close, lines.findLastIndex((l) => l.includes(close))]));
    let block: Block | null = null;
    return lines.map((line, n) => {
        if (line.length > LONGEST) return line;
        let code = '', at = 0;
        const hide = (to: number): void => { code += ' '.repeat(to - at); at = to; };
        const keep = (to: number): void => { code += line.slice(at, to); at = to; };
        const closesAfter = (close: string, from: number): boolean => line.includes(close, from) || lastWith.get(close)! > n;
        while (at < line.length) {
            if (block !== null) {
                const { close, code: used }: Block = block, end = line.indexOf(close, at), to = end < 0 ? line.length : end + close.length;
                if (used) keep(to); else hide(to);
                if (end >= 0) block = null;
                continue;
            }
            const first = code.trim() === '', char = line[at]!, apart = at === 0 || /\s/.test(line[at - 1]!);
            if ((line.startsWith('//', at) && (slashes || first))
                || (char === '#' && hash && apart && !(kind === 'php' && line[at + 1] === '['))
                || (line.startsWith('--', at) && DASHES.has(kind))
                || (char === ';' && first && SEMICOLONS.has(kind))) { hide(line.length); continue; }
            const opened = blocks.find(([open, close]) => line.startsWith(open, at) && closesAfter(close, at + open.length));
            if (opened) { block = { close: opened[1], code: false }; hide(at + opened[0].length); continue; }
            const triple = PYTHON.has(kind) ? ['"""', "'''"].find((q) => line.startsWith(q, at)) : undefined;
            if (triple !== undefined && closesAfter(triple, at + 3)) {
                // By itself on a line it is a docstring, or a string that nobody uses.
                block = { close: triple, code: !first };
                if (first) hide(at + 3); else keep(at + 3);
                continue;
            }
            if (char === '\\') { keep(Math.min(at + 2, line.length)); continue; }
            // A quote that is not closed on its line is an apostrophe. In markup it is often one, and hides nothing.
            const end = (char === '"' || char === "'" || char === '`') && !MARKUP.has(kind) ? line.indexOf(char, at + 1) : -1;
            keep(end < 0 ? at + 1 : end + 1);
        }
        return code;
    });
}
