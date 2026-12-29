/**
 * THE MANAGED TOOLCHAIN (§6.6) — the pure half.
 *
 * What is installed on this workstation, whether something newer exists, how an update would be
 * performed here, and HONEST REPAIR: Genie never claims a fix it did not make. The owner's hybrid
 * decision (2026-08-12) carries over from v1: host tools on PATH are update-to-latest with a
 * badge; multi-version lives with service engines, not on PATH.
 *
 * Nothing here runs a process. `main/` probes `<binary> --version` and asks a version index; this
 * file turns those answers into a status, a plan, and an outcome.
 */

import { findBatchFile, findStartable, type LookupPorts } from './program-lookup.js';
import { phpAdvisoryText, phpGetsNoFixes } from './php-advisories.js';
import type { ElevatedStep } from './elevation.js';
import { dockerServiceSteps, type DockerAccount, type DockerDaemon } from './docker-engine.js';
import type { ProviderCopy } from './provider-copies.js';
import { isLineBound, onInstalledLine } from './toolchain-update.js';

export type Platform = 'win32' | 'darwin' | 'linux';
export type PackageManager = 'winget' | 'brew' | 'apt' | 'dnf' | 'pacman';

export interface HostTool {
    readonly name: string;
    readonly probe: { readonly binary: string; readonly args: readonly string[] };
    /** The id each package manager knows the tool by; absent = that manager cannot update it. */
    readonly packages: Partial<Record<PackageManager, string>>;
    /**
     * A tool with its own updater (rustup), its own distribution (npm), or its VENDOR'S INSTALLER (Tynn #698: the agent CLIs,
     * `VENDOR_INSTALLERS`) ignores the OS package manager.
     */
    readonly ownUpdater?: { readonly manager: 'rustup' | 'npm' | 'vendor' | 'composer'; readonly command: string };
    /** The npm package an agent CLI is published as: whose newest version the registry names, and what a repair removes when that copy is broken. */
    readonly npmPackage?: string;
}

export const HOST_TOOLS: readonly HostTool[] = [
    { name: 'php', probe: { binary: 'php', args: ['--version'] }, packages: { winget: 'PHP.PHP.8.4', brew: 'php', apt: 'php', dnf: 'php', pacman: 'php' } },
    { name: 'composer', probe: { binary: 'composer', args: ['--version'] }, packages: { winget: 'Composer.Composer', brew: 'composer', apt: 'composer', dnf: 'composer', pacman: 'composer' }, /* macOS alone: elsewhere Genie installs and updates its own (main/composer-tool.ts, Tynn #1396) */ ownUpdater: { manager: 'composer', command: 'composer self-update' } },
    { name: 'node', probe: { binary: 'node', args: ['--version'] }, packages: { winget: 'OpenJS.NodeJS.LTS', brew: 'node', apt: 'nodejs', dnf: 'nodejs', pacman: 'nodejs' } },
    { name: 'npm', probe: { binary: 'npm', args: ['--version'] }, packages: {}, ownUpdater: { manager: 'npm', command: 'npm install -g npm@latest' } },
    { name: 'python', probe: { binary: 'python', args: ['--version'] }, packages: { winget: 'Python.Python.3.13', brew: 'python', apt: 'python3', dnf: 'python3', pacman: 'python' } },
    { name: 'go', probe: { binary: 'go', args: ['version', '--version'] }, packages: { winget: 'GoLang.Go', brew: 'go', apt: 'golang-go', dnf: 'golang', pacman: 'go' } },
    { name: 'rustc', probe: { binary: 'rustc', args: ['--version'] }, packages: {}, ownUpdater: { manager: 'rustup', command: 'rustup update stable' } },
    { name: 'cargo', probe: { binary: 'cargo', args: ['--version'] }, packages: {}, ownUpdater: { manager: 'rustup', command: 'rustup update stable' } },
    { name: 'git', probe: { binary: 'git', args: ['--version'] }, packages: { winget: 'Git.Git', brew: 'git', apt: 'git', dnf: 'git', pacman: 'git' } },
    // The agent CLIs install and update the way their vendors document (Tynn #698): `npm install -g` on npm 12 skips Claude
    // Code's postinstall and leaves it a placeholder. `claude update` updates a native install; Codex's installer updates it.
    { name: 'claude-code', probe: { binary: 'claude', args: ['--version'] }, packages: {}, ownUpdater: { manager: 'vendor', command: 'claude update' }, npmPackage: '@anthropic-ai/claude-code' },
    { name: 'codex', probe: { binary: 'codex', args: ['--version'] }, packages: {}, ownUpdater: { manager: 'vendor', command: 'the Codex installer' }, npmPackage: '@openai/codex' },
    // Docker: what every hosted service engine runs on. Docker Desktop on Windows and macOS; on Linux the distro's ENGINE
    // (Arch's `docker`, Tynn #968; apt `docker.io` and dnf `moby-engine`, Tynn #970; Genie 1 did the same), whose install
    // also enables it and adds the person to the `docker` group in the same prompt (planInstall), because an engine that
    // is installed and cannot be used is worse than none.
    { name: 'docker', probe: { binary: 'docker', args: ['--version'] }, packages: { winget: 'Docker.DockerDesktop', brew: 'docker-desktop', pacman: 'docker', apt: 'docker.io', dnf: 'moby-engine' } },
];

/**
 * PREREQUISITES — not tools anyone picks a version of, but what a tool needs to start at all. Windows only so far: every
 * windows.php.net build links the Visual C++ runtime, which a fresh Windows does not have, so PHP installs and then
 * cannot start (Genie 1's genie#209). Installable through the same consented path as a tool; never probed by version.
 */
export interface Prerequisite {
    readonly name: string;
    readonly label: string;
    readonly platform: Platform;
    readonly packages: Partial<Record<PackageManager, string>>;
}

export const PREREQUISITES: readonly Prerequisite[] = [
    { name: 'vcredist', label: 'Microsoft Visual C++ runtime', platform: 'win32', packages: { winget: 'Microsoft.VCRedist.2015+.x64' } },
];

/**
 * The Visual C++ runtime files a windows.php.net build loads, under `%SystemRoot%\System32` — all three, because they
 * fail differently: without `vcruntime140.dll` nothing starts; without the other two PHP starts and `intl` fails to load,
 * far from its cause (read out of the import tables by Genie 1). System32 specifically, never PATH: another app's
 * private copy is not a runtime Genie can promise.
 */
export const VC_RUNTIME_DLLS: readonly string[] = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];

export function vcRuntimeFiles(systemRoot: string): string[] {
    const root = systemRoot.replace(/[\\/]+$/, '');
    return VC_RUNTIME_DLLS.map((dll) => `${root}\\System32\\${dll}`);
}

/**
 * On Windows these are `.cmd`/`.bat` shims (npm.cmd, composer.bat, claude.cmd from npm), and `execFile` without a shell
 * cannot start a batch file: the probe answered ENOENT and every one of them read `not-installed` however installed it
 * was, and `npm install -g …` never ran. They go through `cmd.exe /d /s /c` — with arguments that are Genie's own
 * constants (`--version`, a package id from the tables above), never a person's or an agent's text.
 */
const WINDOWS_SHIMS: ReadonlySet<string> = new Set(['npm', 'npx', 'composer', 'claude', 'codex', 'gcloud', 'az']);

export function platformArgv(binary: string, args: readonly string[], platform: Platform, lookup: LookupPorts = { platform, env: process.env }): [string, string[]] {
    if (platform === 'win32' && WINDOWS_SHIMS.has(binary)) {
        // Genie's own Composer is a program (Tynn #1396), and a batch file further on is another copy.
        const program = binary === 'composer' ? findStartable(binary, lookup) : null;
        if (program !== null && /[.](?:exe|com)$/i.test(program)) return [program, [...args]];
        // cmd's own search would look in its working folder first. `call` first, because /s strips a line's outer quotes when it starts with one.
        const whole = findBatchFile(binary, lookup);
        return ['cmd.exe', ['/d', '/s', '/c', ...(whole ? ['call', whole] : [binary]), ...args]];
    }
    return [binary, [...args]];
}

const VERSION = /(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)/;

/**
 * The version a tool printed, or `null`. Each tool's banner differs (`PHP 8.4.11 (cli)…`,
 * `v22.23.2`, `go version go1.25.1 …`); the first dotted number is the version in all of them.
 * `null` is never turned into `0.0.0` — a tool that did not answer is not installed at 0.
 */
export function parseVersionOutput(tool: string, output: string): string | null {
    const firstLine = output.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
    if (/not recognized|not found|No such file/i.test(firstLine)) return null;
    const source = tool === 'go' ? firstLine.replace(/\bgo(\d)/, '$1') : firstLine;
    const m = VERSION.exec(source);
    if (!m) return null;
    // Strip a vendor suffix like `.windows.1` by keeping at most three numeric segments.
    const [core, pre] = m[1]!.split('-', 2);
    const segs = core!.split('.').slice(0, 3).join('.');
    return pre ? `${segs}-${pre}` : segs;
}

/** Segment-wise numeric compare; a missing segment is 0; a pre-release sorts below its release. */
export function compareVersions(a: string, b: string): number {
    const [ca, pa] = a.split('-', 2);
    const [cb, pb] = b.split('-', 2);
    const sa = ca!.split('.').map(Number);
    const sb = cb!.split('.').map(Number);
    for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
        const d = (sa[i] ?? 0) - (sb[i] ?? 0);
        if (d !== 0) return d;
    }
    if (pa && !pb) return -1;
    if (!pa && pb) return 1;
    return (pa ?? '').localeCompare(pb ?? '');
}

export interface ToolProbe {
    readonly tool: string;
    readonly installed: string | null;
    readonly latest: string | null;
    /** Who said `latest`. `null` when nobody could. */
    readonly source: string | null;
    /**
     * A language Genie installs itself (genie#1306): the versions it can update to — the patch in the installed line, and
     * another line (core/toolchain-update.ts updateChoices). Absent for every other tool.
     */
    readonly choices?: { readonly patch: string | null; readonly upgrade: string | null };
    /** It was asked and ran out of time: why, in words. It is not known to be missing (Tynn #1259). */
    readonly silent?: string;
    /**
     * What `latest` is compared with, when its source says what is installed itself (a package manager's own row), and the product
     * it counts when that is not the tool's own number: Docker Desktop 4.x, whose engine answers 29.x (Tynn #1241).
     */
    readonly measured?: { readonly installed: string; readonly product?: string };
    /** Nobody is asked for a newer version of this copy ({@link ToolStatus.noSource}). */
    readonly noSource?: true;
}

export type Tone = 'security-update' | 'update-available' | 'up-to-date' | 'unknown' | 'not-installed' | 'broken';

export interface ToolStatus {
    readonly tool: string;
    readonly installed: string | null;
    readonly latest: string | null;
    readonly tone: Tone;
    readonly source: string | null;
    /** Why the installed version is unsafe (`security-update` only): the CVEs and the version to move to. */
    readonly advisory?: string;
    /** With `advisory`: this line gets no fixes, so nothing may say there is one (Tynn #1237). */
    readonly noFixes?: true;
    /**
     * genie#1306 — a language Genie installs itself: the PATCH in the installed line (8.4.24 → 8.4.27; a security
     * notice's fix), the row's primary action. Absent when there is none.
     */
    readonly patch?: string;
    /** …and a NEWER LINE (8.5.12), a separate, secondary choice. Absent when there is none. */
    readonly upgrade?: string;
    /** `genie`: only a version Genie's own installer has is an update here ({@link updateTarget}), never merely what a vendor's list names. */
    readonly installer?: 'genie';
    /** What an update moves, when it is not the version the tool answers: Docker Desktop, and which one is here (Tynn #1241). */
    readonly product?: { readonly name: string; readonly installed: string };
    /** `broken` only (Tynn #698): what the health check found, in words. */
    readonly problem?: string;
    /** It was asked and did not answer in time (Tynn #1229): no version is known, and Check again is offered. */
    readonly unanswered?: true;
    /**
     * An agent CLI that Genie could not check (Tynn #1259): nothing is known of it, least of all that it is not there. `problem` has
     * why. Sent beside `unanswered`, so that a window of an older Genie offers Check again and never an install.
     */
    readonly unchecked?: true;
    /** It has not answered yet and is still being asked; whatever else is here is what was known before (Tynn #984). Never found by `probeTool`. */
    readonly checking?: true;
    /** `unknown` only: its vendor's list could not be read. `at`: when it last could, `null`: never (Tynn #984). */
    readonly notLooked?: { readonly at: number | null };
    /** `unknown` only: this copy has no source of newer versions, so none is ever looked for: a Git its package manager did not install (Tynn #984). */
    readonly noSource?: true;
    /** `broken` only: the health check found no such program. Absent = it is there and does not run. The one source for which of the two is said. */
    readonly missing?: true;
    /** `missing` only: the apps here that keep a copy of their own (Tynn #1229). */
    readonly ownCopies?: readonly string[];
    /** An agent CLI that runs and says it is signed out (Tynn #698): "Not signed in" and Log in, never Broken. */
    readonly signedOut?: boolean;
    /** An agent CLI with several copies on this machine (Tynn #1155): which one Genie runs, and the others. */
    readonly copies?: Pick<ProviderCopy, 'using' | 'path' | 'others'>;
    /** An agent CLI whose last update failed, still on the version it failed from (Tynn #1155): said once, with Retry. */
    readonly updateFailed?: { readonly version: string; readonly reason: string };
    /**
     * Docker on Linux (Tynn #970): its HEALTH beside its version, when it is not simply running. `not-running` and
     * `no-access` offer Start; `needs-login` is a group just added that this session does not have yet.
     */
    readonly daemon?: Exclude<DockerDaemon, 'running'>;
}

/** A row that is not there yet. `unanswered` beside it: a window of an older Genie offers Check again and never an install. */
export const stillChecking = (tool: string): ToolStatus => ({ tool, installed: null, latest: null, tone: 'unknown', source: null, unanswered: true, checking: true });

/** Why a check of a tool failed whose source did not answer. Its card says that by itself, so the page does not say it twice. */
export const COULD_NOT_LOOK = 'it could not look for newer versions';

/** "Up to date" by a list that could not be read again is not known (Tynn #984). An update an older list names is still one. */
export function byItsList(status: ToolStatus, list: { readonly at: number | null; readonly problem?: unknown } | null): ToolStatus {
    if (list === null || list.problem === undefined || status.installed === null || (status.tone !== 'up-to-date' && status.tone !== 'unknown') || status.unanswered || status.noSource) return status;
    return { ...status, tone: 'unknown', notLooked: { at: list.at } };
}

/** Whether the tool is on this machine, its version known or not: an agent CLI can be there and not run, or not answer (Tynn #1229). */
export const isHere = (t: Pick<ToolStatus, 'installed' | 'tone' | 'missing' | 'unanswered'>): boolean => t.installed !== null || t.unanswered === true || (t.tone === 'broken' && t.missing !== true);

/** The fault of a check that did not come to an answer (provider-health.ts `couldNotCheck`). */
export const NOT_CHECKED = 'not-checked';

/** The Toolchain row each agent provider's CLI is. */
const PROVIDER_TOOL: Readonly<Record<string, string>> = { claude: 'claude-code', codex: 'codex' };

/**
 * AN AGENT CLI'S ROW, FROM ITS HEALTH (Tynn #698): a CLI the health check found cannot run reads `broken`, with why, whatever
 * its version print said (an npm placeholder answers nothing; another copy on PATH answered 2.1.316). Signed out is a login
 * matter, not the tool's state: that row keeps its tone and is marked `signedOut` ("Not signed in", Log in).
 */
export function withProviderHealth<T extends ToolStatus>(statuses: readonly T[], health: ReadonlyArray<{ readonly provider: string; readonly installed: boolean; readonly signedIn: boolean | null; readonly words: string | null; readonly fault?: string | null; readonly ownCopies?: readonly string[]; readonly version?: string | null; readonly copy?: ProviderCopy } | null>): T[] {
    return statuses.map((plain) => {
        const found = health.find((h) => h !== null && PROVIDER_TOOL[h.provider] === plain.tool) ?? null;
        if (found === null) return plain;
        const { copy } = found;
        // The health check's answer is the one that counts: that the plain call ran out of time says nothing beside it.
        const { unanswered: _silent, problem: _why, ...told } = plain;
        const own = (plain.unanswered && (found.version || !found.installed) ? { ...told, tone: 'unknown' } : plain) as T;
        const status: T = copy && copy.others.length > 0 ? { ...own, copies: { using: copy.using, path: copy.path, others: copy.others } } : own;
        const problem = found.words ? { problem: found.words } : {};
        if (found.fault === NOT_CHECKED) return { ...plain, tone: 'unknown', unanswered: true, unchecked: true, ...problem };
        if (found.fault === 'no-answer') return { ...status, installed: null, tone: 'unknown', unanswered: true, ...problem };
        if (found.installed) {
            // The version of the program the AGENTS run (Tynn #734), not of whichever `claude` cmd.exe found first: with two copies
            // on one machine the row read the old one while the agent refused to start on it.
            const measured = found.version ?? null;
            const row: T = measured === null || measured === status.installed ? status : { ...status, installed: measured, tone: status.latest === null ? 'unknown' : compareVersions(status.latest, measured) > 0 ? 'update-available' : 'up-to-date' };
            return found.signedIn === false ? { ...row, signedOut: true } : row;
        }
        return { ...status, tone: 'broken', ...(found.fault === 'missing' ? { missing: true as const, installed: null, ...(found.ownCopies ? { ownCopies: found.ownCopies } : {}) } : {}), ...problem };
    });
}

/** What is known to be unsafe, per tool. Only PHP has a floor today (core/php-advisories.ts); the shape takes more. */
function advisoryFor(tool: string, installed: string): string | null {
    return tool === 'php' ? phpAdvisoryText(installed) : null;
}

/**
 * The badge. `unknown` when no source could name a latest — never `up-to-date` by default. A version under its
 * security floor is `security-update` BEFORE any comparison with "latest": the owner's PHP read "update available" for
 * three days of PHP2Shell, which is the wording of a nicety, not of a hole (the owner, 2026-10-22).
 */
export function toolStatus(p: ToolProbe): ToolStatus {
    const measured = p.installed === null ? undefined : p.measured;
    const choices = p.installed === null ? {} : {
        ...(p.choices?.patch ? { patch: p.choices.patch } : {}), ...(p.choices?.upgrade ? { upgrade: p.choices.upgrade } : {}),
        ...(p.choices ? { installer: 'genie' as const } : {}),
        ...(measured?.product ? { product: { name: measured.product, installed: measured.installed } } : {}),
    };
    // Tynn #1130: a tool whose lines are separate products (PHP, Node, Python) is only ever compared within its installed
    // line. A source that names another line (php.net's newest 8.6.0 for an 8.4, brew's python 3.14 for a 3.13) says
    // nothing about this line, so it is no "latest" here; that line is offered apart, as `upgrade`.
    const otherLine = p.installed !== null && p.latest !== null && !onInstalledLine(p.tool, p.installed, p.latest);
    const latest = otherLine ? null : p.latest;
    const source = otherLine ? null : p.source;
    const advisory = p.installed === null ? null : advisoryFor(p.tool, p.installed);
    if (advisory !== null) return { tool: p.tool, installed: p.installed, latest, tone: 'security-update', source, advisory, ...(p.tool === 'php' && p.installed !== null && phpGetsNoFixes(p.installed) ? { noFixes: true as const } : {}), ...choices };
    let tone: Tone;
    if (p.installed === null) tone = 'not-installed';
    // The patch Genie can install in this line is an update whatever the index said.
    else if (p.choices?.patch) tone = 'update-available';
    else if (latest === null) tone = 'unknown';
    else tone = compareVersions(latest, measured?.installed ?? p.installed) > 0 ? 'update-available' : 'up-to-date';
    if (p.installed === null && p.silent !== undefined) return { tool: p.tool, installed: null, latest, tone: 'unknown', source, unanswered: true, problem: p.silent };
    return { tool: p.tool, installed: p.installed, latest, tone, source, ...choices, ...(tone === 'unknown' && p.noSource ? { noSource: true as const } : {}) };
}

/**
 * THE VERSION AN UPDATE GOES TO, or `null`: there is none, and no Update is shown anywhere (Tynn #1241: Composer, npm, Cargo, Git
 * and Docker each had a blue "Update" with no newer version known). The Toolchain's cards, its problems and the launcher's Updates
 * window all ask here.
 *
 * A language Genie installs itself goes to a version Genie has: the patch on its line, or for one whose lines are one product (Go)
 * the newer line. Anything else goes to the newest its source names. Always newer than what is here, and on its line.
 */
export function updateTarget(t: ToolStatus): string | null {
    if (t.installed === null || t.tone === 'broken') return null;
    const behind = t.tone === 'update-available' || t.tone === 'security-update';
    const to = t.patch ?? (isLineBound(t.tool) ? undefined : t.upgrade) ?? (t.installer === 'genie' || !behind ? null : t.latest);
    if (to === null || !onInstalledLine(t.tool, t.installed, to)) return null;
    return compareVersions(to, t.product?.installed ?? t.installed) > 0 ? to : null;
}

/**
 * THE VENDORS' OWN INSTALLERS for the agent CLIs (Tynn #698), as the vendors document them: Claude Code's native installer
 * (code.claude.com/docs/en/setup) and Codex's standalone installer (github.com/openai/codex, README). Each is ONE argv of
 * constants: its script belongs to the shell it names, and nothing a person or an agent typed ever reaches it. No prompt can
 * wait: Genie closes their input (spawn-exec.ts), and Codex's installer answers its own questions "no" when input is
 * redirected. macOS is not supported by Genie right now.
 *
 * The vendor's https domain is trusted, as it is when a person runs the command by hand; nothing is pinned. What Genie adds
 * is that A DOWNLOAD THAT FAILS FAILS THE STEP (PR #1881 review). `curl … | sh` runs whatever arrived: a failed download is
 * an empty script that exits 0, and one cut short runs half an installer. So on Linux the installer is downloaded whole to a
 * temporary file, https only and TLS 1.2+, and run by the vendor's shell only when curl succeeded (`set -e`); the file goes
 * when the step ends. On Windows the vendor's `irm … | iex` stays, with the download made to stop on error and an empty
 * one refused, so powershell.exe exits non-zero; it holds no double quote, which Node and PowerShell quote differently.
 */
// `version` (Tynn #795): the installer is handed it as its argument, as the vendor documents (`… | bash -s <version>`,
// `& ([scriptblock]::Create((irm …))) <version>`). Only a PLAIN_VERSION reaches here (planCliUpdate refuses anything else).
function posixInstaller(url: string, shell: 'bash' | 'sh', version?: string): readonly string[] {
    return [shell, '-c', `set -eu; f="$(mktemp)"; trap 'rm -f "$f"' EXIT; curl --proto '=https' --tlsv1.2 -fsSL ${url} -o "$f"; ${shell} "$f"${version ? ` ${version}` : ''}`];
}
function windowsInstaller(url: string, version?: string): readonly string[] {
    return ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$installer = irm ${url} -ErrorAction Stop; if (-not $installer) { throw '${url} sent nothing' }; ${version ? `& ([scriptblock]::Create($installer)) ${version}` : '$installer | iex'}`];
}

/** A version an installer or `claude install` may be handed: digits and dots, an optional pre-release; nothing a shell reads. */
export const PLAIN_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;

export const VENDOR_INSTALLERS: Readonly<Record<string, { readonly name: string; readonly urls: { readonly win32: string; readonly linux: string }; readonly win32: readonly string[]; readonly linux: readonly string[]; readonly pinned?: { readonly win32: (version: string) => readonly string[]; readonly linux: (version: string) => readonly string[] } }>> = {
    'claude-code': {
        name: 'Claude Code',
        // code.claude.com/docs/en/setup, "Native Install": `irm https://claude.ai/install.ps1 | iex`, `curl -fsSL https://claude.ai/install.sh | bash`.
        urls: { win32: 'https://claude.ai/install.ps1', linux: 'https://claude.ai/install.sh' },
        win32: windowsInstaller('https://claude.ai/install.ps1'),
        linux: posixInstaller('https://claude.ai/install.sh', 'bash'),
        // Its installers take the version to install (code.claude.com/docs/en/setup, "Install a specific version").
        pinned: { win32: (v) => windowsInstaller('https://claude.ai/install.ps1', v), linux: (v) => posixInstaller('https://claude.ai/install.sh', 'bash', v) },
    },
    codex: {
        name: 'Codex',
        // github.com/openai/codex README: `irm https://chatgpt.com/codex/install.ps1 | iex`, `curl -fsSL https://chatgpt.com/codex/install.sh | sh`.
        urls: { win32: 'https://chatgpt.com/codex/install.ps1', linux: 'https://chatgpt.com/codex/install.sh' },
        win32: windowsInstaller('https://chatgpt.com/codex/install.ps1'),
        linux: posixInstaller('https://chatgpt.com/codex/install.sh', 'sh'),
    },
};

/**
 * The vendor installer's argv here, or why there is none. Its label names the vendor's URL, not the hardening around it.
 * `version` (Tynn #795): handed to an installer that takes one; one that does not installs its newest, which the caller
 * measures after and names.
 */
export function vendorInstaller(tool: string, platform: Platform, version?: string): { readonly argv: readonly string[]; readonly label: string } | { readonly refused: string } | null {
    const v = VENDOR_INSTALLERS[tool];
    if (!v) return null;
    if (platform === 'darwin') return { refused: `Genie does not support macOS yet, so it cannot install ${v.name} here` };
    if (version !== undefined && !PLAIN_VERSION.test(version)) return { refused: `${JSON.stringify(version)} is not a version Genie will hand to ${v.name}’s installer` };
    return { argv: version !== undefined && v.pinned ? v.pinned[platform](version) : v[platform], label: `${v.name}’s installer: ${v.urls[platform]}` };
}

/**
 * An Arch package name, as pacman's makepkg allows it (lowercase letters, digits, `@._+-`, not starting with `-` or
 * `.`), and short. Anything else never reaches a step: no option, no shell, no path.
 */
const ARCH_PACKAGE_NAME = /^[a-z0-9@_+][a-z0-9@._+-]{0,99}$/;

/**
 * THE PACMAN BATCH (Tynn #968): the sync, then the install of exactly these packages, `--needed` so a package already
 * current is left alone. The sync is safe only because the caller first checked, against a fresh copy of the same
 * databases (main/pacman.ts), that the transaction upgrades nothing else installed: no partial upgrade.
 */
export function pacmanSteps(pkgs: readonly string[]): { readonly steps: readonly ElevatedStep[] } | { readonly refused: string } {
    if (pkgs.length === 0) return { refused: 'nothing to install' };
    const bad = pkgs.find((p) => !ARCH_PACKAGE_NAME.test(p));
    if (bad !== undefined) return { refused: `${JSON.stringify(bad)} is not an Arch package name Genie will hand to pacman` };
    return { steps: [{ command: 'pacman', args: ['-Sy'] }, { command: 'pacman', args: ['-S', '--needed', '--noconfirm', ...pkgs] }] };
}

/**
 * THE WHOLE-SYSTEM UPDATE, THEN THE INSTALL (Tynn #785): what "Update system, then install" runs under ONE prompt, in
 * order; the elevated runner stops at a failed step, so a failed upgrade leaves the install undone. The upgrade is
 * `pacman -Syu` through Omarchy's documented guard bypass: /usr/bin/omarchy-update-pacman-guard refuses a direct system
 * upgrade unless OMARCHY_ALLOW_DIRECT_PACMAN=1, and `omarchy-update` cannot be a step here (a user-level script that asks
 * sudo itself and updates mise, themes and firmware for whoever runs it, where a step runs as root with an empty stdin).
 * On plain Arch the variable means nothing.
 */
export function pacmanSystemUpdateSteps(pkgs: readonly string[]): { readonly steps: readonly ElevatedStep[] } | { readonly refused: string } {
    const install = pacmanSteps(pkgs);
    if ('refused' in install) return install;
    return { steps: [{ command: 'env', args: ['OMARCHY_ALLOW_DIRECT_PACMAN=1', 'pacman', '-Syu', '--noconfirm'] }, install.steps[1]!] };
}

/**
 * What pacman installs for a tool: its package, and what Arch splits out that Genie needs with it. PHP: `php-cgi`, what
 * Genie runs a site with and how it finds the system PHP (main/php-versions.ts asks `php-cgi -v`); the toolchain row
 * 1125-195556-df6ca9 installed `php` alone and the card still read "not here".
 */
const PACMAN_ALSO: Readonly<Record<string, readonly string[]>> = { php: ['php-cgi'] };
export const pacmanPackages = (tool: string, pkg: string): string[] => [pkg, ...(PACMAN_ALSO[tool] ?? [])];

/** The packages a batch's `pacman -S` steps install: what the partial-upgrade check reads (main/pacman.ts). */
export function pacmanInstalls(steps: readonly ElevatedStep[]): string[] {
    return steps.filter((s) => s.command === 'pacman' && s.args[0] === '-S').flatMap((s) => s.args.slice(1).filter((a) => !a.startsWith('-')));
}

export type UpdatePlan =
    | { readonly command: string; readonly manager: PackageManager | 'rustup' | 'npm' | 'vendor' | 'composer'; readonly argv?: readonly string[] }
    /**
     * Tynn #973: run as administrator by the HOST (main/linux-elevation.ts), after the client the person clicked from asks
     * for the password naming `items`. `steps` are programs and their arguments; no pkexec, sudo or shell. `command` is
     * what the row shows.
     */
    | { readonly command: string; readonly manager: PackageManager; readonly elevated: true; readonly items: readonly string[]; readonly steps: readonly ElevatedStep[] }
    | { readonly refused: string };

/** A Linux plan's elevated steps, said as the row shows them. */
const asAdministrator = (steps: readonly ElevatedStep[]): string => `${steps.map((s) => [s.command, ...s.args].join(' ')).join(' && ')} (as administrator)`;

/** The update command for THIS platform, from Genie's own tables — never a guess. */
export function planUpdate(input: { tool: string; platform: Platform; packageManager: PackageManager | null }): UpdatePlan {
    const tool = HOST_TOOLS.find((t) => t.name === input.tool);
    if (!tool) return { refused: `${input.tool} is not a tool Genie manages` };
    // Codex updates by running its installer again; Claude Code by `claude update` (its own updater, any install kind).
    if (input.tool === 'codex') {
        const v = vendorInstaller(input.tool, input.platform)!;
        return 'refused' in v ? v : { command: v.label, argv: v.argv, manager: 'vendor' };
    }
    if (tool.ownUpdater?.manager === 'vendor' && input.platform === 'darwin') return { refused: `Genie does not support macOS yet, so it cannot update ${input.tool} here` };
    if (tool.ownUpdater) return { command: tool.ownUpdater.command, manager: tool.ownUpdater.manager };
    const pm = input.packageManager;
    if (pm === null) return { refused: `no package manager found on this machine to update ${input.tool} with` };
    const pkg = tool.packages[pm];
    if (!pkg) return { refused: `${pm} cannot update ${input.tool} on this machine` };
    switch (pm) {
        case 'winget':
            return { command: `winget upgrade --id ${pkg} --silent --accept-package-agreements --accept-source-agreements`, manager: pm };
        case 'brew':
            return { command: `brew upgrade ${pkg}`, manager: pm };
        // Tynn #973: not pkexec (omarchy-genie has polkitd and NO polkit agent, so it failed with no prompt anywhere), and
        // not a sudo of our own here: the host runs these steps after the person's password, asked in their client.
        case 'apt':
        case 'dnf': {
            if (!PACKAGE_NAME.test(pkg)) return { refused: `${pkg} is not a package name Genie will run as administrator` };
            const steps: ElevatedStep[] = pm === 'apt' ? [{ command: 'apt-get', args: ['install', '--only-upgrade', '-y', pkg] }] : [{ command: 'dnf', args: ['upgrade', '-y', pkg] }];
            return { command: asAdministrator(steps), manager: pm, elevated: true, items: [pkg], steps };
        }
        // pacman (Tynn #968): the same batch as an install; `--needed` leaves a current package alone.
        case 'pacman': {
            const pkgs = pacmanPackages(input.tool, pkg);
            const batch = pacmanSteps(pkgs);
            if ('refused' in batch) return batch;
            return { command: `pacman ${batch.steps[1]!.args.join(' ')}`, manager: pm, elevated: true, items: pkgs, steps: batch.steps };
        }
    }
}

/**
 * HOW A MISSING TOOL WOULD BE INSTALLED HERE — the exact argv, shown to the person BEFORE anything runs (their click on
 * it is the consent), from Genie's own tables and never a guess. The package manager Genie 1 used per platform: winget
 * on Windows, Homebrew on macOS, apt or dnf on Linux as elevated steps the host runs after Genie asks for the password in
 * the client the person clicked from (Tynn #973; `apt-get update` rides in the same prompt). npm-distributed
 * agent CLIs install with npm. `elevated` says a password will be asked for — never a surprise.
 */
export type InstallPlan =
    | { readonly argv: readonly string[]; readonly label: string; readonly manager: PackageManager | 'npm' | 'vendor'; readonly elevated: false }
    /** Tynn #973: run as administrator by the HOST, after the person's password is asked in their client naming `items`. */
    | { readonly steps: readonly ElevatedStep[]; readonly items: readonly string[]; readonly label: string; readonly manager: PackageManager; readonly elevated: true }
    | { readonly refused: string };

/** A package name Genie hands to a package manager as one argument; anything else is refused before anyone is asked. */
const PACKAGE_NAME = /^[a-z0-9][a-z0-9.+-]*$/;

/**
 * Docker on Linux (Tynn #970): the distro's engine, AND in the same prompt what makes it usable: enabled and started,
 * and `account` added to the docker group when it is not in it (core/docker-engine.ts). The package stays `items[0]`,
 * which the pacman preflight (#968) keys on. With no account to add, nothing is offered.
 */
export function planInstall(input: { tool: string; platform: Platform; packageManager: PackageManager | null; account?: DockerAccount }): InstallPlan {
    const plan = planPackageInstall(input);
    if (input.tool !== 'docker' || input.platform !== 'linux' || 'refused' in plan || !plan.elevated) return plan;
    if (!input.account) return { refused: 'Genie could not tell which account to add to the docker group, so it did not install Docker' };
    const service = dockerServiceSteps(input.account);
    if ('refused' in service) return service;
    const label = `${plan.label.replace(/ [(]as administrator[)]$/, '')} && ${service.steps.map((s) => [s.command, ...s.args].join(' ')).join(' && ')} (as administrator)`;
    return { ...plan, label, items: [...plan.items, ...service.items], steps: [...plan.steps, ...service.steps] };
}

function planPackageInstall(input: { tool: string; platform: Platform; packageManager: PackageManager | null }): InstallPlan {
    const tool = HOST_TOOLS.find((t) => t.name === input.tool);
    const prereq = PREREQUISITES.find((p) => p.name === input.tool);
    if (!tool && !prereq) return { refused: `${input.tool} is not a tool Genie manages` };
    if (prereq && prereq.platform !== input.platform) return { refused: `the ${prereq.label} is only needed on ${prereq.platform}` };
    // The agent CLIs: their vendor's installer (Tynn #698), never npm.
    const vendor = vendorInstaller(input.tool, input.platform);
    if (vendor !== null) return 'refused' in vendor ? vendor : { argv: vendor.argv, label: vendor.label, manager: 'vendor', elevated: false };
    if (tool?.ownUpdater?.manager === 'npm') return { refused: `${input.tool} comes with Node; install node and it is there` };
    if (tool?.ownUpdater?.manager === 'rustup') return { refused: `${input.tool} is installed with rustup (rustup.rs); once it is there, Genie keeps it updated` };
    const pm = input.packageManager;
    if (pm === null) return { refused: `no package manager found on this machine to install ${input.tool} with` };
    const pkg = (tool?.packages ?? prereq?.packages ?? {})[pm];
    if (!pkg) return { refused: `${pm} cannot install ${input.tool} on this machine` };
    switch (pm) {
        case 'winget': {
            const argv = ['winget', 'install', '--id', pkg, '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements'];
            return { argv, label: argv.join(' '), manager: pm, elevated: false };
        }
        case 'brew':
            return { argv: ['brew', 'install', pkg], label: `brew install ${pkg}`, manager: pm, elevated: false };
        // Tynn #973: elevated steps the host runs (no pkexec, no shell); apt's index refresh rides in the same prompt, because
        // installing against a stale index is the classic "no installation candidate".
        case 'apt':
        case 'dnf': {
            if (!PACKAGE_NAME.test(pkg)) return { refused: `${pkg} is not a package name Genie will run as administrator` };
            const steps: ElevatedStep[] = pm === 'apt' ? [{ command: 'apt-get', args: ['update'] }, { command: 'apt-get', args: ['install', '-y', pkg] }] : [{ command: 'dnf', args: ['install', '-y', pkg] }];
            return { steps, items: [pkg], label: asAdministrator(steps), manager: pm, elevated: true };
        }
        // pacman (Tynn #968): the sync and the install in one prompt, only after main/pacman.ts's partial-upgrade check.
        case 'pacman': {
            const pkgs = pacmanPackages(input.tool, pkg);
            const batch = pacmanSteps(pkgs);
            if ('refused' in batch) return batch;
            return { steps: batch.steps, items: pkgs, label: `pacman ${batch.steps[1]!.args.join(' ')} (as administrator)`, manager: pm, elevated: true };
        }
    }
}

/**
 * Known winget results, by HRESULT (genie#1306). winget exits with its HRESULT, which Node reads as an unsigned
 * (2316632084) or signed (-1978335212) number — the owner read "exited 2316632084" and learned nothing. Only codes named
 * by winget's own return-code list are worded; any other winget code is still said to be winget's, in hex.
 */
const WINGET_RESULTS: Readonly<Record<number, string>> = {
    0x8a150014: 'no installed package matched — winget did not install this copy',
    0x8a15002b: 'no applicable update was found',
};

/** An exit code in words: an HRESULT in hex (a winget one by name); an ordinary code as the number it is. */
export function exitWords(exitCode: number): string {
    if (exitCode >= 0 && exitCode <= 0x7fffffff) return `exited ${exitCode}`;
    const unsigned = exitCode >>> 0;
    const hex = `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
    const known = WINGET_RESULTS[unsigned];
    if (known) return `failed: winget says ${known} (${hex})`;
    return (unsigned & 0xffff0000) >>> 0 === 0x8a150000 ? `failed: winget error ${hex}` : `failed (${hex})`;
}

export type RepairOutcome =
    | { readonly kind: 'repaired'; readonly from: string | null; readonly to: string; readonly note?: string }
    | { readonly kind: 'unchanged'; readonly installed: string | null; readonly reason: string }
    | { readonly kind: 'unverified'; readonly reason: string };

/**
 * HONEST REPAIR. The outcome is the version MEASURED AFTER the command, never the command's exit
 * code: package managers exit 0 having done nothing, and exit non-zero having done the job.
 */
export function repairOutcome(input: { tool: string; wanted: string | null; before: string | null; after: string | null; exitCode: number }): RepairOutcome {
    const { tool, wanted, before, after, exitCode } = input;
    if (after === null) return { kind: 'unverified', reason: `${tool} could not be probed after the update; the result is unknown` };
    if (before !== null && compareVersions(after, before) === 0) {
        return { kind: 'unchanged', installed: after, reason: `the update command ${exitWords(exitCode)} but ${tool} still reports ${after}; nothing was changed` };
    }
    const notes: string[] = [];
    if (exitCode !== 0) notes.push(`the command ${exitWords(exitCode)} but ${tool} now reports ${after}`);
    if (wanted !== null && compareVersions(after, wanted) !== 0) notes.push(`wanted ${wanted}; the manager installed ${after}`);
    return { kind: 'repaired', from: before, to: after, ...(notes.length > 0 ? { note: notes.join('; ') } : {}) };
}

/**
 * THE TOOLCHAIN'S GROUPS (the owner, 2026-10-18: "the items managed by the toolchain should be grouped by their type").
 * Every tool in HOST_TOOLS is in exactly one; the surface draws one section per group, in this order. A tool not in the
 * table (a newer Genie's, read by an older one) goes under Other rather than vanishing.
 */
export type ToolGroup = 'languages' | 'package-managers' | 'version-control' | 'containers' | 'agents' | 'other';

export const TOOL_GROUPS: readonly { readonly group: Exclude<ToolGroup, 'other'>; readonly label: string; readonly tools: readonly string[] }[] = [
    { group: 'languages', label: 'Languages and runtimes', tools: ['php', 'node', 'python', 'go', 'rustc'] },
    { group: 'package-managers', label: 'Package managers', tools: ['composer', 'npm', 'cargo'] },
    { group: 'version-control', label: 'Version control', tools: ['git'] },
    { group: 'containers', label: 'Containers', tools: ['docker'] },
    { group: 'agents', label: 'Agent CLIs', tools: ['claude-code', 'codex'] },
];

export function groupTools<T extends { readonly tool: string }>(tools: readonly T[]): Array<{ group: ToolGroup; label: string; tools: T[] }> {
    const known = new Set(TOOL_GROUPS.flatMap((g) => g.tools));
    const out: Array<{ group: ToolGroup; label: string; tools: T[] }> = TOOL_GROUPS.map((g) => ({
        group: g.group,
        label: g.label,
        tools: tools.filter((t) => g.tools.includes(t.tool)).sort((a, b) => g.tools.indexOf(a.tool) - g.tools.indexOf(b.tool)),
    }));
    out.push({ group: 'other', label: 'Other', tools: tools.filter((t) => !known.has(t.tool)) });
    return out.filter((g) => g.tools.length > 0);
}

/**
 * What a row's badge says. `unknown` says nothing: it was Genie not knowing the newest version, never the tool's state,
 * and a badge reading "unknown" made a working tool look broken (the owner's screenshot, 2026-10-18).
 */
export function toneLabel(tone: Tone, noFixes = false): string | null {
    switch (tone) {
        case 'security-update':
            return noFixes ? 'Gets no security fixes' : 'Security update required';
        case 'update-available':
            return 'Update available';
        case 'up-to-date':
            return 'Up to date';
        case 'not-installed':
            return 'Not installed';
        case 'broken':
            return 'Broken';
        default:
            return null;
    }
}
