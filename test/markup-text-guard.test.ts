import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * NO TAG-STRIPPING REGEX COMES BACK (CodeQL js/incomplete-multi-character-sanitization, alerts #114-#117 and #187-#189).
 *
 * A regex whose whole pattern is "a tag" (`<`, anything but `>`, `>`), used to strip markup down to its text, is what
 * CodeQL flags: one pass over `<<b>script>` leaves `<script>` behind. In the tests it only ever READ text, never
 * sanitised anything, but each copy re-raised a high alert on main. The complete answer already exists:
 * test/helpers/markup-text.ts (markupRoot / nodeText / markupText, a real HTML parser). This guard is what keeps the
 * regex from being typed again: it scans src/, test/ and scripts/ for a whole-tag regex in any spelling — a literal or a
 * `new RegExp` string; `[^>]` / `[^<>]` / `.` / `[\s\S]`; `*`, `+`, lazy or not; with or without the closing slash — and
 * names every file:line.
 *
 * A tag matched as PART of a bigger pattern (`toMatch(/data-x[^>]*>(<[^>]*>)*Text/)`) is not a stripper and is not
 * flagged: only a pattern that is a tag and nothing else is.
 */

const ROOT = join(__dirname, '..');
const DIRS = ['src', 'test', 'scripts'];
const EXT = /\.(?:[cm]?[jt]sx?)$/;
/** The helper explains the regex it replaces, in its comments; those lines (and only those) may spell it. */
const HELPER = 'test/helpers/markup-text.ts';
/**
 * The one production text-stripper: the clipboard's `text/plain` for a copied chat reply (genie#1263). It runs in Node
 * and in the renderer alike, so it has no DOM to parse with; it strips to a fixpoint (`<<b>script>` cannot survive),
 * which CodeQL accepts, and its output is never used as HTML. Listed by its exact line, so any other copy — even in the
 * same file — still fails.
 */
const ALLOWED: ReadonlyArray<readonly [file: string, line: string]> = [
    ['src/core/chat-copy.ts', `for (let prev = ''; prev !== out;) { prev = out; out = out.replace(/${'<'}[^<>]*>/g, ''); }`],
];

/**
 * The regex SOURCE of a whole-tag pattern, as it is written in a file. `bs` is what one backslash of the pattern looks
 * like in the file: itself in a regex literal, doubled in a string.
 */
function tagSource(bs: string): string {
    const esc = `(?:${bs}.)`;
    return [
        '<',
        `(?:(?:${bs})?/[?*]?)?`, // the optional closing slash: \/?  /?  \/*
        '(?:',
        `\\[\\^(?:${esc}|[^\\]\\\\])*>(?:${esc}|[^\\]\\\\])*\\]`, // [^>]  [^<>]  [^>\n]
        '|\\.', // .
        `|\\[(?:${bs}s${bs}S|${bs}S${bs}s|${bs}w${bs}W|${bs}W${bs}w|${bs}d${bs}D|${bs}D${bs}d|\\^)\\]`, // [\s\S]  [^]
        ')',
        '(?:[*+]|\\{\\d+,\\d*\\})\\??',
        '>',
    ].join('');
}
const ONE = '\\\\'; // a backslash
const TWO = '\\\\\\\\'; // a backslash, escaped in a string
/** A regex literal that is a tag and nothing else: `/` (not division, not an escaped slash), the tag, `/`, its flags. */
const LITERAL = new RegExp(`(?<![\\\\\\w)\\]$])/${tagSource(ONE)}/[dgimsuyv]*(?![\\w$])`);
/** The same as a quoted string (for `new RegExp(...)`). */
const STRING = new RegExp(`(['"\`])${tagSource(TWO)}\\1`);

export function tagStripperLines(text: string, file: string): number[] {
    const hits: number[] = [];
    text.split(/\r?\n/).forEach((line, i) => {
        const trimmed = line.trim();
        if (file === HELPER && /^(?:\*|\/\*|\/\/)/.test(trimmed)) return;
        if (ALLOWED.some(([f, l]) => f === file && l === trimmed)) return;
        if (LITERAL.test(line) || STRING.test(line)) hits.push(i + 1);
    });
    return hits;
}

function files(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) out.push(...files(path));
        else if (EXT.test(name)) out.push(path);
    }
    return out;
}

// The samples are assembled, so this file never spells the thing it looks for.
const T = (body: string) => `<${body}>`;

describe('markup-text guard (CodeQL #187-#189)', () => {
    it('recognises a whole-tag regex in every spelling (the gauge, before it is trusted to read zero)', () => {
        const strippers = [
            `html.replace(/${T('[^>]*')}/g, '')`,
            `html.replace(/${T('[^>]+')}/g, ' ')`,
            `html.replace(/${T('[^<>]*')}/g, '')`,
            `html.replaceAll(/${T('\\/?[^>]*')}/gi, '')`,
            `html.replace(/${T('.*?')}/g, '')`,
            `html.replace(/${T('[\\s\\S]*?')}/g, '')`,
            `const TAG = /${T('[^>]*')}/g;`,
            `html.replace(new RegExp('${T('[^>]*')}', 'g'), '')`,
            `html.replace(new RegExp("${T('\\\\/?[^>]+')}", "g"), '')`,
            `for (let p = ''; p !== t;) { p = t; t = t.replace(/${T('[^>]*')}/g, ''); }`,
        ];
        for (const s of strippers) expect(tagStripperLines(s, 'test/x.test.ts'), s).toEqual([1]);
        expect(tagStripperLines(['ok', strippers[0], 'ok', strippers[1]].join('\n'), 'test/x.test.ts')).toEqual([2, 4]);
    });

    it('does not flag a tag inside a bigger pattern, a specific tag, or the helper\'s own comments', () => {
        const fine = [
            `expect(html).toMatch(/data-x="1"[^>]*>(${T('[^>]*')})*Text</);`,
            `expect(html).toMatch(/data-x[^>]*>[^<]*(${T('[^>]*')}[^<]*)*Text/);`,
            `s.replace(/<br\\s*\\/?>/gi, '\\n')`,
            `s.replace(/<\\/?(?:p|div)[^>]*>/gi, '')`,
            `s.replace(/<button[^>]*>/g, '')`,
            `const m = html.match(new RegExp(\`<button[^>]*data-x="\${id}"[^>]*>\`));`,
        ];
        for (const s of fine) expect(tagStripperLines(s, 'test/x.test.ts'), s).toEqual([]);
        const helperComment = ` * A tag-stripping regex such as \`html.replace(/${T('[^>]*')}/g, '')\` is what CodeQL flags`;
        expect(tagStripperLines(helperComment, HELPER)).toEqual([]);
        expect(tagStripperLines(helperComment, 'test/other.ts')).toEqual([1]);
        expect(tagStripperLines(`const x = s.replace(/${T('[^>]*')}/g, '');`, HELPER)).toEqual([1]);
    });

    it('the one allowed production stripper is allowed by its exact line only', () => {
        const [file, line] = ALLOWED[0]!;
        expect(tagStripperLines(`    ${line}`, file)).toEqual([]);
        expect(tagStripperLines(`    ${line} // changed`, file)).toEqual([1]);
        expect(tagStripperLines(`    ${line}`, 'src/core/other.ts')).toEqual([1]);
        expect(readFileSync(join(ROOT, file), 'utf8')).toContain(line);
    });

    it('src/, test/ and scripts/ hold no tag-stripping regex: text is read with test/helpers/markup-text.ts', () => {
        const all = DIRS.flatMap((d) => files(join(ROOT, d)));
        expect(all.length).toBeGreaterThan(500);
        const found: string[] = [];
        for (const path of all) {
            const file = relative(ROOT, path).split(sep).join('/');
            for (const n of tagStripperLines(readFileSync(path, 'utf8'), file)) found.push(`${file}:${n}`);
        }
        expect(found, `read text with markupRoot/nodeText/markupText (test/helpers/markup-text.ts), never a tag regex:\n${found.join('\n')}`).toEqual([]);
    });
});
