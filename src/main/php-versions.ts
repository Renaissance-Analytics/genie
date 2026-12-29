import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { phpAdvisoryText, phpGetsNoFixes, phpVersionRisk } from '../core/php-advisories.js';
import type { ListState } from '../core/language-releases.js';
import { catalogLine, catalogVersions, currentPhpCatalog } from '../core/php-releases.js';
import {
    PHP_PIN,
    compareVersionsDesc,
    vcRuntimeAsked,
    vcRuntimeForBuild,
    vcRuntimeForVersion,
    vcRuntimeOutcomeText,
    type VcRuntimeNeeds,
    vcRuntimeAtLeast,
    managedCgiCommand,
    managedVersions,
    missingPinReason,
    moduleProblem,
    PHP_BUILD_LIBRARIES,
    missingLibrariesAdvice,
    parsePhpBanner,
    phpConfigureArgs,
    phpReleaseJsonUrl,
    phpSourceName,
    phpSourceShaFromJson,
    phpSourceUrl,
    phpCgiName,
    PHP_WINDOWS_RELEASES_JSON,
    phpBuildUrls,
    phpWindowsBuild,
    phpCacheDir,
    phpCaSettings,
    phpIniContents,
    pickPinned,
    commandWord,
    toolchainOpcacheFlags,
    type ManagedPhp,
    type PhpPlatform,
} from '../core/php-versions.js';
import { buildFromSource } from './source-build.js';
import { isAside, toolchainTrash, type TreeTrash } from './tree-trash.js';
import type { CommandRunner } from './toolchain-prober.js';
import type { VcRuntimeResult } from './vc-runtime.js';

/**
 * MANAGED PHP VERSIONS (§6.6, ship line T4) — list, install, remove, and the php-cgi a site runs — with every effect
 * INJECTED: the filesystem, the runner (`execFile`, never a shell), and the network. The tests drive these functions with
 * fakes and count what ran: a zip whose sha256 does not match what windows.php.net publishes is never written, never
 * unpacked; a version a site is pinned to is never deleted.
 *
 * Like Genie 1's `installEngineVersion` (toolchain-version-install.ts): **a pid is not proof it ran** — an install is
 * judged by the binary answering from the directory Genie put it in, with the version asked for, as an NTS build, with
 * the extensions its php.ini enables actually loaded — and **a failure leaves nothing behind**, because a half-unpacked
 * directory with a php-cgi.exe in it would be listed as an install and offered as a pin.
 */

export interface PhpVersionsFs {
    exists(path: string): boolean;
    /** Entry names in a directory; `[]` when it does not exist. */
    list(dir: string): string[];
    mkdirp(dir: string): void;
    writeText(path: string, content: string): void;
    writeBytes(path: string, bytes: Uint8Array): void;
    rename(from: string, to: string): void;
    /** Take a file or a directory tree away: out of its place when this returns, its files possibly later (main/tree-trash.ts). Throws when something holds it. */
    removeTree(path: string): void;
    /** A file's text, `null` when it cannot be read — the ini being rewritten (genie#1334). Absent = nothing to carry. */
    readText?(path: string): string | null;
}

/**
 * THE CA BUNDLE A MANAGED php.ini NAMES (genie#1334; main/toolchain-ops.ts `ensurePhpCaBundle`): on Windows the machine's
 * roots exported to Genie's toolchain directory, on Linux the system bundle.
 */
export interface PhpCaPort {
    /** The bundle as it is now — a path that exists, or `null`. Sync: read when a site starts. */
    current(): string | null;
    /** Make one when there is none (Windows: the read-only root-store export). Before an install writes its ini. */
    ensure(): Promise<string | null>;
}

/** The ini Genie writes into a managed version's directory: its settings, the CA bundle, what the person set kept. */
function managedIniText(dir: string, platform: PhpPlatform, ports: { fs: PhpVersionsFs; ca?: PhpCaPort }, bundle: string | null): string {
    const existing = ports.fs.readText?.(join(dir, 'php.ini')) ?? null;
    return phpIniContents(dir, platform, phpCaSettings(existing, bundle, (p) => ports.fs.exists(p)));
}

export type Fetched<T> = { readonly ok: true; readonly body: T } | { readonly ok: false; readonly error: string };

export interface PhpVersionsPorts {
    readonly platform: PhpPlatform;
    /** `<toolchain data>/php-versions` — one directory per version. */
    readonly root: string;
    readonly fs: PhpVersionsFs;
    readonly run: CommandRunner;
    readonly fetchBytes: (url: string) => Promise<Fetched<Uint8Array>>;
    readonly fetchText: (url: string) => Promise<Fetched<string>>;
    /**
     * Windows: make sure the Visual C++ runtime every windows.php.net build links is installed (T1's consented winget
     * install). Genie INSTALLS what PHP needs rather than naming it and leaving the person to fetch it (Genie 1
     * `enginePrerequisites`, genie#209). Absent = nothing to ensure. `min` (Tynn #1066): the build's toolset needs at
     * least this runtime version (`14.50` for vs18) — an older one is updated, or the answer says why it could not be.
     */
    readonly ensureVcRuntime?: (min?: string) => Promise<{ ok: true } | { ok: false; reason: string; outcome?: string }>;
    readonly progress?: (step: string | null) => void;
    /** How many compile jobs a source build runs at once (Linux). */
    readonly cpus?: number;
    /** The CA bundle the new version's php.ini names (genie#1334). Absent = none is named. */
    readonly ca?: PhpCaPort;
    /** The version is gone: its cache files go too (main/php-cache.ts, Tynn #1245). Absent = it has none. */
    readonly dropCache?: (version: string) => void;
    /**
     * Windows (Tynn #1066): this machine's VCRUNTIME140 version, or `null` unread. A line whose build needs a newer one
     * (8.6, vs18: 14.50) is offered after every line that runs here, so the card's Install is one that works.
     */
    readonly vcRuntimeVersion?: () => Promise<string | null>;
    /** Windows (Tynn #1437): the runtime each build asked for itself when it did not start, kept on disk. Absent = its toolset's alone. */
    readonly runtimeNeeds?: { read(): VcRuntimeNeeds; write(all: Record<string, string>): void };
}

export interface PhpVersionsView {
    /**
     * Genie's own, newest first, each with the sites pinned to it (Remove is refused while there are any). `advisory`:
     * why this version is unsafe and what to move to (core/php-advisories.ts) — absent for a safe one.
     */
    readonly managed: ReadonlyArray<{ readonly version: string; readonly dir: string; readonly usedBy: readonly string[]; readonly advisory?: string; readonly noFixes?: true }>;
    /** The php-cgi on PATH — what an unpinned site runs — or `null` when none answers. `advisory` as above. */
    readonly system: { readonly version: string; readonly advisory?: string; readonly noFixes?: true } | null;
    /**
     * What Genie can install, and whether each is here already: the newest patch of each supported line, from php.net's
     * live data (Tynn #1066; the baked list offline). Empty where Genie installs none.
     */
    readonly available: ReadonlyArray<{ readonly version: string; readonly installed: boolean }>;
    /** Why nothing can be installed here (macOS/Linux), when that is so. */
    readonly installRefused?: string;
    /** How php.net's list stands (Tynn #984). */
    readonly list?: ListState;
}

export type PhpInstallOutcome =
    | { readonly kind: 'refused'; readonly reason: string }
    | { readonly kind: 'already-installed'; readonly version: string }
    | { readonly kind: 'installed'; readonly version: string; readonly dir: string }
    /** `needsRuntime` (Tynn #1437): only because this machine's Visual C++ runtime is older than this version. */
    | { readonly kind: 'not-installed'; readonly reason: string; readonly needsRuntime?: string; /** Microsoft has none new enough. */ readonly noneNewer?: true };

export type PhpRemoveOutcome = { readonly kind: 'refused'; readonly reason: string } | { readonly kind: 'removed'; readonly version: string };

/** A site and the PHP it pins — what a removal is checked against. */
export interface SitePin {
    readonly host: string;
    readonly pin: string;
}

const NOT_HERE = "Genie does not install PHP versions on macOS yet (it has not been proven on a Mac), so it serves the PHP on your PATH there";
const NO_BUILD_TOOLS = "Genie builds PHP from php.net's source here, which needs a C compiler, make and pkg-config — install them first (Debian/Ubuntu: sudo apt install build-essential pkg-config; Fedora: sudo dnf install gcc make pkgconf; Arch: sudo pacman -S base-devel) and install again";

/** Where the managed versions live, under Genie 2's toolchain directory. */
export function phpVersionsRoot(toolchainDataDir: string): string {
    return join(toolchainDataDir, 'php-versions');
}

/** The versions Genie manages here — directories whose php-cgi is there. Sync: a site start reads it. */
export function managedPhp(ports: Pick<PhpVersionsPorts, 'platform' | 'root' | 'fs'>): ManagedPhp[] {
    return managedVersions(ports.fs.list(ports.root), (v) => ports.fs.exists(join(ports.root, v, phpCgiName(ports.platform))), (v) => join(ports.root, v));
}

/** The sites whose pin runs on `version` right now. */
export function sitesOn(version: string, pins: readonly SitePin[], managed: readonly ManagedPhp[]): string[] {
    return pins.filter((p) => pickPinned(managed, p.pin)?.version === version).map((p) => p.host);
}

/** What a site start reads: the managed versions, and (optional) where Genie's toolchain PHP is — see {@link toolchainCgiDir}. */
export type PhpCgiPorts = Pick<PhpVersionsPorts, 'platform' | 'root' | 'fs'> & {
    readonly toolchainPhp?: {
        /** PATH, as the workers get it. */
        readonly path: string;
        /** Genie's toolchain directories (Genie 1's `%APPDATA%\genie\toolchain`, Genie 2's own). */
        readonly genieRoots: readonly string[];
        /** Where that PHP's opcache file cache lives — Genie's, never inside Genie 1's folders. */
        readonly cacheDir: string;
    };
    /** The CA bundle a rewritten managed ini names (genie#1334). Absent = none is named. */
    readonly ca?: PhpCaPort;
};

const underRoot = (dir: string, root: string): boolean => {
    const d = dir.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const r = root.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    return d === r || d.startsWith(`${r}\\`);
};

/**
 * GENIE'S TOOLCHAIN PHP, when it is what an unpinned site runs (genie#1043 part B): the FIRST php-cgi on PATH (the one a
 * plain `php-cgi` starts), only when it lives under one of Genie's toolchain roots and has its opcache extension — else
 * `null`, and the site runs `php-cgi` exactly as before (Herd's, a person's own: theirs, not Genie's to configure).
 * Windows only: php_opcache.dll and the ASLR start-up failure the file cache answers are Windows'.
 */
function toolchainCgiDir(ports: PhpCgiPorts): string | null {
    const tc = ports.toolchainPhp;
    if (!tc || ports.platform !== 'win32') return null;
    for (const raw of tc.path.split(';')) {
        const dir = raw.trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '');
        if (dir === '' || !ports.fs.exists(`${dir}\\php-cgi.exe`)) continue;
        return tc.genieRoots.some((root) => underRoot(dir, root)) && ports.fs.exists(`${dir}\\ext\\php_opcache.dll`) ? dir : null;
    }
    return null;
}

/**
 * THE php-cgi A SITE STARTS. Unpinned: the one on PATH — Genie's toolchain PHP by its full path with opcache switched on
 * (genie#1043 part B), any other exactly as before T4. Pinned: that managed version's own binary
 * and php.ini — or a refusal naming the pin, what to install, and what Genie does manage. Never another PHP.
 */
export function resolvePhpCgi(pin: string | undefined, ports: PhpCgiPorts): { ok: true; command: string } | { ok: false; reason: string } {
    if (pin === undefined || pin === '') {
        const dir = toolchainCgiDir(ports);
        if (dir === null || !ports.toolchainPhp) return { ok: true, command: 'php-cgi' };
        return { ok: true, command: [`${dir}\\php-cgi.exe`, ...toolchainOpcacheFlags(dir, ports.toolchainPhp.cacheDir)].map(commandWord).join(' ') };
    }
    if (!PHP_PIN.test(pin)) return { ok: false, reason: `this site is pinned to "${pin}", which is not a PHP version (8, 8.3 or 8.3.35)` };
    const managed = managedPhp(ports);
    const found = pickPinned(managed, pin);
    if (!found) return { ok: false, reason: missingPinReason(pin, managed, ports.platform) };
    return { ok: true, command: managedCgiCommand(found.dir, ports.platform) };
}

/**
 * BEFORE A PINNED SITE'S php-cgi STARTS (genie#1043): a version installed before Genie wrote opcache into its ini gets
 * the current ini, and the opcache file cache's directory (which must exist for php-cgi to start with it). Genie owns
 * this ini and rewrites it whole. Separate from `resolvePhpCgi`, which is a lookup (Edit's preview, the agents' tool).
 * Unpinned (PATH php-cgi): not Genie's ini — nothing is written.
 */
export function refreshManagedIni(pin: string | undefined, ports: PhpCgiPorts): void {
    if (pin === undefined || pin === '') {
        // Genie's toolchain PHP: its ini is Genie 1's (not written); only the file cache's directory is made.
        if (ports.toolchainPhp && toolchainCgiDir(ports) !== null) ports.fs.mkdirp(ports.toolchainPhp.cacheDir);
        return;
    }
    if (!PHP_PIN.test(pin)) return;
    const found = pickPinned(managedPhp(ports), pin);
    if (!found) return;
    if (ports.platform === 'win32') ports.fs.mkdirp(phpCacheDir(found.dir));
    ports.fs.writeText(join(found.dir, 'php.ini'), managedIniText(found.dir, ports.platform, ports, ports.ca?.current() ?? null));
}

/**
 * AT BOOT (genie#1334): every managed version's ini brought current — the one `current/php` points at included, which an
 * unpinned site, a queue worker and a terminal's `php` all read and which no site start rewrites. Written only where the
 * text differs, so a restart with nothing to change writes nothing. Returns the inis written. On Windows the cache folder
 * an ini names is there first (Tynn #1245): a `php` in a terminal reads the ini too, and no site start makes it for one.
 */
export function refreshAllManagedInis(ports: Pick<PhpVersionsPorts, 'platform' | 'root' | 'fs' | 'ca'>): string[] {
    const bundle = ports.ca?.current() ?? null;
    const written: string[] = [];
    for (const m of managedPhp(ports)) {
        const ini = join(m.dir, 'php.ini');
        const text = managedIniText(m.dir, ports.platform, ports, bundle);
        try {
            if (ports.platform === 'win32') ports.fs.mkdirp(phpCacheDir(m.dir));
            if (ports.fs.readText?.(ini) === text) continue;
            ports.fs.writeText(ini, text);
            written.push(ini);
        } catch {
            // one unwritable version must not stop the others (Genie 1 `refreshManagedInis`)
        }
    }
    return written;
}

/** The advisory words as an optional field — present only for a version under its floor (core/php-advisories.ts) — and whether its line gets no fixes. */
function withAdvisory(version: string): { advisory?: string; noFixes?: true } {
    const advisory = phpAdvisoryText(version);
    return advisory === null ? {} : { advisory, ...(phpGetsNoFixes(version) ? { noFixes: true as const } : {}) };
}

/** Whether the php-cgi on PATH (`where` / `which`: the first one) lives under `dir`. Unreadable = no. */
async function resolvesUnder(ports: Pick<PhpVersionsPorts, 'platform' | 'run'>, dir: string): Promise<boolean> {
    try {
        const r = await ports.run(ports.platform === 'win32' ? 'where' : 'which', ['php-cgi']);
        const first = r.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
        if (!first) return false;
        const norm = (p: string) => p.split('\\').join('/').replace(/[/]+$/, '').toLowerCase();
        return norm(first).startsWith(`${norm(dir)}/`);
    } catch {
        return false;
    }
}

/** What the Toolchain surface lists: Genie's own versions (with the sites on each), the PATH PHP, and what can be added. */
export async function listPhpVersions(ports: PhpVersionsPorts, pins: readonly SitePin[] = []): Promise<PhpVersionsView> {
    const managed = managedPhp(ports);
    let system: PhpVersionsView['system'] = null;
    try {
        const banner = parsePhpBanner((await ports.run('php-cgi', ['-v'])).stdout);
        // GENIE'S OWN IS NOT THE SYSTEM'S (Tynn #1066): once Genie's PHP is the default, `current/php` is first on PATH and
        // its php-cgi answers here. A php-cgi that resolves under Genie's toolchain is not listed as the system PHP.
        if (banner && !(await resolvesUnder(ports, dirname(ports.root)))) system = { version: banner.version, ...withAdvisory(banner.version) };
    } catch {
        // no php-cgi on PATH: an unpinned php site cannot start either, and Toolchain's php row says how to install one
    }
    const have = new Set(managed.map((m) => m.version));
    const catalog = currentPhpCatalog();
    let offer = catalogVersions(catalog);
    const runtime = ports.platform === 'win32' && ports.vcRuntimeVersion ? await ports.vcRuntimeVersion().catch(() => null) : null;
    if (runtime !== null) {
        const runs = (v: string) => {
            const need = runtimeOf(v, ports);
            return need === null || vcRuntimeAtLeast(runtime, need);
        };
        offer = [...offer.filter(runs), ...offer.filter((v) => !runs(v))];
    }
    return {
        managed: managed.map((m) => ({ ...m, usedBy: sitesOn(m.version, pins, managed), ...withAdvisory(m.version) })),
        system,
        available: ports.platform !== 'darwin' ? offer.map((version) => ({ version, installed: have.has(version) })) : [],
        ...(ports.platform !== 'darwin' ? {} : { installRefused: NOT_HERE }),
    };
}

/** The runtime PHP `version` needs, as far as Genie knows. */
function runtimeOf(version: string, ports: Pick<PhpVersionsPorts, 'runtimeNeeds'>): string | null {
    return vcRuntimeForVersion(version, catalogLine(currentPhpCatalog(), version.split('.').slice(0, 2).join('.'))?.toolset, ports.runtimeNeeds?.read() ?? {});
}

/** The version an install of `asked` installs: the newest patch of its line (Tynn #1066), or itself. */
function installedFor(asked: string): string {
    const newest = asked.split('.').length === 3 ? catalogLine(currentPhpCatalog(), asked.split('.').slice(0, 2).join('.'))?.newest ?? null : null;
    return newest !== null && compareVersionsDesc(newest, asked) < 0 ? newest : asked;
}

/** THE RUNTIME BUTTON (Tynn #1066, #1437): the runtime the PHP that is installed for `asked` needs, through `ensure`. */
export async function installPhpRuntime(asked: string, ports: Pick<PhpVersionsPorts, 'runtimeNeeds'>, ensure: (min: string) => Promise<VcRuntimeResult>): Promise<VcRuntimeResult> {
    const min = runtimeOf(installedFor(asked), ports);
    return min === null ? { ok: false, outcome: 'failed', reason: `Genie does not know which Visual C++ runtime PHP ${asked} needs` } : ensure(min);
}

/** The first words are the plain line the Toolchain shows (toolchain-view plainRefusal), with its button. */
const runtimeRefusal = (version: string, min: string, file: string, why: string, after: string): PhpInstallOutcome =>
    ({ kind: 'not-installed', needsRuntime: min, reason: `PHP ${version.split('.').slice(0, 2).join('.')} needs a newer Microsoft Visual C++ runtime (${min} or newer for ${file}; ${why}). ${after}` });

/** A PowerShell single-quoted literal: `'` doubled (a profile folder like O'Brien is a real path). */
const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * INSTALL ONE VERSION — only on the person's click. Download → check against the PUBLISHED sha256 (nothing touches disk
 * before that) → unpack into a staging directory → move into place → write its php.ini → prove it: php-cgi answers with
 * this version as an NTS build, and php loads the extensions the ini enables without a complaint. Any failure after the
 * unpack deletes what was written.
 */
export async function installPhpVersion(asked: string, consent: boolean, ports: PhpVersionsPorts): Promise<PhpInstallOutcome> {
    if (consent !== true) return { kind: 'refused', reason: `Genie installs nothing without your go-ahead; PHP ${asked} was not installed` };
    if (ports.platform === 'darwin') return { kind: 'refused', reason: NOT_HERE };
    // AN OLDER PATCH OF A LINE IS THAT LINE'S NEWEST (Tynn #1066). beta.66 on a fresh Windows machine offered "Install
    // 8.5.12" and then refused it: windows.php.net publishes 8.5.13, and an archived build has no checksum. A patch is a
    // patch: asked for 8.5.12 (a card drawn before php.net moved on, a site pinned to it), Genie installs the newest 8.5
    // php.net publishes with a checksum — the same line, never another — and a pin to 8.5.12 runs it (pickPinned).
    const version = installedFor(asked);
    if (version !== asked) ports.progress?.(`PHP ${asked} is not php.net's newest ${asked.split('.').slice(0, 2).join('.')}: installing PHP ${version}`);
    // THE FLOOR FIRST (PHP2Shell, 2026-10-22): a version under it is refused by name — the CVEs and the release to take
    // instead — before the recipe list is consulted and before a byte is fetched. "Genie has no installer for 8.4.24"
    // would be true and would hide the reason there is none.
    const unsafe = phpAdvisoryText(version);
    const risk = phpVersionRisk(version);
    if (unsafe !== null) return { kind: 'refused', reason: `${unsafe}; Genie will not install it${risk.risk === 'unsupported' ? ` (${risk.cves.join(' / ')})` : ''}` };
    // What php.net lists now (Tynn #1066): the newest patch of each supported line, or the baked list offline.
    const offered = catalogVersions(currentPhpCatalog());
    if (!offered.includes(version)) return { kind: 'refused', reason: `Genie has no installer for PHP ${version}; it installs the newest patch of each line php.net supports: ${offered.join(', ')}` };
    const dir = join(ports.root, version);
    if (ports.fs.exists(join(dir, phpCgiName(ports.platform)))) return { kind: 'already-installed', version };
    if (ports.platform === 'linux') return buildPhpOnLinux(version, ports);
    const say = (step: string) => ports.progress?.(step);
    try {
        if (ports.ensureVcRuntime) {
            say(`PHP ${version}: making sure the Microsoft Visual C++ runtime PHP needs is installed`);
            const vc = await ports.ensureVcRuntime();
            if (!vc.ok) return { kind: 'not-installed', reason: `PHP ${version} needs the Microsoft Visual C++ runtime, and it could not be installed: ${vc.reason}. Nothing was downloaded` };
        }

        // WHICH BUILD, AND ITS CHECKSUM (genie#1306): windows.php.net's releases.json names the current build of each line
        // (a re-issue such as php-8.4.27-1-…) with its sha256. Read first: no published checksum, no download.
        say(`PHP ${version}: finding windows.php.net's build`);
        const listed = await ports.fetchText(PHP_WINDOWS_RELEASES_JSON);
        if (!listed.ok) return { kind: 'not-installed', reason: `windows.php.net's releases.json (${PHP_WINDOWS_RELEASES_JSON}) could not be read (${listed.error}), so there is no checksum to trust a download against. Nothing was installed` };
        const build = phpWindowsBuild(listed.body, version);
        if ('missing' in build) return { kind: 'not-installed', reason: `${build.missing}, so Genie will not install PHP ${version} unverified. Nothing was downloaded` };
        const file = build.file;

        // THE RUNTIME ITS TOOLSET LINKS (Tynn #1066): 8.6 is vs18, which needs VCRUNTIME140 14.50 — a fresh machine had
        // 14.44 and php-cgi would not start. Brought up to it before the download, or stopped saying which it needs. A build
        // that asked for a newer one itself (Tynn #1437) is not downloaded again only to fail.
        const vcMin = vcRuntimeForBuild(file, ports.runtimeNeeds?.read() ?? {});
        if (vcMin !== null && ports.ensureVcRuntime) {
            say(`PHP ${version}: making sure the Microsoft Visual C++ runtime is ${vcMin} or newer`);
            const vc = await ports.ensureVcRuntime(vcMin);
            if (!vc.ok && vc.outcome === 'none-newer') return { kind: 'not-installed', needsRuntime: vcMin, noneNewer: true, reason: vcRuntimeOutcomeText(version, { ok: false, outcome: vc.outcome, reason: vc.reason }) };
            if (!vc.ok) return runtimeRefusal(version, vcMin, file, vc.reason, 'Nothing was downloaded');
        }

        say(`PHP ${version}: downloading ${file} from windows.php.net`);
        let zip: Uint8Array | null = null;
        const tried: string[] = [];
        for (const url of phpBuildUrls(file)) {
            const r = await ports.fetchBytes(url);
            if (r.ok) { zip = r.body; break; }
            tried.push(`${url} (${r.error})`);
        }
        if (zip === null) return { kind: 'not-installed', reason: `${file} could not be downloaded: ${tried.join('; ')}. Nothing was installed` };

        // THE CHECKSUM, before a byte is written: the sha256 releases.json publishes for that build.
        say(`PHP ${version}: verifying ${file} against the sha256 windows.php.net publishes`);
        const expected = build.sha256;
        const actual = createHash('sha256').update(zip).digest('hex');
        if (actual !== expected) return { kind: 'not-installed', reason: `${file} does not match the sha256 windows.php.net publishes (expected ${expected}, got ${actual}); it was discarded unopened. Nothing was installed` };

        // Unpacked, moved into place and PROVEN — or nothing of it is left. A filesystem step that throws (a locked
        // directory, a full disk) is a failed install too.
        return await putInPlace({ version, file, dir, zip, ports, say });
    } finally {
        ports.progress?.(null);
    }
}

/** The unpack-and-prove half of {@link installPhpVersion}, reached only with a zip whose sha256 matched. */
async function putInPlace(a: { version: string; file: string; dir: string; zip: Uint8Array; ports: PhpVersionsPorts; say: (step: string) => void }): Promise<PhpInstallOutcome> {
    const { version, file, dir, zip, ports, say } = a;
    const staging = join(ports.root, `.staging-${version}`);
    const zipPath = join(ports.root, `.${file}`);
    const clean = () => {
        for (const p of [staging, zipPath, dir]) {
            try { if (ports.fs.exists(p)) ports.fs.removeTree(p); } catch { /* the reason below is what matters */ }
        }
        ports.dropCache?.(version);
    };
    const fail = (reason: string): PhpInstallOutcome => { clean(); return { kind: 'not-installed', reason: `${reason}. Nothing was installed` }; };
    try {
        if (ports.fs.exists(staging)) ports.fs.removeTree(staging);
        ports.fs.mkdirp(staging);
        ports.fs.writeBytes(zipPath, zip);
        say(`PHP ${version}: unpacking`);
        // Genie 1's unpack for the PHP zip: PowerShell's own Expand-Archive (toolchain-manager.ts `extractArchive`), argv
        // with no shell, both paths Genie's own.
        let unpacked: { stdout: string; exitCode: number };
        try {
            unpacked = await ports.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(staging)} -Force`]);
        } catch (error) {
            return fail(`${file} could not be unpacked: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (unpacked.exitCode !== 0) return fail(`${file} could not be unpacked (exit ${unpacked.exitCode})${unpacked.stdout.trim() ? `: ${unpacked.stdout.trim().slice(0, 300)}` : ''}`);
        if (!ports.fs.exists(join(staging, 'php-cgi.exe'))) return fail(`${file} unpacked, but php-cgi.exe is not in it — the zip did not lay out the way Genie expected`);
        ports.fs.removeTree(zipPath);
        ports.fs.rename(staging, dir);
        const ini = join(dir, 'php.ini');
        // The opcache file cache's directory must exist before php-cgi starts (core/php-versions.ts phpIniContents).
        ports.fs.mkdirp(phpCacheDir(dir));
        // The CA bundle BEFORE the ini, so the ini names a file that is already there (Genie 1
        // toolchain-version-install.ts; genie#1334). None = neither directive is written.
        say(`PHP ${version}: giving it this machine's trusted root certificates`);
        const bundle = ports.ca ? await ports.ca.ensure() : null;
        ports.fs.writeText(ini, managedIniText(dir, 'win32', ports, bundle));

        say(`PHP ${version}: checking that it runs`);
        let banner: ReturnType<typeof parsePhpBanner> = null;
        let said = '';
        try {
            const r = await ports.run(join(dir, 'php-cgi.exe'), ['-c', ini, '-v']);
            said = r.stdout.trim();
            banner = parsePhpBanner(r.stdout);
        } catch (error) {
            said = error instanceof Error ? error.message : String(error);
        }
        // Its runtime is too old (Tynn #1437): the version it asks for is kept for this build, and is what the button installs.
        const needs = banner ? null : vcRuntimeAsked(said);
        if (needs !== null) {
            clean();
            // Not written down, it is downloaded once more next time.
            try { ports.runtimeNeeds?.write({ ...ports.runtimeNeeds.read(), [file]: needs }); } catch { /* the refusal below still says it */ }
            return runtimeRefusal(version, needs, file, `it said: ${said.slice(0, 300)}`, 'Nothing was installed');
        }
        if (!banner) return fail(`PHP ${version} unpacked, but ${join(dir, 'php-cgi.exe')} did not run${said ? `: ${said.slice(0, 300)}` : ''}`);
        if (banner.version !== version) return fail(`PHP ${version} was asked for, but the binary reports ${banner.version}`);
        // A banner that names no thread safety (8.3.37's, on a fresh Windows VM — Tynn #1066) is ASKED: PHP_ZTS.
        let threadSafe = banner.threadSafe;
        if (threadSafe === null) {
            try {
                const asked = (await ports.run(join(dir, 'php.exe'), ['-c', ini, '-r', "echo PHP_ZTS ? 'ZTS' : 'NTS';"])).stdout.trim();
                threadSafe = asked === 'NTS' ? false : asked === 'ZTS' ? true : null;
            } catch {
                threadSafe = null;
            }
        }
        if (threadSafe !== false) return fail(`PHP ${version} ${threadSafe ? 'is a thread-safe build' : `did not say it is an NTS build (it said: ${said.split(/\r?\n/)[0]?.slice(0, 200) ?? ''})`}, and Genie's php-cgi runs the NTS build`);
        let modules = '';
        try {
            modules = (await ports.run(join(dir, 'php.exe'), ['-c', ini, '-m'])).stdout;
        } catch (error) {
            return fail(`PHP ${version} could not list its extensions: ${error instanceof Error ? error.message : String(error)}`);
        }
        const problem = moduleProblem(modules);
        if (problem) return fail(`PHP ${version} installed, but ${problem}`);
        return { kind: 'installed', version, dir };
    } catch (error) {
        return fail(`PHP ${version} could not be put in place: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/**
 * LINUX: php.net's source, built into its own directory (TC5). Pre-flight first — the build tools, then every library
 * that has a pkg-config file, ALL missing ones named with their packages before a byte is downloaded. The proof is the
 * Windows one: php-cgi's banner (this version, NTS) and `php -m` listing every extension Genie's ini needs.
 */
async function buildPhpOnLinux(version: string, ports: PhpVersionsPorts): Promise<PhpInstallOutcome> {
    for (const tool of ['cc', 'make', 'pkg-config']) {
        try {
            if ((await ports.run(tool, ['--version'])).exitCode !== 0) return { kind: 'refused', reason: NO_BUILD_TOOLS };
        } catch {
            return { kind: 'refused', reason: NO_BUILD_TOOLS };
        }
    }
    const missing: string[] = [];
    for (const lib of PHP_BUILD_LIBRARIES) {
        try {
            if ((await ports.run('pkg-config', ['--exists', lib.pkg])).exitCode !== 0) missing.push(lib.pkg);
        } catch {
            missing.push(lib.pkg);
        }
    }
    if (missing.length > 0) return { kind: 'refused', reason: missingLibrariesAdvice(missing) };
    const file = phpSourceName(version);
    return buildFromSource({
        label: `PHP ${version}`, version, file, url: phpSourceUrl(version), publisher: 'php.net', srcFolder: `php-${version}`,
        expectedSha: async () => {
            const url = phpReleaseJsonUrl(version);
            const listed = await ports.fetchText(url);
            if (!listed.ok) return { ok: false, reason: `php.net's release list (${url}) could not be read (${listed.error})` };
            const sha = phpSourceShaFromJson(listed.body, version);
            return sha ? { ok: true, sha } : { ok: false, reason: `php.net's release list gives no sha256 for ${file}` };
        },
        steps: (src, dir) => [
            { say: 'configuring', bin: 'env', args: ['-C', src, './configure', ...phpConfigureArgs(dir)] },
            { say: 'compiling (a few minutes)', bin: 'make', args: ['-s', '-C', src, `-j${Math.max(1, ports.cpus ?? 1)}`] },
            { say: 'installing', bin: 'make', args: ['-s', '-C', src, 'install'] },
        ],
        finish: async (dir) => {
            const bundle = ports.ca ? await ports.ca.ensure() : null;
            ports.fs.writeText(join(dir, 'php.ini'), managedIniText(dir, 'linux', ports, bundle));
            return null;
        },
        prove: async (dir) => {
            const ini = join(dir, 'php.ini');
            let banner: ReturnType<typeof parsePhpBanner> = null;
            let said = '';
            try {
                const r = await ports.run(join(dir, 'php-cgi'), ['-c', ini, '-v']);
                said = r.stdout.trim();
                banner = parsePhpBanner(r.stdout);
            } catch (error) {
                said = error instanceof Error ? error.message : String(error);
            }
            if (!banner) return `PHP ${version} built, but ${join(dir, 'php-cgi')} did not run${said ? `: ${said.slice(0, 300)}` : ''}`;
            if (banner.version !== version) return `PHP ${version} was asked for, but the binary reports ${banner.version}`;
            if (banner.threadSafe !== false) return `PHP ${version} ${banner.threadSafe ? 'is a thread-safe build' : 'did not say it is an NTS build'}, and Genie's php-cgi runs the NTS build`;
            let modules = '';
            try {
                modules = (await ports.run(join(dir, 'php'), ['-c', ini, '-m'])).stdout;
            } catch (error) {
                return `PHP ${version} could not list its extensions: ${error instanceof Error ? error.message : String(error)}`;
            }
            const problem = moduleProblem(modules);
            return problem ? `PHP ${version} built, but ${problem}` : null;
        },
    }, { platform: 'linux', root: ports.root, fs: ports.fs, run: ports.run, fetchBytes: ports.fetchBytes, ...(ports.progress ? { progress: ports.progress } : {}) });
}

/** REMOVE a managed version — refused, naming them, while any site is pinned to it; refused for anything Genie did not install. */
export function removePhpVersion(version: string, pins: readonly SitePin[], ports: Pick<PhpVersionsPorts, 'platform' | 'root' | 'fs' | 'dropCache'>): PhpRemoveOutcome {
    const managed = managedPhp(ports);
    const target = managed.find((m) => m.version === version);
    if (!target) return { kind: 'refused', reason: `PHP ${version} is not a version Genie manages here; Genie removes only what it installed` };
    const using = sitesOn(version, pins, managed);
    if (using.length > 0) return { kind: 'refused', reason: `PHP ${version} is pinned by ${using.join(', ')}; change ${using.length === 1 ? 'that site’s' : 'those sites’'} PHP version first, then remove it` };
    try {
        ports.fs.removeTree(target.dir);
    } catch (error) {
        return { kind: 'refused', reason: `PHP ${version} could not be removed: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (ports.fs.exists(join(target.dir, phpCgiName(ports.platform)))) return { kind: 'refused', reason: `PHP ${version} is still there after the delete (a running php-cgi holds it); stop what uses it and try again` };
    ports.dropCache?.(version);
    return { kind: 'removed', version };
}

/** The real filesystem. Nothing here deletes a tree on the host's loop: {@link TreeTrash} takes it (Tynn #1240). */
export function nodePhpVersionsFs(trash: Pick<TreeTrash, 'take'> = toolchainTrash): PhpVersionsFs {
    return {
        exists: (p) => { try { return existsSync(p); } catch { return false; } },
        list: (d) => { try { return readdirSync(d).filter((name) => !isAside(name)); } catch { return []; } },
        mkdirp: (d) => { mkdirSync(d, { recursive: true }); },
        writeText: (p, c) => writeFileSync(p, c, 'utf8'),
        writeBytes: (p, b) => writeFileSync(p, b),
        rename: (a, b) => renameSync(a, b),
        removeTree: (p) => { trash.take(p); },
        readText: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
    };
}

/**
 * Downloads, over the network they are handed: the window's `net.fetch` (Chromium's trust and the OS's proxies; main.ts). Redirects are followed across origins, because a download is sent on to a CDN
 * (windows.php.net answers from downloads.php.net). Tynn's "no redirects" rule is about a bearer token, and there is none here: a download's checksum, in the caller, is what is trusted.
 */
export function httpFetchOver(get: (url: string, init: { redirect: 'follow' }) => Promise<Response>) {
    return {
        bytes: async (url: string): Promise<Fetched<Uint8Array>> => {
            try {
                const r = await get(url, { redirect: 'follow' });
                if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
                return { ok: true, body: new Uint8Array(await r.arrayBuffer()) };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        text: async (url: string): Promise<Fetched<string>> => {
            try {
                const r = await get(url, { redirect: 'follow' });
                if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
                return { ok: true, body: await r.text() };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
    };
}
