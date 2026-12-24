import { compareVersions } from './toolchain.js';

/**
 * WHERE "LATEST" COMES FROM — pure parsers over what each source actually returns.
 *
 * The honest `unknown` tone is earned here: a source that cannot be read yields `null`, never a
 * guessed version. Every source answers for a CURRENT tool too (Tynn #1241): a list of only what is behind cannot tell
 * "up to date" from "could not ask". A vendor's own list where Genie or the vendor's updater does the updating (nodejs.org's
 * `index.json`, LTS by default; php.net; go.dev; python.org; the npm registry; getcomposer.org; Rust's stable channel); the package
 * manager's own row (winget, brew, apt, dnf) where that is what an update runs.
 */

export interface Latest {
    readonly version: string;
    readonly source: string;
    /** What the source says is installed, when it says: `version` is compared with this. */
    readonly installed?: string;
    /** The product both numbers count, when it is not the tool's own: Docker Desktop. */
    readonly product?: string;
}

interface NodeIndexEntry {
    version?: unknown;
    lts?: unknown;
}

export function latestFromNodeIndex(index: unknown, options: { major?: number } = {}): Latest | null {
    if (!Array.isArray(index)) return null;
    const candidates = (index as NodeIndexEntry[])
        .filter((e) => typeof e.version === 'string' && typeof e.lts === 'string' && e.lts.length > 0)
        .map((e) => (e.version as string).replace(/^v/, ''))
        .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
        .filter((v) => options.major === undefined || Number(v.split('.')[0]) === options.major)
        .sort((a, b) => compareVersions(b, a));
    return candidates.length > 0 ? { version: candidates[0]!, source: 'nodejs.org index (LTS)' } : null;
}

export function phpLatestFromReleases(releases: unknown, options: { major?: number; minor?: number } = {}): Latest | null {
    if (typeof releases !== 'object' || releases === null) return null;
    const versions = Object.values(releases as Record<string, { version?: unknown }>)
        .map((r) => (typeof r?.version === 'string' ? r.version : null))
        .filter((v): v is string => v !== null && /^\d+\.\d+\.\d+$/.test(v))
        .filter((v) => {
            const [maj, min] = v.split('.').map(Number);
            if (options.major !== undefined && maj !== options.major) return false;
            if (options.minor !== undefined && min !== options.minor) return false;
            return true;
        })
        .sort((a, b) => compareVersions(b, a));
    return versions.length > 0 ? { version: versions[0]!, source: 'php.net releases' } : null;
}

/**
 * php.net's releases of ONE line (`?json&version=8.4&max=10`, keyed by version) → that line's newest (Tynn #1130): what an
 * installed 8.4 is compared with. `null` when the answer holds none of that line.
 */
export function phpLatestFromLine(releases: unknown, line: string): Latest | null {
    if (typeof releases !== 'object' || releases === null || Array.isArray(releases)) return null;
    const versions = Object.keys(releases)
        .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && v.split('.').slice(0, 2).join('.') === line)
        .sort((a, b) => compareVersions(b, a));
    return versions.length > 0 ? { version: versions[0]!, source: 'php.net releases' } : null;
}

/** What a package manager says of ONE package: the newest it has, and which one is installed. */
export interface PackageRow {
    readonly latest: string;
    readonly installed: string;
}

const NUMBERS = /^\d+(\.\d+)*$/;
const newestFirst = (a: string, b: string): number => compareVersions(b, a);

/**
 * `winget list --id <id>` (Tynn #1241): the package's row holds what is installed, and what is available only when that is newer.
 * So a row with one number is CURRENT and no row is "not winget's". `winget upgrade --id` was asked before: it lists a package only
 * while it is behind, which made a current Git read as "not known". The columns are as wide as their widest cell, so with one
 * row one space parts them: the row is read by its words, from the id on. `<` before a number is winget's "at most this one".
 */
export function wingetRow(output: string, packageId: string): PackageRow | null {
    for (const line of output.split(/[\r\n]+/)) {
        const words = line.trim().split(/\s+/);
        const at = words.indexOf(packageId);
        if (at < 0) continue;
        const [installed, available] = words.slice(at + 1).filter((w) => w !== '<' && w !== '>');
        if (!installed || !NUMBERS.test(installed)) return null;
        return { installed, latest: available && NUMBERS.test(available) ? available : installed };
    }
    return null;
}

/** `brew info --json=v2 <name>`: a formula's stable version, or a cask's (`4.51.0,205023`: version, build). */
export function brewRow(json: string): PackageRow | null {
    try {
        const parsed = JSON.parse(json) as { formulae?: Array<{ versions?: { stable?: string }; installed?: Array<{ version?: string }> }>; casks?: Array<{ version?: string; installed?: string | null }> };
        const formula = parsed.formulae?.[0];
        const cask = parsed.casks?.[0];
        const latest = formula ? formula.versions?.stable : cask?.version?.split(',')[0];
        const installed = formula ? formula.installed?.at(-1)?.version?.replace(/_\d+$/, '') : cask?.installed?.split(',')[0];
        return latest && installed ? { latest, installed } : null;
    } catch {
        return null;
    }
}

/** A distribution's version without its epoch and its own revision: `1:2.43.0-1ubuntu7.3` is 2.43.0. */
const upstream = (version: string): string | null => /^(?:\d+:)?(\d+(?:\.\d+)*)/.exec(version.trim())?.[1] ?? null;

/** `apt-cache policy <package>`, asked for in the C locale. */
export function aptRow(output: string): PackageRow | null {
    const installed = upstream(/^\s*Installed:\s*(\S+)/m.exec(output)?.[1] ?? '');
    const latest = upstream(/^\s*Candidate:\s*(\S+)/m.exec(output)?.[1] ?? '');
    return installed && latest ? { latest, installed } : null;
}

/** `rpm -q` for what is installed, `dnf repoquery` for what there is (one line per architecture or repository). */
export function dnfRow(installedOutput: string, available: string): PackageRow | null {
    const installed = upstream(installedOutput);
    const latest = available.split(/\s+/).map(upstream).filter((v): v is string => v !== null).sort(newestFirst)[0];
    return installed && latest ? { latest, installed } : null;
}

/** One field of each entry of a list nobody promised the shape of. */
const field = (list: unknown, name: string): string[] => (Array.isArray(list) ? list : []).flatMap((entry: unknown) => {
    const value = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>)[name] : undefined;
    return typeof value === 'string' ? [value] : [];
});
const newest = (versions: readonly string[], source: string): Latest | null => {
    const version = versions.filter((v) => NUMBERS.test(v)).sort(newestFirst)[0];
    return version === undefined ? null : { version, source };
};

/** getcomposer.org: `stable` lists one release per PHP it still serves. */
export const COMPOSER_VERSIONS = 'https://getcomposer.org/versions';
export function composerLatest(versions: unknown): Latest | null {
    return newest(field((versions as { stable?: unknown } | null)?.stable, 'version'), 'getcomposer.org');
}

/** Rust's stable channel, the list rustup itself updates from. Cargo's version is Rust's: one release, one number. */
export const RUST_STABLE_CHANNEL = 'https://static.rust-lang.org/dist/channel-rust-stable.toml';
export function rustLatest(channel: string): Latest | null {
    const version = /^\[pkg\.rustc\]\s*version = "(\d+\.\d+\.\d+)[ "]/m.exec(channel)?.[1];
    return version ? { version, source: 'rust-lang.org' } : null;
}

/** go.dev's list of what it serves now: stable releases only. */
export const GO_CURRENT = 'https://go.dev/dl/?mode=json';
export function goLatest(releases: unknown): Latest | null {
    return newest(field(releases, 'version').map((v) => v.replace(/^go/, '')), 'go.dev');
}

/** python.org's releases (`name`: "Python 3.13.15"), read for one line, or all of them. */
export const PYTHON_RELEASES = 'https://www.python.org/api/v2/downloads/release/?version=3&is_published=true&pre_release=false';
export function pythonLatest(releases: unknown, line: string | null): Latest | null {
    const versions = field(releases, 'name').map((n) => n.replace(/^Python /, ''));
    return newest(versions.filter((v) => line === null || v.startsWith(`${line}.`)), 'python.org');
}

/** The registry URL of a package's latest version, or null when the name is not one the registry could hold. */
export function npmLatestUrl(pkg: string): string | null {
    // npm's rule for a new package name (validate-npm-package-name): lower case, URL-safe, an optional `@scope/`, <= 214.
    const name = /^(?:@([a-z0-9-~][a-z0-9-._~]*)\/)?([a-z0-9-~][a-z0-9-._~]*)$/.exec(pkg);
    if (name === null || pkg.length > 214) return null;
    const [, scope, bare] = name;
    const path = scope === undefined ? encodeURIComponent(bare!) : `@${encodeURIComponent(scope)}%2F${encodeURIComponent(bare!)}`;
    return `https://registry.npmjs.org/${path}/latest`;
}

export function npmLatest(body: unknown): Latest | null {
    const version = (body as { version?: unknown } | null)?.version;
    return typeof version === 'string' && /^\d+\.\d+\.\d+/.test(version) ? { version, source: 'npm registry' } : null;
}

const WINDOW_MS = 6 * 3_600_000;

/** Whether what was read at `lastCheckedAt` is old enough to read again: six hours. A time in the future counts as old, so a bad clock cannot freeze it. */
export function shouldCheckUpdates(lastCheckedAt: number | null, now: number, force = false): boolean {
    if (force || lastCheckedAt === null) return true;
    if (lastCheckedAt > now) return true;
    return now - lastCheckedAt >= WINDOW_MS;
}
