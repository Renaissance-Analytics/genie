import type { DefaultLang } from './toolchain-defaults.js';

/**
 * A LINE OF A LANGUAGE HAS ONE PATCH (Tynn #1237; the owner, 2026-12-23: "Updating should remove the previous versions"). The
 * pure half: which installed versions are patches of one another. main/patch-replace.ts takes the older ones away.
 *
 * .NET's line is its SDK's feature band (10.0.4xx): a project's global.json accepts a newer patch of the band it names and no
 * other band, so 10.0.402 never stands in for 10.0.305.
 */
export function patchLine(lang: DefaultLang, version: string): string {
    const parts = version.split(/[.+]/);
    if (lang === 'node' || lang === 'java') return parts[0]!;
    const line = parts.slice(0, 2).join('.');
    return lang === 'dotnet' ? `${line}.${Math.floor((Number.parseInt(parts[2] ?? '0', 10) || 0) / 100)}xx` : line;
}

/** Newest first. Java's build (25.0.5+8) counts after the whole version: 25.0.5.1+2 is a respin of 25.0.5+8, and newer. */
export function newestFirst(a: string, b: string): number {
    const numbers = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
    const [va, ba = '0'] = a.split('+', 2);
    const [vb, bb = '0'] = b.split('+', 2);
    for (const [pa, pb] of [[numbers(va!), numbers(vb!)], [numbers(ba), numbers(bb)]] as const) {
        for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
            const d = (pb[i] ?? 0) - (pa[i] ?? 0);
            if (d !== 0) return d;
        }
    }
    return 0;
}

export interface PatchGroup {
    readonly line: string;
    readonly newest: string;
    /** The older patches of that line, newest first. */
    readonly older: readonly string[];
}

/** The lines of which more than one patch is installed. */
export function crowdedLines(lang: DefaultLang, versions: readonly string[]): PatchGroup[] {
    const lines = new Map<string, string[]>();
    for (const version of [...versions].sort(newestFirst)) {
        const line = patchLine(lang, version);
        lines.set(line, [...(lines.get(line) ?? []), version]);
    }
    return [...lines].filter(([, vs]) => vs.length > 1).map(([line, [newest, ...older]]) => ({ line, newest: newest!, older }));
}

/** Why an older patch is still here. `use`: the newer one the person can make the default instead, when it is not by itself. */
export interface KeptPatch { readonly why: string; readonly use?: string }

/** What one replacement came to, for one line of one language. */
export interface PatchOutcome {
    readonly lang: DefaultLang;
    readonly line: string;
    /** The patch in use now. */
    readonly version: string;
    readonly removed: readonly string[];
    /** Older patches still here, each with why. `quiet`: no update replaced it, so only its row says it. */
    readonly kept: ReadonlyArray<KeptPatch & { readonly version: string; readonly quiet?: true }>;
    /** The sites and processes now running on `version`. */
    readonly moved: readonly string[];
    /** The new patch did not serve and was taken away: which one, and why. `version` is then the older one. */
    readonly failed?: { readonly version: string; readonly reason: string };
}

/**
 * The languages whose older patches the person removes with one button (Tynn #1780). A program of another may run from a file of its own
 * (one built with .NET does), and then nobody sees that it needs the version: there each version has its own Remove, as before.
 */
export const REMOVED_TOGETHER: ReadonlySet<DefaultLang> = new Set<DefaultLang>(['php', 'node', 'python']);

/** An older patch of a line (Tynn #1780), for the language's own page. */
export interface OlderVersion {
    readonly version: string;
    readonly dir: string;
    /** `null`: not counted. */
    readonly bytes: number | null;
    /** What uses it, in words: then it is not offered for removal. `null`: nothing does. */
    readonly uses: string | null;
    /** Nothing is known to use it: Genie could not look everywhere, or it holds the person's packages. They may still say yes to that one. */
    readonly unsure?: true;
    /** Why it is here although nothing uses it. */
    readonly note?: string;
}
/** A new patch that did not serve and was taken away; `stays` is the one in use instead. */
export interface FailedPatch { readonly version: string; readonly reason: string; readonly stays: string }
/** What a language's page says of its patches. */
export interface PatchesView { readonly older: readonly OlderVersion[]; readonly failed: readonly FailedPatch[] }
/** What "Remove 2 older versions" came to. */
export interface OlderRemoval { readonly removed: readonly string[]; readonly kept: ReadonlyArray<{ readonly version: string; readonly why: string }> }

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);
const sentence = (text: string): string => text.replace(/[. ]+$/, '');

export const failedWords = (name: string, f: FailedPatch): string => `${name} ${f.version} was taken away again: ${sentence(f.reason)}. ${name} ${f.stays} stays in use.`;
export const removedWords = (name: string, removed: readonly string[]): string => `${name} ${list(removed)} ${removed.length === 1 ? 'was' : 'were'} removed.`;
export const olderWords = (n: number): string => `${n} older version${n === 1 ? '' : 's'}`;

/** What the person reads about it; empty when there is nothing to say. */
export function patchWords(name: string, outcomes: readonly PatchOutcome[]): string {
    return outcomes.flatMap((o) => [
        o.failed ? failedWords(name, { ...o.failed, stays: o.version }) : null,
        o.moved.length > 0 && !o.failed ? `${list(o.moved)} ${o.moved.length === 1 ? 'runs' : 'run'} on ${o.version}.` : null,
        o.removed.length > 0 ? removedWords(name, o.removed) : null,
        ...o.kept.filter((k) => !k.quiet).map((k) => `${name} ${k.version} is still here: ${sentence(k.why)}.`),
    ]).filter((w): w is string => w !== null).join(' ');
}
