import { programLookupCache } from '../core/program-lookup.js';
import { pacmanCheck, type PacmanPending, type PacmanSync } from './pacman.js';
import { kernelRestartNote, systemUpdateItem, type SystemUpdateOffer } from '../core/pacman.js';
import { HOST_TOOLS, pacmanInstalls, pacmanSystemUpdateSteps, parseVersionOutput, planUpdate, platformArgv, repairOutcome, toolStatus, type PackageManager, type Platform, type RepairOutcome, type ToolStatus } from '../core/toolchain.js';
import { LANGUAGE_LABEL, genieUpdates, installableVersions, isLineBound, languageLine, updateChoices, type LanguageTool } from '../core/toolchain-update.js';
import { aptRow, brewRow, COMPOSER_VERSIONS, composerLatest, dnfRow, NO_SOURCE, notInstalledBy, npmLatest, npmLatestUrl, phpLatestFromLine, phpLatestFromReleases, rustLatest, wingetRow, type Latest, type Newest, type PackageRow } from '../core/toolchain-indexes.js';
import { isFeedLang, type FeedLang } from '../core/language-releases.js';
import { RUST_STABLE_CHANNEL } from '../core/rust-versions.js';
import { phpNetLineJson } from '../core/php-releases.js';
import type { Elevate } from '../core/elevation.js';

/**
 * THE MANAGED TOOLCHAIN (§6.6) — the main-side half, with the process runner INJECTED.
 *
 * `probeTools` asks every managed tool for its version and the index for the latest, and never
 * throws: a tool that is absent, unreadable or broken is `not-installed`; an index that is offline
 * leaves the tool `unknown` with its installed version intact. `shouldCheckUpdates`
 * (core/toolchain-indexes.ts) is the six-hour window: a panel open or a finished install decides whether THAT moment scans; nothing
 * ticks. `runUpdate` performs the planned
 * command as a binary + arguments (never through a shell) and judges the result by the version
 * measured AFTER — the core's honest-repair rule, applied.
 */

/**
 * Run a binary with argv (never a shell). `options.env` is added to the child's inherited environment for that call only
 * (rustup's homes, TC6b-2) — Genie's own environment is not changed. `timeoutMs`: this call's own limit, instead of the runner's.
 */
export type CommandRunner = (binary: string, args: readonly string[], options?: { readonly env?: Readonly<Record<string, string>>; readonly timeoutMs?: number }) => Promise<{ stdout: string; exitCode: number }>;
/**
 * The newest version of `tool` a source knows. `installed`, when there is one, is asked for (Tynn #1130): a tool whose
 * lines are separate products (core/toolchain-update.ts LINE_BOUND_TOOLS) is read for THAT line — PHP 8.4's newest patch,
 * not php.net's newest 8.6. `null`: its source did not answer; `NO_SOURCE`: this copy has none (Tynn #984).
 */
export type LatestIndex = (tool: string, installed?: string | null) => Promise<Newest | null>;

/** The version one tool reports here, or `null` (absent, broken, or silent). Windows `.cmd` shims go through `cmd.exe`. */
export async function probeInstalled(tool: (typeof HOST_TOOLS)[number], run: CommandRunner, platform: Platform = process.platform as Platform): Promise<string | null> {
    return (await askInstalled(tool, run, platform)).installed;
}

/** The same, and whether the tool was asked and ran out of time: that is no "not installed" (Tynn #1259). */
async function askInstalled(tool: (typeof HOST_TOOLS)[number], run: CommandRunner, platform: Platform): Promise<{ readonly installed: string | null; readonly silent?: string }> {
    // What was put there since stands before what was found a moment ago, on the same PATH (Tynn #1396).
    programLookupCache.clear();
    try {
        // `go version` is the one banner not behind `--version`; its probe lists both so the registry
        // test can see the flag, and the real call drops it.
        const args = tool.probe.args.length > 1 ? tool.probe.args.filter((a) => a !== '--version') : tool.probe.args;
        const [binary, argv] = platformArgv(tool.probe.binary, args, platform);
        const r = await run(binary, argv);
        return { installed: parseVersionOutput(tool.name, r.stdout) };
    } catch (error) {
        if ((error as { code?: unknown } | null)?.code !== 'ETIMEDOUT') return { installed: null };
        return { installed: null, silent: `\`${[tool.probe.binary, ...tool.probe.args].join(' ')}\` did not answer in time.` };
    }
}

export async function probeTools(run: CommandRunner, latest: LatestIndex, platform: Platform = process.platform as Platform): Promise<ToolStatus[]> {
    return Promise.all(HOST_TOOLS.map((tool) => probeOneTool(tool, run, latest, platform)));
}

/** ONE tool's status (Tynn #714: the "Check for updates" run asks one at a time). `null` for a name Genie does not manage. */
export async function probeToolNamed(name: string, run: CommandRunner, latest: LatestIndex, platform: Platform = process.platform as Platform): Promise<ToolStatus | null> {
    const tool = HOST_TOOLS.find((t) => t.name === name);
    return tool ? probeOneTool(tool, run, latest, platform) : null;
}

async function probeOneTool(tool: (typeof HOST_TOOLS)[number], run: CommandRunner, latest: LatestIndex, platform: Platform): Promise<ToolStatus> {
    const { installed, silent } = await askInstalled(tool, run, platform);
    let said: Newest | null = null;
    try {
        said = await latest(tool.name, installed);
    } catch {
        said = null;
    }
    const idx = said !== null && 'version' in said ? said : null;
    // A language Genie installs itself here (genie#1306): which versions it can move to — the patch first.
    const choices = installed !== null && genieUpdates(tool.name, platform) ? updateChoices(tool.name, installed, installableVersions(tool.name), installableVersions(tool.name, true)) : undefined;
    return toolStatus({ tool: tool.name, installed, ...(silent !== undefined ? { silent } : {}), latest: idx?.version ?? null, source: idx?.source ?? null, ...(choices ? { choices } : {}), ...(said !== null && 'none' in said ? { noSource: true as const } : {}), ...(idx?.installed ? { measured: { installed: idx.installed, ...(idx.product ? { product: idx.product } : {}) } } : {}) });
}

/** What the "latest" lookup needs: the runner, the two fetches for the vendors' lists, the platform, and its package manager. */
export interface LatestIndexPorts {
    readonly run: CommandRunner;
    readonly fetchJson: (url: string) => Promise<unknown>;
    readonly fetchText: (url: string) => Promise<string>;
    readonly platform: Platform;
    readonly packageManager: () => Promise<PackageManager | null>;
    /** The newest Genie can install of a language: the list its page and its installer use (Tynn #984). `undefined`: it installs none here. */
    readonly languages: (lang: FeedLang, installed: string | null) => Promise<Latest | null | undefined>;
}

/**
 * A package manager's own row for one package: installed, and the newest it would update to. `NO_SOURCE`: it does not have it installed
 * (a Git from somewhere else). `null`: it could not say. Only read: `--source winget` leaves the Store out, whose terms it would stop to ask about.
 *
 * It cannot wait on a question: winget's source agreements (asked once, on a fresh account) are accepted, the runner gives a command no
 * input, and each call ends at {@link PACKAGE_ROW_LIMIT_MS}: the answer is then "not known".
 */
const PACKAGE_ROW_LIMIT_MS = 20_000;
async function packageRow(manager: PackageManager, pkg: string, runner: CommandRunner): Promise<PackageRow | typeof NO_SOURCE | null> {
    const run: CommandRunner = (binary, args, options) => runner(binary, args, { ...options, timeoutMs: PACKAGE_ROW_LIMIT_MS });
    switch (manager) {
        case 'winget': {
            const said = await run('winget', ['list', '--id', pkg, '--exact', '--source', 'winget', '--accept-source-agreements']);
            return notInstalledBy(manager, said) ? NO_SOURCE : wingetRow(said.stdout, pkg);
        }
        case 'brew': {
            const said = await run('brew', ['info', '--json=v2', pkg]);
            return notInstalledBy(manager, said) ? NO_SOURCE : brewRow(said.stdout);
        }
        case 'apt': {
            const said = await run('apt-cache', ['policy', pkg], { env: { LC_ALL: 'C' } });
            return notInstalledBy(manager, said) ? NO_SOURCE : aptRow(said.stdout);
        }
        case 'dnf': {
            const here = await run('rpm', ['-q', '--qf', '%{VERSION}\n', pkg], { env: { LC_ALL: 'C' } });
            if (here.exitCode !== 0) return notInstalledBy(manager, here) ? NO_SOURCE : null;
            return dnfRow(here.stdout, (await run('dnf', ['-q', 'repoquery', '--latest-limit=1', '--qf', '%{version}\n', pkg])).stdout);
        }
        // pacman's is Genie's fresh copy of the repositories (main/pacman.ts withPacmanLatest).
        case 'pacman': return null;
    }
}

/** Docker Desktop is the package on Windows and macOS: its number is 4.x, the engine's (`docker --version`) 29.x. */
const DOCKER_DESKTOP = 'Docker Desktop';
const isDockerDesktop = (tool: string, manager: PackageManager | null): manager is 'winget' | 'brew' => tool === 'docker' && (manager === 'winget' || manager === 'brew');

/**
 * Where "latest" comes from, per tool. An unreachable or unreadable source yields null — the honest `unknown`.
 *
 * Each source names the newest for a CURRENT tool as well (Tynn #1241, core/toolchain-indexes.ts), and is the one that tool's update
 * uses: the vendor's list for what Genie or the vendor's own updater updates, the package manager's row for the rest.
 */
export function latestIndex(ports: LatestIndexPorts): LatestIndex {
    // rustc and cargo are one release and are asked for at the same moment: one download answers both.
    let rust: Promise<Latest | null> | null = null;
    const rustNow = () => (rust ??= ports.fetchText(RUST_STABLE_CHANNEL).then(rustLatest).finally(() => { rust = null; }));
    return async (tool, installed) => {
        try {
            // Tynn #1130: an installed PHP is read for its line (php.net's per-line list), as each language's list is.
            if (tool === 'php' && installed) return phpLatestFromLine(await ports.fetchJson(phpNetLineJson(languageLine('php', installed))), languageLine('php', installed));
            if (tool === 'php') return phpLatestFromReleases(await ports.fetchJson('https://www.php.net/releases/index.php?json'));
            if (isFeedLang(tool) && genieUpdates(tool, ports.platform)) return await ports.languages(tool, installed ?? null) ?? null;
            if (tool === 'composer') return composerLatest(await ports.fetchJson(COMPOSER_VERSIONS));
            if (tool === 'rustc' || tool === 'cargo') {
                const known = await ports.languages('rust', installed ?? null);
                return known === undefined ? await rustNow() : known;
            }
            const def = HOST_TOOLS.find((t) => t.name === tool);
            if (!def) return null;
            const npmUrl = tool === 'npm' ? npmLatestUrl('npm') : def.npmPackage ? npmLatestUrl(def.npmPackage) : null;
            if (npmUrl !== null) return npmLatest(await ports.fetchJson(npmUrl));
            const manager = await ports.packageManager();
            const pkg = manager === null ? undefined : def.packages[manager];
            if (manager === null || !pkg) return NO_SOURCE;
            const row = await packageRow(manager, pkg, ports.run);
            return row === null || 'none' in row ? row : { version: row.latest, installed: row.installed, source: manager, ...(isDockerDesktop(tool, manager) ? { product: DOCKER_DESKTOP } : {}) };
        } catch {
            return null;
        }
    };
}

/**
 * Split a planned command line into binary + args. The plans are Genie's own tables, so the split is plain whitespace;
 * on Windows an npm-distributed update goes through `cmd.exe` (npm is `npm.cmd`, which `execFile` cannot start).
 */
function argv(command: string, platform: Platform): [string, string[]] {
    const [binary, ...args] = command.split(/\s+/);
    return platformArgv(binary!, args, platform);
}

/**
 * genie#1306 — what updating a LANGUAGE needs: Genie's own installer for it (checksum-verified, into its own directory)
 * and the `current/<lang>` default link. `progress` is the row's step, shown while it runs.
 */
export interface LanguageUpdatePorts {
    install(tool: LanguageTool, version: string): Promise<{ readonly kind: 'installed' | 'already-installed' } | { readonly kind: 'refused' | 'not-installed'; readonly reason: string }>;
    setDefault(tool: LanguageTool, version: string): { readonly kind: 'set' | 'cleared' } | { readonly kind: 'refused'; readonly reason: string };
    progress?(step: string | null): void;
}

/**
 * THE UPDATE. A language Genie manages on this OS (php, node, python, go) — given `languages` — is Genie's own install of
 * the target version, then the default switched to it, then MEASURED: `<lang>` must answer the new version. It never
 * runs a package manager: the owner's languages were Genie-managed, and `winget upgrade` answered "no installed package"
 * (Genie 1, v0.7.0-beta.342 toolchain-adapters.ts engineToolFor: a language goes through the engine installer). With no
 * version asked for, the patch in the installed line is the target. Every other tool keeps its package-manager plan.
 */
export async function runUpdate(
    tool: string,
    where: { platform: Platform; packageManager: PackageManager | null; pacman?: PacmanSync | undefined },
    run: CommandRunner,
    wanted: string | null,
    languages?: LanguageUpdatePorts,
    /** Tynn #973: the host's elevation, bound to the client that clicked; absent = an elevated plan is refused with why. */
    elevate?: Elevate,
    /**
     * Tynn #785: `systemUpdate`, the person's go-ahead to update the whole system first (pacman, a system behind its
     * repositories); `progress`, the row's step while it runs.
     */
    options: { readonly systemUpdate?: boolean; readonly progress?: ((step: string | null) => void) | undefined } = {},
): Promise<RepairOutcome | { kind: 'refused'; reason: string; systemUpdate?: SystemUpdateOffer }> {
    if (languages && genieUpdates(tool, where.platform)) return updateLanguage(tool, where.platform, run, wanted, languages);
    const plan = planUpdate({ tool, platform: where.platform, packageManager: where.packageManager });
    if ('refused' in plan) return { kind: 'refused', reason: plan.refused };
    if ('elevated' in plan && !elevate) return { kind: 'refused', reason: `updating ${tool} needs the administrator password, and no Genie window is connected to ask for it; nothing was updated` };
    const def = HOST_TOOLS.find((t) => t.name === tool)!;
    // pacman (Tynn #968): the sync rule's check, against Genie's fresh copy of the repositories, before anyone is asked.
    // Tynn #785: a system behind its repositories is refused WITH the offer to update it first (no dead end); with the
    // person's go-ahead the whole-system upgrade runs first, then this update, under one prompt.
    let behind: readonly PacmanPending[] = [];
    if ('elevated' in plan && plan.manager === 'pacman') {
        if (!where.pacman) return { kind: 'refused', reason: `Genie has no copy of Arch's package databases to check updating ${tool} against; nothing was updated` };
        const checked = await pacmanCheck(where.pacman, tool, pacmanInstalls(plan.steps), 'update', options.systemUpdate === true);
        if ('refused' in checked) return { kind: 'refused', reason: checked.refused, ...(checked.offer ? { systemUpdate: checked.offer } : {}) };
        behind = checked.behind;
    }
    // Docker Desktop is judged by Docker Desktop's number (Tynn #1241): an update that ships the same engine did change something.
    const desktop = where.packageManager;
    const desktopNow = async () => {
        const row = isDockerDesktop(tool, desktop) ? await packageRow(desktop, def.packages[desktop]!, run).catch(() => null) : null;
        return row !== null && 'installed' in row ? row.installed : null;
    };
    const desktopBefore = await desktopNow();
    const before = desktopBefore ?? await probeInstalled(def, run, where.platform);
    if ('elevated' in plan) {
        const whole = behind.length > 0 ? pacmanSystemUpdateSteps(pacmanInstalls(plan.steps)) : null;
        if (whole && 'refused' in whole) return { kind: 'refused', reason: whole.refused };
        if (whole) options.progress?.(`Updating the system (${behind.length} package${behind.length === 1 ? '' : 's'}), then updating ${tool} — Genie will ask for your password`);
        // The plan's own steps, its bare sync replaced by the whole-system upgrade.
        const batch = whole
            ? { title: `Update the system, then update ${tool}`, items: [systemUpdateItem(behind), ...plan.items], steps: [whole.steps[0]!, ...plan.steps.filter((st) => !(st.command === 'pacman' && st.args.length === 1 && st.args[0] === '-Sy'))] }
            : { title: `Update ${tool}`, items: plan.items, steps: plan.steps };
        const r = await elevate!(batch);
        if (r.kind === 'refused') return { kind: 'refused', reason: r.reason };
        // The upgrade failed: the runner stopped there, so the update never ran. pacman's own words.
        if (whole && r.failedStep === 0) return { kind: 'refused', reason: `the system update (pacman -Syu) exited ${r.exitCode}${lastLine(r.output)}, so ${tool} was not updated` };
        const after = await probeInstalled(def, run, where.platform);
        const outcome = repairOutcome({ tool, wanted, before, after, exitCode: r.exitCode });
        const restart = kernelRestartNote(behind);
        return restart && outcome.kind === 'repaired' ? { ...outcome, note: 'note' in outcome && outcome.note ? `${outcome.note}; ${restart}` : restart } : outcome;
    }
    // A vendor installer is one argv of constants (its pipe is its shell's); every other plan is a plain command line.
    const [binary, args] = plan.argv ? [plan.argv[0]!, [...plan.argv.slice(1)]] : argv(plan.command, where.platform);
    let exitCode: number;
    try {
        exitCode = (await run(binary, args)).exitCode;
    } catch (error) {
        exitCode = -1;
        void error;
    }
    const after = desktopBefore !== null ? await desktopNow() : await probeInstalled(def, run, where.platform);
    return repairOutcome({ tool, wanted, before, after, exitCode });
}

const sentence = (text: string): string => text.replace(/[. ]+$/, '');

/** A command's last line of output, quoted, for a reason; nothing when it printed nothing. */
const lastLine = (text: string): string => {
    const line = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    return line ? ` (“${line.slice(0, 200)}”)` : '';
};

async function updateLanguage(tool: LanguageTool, platform: Platform, run: CommandRunner, wanted: string | null, ports: LanguageUpdatePorts): Promise<RepairOutcome | { kind: 'refused'; reason: string }> {
    const label = LANGUAGE_LABEL[tool];
    const def = HOST_TOOLS.find((t) => t.name === tool)!;
    const offered = installableVersions(tool);
    if (wanted !== null && !offered.includes(wanted)) return { kind: 'refused', reason: `Genie has no installer for ${label} ${wanted}; it can install ${offered.join(', ')}` };
    const before = await probeInstalled(def, run, platform);
    const choices = before === null ? null : updateChoices(tool, before);
    // Tynn #1130: a line-bound language's update is the patch in its line, never another line: installing 8.6 and making
    // it what `php` means moves every site and worker on 8.4 to a different release. Another line is an Install beside it.
    const line = before !== null && isLineBound(tool) ? languageLine(tool, before) : null;
    if (line !== null && wanted !== null && languageLine(tool, wanted) !== line) {
        return { kind: 'refused', reason: `${label} ${wanted} is another line, not an update of ${label} ${line}; install it beside ${before} from ${label}'s versions, and move a site to it when it is ready` };
    }
    const target = wanted ?? choices?.patch ?? (line !== null ? null : choices?.upgrade ?? null);
    if (target === null) return { kind: 'refused', reason: `${label} ${before} is the newest ${line !== null ? `${label} ${line} ` : ''}Genie installs; there is nothing to update to` };
    const say = (step: string | null) => ports.progress?.(step);
    try {
        say(`Downloading and verifying ${label} ${target}`);
        const installed = await ports.install(tool, target);
        if (installed.kind === 'refused' || installed.kind === 'not-installed') {
            return { kind: 'unchanged', installed: before, reason: `${label} ${target} could not be installed: ${sentence(installed.reason)}` };
        }
        say(`Switching ${tool} to ${target}`);
        const set = ports.setDefault(tool, target);
        if (set.kind === 'refused') return { kind: 'unchanged', installed: before, reason: `${label} ${target} is installed, but it could not be made the default: ${sentence(set.reason)}` };
        say(`Checking that ${tool} answers ${target}`);
        const after = await probeInstalled(def, run, platform);
        if (after === null) return { kind: 'unverified', reason: `${label} ${target} is installed and is the default, but ${tool} did not answer afterwards` };
        if (after !== target) {
            return { kind: 'unchanged', installed: after, reason: `${label} ${target} is installed and is Genie's default, but ${tool} still answers ${after}: another ${label} comes first on PATH` };
        }
        return { kind: 'repaired', from: before, to: after };
    } finally {
        say(null);
    }
}
