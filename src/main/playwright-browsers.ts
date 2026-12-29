import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MANAGED_BROWSERS, OPTIONAL_MANAGED_BROWSERS, PLAYWRIGHT_STABLE, isPlaywrightVersion, parseInstallLocations, planBrowserInstall, playwrightDirs, parseLockedPlaywright, readyVersions, resolveBrowserSet, worktreeLinkDecision, type BrowserManifest, type BrowserSetResolution, type LockKind } from '../core/playwright-managed.js';
import { platformArgv, type Platform } from '../core/toolchain.js';
import { nodePhpVersionsFs, type PhpVersionsFs } from './php-versions.js';
import type { CommandRunner } from './toolchain-prober.js';

/**
 * GENIE'S PLAYWRIGHT BROWSERS (Tynn #604): installed ONCE into `<toolchain>/playwright/browsers`, for every workspace and
 * worktree. One Playwright CLI per version lives in `<toolchain>/playwright/cli/<version>` (`npm install playwright@<version>`)
 * and installs that version's browsers into the shared folder; Playwright names each revision's folder itself, so a revision
 * two versions share is downloaded once. A manifest (`sets.json`) records which browsers each version has, and (Tynn #846)
 * the revision folders `playwright install --dry-run` says they live in: a version is installed only while all of its
 * folders are really there, so a deleted folder is downloaded again rather than read as "already installed".
 */

export const DEFAULT_BROWSERS: readonly string[] = MANAGED_BROWSERS;
export const OPTIONAL_BROWSERS: readonly string[] = OPTIONAL_MANAGED_BROWSERS;

export interface PlaywrightBrowsersFs extends PhpVersionsFs {
    /** Total bytes under a path (0 when absent). */
    size(path: string): number;
}

export interface PlaywrightBrowsersPorts {
    readonly platform: Platform;
    /** `<data>/genie2-toolchain`. */
    readonly toolchainDir: string;
    readonly fs: PlaywrightBrowsersFs;
    readonly run: CommandRunner;
    readonly progress?: (step: string | null) => void;
}

export interface PlaywrightBrowsersView {
    readonly browsersPath: string;
    readonly totalBytes: number;
    readonly sets: ReadonlyArray<{ readonly version: string; readonly browsers: readonly string[]; /** Its browsers are really in the folder (Tynn #846). */ readonly ready: boolean }>;
    /** The stable channel: what Genie installs when nothing else is asked for (Tynn #846). */
    readonly stable: string;
    /** The newest Playwright, when the registry answered. */
    readonly latest: string | null;
    readonly optional: readonly string[];
}

export type PlaywrightInstallOutcome =
    | { readonly kind: 'refused'; readonly reason: string }
    | { readonly kind: 'already-installed'; readonly version: string; readonly browsers: readonly string[] }
    | { readonly kind: 'installed'; readonly version: string; readonly browsers: readonly string[] }
    | { readonly kind: 'not-installed'; readonly reason: string };

type Manifest = Record<string, string[]>;
type ManifestPorts = { readonly toolchainDir: string; readonly fs: Pick<PhpVersionsFs, 'readText'> };

const record = (v: unknown): Manifest => (v && typeof v === 'object' && !Array.isArray(v) ? v as Manifest : {});

/** The whole `sets.json`: the browsers each version has, and their revision folders where they were recorded. */
export function readBrowserManifest(ports: ManifestPorts): { sets: Manifest; folders: Manifest } {
    const text = ports.fs.readText?.(playwrightDirs(ports.toolchainDir).manifest) ?? null;
    if (text === null) return { sets: {}, folders: {} };
    try {
        const parsed = JSON.parse(text) as { sets?: unknown; folders?: unknown };
        return { sets: record(parsed.sets), folders: record(parsed.folders) };
    } catch {
        return { sets: {}, folders: {} };
    }
}

export function readManifest(ports: ManifestPorts): Manifest {
    return readBrowserManifest(ports).sets;
}

function writeManifest(ports: Pick<PlaywrightBrowsersPorts, 'toolchainDir' | 'fs'>, sets: Manifest, folders: Manifest): void {
    const dirs = playwrightDirs(ports.toolchainDir);
    ports.fs.mkdirp(dirs.root);
    // `folders` only when some are known: a manifest with none reads exactly as before Tynn #846.
    ports.fs.writeText(dirs.manifest, JSON.stringify(Object.keys(folders).length > 0 ? { sets, folders } : { sets }, null, 2));
}

/** The versions whose browsers are really in Genie's folder now (Tynn #846). */
export function readyOnDisk(ports: { readonly toolchainDir: string; readonly fs: Pick<PhpVersionsFs, 'readText' | 'list'> }): string[] {
    const manifest: BrowserManifest = readBrowserManifest(ports);
    return readyVersions(manifest, ports.fs.list(playwrightDirs(ports.toolchainDir).browsers));
}

const VERSION = /^\d+\.\d+\.\d+$/;

export async function latestPlaywright(ports: PlaywrightBrowsersPorts): Promise<string | null> {
    try {
        const [binary, args] = platformArgv('npm', ['view', 'playwright', 'version'], ports.platform);
        // The Toolchain waits for this: npm alone asks a dead line for many minutes (Tynn #984).
        const r = await ports.run(binary, args, { timeoutMs: 10_000 });
        const v = r.stdout.trim().split(/\r?\n/).pop()?.trim() ?? '';
        return r.exitCode === 0 && VERSION.test(v) ? v : null;
    } catch {
        return null;
    }
}

export async function listPlaywrightBrowsers(ports: PlaywrightBrowsersPorts, newest: () => Promise<string | null> = () => latestPlaywright(ports)): Promise<PlaywrightBrowsersView> {
    const dirs = playwrightDirs(ports.toolchainDir);
    const manifest = readManifest(ports);
    const ready = readyOnDisk(ports);
    const sets = Object.keys(manifest).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((version) => ({ version, browsers: manifest[version]!, ready: ready.includes(version) }));
    return { browsersPath: dirs.browsers, totalBytes: ports.fs.size(dirs.browsers), sets, stable: PLAYWRIGHT_STABLE, latest: await newest(), optional: OPTIONAL_BROWSERS };
}

/** The versions Genie has browsers for: recorded AND really in the folder (Tynn #846). */
export function installedVersions(ports: { readonly toolchainDir: string; readonly fs: Pick<PhpVersionsFs, 'readText' | 'list'> }): string[] {
    return readyOnDisk(ports);
}

/** Whether Genie has the browsers a project's Playwright needs. */
export function browserSetFor(version: string, ports: { readonly toolchainDir: string; readonly fs: Pick<PhpVersionsFs, 'readText' | 'list'> }): BrowserSetResolution {
    return resolveBrowserSet(version, installedVersions(ports));
}

/**
 * Install a Playwright version's browsers. `version` null = the STABLE version (`PLAYWRIGHT_STABLE`, Tynn #846: never the
 * registry's newest, so the default does not move under projects). Consent is the click, or Genie's own installer for its
 * own toolchain. Only the browsers the version does not already have ON DISK are downloaded; none missing is
 * `already-installed`, with nothing downloaded. After an install, `--dry-run` names the revision folders, and they are recorded.
 * One that fails or is ended (Tynn #1369) leaves nothing: npm's half and each folder that was not there before are taken away here, and
 * a download goes to a folder of Genie's own, not the machine's, which goes with it (or, after a crash, with the next install).
 */
export async function installPlaywrightBrowsers(version: string | null, browsers: readonly string[], consent: boolean, ports: PlaywrightBrowsersPorts): Promise<PlaywrightInstallOutcome> {
    if (!consent) return { kind: 'refused', reason: 'Genie installs nothing without your go-ahead' };
    const wanted = browsers.length > 0 ? browsers : DEFAULT_BROWSERS;
    if (!wanted.every((b) => DEFAULT_BROWSERS.includes(b) || OPTIONAL_BROWSERS.includes(b))) return { kind: 'refused', reason: `Playwright's browsers Genie installs are ${[...DEFAULT_BROWSERS, ...OPTIONAL_BROWSERS].join(', ')}` };
    const target = version ?? PLAYWRIGHT_STABLE;
    // Before ANY command is built (npm runs through cmd.exe on Windows): only x.y.z (Tynn #846 review).
    if (!isPlaywrightVersion(target)) return { kind: 'refused', reason: `${JSON.stringify(target)} is not a Playwright version (x.y.z)` };
    const dirs = playwrightDirs(ports.toolchainDir);
    const { sets: manifest, folders } = readBrowserManifest(ports);
    // What the manifest records counts only while it is really on disk: a set whose folders are gone is downloaded again.
    const onDisk = readyOnDisk(ports).includes(target);
    const plan = planBrowserInstall(target, wanted, onDisk ? manifest : {});
    if (plan.download.length === 0) return { kind: 'already-installed', version: target, browsers: manifest[target] ?? [] };
    const cli = join(dirs.cli(target), 'node_modules', 'playwright', 'cli.js'), downloads = join(dirs.root, '.downloads');
    const away = (path: string) => { try { if (ports.fs.exists(path)) ports.fs.removeTree(path); } catch { /* why it failed is what matters */ } };
    if (!ports.fs.exists(cli)) {
        ports.progress?.(`Installing the Playwright ${target} command line`);
        ports.fs.mkdirp(dirs.cli(target));
        const [binary, args] = platformArgv('npm', ['install', '--prefix', dirs.cli(target), `playwright@${target}`, '--no-audit', '--no-fund', '--no-save'], ports.platform);
        let whole = false;
        try { whole = (await ports.run(binary, args)).exitCode === 0 && ports.fs.exists(cli); } finally { if (!whole) away(dirs.cli(target)); }
        if (!whole) return { kind: 'not-installed', reason: `npm could not install playwright@${target}` };
    }
    ports.fs.mkdirp(dirs.browsers);
    const before = new Set(ports.fs.list(dirs.browsers));
    away(downloads); ports.fs.mkdirp(downloads);
    ports.progress?.(`Downloading Playwright ${target}'s ${plan.download.join(', ')}`);
    let exit: number | null = null;
    try {
        exit = (await ports.run('node', [cli, 'install', ...plan.download], { env: { PLAYWRIGHT_BROWSERS_PATH: dirs.browsers, TMPDIR: downloads, TEMP: downloads, TMP: downloads } })).exitCode;
    } finally {
        away(downloads);
        if (exit !== 0) for (const name of ports.fs.list(dirs.browsers)) if (!before.has(name)) away(join(dirs.browsers, name));
    }
    if (exit !== 0) return { kind: 'not-installed', reason: `playwright install ${plan.download.join(' ')} failed (exit ${exit})` };
    const browsersNow = [...new Set([...(onDisk ? manifest[target] ?? [] : []), ...plan.download])];
    const next: Manifest = { ...manifest, [target]: browsersNow };
    // Where Playwright put them: its own answer, so "installed" can be checked against the folder later (Tynn #846).
    const located = await ports.run('node', [cli, 'install', '--dry-run', ...browsersNow], { env: { PLAYWRIGHT_BROWSERS_PATH: dirs.browsers } }).catch(() => null);
    const names = located !== null && located.exitCode === 0 ? parseInstallLocations(located.stdout) : [];
    const nextFolders: Manifest = { ...folders };
    if (names.length > 0) nextFolders[target] = names;
    else delete nextFolders[target];
    writeManifest(ports, next, nextFolders);
    ports.progress?.(null);
    return { kind: 'installed', version: target, browsers: next[target]! };
}

/** The Playwright a project's lockfile pins, or `null`: looks for npm's, then pnpm's, then yarn's. */
export function projectPlaywrightVersion(dir: string, fs: Pick<PhpVersionsFs, 'readText'>): string | null {
    const files: ReadonlyArray<readonly [string, LockKind]> = [['package-lock.json', 'package-lock'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']];
    for (const [name, kind] of files) {
        const text = fs.readText?.(join(dir, name)) ?? null;
        if (text !== null) return parseLockedPlaywright(text, kind);
    }
    return null;
}

const LOCKFILES: readonly string[] = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'];

/** The project's lockfile text (the first one found), for comparing a worktree with its main checkout. */
function lockText(dir: string, fs: Pick<PhpVersionsFs, 'readText'>): string | null {
    for (const name of LOCKFILES) {
        const text = fs.readText?.(join(dir, name)) ?? null;
        if (text !== null) return `${name}\n${text}`;
    }
    return null;
}

export interface WorktreeLinkPorts {
    readonly platform: Platform;
    readonly fs: Pick<PhpVersionsFs, 'exists' | 'readText'>;
    /** A directory link: a junction on Windows (no privilege needed), a symlink elsewhere. */
    readonly link: (target: string, path: string, kind: 'junction' | 'dir') => void;
}

/** Link a worktree's node_modules to the main checkout's, so `@playwright/test` is there with no install. Never when the lockfiles differ. */
export function linkWorktreeModules(mainDir: string, worktreeDir: string, ports: WorktreeLinkPorts): { readonly linked: boolean; readonly reason?: string } {
    const decision = worktreeLinkDecision({
        mainLock: lockText(mainDir, ports.fs),
        worktreeLock: lockText(worktreeDir, ports.fs),
        mainHasNodeModules: ports.fs.exists(join(mainDir, 'node_modules')),
        worktreeHasNodeModules: ports.fs.exists(join(worktreeDir, 'node_modules')),
    });
    if (!decision.link) return { linked: false, ...(decision.reason ? { reason: decision.reason } : {}) };
    ports.link(join(mainDir, 'node_modules'), join(worktreeDir, 'node_modules'), ports.platform === 'win32' ? 'junction' : 'dir');
    return { linked: true };
}

function treeSize(path: string): number {
    let total = 0;
    try {
        for (const entry of readdirSync(path, { withFileTypes: true })) {
            const child = join(path, entry.name);
            total += entry.isDirectory() ? treeSize(child) : entry.isSymbolicLink() ? 0 : statSync(child).size;
        }
    } catch {
        // absent or unreadable: nothing counted
    }
    return total;
}

export function nodePlaywrightFs(): PlaywrightBrowsersFs {
    return { ...nodePhpVersionsFs(), size: treeSize };
}
