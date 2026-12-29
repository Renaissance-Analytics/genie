import { newestOfLines } from './language-releases.js';
import { newestFirst, patchLine } from './patch-line.js';
import { catalogVersions, currentPhpCatalog } from './php-releases.js';
import { compareVersionsDesc } from './php-versions.js';
import { langManagedOn, type DefaultsPlatform } from './toolchain-defaults.js';

/**
 * UPDATING A LANGUAGE (genie#1306) — the pure half.
 *
 * Genie 1's rule (v0.7.0-beta.342, `main/dev-server/toolchain-adapters.ts` engineToolFor/buildEngineCommand and
 * `toolchain-perform.ts` performEngine): a LANGUAGE is installed — and so updated — through Genie's own per-version
 * installer, into its own directory, never through a package manager. Genie 2's beta.49 sent every language row to
 * `winget upgrade --id PHP.PHP.8.4` (NodeJS.LTS, Python.Python.3.13, GoLang.Go) whatever had installed it; on the owner's
 * machine every one of them was a Genie-managed install, winget answered 0x8A150014 ("no installed package found"), and
 * nothing updated.
 *
 * So for php, node, python and go — where Genie manages that language on this OS — an update is: install the target
 * version with Genie's installer (checksum-verified), point `current/<lang>` at it, and measure what `<lang>` answers.
 *
 * WHICH VERSION: the PATCH in the installed line first (a security notice's fix is a patch: 8.4.24 → 8.4.27), and
 * another line only as a separate, secondary choice (8.5.12). Only versions Genie can install are offered.
 */

export const LANGUAGE_TOOLS = ['php', 'node', 'python', 'go'] as const;
export type LanguageTool = (typeof LANGUAGE_TOOLS)[number];

export function isLanguageTool(tool: string): tool is LanguageTool {
    return (LANGUAGE_TOOLS as readonly string[]).includes(tool);
}

export const LANGUAGE_LABEL: Record<LanguageTool, string> = { php: 'PHP', node: 'Node', python: 'Python', go: 'Go' };

/**
 * The versions Genie installs, per language: PHP's from php.net's live release data (Tynn #1066, core/php-releases.ts —
 * the baked list offline), the others from each vendor's list (Tynn #984, core/language-releases.ts). `another`: as another line than
 * the installed one, which is never one that ended or that has no current build here.
 */
export function installableVersions(tool: LanguageTool, another = false): readonly string[] {
    if (tool === 'php') return catalogVersions(currentPhpCatalog());
    return newestOfLines(tool).filter((o) => !another || (o.ended === undefined && o.ahead === undefined)).map((o) => o.version);
}

/** Whether an update of `tool` here is Genie's own install (never a package manager). */
export function genieUpdates(tool: string, platform: DefaultsPlatform): tool is LanguageTool {
    return isLanguageTool(tool) && langManagedOn(tool, platform);
}

/**
 * A version's LINE — what a patch stays inside. Node's releases are semver (its LTS line is the major: 24.x); PHP,
 * Python and Go ship new features in the minor (8.4 → 8.5, 3.13 → 3.14, 1.25 → 1.26), so their line is major.minor.
 */
export function languageLine(tool: LanguageTool, version: string): string {
    const parts = version.split('.');
    return tool === 'node' ? parts[0]! : parts.slice(0, 2).join('.');
}

/**
 * THE TOOLS WHOSE LINES ARE SEPARATE PRODUCTS (Tynn #1130). PHP 8.4 gets 8.4.x and nothing else: 8.6 is another release,
 * not in 8.4's chain, and moving `php` (and every site and worker on it) to it silently breaks them (the owner,
 * 2026-12-18). Node's LTS major and Python's minor are the same. For these an UPDATE is the newest patch in the installed
 * line; a newer line is only ever offered beside it, as an Install of its own, side by side.
 *
 * Go is not one: the Go 1 compatibility promise makes a newer minor a drop-in update, and only the two newest are
 * supported, so its update may be another line (genie#1306's 1.25 → 1.27).
 */
export const LINE_BOUND_TOOLS = ['php', 'node', 'python'] as const;
export type LineBoundTool = (typeof LINE_BOUND_TOOLS)[number];

export function isLineBound(tool: string): tool is LineBoundTool {
    return (LINE_BOUND_TOOLS as readonly string[]).includes(tool);
}

/** Whether `version` is on `installed`'s line, for a line-bound tool; always true for any other tool. */
export function onInstalledLine(tool: string, installed: string, version: string): boolean {
    return !isLineBound(tool) || languageLine(tool, version) === languageLine(tool, installed);
}

/** Every language Genie keeps versions of. */
export type VersionedLanguage = LanguageTool | 'rust' | 'ruby' | 'java' | 'dotnet';

/** A version's line, for any language: Java's is its major, like Node's; Go and Rust have one (a newer minor is a drop-in); the rest major.minor. */
function lineIn(lang: VersionedLanguage, version: string): string {
    const parts = version.split(/[.+]/);
    return lang === 'node' || lang === 'java' || lang === 'go' || lang === 'rust' ? parts[0]! : parts.slice(0, 2).join('.');
}

/** Above 0: `a` is newer. Java's build (`+8`) counts only when both name one: `java -version` answers 25.0.5, Adoptium's list 25.0.5+8. */
function compareInUse(a: string, b: string): number {
    const [av, ab] = a.split('+', 2);
    const [bv, bb] = b.split('+', 2);
    const byVersion = compareVersionsDesc(bv!, av!);
    return byVersion !== 0 || ab === undefined || bb === undefined ? byVersion : compareVersionsDesc(bb, ab);
}

/**
 * WHAT GENIE OFFERS BESIDE THE VERSION IN USE (Tynn #1239), for every language, here and nowhere else. A machine whose own .NET
 * was 10.0.405 was offered "Install Genie's 10.0.402" as its card's one button.
 *
 * `newerOnLine`: the card's button: the newest offered version on the line in use, only when it is newer than it.
 * `notBelow`: what the details may list: anything but an older version of that line. Another line is a choice of its own there.
 */
export function newerOnLine(lang: VersionedLanguage, inUse: string, offered: ReadonlyArray<{ readonly version: string; readonly installed: boolean }>): string | null {
    const newer = offered.filter((o) => !o.installed && lineIn(lang, o.version) === lineIn(lang, inUse) && compareInUse(o.version, inUse) > 0).map((o) => o.version);
    return newer.sort((a, b) => compareInUse(b, a))[0] ?? null;
}

export function notBelow(lang: VersionedLanguage, inUse: string | null, version: string): boolean {
    return inUse === null || lineIn(lang, version) !== lineIn(lang, inUse) || compareInUse(version, inUse) >= 0;
}

export interface UpdateChoices {
    /** The newest installable version in the installed line, newer than it — the primary action. */
    readonly patch: string | null;
    /** The newest installable version on ANOTHER (newer) line — a separate, secondary choice. */
    readonly upgrade: string | null;
}

const newer = (a: string, b: string) => compareVersionsDesc(a, b) < 0;

export function updateChoices(tool: LanguageTool, installed: string, available: readonly string[] = installableVersions(tool), others: readonly string[] = available): UpdateChoices {
    const line = languageLine(tool, installed);
    const candidates = (from: readonly string[]) => from.filter((v) => newer(v, installed)).sort(compareVersionsDesc);
    return {
        patch: candidates(available).find((v) => languageLine(tool, v) === line) ?? null,
        upgrade: candidates(others).find((v) => languageLine(tool, v) !== line) ?? null,
    };
}

/**
 * A SIDE-BY-SIDE LANGUAGE's patch for ONE installed version (Tynn #713): the newest version offered, not yet installed, on
 * the SAME line (core/patch-line.ts) and newer than it — 8.4.24 → 8.4.27, never 8.5.12 (that is another line, an Install of its
 * own).
 */
export function patchWithinLine(lang: VersionedLanguage, installed: string, offered: ReadonlyArray<{ readonly version: string; readonly installed: boolean }>): string | null {
    return offered.filter((o) => !o.installed && patchLine(lang, o.version) === patchLine(lang, installed) && newestFirst(o.version, installed) < 0).map((o) => o.version).sort(newestFirst)[0] ?? null;
}
