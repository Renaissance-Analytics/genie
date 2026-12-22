import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';

/**
 * ONLY HOST, CLIENT AND LAUNCHER (Tynn #893; the owner, 2026-11-18: with the client/host split every host is
 * effectively a drone and every client a pilot, so the Pilot/Drone roles go away).
 *
 * A guard over src/: neither word, nor its plural, in code, strings, JSX text or identifiers, matched as a whole
 * camel-case word (`DroneSkew`, `onPilot`, `'drone'`, `Make pilot`), types included. Comments do not count: what is
 * scanned is the file's SYNTAX TREE (vite's parseAst, oxc), and a comment is not in it. (esbuild, which the PM cutover
 * guard uses, erases types, and a `'pilot' | 'host'` union or a `DroneSkew` interface passed it: the red run showed it.)
 *
 * THE ONE EXCEPTION (coordinator ruling 2026-12-16): Tynn's API still says a workstation's role with these two words, and
 * who a host admits still branches on it, unchanged. The two values are data constants in ONE file, each a whole string
 * literal; the allowlist names that file and those exact literals, and fails if they stop occurring there.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORDS = ['pilot', 'pilots', 'drone', 'drones'];

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return sourceFiles(p);
        return /\.(ts|tsx|mts|mjs)$/.test(name) && !name.endsWith('.d.ts') ? [relative(ROOT, p).split('\\').join('/')] : [];
    });
}

/** Every name, string, template part and JSX text in a file's syntax tree, types included; never a comment. */
function codeOf(file: string, text: string): string {
    const lang = file.endsWith('.tsx') ? 'tsx' : /\.m?ts$/.test(file) ? 'ts' : 'js';
    const out: string[] = [];
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) { for (const n of node) walk(n); return; }
        if (node === null || typeof node !== 'object') return;
        const n = node as Record<string, unknown>;
        if (typeof n.type === 'string') {
            if ((n.type === 'Identifier' || n.type === 'JSXIdentifier' || n.type === 'PrivateIdentifier') && typeof n.name === 'string') out.push(n.name);
            else if (n.type === 'Literal' && typeof n.value === 'string') out.push(typeof n.raw === 'string' ? n.raw : `'${n.value}'`);
            else if (n.type === 'TemplateElement') out.push((n.value as { raw?: string } | undefined)?.raw ?? '');
            else if (n.type === 'JSXText' && typeof n.value === 'string') out.push(n.value);
        }
        for (const [key, value] of Object.entries(n)) if (key !== 'comments' && key !== 'hashbang') walk(value);
    };
    walk(parseAst(text, { lang }, file));
    expect(out.length, `${file} has code`).toBeGreaterThan(0);
    return out.join('\n');
}

/** Every banned whole camel-case word in `code`, with a little of what is around it. */
function hitsIn(file: string, code: string): string[] {
    const out: string[] = [];
    for (const m of code.matchAll(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g)) {
        if (WORDS.includes(m[0].toLowerCase())) out.push(`${file}: "${m[0]}" near ${code.slice(Math.max(0, m.index! - 30), m.index! + 40).replace(/\s+/g, ' ')}`);
    }
    return out;
}
interface Allow { readonly file: string; readonly literals: readonly string[]; readonly reason: string }
export const ALLOW: readonly Allow[] = [
    { file: 'src/core/tynn-role.ts', literals: ['pilot', 'drone'], reason: 'Tynn API value until the Tynn role is removed' },
];
/** The hits in `code` that are not an allowed whole string literal of this file. */
function hitsAllowing(file: string, code: string, allow: readonly Allow[]): string[] {
    const literals = allow.filter((a) => a.file === file).flatMap((a) => a.literals);
    const stripped = literals.reduce((c, w) => c.replace(new RegExp(`(["'\`])${w}\\1`, 'g'), '$1$1'), code);
    return hitsIn(file, stripped);
}
const parsedHits = (file: string, text: string, allow: readonly Allow[] = []) => hitsAllowing(file, codeOf(file, text), allow);
/**
 * COULD `text` HOLD A HIT? Parsing all of src/ took this test to its time limit (4.5 to 5.3 s of 5), and a hit's letters are
 * in the file as they are, or spelt with an escape (`\u0070`, `\u{70}`, `\x70`) or a JSX entity (`&#112;`). Any file with one of
 * those is parsed; no other can hold a hit.
 */
const mayHit = (text: string) => /pilot|drone|\\[ux]|&#?[a-z0-9]+;/i.test(text);
const hits = (file: string, text: string, allow: readonly Allow[] = []) => (mayHit(text) ? parsedHits(file, text, allow) : []);

describe('the guard catches the old roles wherever they are planted', () => {
    const PLANTED: ReadonlyArray<[string, string]> = [
        ['a role type', "export type R = 'pilot' | 'host';"],
        ['a button label in JSX', 'export const B = () => <button>Make drone</button>;'],
        ['an identifier', 'export interface DroneSkew { readonly at: string }'],
        ['a camel-case part', 'export const onPilotChange = () => 1;'],
        ['a template string', 'export const t = (m: string) => `${m} is now a Pilot`;'],
        ['a plural', "export const s = 'two drones';"],
        ['an attribute', 'export const A = () => <div data-role="drone" />;'],
        ['an identifier spelt with an escape', 'export const \\u0070ilot = 1;'],
        ['an identifier spelt with a braced escape', 'export const on\\u{44}rone = 1;'],
    ];
    for (const [what, code] of PLANTED) {
        it(`fails on ${what}`, () => expect(hits('src/renderer/planted.tsx', code).length, code).toBeGreaterThan(0));
    }

    it('answers as a full parse does, however the word is spelt', () => {
        const SPELT = [
            ...PLANTED.map(([, code]) => code),
            "export const s = '\\x70ilot';", "export const s = '\\u0070ilot';", 'export const s = `\\u{64}rone`;', "export const s = 'pi\\\nlot';",
            'export const E = () => <b>&#112;ilot</b>;', 'export const E = () => <b>&#x70;ilot &amp; co</b>;', 'export const E = () => <b title="&#100;rone" />;',
            "export const s = 'PILOT' + 'pi' + 'lot';", 'export const re = /drone/;', 'export const n = 1; // drone',
        ];
        for (const code of SPELT) expect(hits('src/renderer/planted.tsx', code), code).toEqual(parsedHits('src/renderer/planted.tsx', code));
    });

    it('passes comments, and words that only contain the letters', () => {
        expect(hits('src/core/x.ts', '/** A Pilot reaches its drone. */\n// the drone\nexport const autopilot = 1; export const dronesque_ = 2;')).toEqual([]);
        expect(hits('src/core/x.ts', "export const roles = ['host', 'client', 'launcher'];")).toEqual([]);
    });
});

describe('src/ says only host, client and launcher', () => {
    it('has no Pilot or Drone in any code or string', () => {
        const files = sourceFiles(join(ROOT, 'src'));
        expect(files.length).toBeGreaterThan(100);
        const found = files.flatMap((f) => hits(f, readFileSync(join(ROOT, f), 'utf8'), ALLOW));
        expect(found).toEqual([]);
    });

    it('allows the Tynn values only as whole string literals of their one file, and never goes stale', () => {
        for (const a of ALLOW) {
            const code = codeOf(a.file, readFileSync(join(ROOT, a.file), 'utf8'));
            expect(hitsIn(a.file, code).length, `${a.file} still holds the Tynn values`).toBeGreaterThan(0);
            for (const w of a.literals) expect(code, `${a.file} says '${w}' as a literal`).toMatch(new RegExp(`["'\`]${w}["'\`]`));
        }
        // The same literal anywhere else, or the word inside a longer string there, is still caught.
        expect(hits('src/core/other.ts', "export const r = 'pilot';", ALLOW).length).toBe(1);
        expect(hits('src/core/tynn-role.ts', "export const t = 'is a drone';", ALLOW).length).toBe(1);
        expect(hits('src/core/tynn-role.ts', "export const PRIMARY = 'pilot'; export const RESTRICTED = \"drone\";", ALLOW)).toEqual([]);
    });

    it('names no file after the old roles', () => {
        expect(sourceFiles(join(ROOT, 'src')).filter((f) => /pilot|drone/i.test(f))).toEqual([]);
    });
});
