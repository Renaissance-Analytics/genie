import { transformSync } from 'esbuild';

/**
 * THE PM CUTOVER'S SOURCE GUARD (PM GC-5, Tynn #1101; spec #909 part 8 §6.3). Genie speaks only the cutover model: no
 * removed Tynn path (the pinned REST contract's own `removed` list), and none of the retired surface's words (VIP, WIP,
 * wish) in code or in what a person or an agent reads, except where an allowlist entry names the exact token, the files
 * it may appear in, and why (coordinator ruling 2026-12-16: exact tokens, never a glob).
 *
 * What is scanned is the code esbuild leaves of a file: every comment is dropped (a historical note about the old model
 * is not the old model), types are erased, and strings, JSX text, attributes and identifiers are kept as written.
 */

/** The retired words, matched as whole camel-case words: `TynnWipPanel`, `WIP_LOOK`, `data-tynn-wip-meter`, `Wishlist`. */
export const OLD_WORDS: readonly string[] = ['vip', 'wip', 'wish', 'wishes', 'wishlist'];

export interface RemovedPath { readonly family: string; readonly old: string; readonly use: string }
export interface PathRule { readonly id: string; readonly pattern: RegExp; readonly from: readonly string[] }

/**
 * The removed paths as patterns, derived from the contract: a resource the cutover renamed away (every removed path under
 * it maps to another resource: stories → slices, versions → releases, vip, wip) is refused as a path segment; a resource
 * that stays (tasks, issues) is refused only with the removed verb at its end. `release-decision` is refused anywhere.
 */
export function pathRules(removed: readonly RemovedPath[]): PathRule[] {
    const parse = (p: string) => {
        const path = p.replace(/^[A-Z]+\s+/, '').replace(/\?.*$/, '');
        const segs = path.split('/').filter(Boolean);
        const at = segs.findIndex((s, i) => i > 0 && (segs[i - 1] === 'project' || (segs[i - 2] === 'projects' && /^\{.+\}$/.test(segs[i - 1]!))));
        return at < 0 ? null : { resource: segs[at]!, tail: segs.slice(at + 1) };
    };
    const byResource = new Map<string, { gone: boolean; tails: Set<string>; from: string[] }>();
    for (const r of removed) {
        const old = parse(r.old);
        const use = parse(r.use);
        if (!old) continue;
        const entry = byResource.get(old.resource) ?? { gone: true, tails: new Set<string>(), from: [] };
        if (use && use.resource === old.resource) entry.gone = false;
        const last = old.tail[old.tail.length - 1];
        if (last && !/^\{.+\}$/.test(last)) entry.tails.add(last);
        entry.from.push(r.old);
        byResource.set(old.resource, entry);
    }
    const rules: PathRule[] = [];
    for (const [resource, e] of byResource) {
        if (e.gone) {
            rules.push({ id: `/${resource}`, pattern: new RegExp(`/${resource}(?![A-Za-z0-9_-])`), from: e.from });
        } else if (e.tails.size > 0) {
            const tails = [...e.tails].filter((t) => t !== 'release-decision').sort();
            if (tails.length > 0) rules.push({ id: `/${resource}/…/(${tails.join('|')})`, pattern: new RegExp(`/${resource}/[^'"\`\\s]*?/(${tails.join('|')})(?![A-Za-z0-9_-])`), from: e.from });
        }
    }
    if (removed.some((r) => r.old.includes('release-decision'))) rules.push({ id: 'release-decision', pattern: /\/release-decision(?![A-Za-z0-9_-])/, from: removed.filter((r) => r.old.includes('release-decision')).map((r) => r.old) });
    return rules;
}

/** A file's code with every comment gone (esbuild, JSX preserved, types erased, whitespace folded). */
export function codeOf(file: string, text: string): string {
    const loader = file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js';
    // minifyWhitespace: without it esbuild keeps a comment inside an array or object literal (icons.ts's notes); strings,
    // JSX text, attributes and names are kept as written.
    return transformSync(text, { loader, jsx: 'preserve', legalComments: 'none', minifyWhitespace: true, target: 'esnext', format: 'esm', sourcefile: file }).code;
}

export interface Allow {
    /** The files (paths from the repo root, forward slashes) the tokens may appear in. Never a glob. */
    readonly files: readonly string[];
    /** Why this is not the old model. One line. */
    readonly reason: string;
    /** Exact tokens, as written in the code. */
    readonly tokens: readonly string[];
}

export interface Hit { readonly file: string; readonly what: string; readonly near: string }

const IDENT = /[A-Za-z0-9_$]/;
/** Every occurrence of `token` in `code`, bounded by a non-identifier character (or the edge) on both sides. */
function spans(code: string, token: string): [number, number][] {
    const out: [number, number][] = [];
    for (let i = code.indexOf(token); i >= 0; i = code.indexOf(token, i + 1)) {
        const before = i === 0 ? '' : code[i - 1]!;
        const after = code[i + token.length] ?? '';
        const edgeOk = (c: string, inner: string) => c === '' || !IDENT.test(c) || !IDENT.test(inner);
        if (edgeOk(before, token[0]!) && edgeOk(after, token[token.length - 1]!)) out.push([i, i + token.length]);
    }
    return out;
}

/** The camel-case words of `code` with where they start: `TynnWipPanel` → Tynn, Wip, Panel. */
function camelWords(code: string): { word: string; at: number }[] {
    const out: { word: string; at: number }[] = [];
    for (const m of code.matchAll(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g)) out.push({ word: m[0], at: m.index! });
    return out;
}

/**
 * What in one file's code is the old model and not allowed there. The path rules are about Tynn's API, so they apply only
 * where Genie builds a request to Tynn (`checkPaths`; coordinator ruling 2026-12-16): another service's `/versions/`
 * (the marketplace's packages) is not Tynn's. The word rules apply everywhere.
 */
export function hitsIn(file: string, code: string, allow: readonly Allow[], paths: readonly PathRule[], checkPaths = true): Hit[] {
    const covered: [number, number][] = allow.filter((a) => a.files.includes(file)).flatMap((a) => a.tokens.flatMap((t) => spans(code, t)));
    const isCovered = (from: number, to: number) => covered.some(([a, b]) => a <= from && to <= b);
    const near = (at: number) => code.slice(Math.max(0, at - 30), at + 40).replace(/\s+/g, ' ');
    const hits: Hit[] = [];
    for (const { word, at } of camelWords(code)) {
        if (OLD_WORDS.includes(word.toLowerCase()) && !isCovered(at, at + word.length)) hits.push({ file, what: `word "${word}"`, near: near(at) });
    }
    for (const rule of checkPaths ? paths : []) {
        const g = new RegExp(rule.pattern.source, 'g');
        for (const m of code.matchAll(g)) {
            if (!isCovered(m.index!, m.index! + m[0].length)) hits.push({ file, what: `removed path ${rule.id}`, near: near(m.index!) });
        }
    }
    return hits;
}
