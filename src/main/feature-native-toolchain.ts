import { adoptWindowEnv } from './session-engine-server.js';
import { sizeOf } from './dir-size.js';
import { runCliRepair, runCliUpdate } from './cli-repair.js';
import { occupiedRefusal } from '../core/cli-repair.js';
import { opensDesktopApp } from '../core/provider-program.js';
import { CliUpdateFailures, recordedCliUpdate, withUpdateFailures } from './cli-update-failures.js';
import { cliVersion } from '../core/startup-updates.js';
import { writeCliUpdateMark } from './cli-update-marks.js';
import { execFileRunner, probeToolLive, execFileText } from './toolchain-runner.js';
import { latestIndex, probeInstalled, runUpdate, type CommandRunner, type LanguageUpdatePorts, type LatestIndex } from './toolchain-prober.js';
import { pacmanDbPath, pacmanSync, withPacmanLatest } from './pacman.js';
import type { SavedPath } from './saved-path.js';
import { byItsList, HOST_TOOLS, planInstall, repairOutcome, stillChecking, withProviderHealth, type PackageManager, type Platform } from '../core/toolchain.js';
import { applyPlaywrightEnv, checkAndRepair, detectPackageManager, rememberedPackageManager, ensurePhpCaBundle, installTool, nodeToolchainFs, phpCaBundleNow, phpWorkerEnv, preferGenieNode, processEnv, refreshPersistedPath, restoreToolchainEnv, toolchainPaths, type ToolchainOpsPorts } from './toolchain-ops.js';
import { GenieComposer, nodeComposerPorts } from './composer-tool.js';
import { composerDirs } from '../core/php-composer.js';
import { listDefaults, nodeLinkFs, restoreComposerPath, restoreDefaultsEnv, setDefault } from './toolchain-defaults.js';
import { applyMachinePath, machinePathStatus, nodeMachinePathFs, removeMachinePath, type MachinePathPorts } from './machine-path.js';
import { DEFAULT_LANGS, defaultPathEntries, LANG_LABEL, type DefaultLang } from '../core/toolchain-defaults.js';
import { addedPackages, isInside, patchFailuresFile, patchMarksFile, PatchReplacer, type PatchRemoval, type PatchReplacePorts } from './patch-replace.js';
import { goVersionsRoot, installGoVersion, listGoVersions, managedGo, removeGoVersion, type GoVersionsPorts } from './go-versions.js';
import { installPythonVersion, listPythonVersions, managedPython, pythonVersionsRoot, removePythonVersion, type PythonVersionsPorts } from './python-versions.js';
import { dotnetVersionsRoot, installDotnetVersion, listDotnetVersions, managedDotnet, removeDotnetVersion, type DotnetVersionsPorts } from './dotnet-versions.js';
import { installRustVersion, listRustVersions, managedRust, removeRustVersion, rustVersionsRoot, type RustVersionsPorts } from './rust-versions.js';
import { installRubyVersion, listRubyVersions, managedRuby, removeRubyVersion, rubyVersionsRoot, type RubyVersionsPorts } from './ruby-versions.js';
import { installPlaywrightBrowsers, latestPlaywright, listPlaywrightBrowsers, nodePlaywrightFs, type PlaywrightBrowsersPorts } from './playwright-browsers.js';
import { installJavaVersion, javaVersionsRoot, listJavaVersions, managedJava, removeJavaVersion, type JavaVersionsPorts } from './java-versions.js';
import { installNodeVersion, listNodeVersions, managedNode, nodeVersionsRoot, removeNodeVersion, type NodeVersionsPorts } from './node-versions.js';
import { httpFetchOver, installPhpRuntime, installPhpVersion, listPhpVersions, managedPhp, nodePhpVersionsFs, phpVersionsRoot, refreshAllManagedInis, refreshManagedIni, removePhpVersion, resolvePhpCgi, type PhpCaPort, type PhpCgiPorts, type PhpVersionsPorts, type SitePin, type PhpVersionsView } from './php-versions.js';
import { availableParallelism, userInfo } from 'node:os';
import { dockerAccount, probeDockerHealth, startDocker, withDockerHealth } from './docker-engine.js';
import type { ToolStatus } from '../core/toolchain.js';
import type { Newest } from '../core/toolchain-indexes.js';
import type { PatchOutcome } from '../core/patch-line.js';
import { eachLanguage, langLane, laneToolchain, PACKAGES } from './toolchain-lanes.js';
import { ended } from './spawn-exec.js';
import type { WorkLanes } from './work-lanes.js';
import { runtimeDir, userHome } from './paths.js';
import { join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { PhpCacheKeeper } from './php-cache.js';
import { PhpReleaseFeed } from './php-release-feed.js';
import { LanguageReleaseFeed } from './language-release-feed.js';
import { Soon } from './newest-soon.js';
import type { DownloadLimits } from './feature-download.js';
import { FEED_LANGS, VENDOR, isFeedLang, VENDOR_HOSTS, newestOfLines, offerLine, type FeedLang, type FeedMachine, type ListState } from '../core/language-releases.js';
import { dllVersion, ensureVcRuntimeAtLeast } from './vc-runtime.js';
import { applyDuePhpUpdates, PhpPatchNotices, type PhpPatchSite } from './php-patch-keeper.js';
import type { FeaturePorts } from './feature-ipc.js';
import type { ProviderHealthBook } from './provider-health.js';
import type { ToolchainActivity } from '../core/toolchain-risk.js';

/** How long a look at all tools waits for one of them: its program's answer, an agent CLI's health, and the few seconds for its newest. */
const LOOK_MS = 6_000;
/** `work`, but no longer than this. */
async function inTime(work: Promise<unknown>, ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer));
}

/** Real native planners moved from the window. Stores and service graphs are supplied by genie-host. */
export function nativeFeatureToolchain(deps: { home: string; providerHealth: ProviderHealthBook;
    /**
     * Which work waits for which (Tynn #1369, main/toolchain-lanes.ts): one for the whole host, handed to every toolchain it makes.
     * Absent = nothing waits (a test's own).
     */
    lanes?: WorkLanes;
    /** Tynn #1245: a removed PHP version's cache files go with it. Absent = genie-host's next look finds them. */
    phpCache?: Pick<PhpCacheKeeper, 'drop'>;
    activity(): Promise<ToolchainActivity>; busy(step: string | null): void; download(url: string, limits?: DownloadLimits): Promise<Response>;
    /** A vendor's list of versions, read behind the page, came to something else than it showed (Tynn #984). */
    languagesChanged?(langs: readonly FeedLang[]): void;
    /** What is newest of a tool came after the page had stopped waiting for it (Tynn #984): its row is to be read again. */
    newestCame?(tool: string): void;
    /** Said once per change of how a list stands. */
    log?(line: string): void;
    /** Tynn #1067: genie-host's drain of a provider's running agents around its CLI's update. Absent = such an update is refused. */
    cliDrain?: NonNullable<FeaturePorts['toolchain']>['cliDrain'];
    /** Genie's Composer came or moved by itself after a PHP became the default (Tynn #1396). Absent = it only comes at the next pass. */
    composerChanged?(): void;
    /** Tynn #1163: a scan's own run of an agent CLI (`claude --version`) takes its turn with that CLI's updates. Absent = at once. */
    cliReading?: <T>(provider: string, read: () => Promise<T>) => Promise<T>;
    /** What is not found is looked for once more on the PATH Windows has saved (saved-path.ts). Absent = on Genie's own PATH alone. */
    savedPath?: SavedPath;

    /**
     * PHP security patches within a line (Tynn #1066, main/php-patch-keeper.ts): the php sites, their restart, the
     * person's Deck items and the agents' mail. Absent = a pass installs and moves the default, and tells nobody.
     */
    phpPatch?: { sites(): readonly PhpPatchSite[]; notices: PhpPatchNotices; tellAgents(workspaceId: string, subject: string, text: string): Promise<void>; log?(line: string): void;
        /** The PHP list after a pass changed it (a patch installed, php.net's catalog moved): every window's Toolchain shows it. */
        changed?(view: PhpVersionsView): void };
    /**
     * A new patch takes the older one's place (Tynn #1237, main/patch-replace.ts): the php sites and their move, what runs from a
     * folder. Absent (host start, before the sites are known) = nothing is removed.
     */
    patches?: Pick<PatchReplacePorts, 'sites' | 'moveSite' | 'restartUsers' | 'inUse' | 'set' | 'environments' | 'log'> }): NonNullable<FeaturePorts['toolchain']> {
    const { providerHealth } = deps;
    // Tynn #970: Docker on Linux is a HEALTH beside its version, read as the user Genie runs as.
    const linuxUser = () => userInfo().username;
    const withDocker = async (statuses: ToolStatus[]): Promise<ToolStatus[]> => process.platform === 'linux' && statuses.some((s) => s.tool === 'docker' && s.installed !== null)
        ? withDockerHealth(statuses, await probeDockerHealth(execFileRunner, linuxUser()))
        : statuses;
    const toolchainDataDir = () => join(deps.home, 'genie2-toolchain');
    // What an install runs and fetches ends with it, when the person ends it.
    const lanes = deps.lanes;
    const inLane = <T>(lane: string, says: string, run: () => Promise<T>): Promise<T> => (lanes ? lanes.run({ lanes: [lane], says, run }) : run());
    const theirSignal = (): DownloadLimits => { const signal = lanes?.signal(); return signal ? { signal } : {}; };
    /** One that was ended says so, wherever it was. */
    const unlessEnded = async <T extends { readonly ok: boolean }>(get: Promise<T>): Promise<T | { ok: false; error: string }> => { const signal = lanes?.signal(), got = await get; return !got.ok && signal?.aborted ? { ok: false, error: ended().message } : got; };
    const endable = (fetched: ReturnType<typeof httpFetchOver>): ReturnType<typeof httpFetchOver> => ({ bytes: (url) => unlessEnded(fetched.bytes(url)), text: (url) => unlessEnded(fetched.text(url)) });
    const httpFetch = endable(httpFetchOver((url) => deps.download(url, theirSignal())));
    /** What is newest, asked while the page waits: a dead line holds it 10 seconds, not an installer's half hour. */
    const askNewest = (url: string) => deps.download(url, { timeoutMs: 10_000 });
    // WHICH VERSIONS OF A LANGUAGE THERE ARE IS ITS VENDOR'S TO SAY (Tynn #984): its lists and its files, from its own hosts alone.
    const vendorFetch = Object.fromEntries(FEED_LANGS.map((lang) => [lang, endable(httpFetchOver(url => deps.download(url, { hosts: VENDOR_HOSTS[lang], ...theirSignal() })))])) as Record<FeedLang, ReturnType<typeof httpFetchOver>>;
    const languageListsFile = join(toolchainDataDir(), 'language-releases.json');
    const languageFeed = new LanguageReleaseFeed({
        platform: process.platform as FeedMachine['platform'], arch: process.arch === 'arm64' ? 'arm64' : 'x64', now: Date.now,
        fetch: (lang, url) => deps.download(url, { hosts: VENDOR_HOSTS[lang] }),
        changed: (lang) => deps.languagesChanged?.([lang]),
        ...(deps.log ? { log: deps.log } : {}),
        store: {
            read: () => (existsSync(languageListsFile) ? readFileSync(languageListsFile, 'utf8') : null),
            write: (text) => { mkdirSync(toolchainDataDir(), { recursive: true }); writeFileSync(languageListsFile, text, 'utf8'); },
        },
    });
    const listed = async <T extends object>(lang: FeedLang, view: () => Promise<T>): Promise<T & { readonly list?: ListState }> => {
        await languageFeed.ready(lang);
        const shown = await view(), list = languageFeed.state(lang);
        return list === null ? shown : { ...shown, list };
    };
    /** An install; when it came to nothing because its vendor has taken that version back since, it says so. */
    const fromVendor = async <T extends { readonly kind: string }>(lang: FeedLang, version: string, install: () => Promise<T>): Promise<T> => {
        await languageFeed.ready(lang);
        const outcome = await install();
        if (outcome.kind !== 'not-installed' || lanes?.signal()?.aborted) return outcome;
        await languageFeed.read([lang]);
        const line = offerLine(lang, version), now = newestOfLines(lang).find((o) => o.line === line)?.version;
        if (languageFeed.state(lang)?.problem !== undefined || now === undefined || now === version) return outcome;
        return { ...outcome, reason: `${LANG_LABEL[lang]} ${version} is no longer offered by ${VENDOR[lang]}, which has ${now} now; ${(outcome as unknown as { reason: string }).reason}` };
    };
    /**
     * HOW OFTEN SOMETHING WAS INSTALLED, UPDATED, TAKEN AWAY OR MADE THE DEFAULT (Tynn #984). What a program answered before the last time
     * says what was here then: such a row is read again, and never takes the place of the newer one.
     */
    let changes = 0;
    /** Genie's own look after its Composer, by itself: it changes that row alone. A silent Codex was asked for a second minute over it (Tynn #1769). */
    let composerPasses = 0;
    const changesFor = (tool: string): number => changes + (tool === 'composer' ? composerPasses : 0);
    const composerPass = async () => { try { return await composer.pass(); } finally { composerPasses += 1; } };
    const afterwards = async <T>(work: () => Promise<T>): Promise<T> => { try { return await work(); } finally { changes += 1; } };
    const packageManager = rememberedPackageManager(() => detectPackageManager(process.platform as Platform, execFileRunner));
    // Arch's sync databases, Genie's own copy (Tynn #968): one for the cards' "latest" and the installs' check.
    const pacman = pacmanSync({ run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: 120_000, ...(options?.env ? { env: options.env } : {}) }), dbPath: pacmanDbPath(toolchainDataDir()) });
    const latestOf = withPacmanLatest(latestIndex({ run: execFileRunner, fetchJson: async url => (await askNewest(url)).json(), fetchText: async url => (await askNewest(url)).text(), platform: process.platform as Platform, packageManager, languages: (lang, installed) => languageFeed.latest(lang, installed) }), { packageManager, sync: pacman });
    // Composer's newest is the newest the PHP here can run (Tynn #1396).
    const latestFor: typeof latestOf = async (tool, installed) => {
        if (!composerIsGenies(tool)) return latestOf(tool, installed);
        const version = await composer.newest();
        return version === null ? null : { version, source: 'getcomposer.org' };
    };
    // A look at every tool waits seconds for what is newest, not for the last dead line (Tynn #984).
    const newest = new Soon<Newest>(latestFor, (tool) => deps.newestCame?.(tool));
    const newestPlaywright = new Soon<{ readonly version: string }>(async () => { const version = await latestPlaywright(playwrightPorts()); return version === null ? null : { version }; }, () => deps.newestCame?.('playwright'));
    // GENIE'S OWN COMPOSER (Tynn #1396): installed, kept new, and first on Genie's PATH. macOS keeps the package manager's.
    const composer = new GenieComposer({
        platform: process.platform as Platform, toolchainDir: toolchainDataDir(), home: userHome(), ...nodeComposerPorts(userHome()),
        path: () => process.env['PATH'] ?? '',
        run: (binary, args, options) => execFileRunner(binary, args, options),
        fetchText: httpFetchOver(askNewest).text, fetchBytes: httpFetch.bytes,
        phpByGenie: () => listDefaults(linkOf()).php !== null,
        ...(deps.phpPatch?.log ? { log: deps.phpPatch.log } : {}),
    });
    const composerIsGenies = (tool: string): boolean => tool === 'composer' && process.platform !== 'darwin';
    const longRunner: CommandRunner = (binary, args, options) => {
        const signal = lanes?.signal();
        return execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 30 * 60_000, ...(options?.env ? { env: options.env } : {}), ...(signal ? { signal } : {}) });
    };
    const phpCaPorts = () => ({ platform: process.platform as Platform, fs: nodeToolchainFs(), dataDir: toolchainDataDir(), run: ((binary, args) => execFileRunner(binary, args, { timeoutMs: 120_000 })) as CommandRunner });
    const phpCa: PhpCaPort = { current: () => phpCaBundleNow(phpCaPorts()), ensure: () => ensurePhpCaBundle(phpCaPorts()) };
    const phpVersionsBase = (): Pick<PhpVersionsPorts, 'platform' | 'root' | 'fs' | 'ca' | 'dropCache' | 'runtimeNeeds'> => ({ platform: process.platform as PhpVersionsPorts['platform'], root: phpVersionsRoot(toolchainDataDir()), fs: nodePhpVersionsFs(), ca: phpCa, runtimeNeeds: patchFailuresFile(join(toolchainDataDir(), 'php-runtime-needs.json')), ...(deps.phpCache ? { dropCache: (version: string) => { deps.phpCache?.drop(version); } } : {}) });
    const toolchainOps = (): ToolchainOpsPorts => ({
        platform: process.platform as Platform,
        run: longRunner,
        env: processEnv,
        fs: nodeToolchainFs(),
        dataDir: toolchainDataDir(),
        systemRoot: process.env.SystemRoot ?? 'C:\\Windows',
        packageManager,
        pacman,
        progress: (step) => deps.busy(step),
        // Check and repair reads without a lane; what it then changes of a language takes that one's (Tynn #1369).
        ...(lanes ? { turn: (lang, run) => inLane(langLane(lang), `the repair of ${LANG_LABEL[lang]}`, run) } : {}),
        now: Date.now,
        // Genie's own Node, newest first (main/node-versions.ts): Check and repair makes it the node and npm Genie runs.
        genieNode: () => managedNode({ platform: process.platform as NodeVersionsPorts['platform'], root: nodeVersionsRoot(toolchainDataDir()), fs: nodePhpVersionsFs() })[0] ?? null,
        // Tynn #970: the account Docker's install adds to the docker group.
        dockerAccount: () => dockerAccount(execFileRunner, linuxUser()),
        // An agent CLI's Install runs the vendor's installer, as its Repair does (Tynn #1185).
        occupied: async (tool) => {
            const provider = AGENT_CLI_PROVIDER[tool];
            const found = provider === undefined ? undefined : (await providerHealth.measureNow(provider))?.occupied;
            return found === undefined ? null : occupiedRefusal(provider!, found, 'Install');
        },
    });
    // PHP'S LIVE RELEASE DATA (Tynn #1066): php.net's versions and security releases, cached, stored for an offline start.
    const silentNotices = new PhpPatchNotices(Date.now);
    const phpReleasesFile = () => join(toolchainDataDir(), 'php-releases.json');
    const phpFeed = new PhpReleaseFeed({
        platform: process.platform as PhpVersionsPorts['platform'],
        fetchText: httpFetchOver(askNewest).text,
        now: Date.now,
        ...(deps.phpPatch?.log ? { log: deps.phpPatch.log } : {}),
        store: {
            read: () => { try { return readFileSync(phpReleasesFile(), 'utf8'); } catch { return null; } },
            write: (text) => { mkdirSync(toolchainDataDir(), { recursive: true }); writeFileSync(phpReleasesFile(), text, 'utf8'); },
        },
    });
    // THE VISUAL C++ RUNTIME (Tynn #1066): Microsoft's signed redistributable, never winget. A PHP install only fetches and
    // checks it; the refusal's own button runs it, elevated (php.installVcRuntime below).
    const vcRuntimePorts = () => ({
        // Five minutes, not the build's thirty: an installer waiting on an approval nobody gives ends, and the card says so.
        run: ((binary, args, options) => execFileRunner(binary, args, { timeoutMs: 5 * 60_000, ...(options?.env ? { env: options.env } : {}) })) as CommandRunner,
        systemRoot: process.env.SystemRoot ?? 'C:/Windows',
        progress: (step: string) => deps.busy(step),
        tempDir: toolchainDataDir(),
        download: httpFetch.bytes,
        writeFile: (path: string, bytes: Uint8Array) => { mkdirSync(toolchainDataDir(), { recursive: true }); writeFileSync(path, bytes); },
    });
    const phpVersionsPorts = (): PhpVersionsPorts => ({
        ...phpVersionsBase(),
        run: longRunner,
        fetchBytes: httpFetch.bytes,
        fetchText: httpFetch.text,
        cpus: availableParallelism(),
        // The VC++ runtime through T1's own consented install (winget); the click on Install PHP is the consent.
        ensureVcRuntime: async (min) => {
            const r = await inLane(PACKAGES, 'the install of the Visual C++ runtime', () => installTool('vcredist', true, toolchainOps()));
            if (r.kind !== 'installed' && r.kind !== 'already-installed') return { ok: false, reason: r.reason };
            // Tynn #1066: present is not enough — the build's toolset needs at least `min` (vs18: 14.50).
            return min ? ensureVcRuntimeAtLeast(min, vcRuntimePorts(), { install: false }) : { ok: true };
        },
        progress: (step) => deps.busy(step),
        // Tynn #1066: the card offers the newest PHP this machine's Visual C++ runtime can run.
        ...(process.platform === 'win32' ? { vcRuntimeVersion: () => dllVersion((binary, args) => execFileRunner(binary, args, { timeoutMs: 30_000 }), process.env.SystemRoot ?? 'C:/Windows') } : {}),
    });
    const phpView = async (pins?: readonly SitePin[]): Promise<PhpVersionsView> => {
        const view = await listPhpVersions(phpVersionsPorts(), pins);
        return view.installRefused ? view : { ...view, list: phpFeed.state() };
    };
    const nodeVersionsPorts = (): NodeVersionsPorts => ({
        platform: process.platform as NodeVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: nodeVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        fetchBytes: vendorFetch.node.bytes,
        fetchText: vendorFetch.node.text,
        progress: (step) => deps.busy(step),
    });
    const goVersionsPorts = (): GoVersionsPorts => ({
        platform: process.platform as GoVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: goVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        fetchBytes: vendorFetch.go.bytes,
        fetchText: vendorFetch.go.text,
        progress: (step) => deps.busy(step),
    });
    const pythonVersionsPorts = (): PythonVersionsPorts => ({
        platform: process.platform as PythonVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: pythonVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        cpus: availableParallelism(),
        fetchBytes: vendorFetch.python.bytes,
        fetchText: vendorFetch.python.text,
        progress: (step) => deps.busy(step),
    });
    const dotnetVersionsPorts = (): DotnetVersionsPorts => ({
        platform: process.platform as DotnetVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: dotnetVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        fetchBytes: vendorFetch.dotnet.bytes,
        fetchText: vendorFetch.dotnet.text,
        progress: (step) => deps.busy(step),
    });
    const rustVersionsPorts = (): RustVersionsPorts => ({
        platform: process.platform as RustVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: rustVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        fetchBytes: vendorFetch.rust.bytes,
        fetchText: vendorFetch.rust.text,
        progress: (step) => deps.busy(step),
    });
    const rubyVersionsPorts = (): RubyVersionsPorts => ({
        platform: process.platform as RubyVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: rubyVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        // Windows' own tar.exe, by full path: it reads RubyInstaller's .7z; Git's tar on PATH does not.
        windowsTar: join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe'),
        cpus: availableParallelism(),
        fetchBytes: vendorFetch.ruby.bytes,
        fetchText: vendorFetch.ruby.text,
        progress: (step) => deps.busy(step),
    });
    const playwrightPorts = (): PlaywrightBrowsersPorts => ({ platform: process.platform as Platform, toolchainDir: toolchainDataDir(), fs: nodePlaywrightFs(), run: longRunner, progress: (step) => { deps.busy(step); } });
    const javaVersionsPorts = (): JavaVersionsPorts => ({
        platform: process.platform as JavaVersionsPorts['platform'],
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        root: javaVersionsRoot(toolchainDataDir()),
        fs: nodePhpVersionsFs(),
        run: longRunner,
        fetchBytes: vendorFetch.java.bytes,
        fetchText: vendorFetch.java.text,
        progress: (step) => deps.busy(step),
    });
    /** Genie's own installed versions of a language. */
    const managedOf = (l: DefaultLang): ReadonlyArray<{ readonly version: string; readonly dir: string }> => (l === 'node' ? managedNode(nodeVersionsPorts()) : l === 'go' ? managedGo(goVersionsPorts()) : l === 'python' ? managedPython(pythonVersionsPorts()) : l === 'dotnet' ? managedDotnet(dotnetVersionsPorts()) : l === 'rust' ? managedRust(rustVersionsPorts()) : l === 'ruby' ? managedRuby(rubyVersionsPorts()) : l === 'java' ? managedJava(javaVersionsPorts()) : managedPhp(phpVersionsBase()));
    // EACH LANGUAGE'S DEFAULT, set: the `current/<lang>` link repointed, then put first on the PATH Genie gives everything it
    // starts from now on (main/toolchain-defaults.ts). Shared by Toolchain's "make default" and an update (genie#1306).
    const setLanguageDefault = (lang: Parameters<typeof setDefault>[0], version: string | null) => {
        const platform = process.platform as Platform;
        const linkPorts = { platform, toolchainDir: toolchainDataDir(), fs: nodeLinkFs(platform) };
        changes += 1;
        const outcome = setDefault(lang, version, { ...linkPorts, managed: (l) => managedOf(l).map((m) => m.version) });
        if (outcome.kind !== 'refused') restoreDefaultsEnv({ ...linkPorts, env: processEnv });
        // A machine's first PHP brings its Composer, and one that moved to another line the one that line can run (Tynn #1396).
        if (outcome.kind !== 'refused' && lang === 'php' && deps.composerChanged) void composerPass().then((r) => { if (r.changed) deps.composerChanged?.(); });
        return outcome;
    };
    const busyLine = (step: string | null) => deps.busy(step);
    // Tynn #1238: said before anything is taken away. It stands until the action has answered, the list read again included
    // (features-host.ts ends an action's busy line with the action).
    const removing = (name: string, version: string): void => { changes += 1; deps.busy(`Removing ${name} ${version}`); };
    const linkOf = () => ({ platform: process.platform as Platform, toolchainDir: toolchainDataDir(), fs: nodeLinkFs(process.platform as Platform) });
    const removeOf = (lang: DefaultLang, version: string): PatchRemoval | Promise<PatchRemoval> => {
        switch (lang) {
            // Every pin that keeps a version was read before this (patch-replace.ts): only an exact one does.
            case 'php': return removePhpVersion(version, [], phpVersionsBase());
            case 'node': return removeNodeVersion(version, nodeVersionsPorts());
            case 'go': return removeGoVersion(version, goVersionsPorts());
            case 'python': return removePythonVersion(version, pythonVersionsPorts());
            case 'dotnet': return removeDotnetVersion(version, dotnetVersionsPorts());
            case 'rust': return removeRustVersion(version, rustVersionsPorts());
            case 'ruby': return removeRubyVersion(version, rubyVersionsPorts());
            case 'java': return removeJavaVersion(version, javaVersionsPorts());
        }
    };
    /** Which version answers for a language now: its default, or on Windows the Node that stands first on Genie's PATH. */
    const runsNow = (lang: DefaultLang): string | null => {
        const set = listDefaults(linkOf())[lang];
        if (set !== null || lang !== 'node' || process.platform !== 'win32') return set;
        // Windows with no default: an installed Node is put first on Genie's PATH by its folder (preferGenieNode).
        const first = (process.env['PATH'] ?? '').split(';').find((dir) => dir !== '' && existsSync(join(dir, 'node.exe')));
        return managedOf('node').find((m) => first !== undefined && resolve(first).toLowerCase() === resolve(m.dir).toLowerCase())?.version ?? null;
    };
    /** Counted once in ten minutes: a PHP with its opcache has tens of thousands of files. */
    const sizes = new Map<string, { readonly at: number; readonly bytes: number | null }>();
    const sizeNow = async (dir: string): Promise<number | null> => {
        const known = sizes.get(dir);
        if (known && Date.now() - known.at < 600_000) return known.bytes;
        const counted = await sizeOf(dir).catch(() => null), bytes = counted === null || counted.truncated ? null : counted.bytes;
        sizes.set(dir, { at: Date.now(), bytes });
        return bytes;
    };
    const older = new PatchReplacer({
        ours: (dir) => isInside(toolchainDataDir(), dir),
        runs: runsNow,
        size: sizeNow,
        sites: () => null,
        moveSite: async () => ({ ok: false, fault: 'site', reason: 'its sites are not known yet' }),
        inUse: async () => null,
        ...deps.patches,
        managed: managedOf,
        remove: (lang, version) => { deps.busy(`Removing ${LANG_LABEL[lang]} ${version}`); return removeOf(lang, version); },
        defaultVersion: (lang) => listDefaults(linkOf())[lang],
        setDefault: (lang, version) => setLanguageDefault(lang, version),
        added: (lang, from, to) => {
            const dir = (version: string) => managedOf(lang).find((m) => m.version === version)?.dir;
            const [a, b] = [dir(from), dir(to)];
            return a === undefined || b === undefined ? [] : addedPackages(lang, a, b);
        },
        failures: patchFailuresFile(join(toolchainDataDir(), 'patch-failures.json')),
        marks: patchMarksFile(join(toolchainDataDir(), 'patch-marks.json')),
    });
    /**
     * UPDATING A LANGUAGE (genie#1306): Genie's own installer for it — the same one "Install" runs, checksum-verified, into
     * Genie's toolchain — then its default moved to the new version. Never a package manager: on the owner's machine every
     * language was a Genie-managed install, and `winget upgrade` answered "no installed package" (0x8A150014). Each
     * installer step is the row's step and the busy line.
     */
    const languageUpdates = (row?: (step: string | null) => void): LanguageUpdatePorts => {
        const progress = (step: string | null) => { busyLine(step); if (step) row?.(step); };
        return {
            install: async (tool, version) => {
                if (tool === 'php') { await phpFeed.refresh(); return installPhpVersion(version, true, { ...phpVersionsPorts(), progress }); }
                if (tool === 'go') return fromVendor('go', version, () => installGoVersion(version, true, { ...goVersionsPorts(), progress }));
                if (tool === 'python') return fromVendor('python', version, () => installPythonVersion(version, true, { ...pythonVersionsPorts(), progress }));
                const outcome = await fromVendor('node', version, () => installNodeVersion(version, true, { ...nodeVersionsPorts(), progress }));
                if (outcome.kind === 'installed' && process.platform === 'win32') preferGenieNode(toolchainOps(), outcome.dir);
                return outcome;
            },
            setDefault: (tool, version) => setLanguageDefault(tool, version),
            progress: (step) => { busyLine(step); if (step) row?.(step); },
        };
    };
    const cliPorts = (progress: (step: string | null) => void) => ({
        platform: process.platform,
        env: processEnv,
        isFile: (path: string) => { try { return statSync(path).isFile(); } catch { return false; } },
        run: (binary: string, args: readonly string[], options: { readonly timeoutMs: number }) => execFileRunner(binary, args, { timeoutMs: options.timeoutMs }),
        refreshPath: () => refreshPersistedPath({ platform: process.platform as Platform, run: execFileRunner, env: processEnv }),
        // Its own check, inside the update that holds the CLI (Tynn #1163).
        check: (p: string) => providerHealth.measureNow(p),
        progress,
        // A host that dies while it is replaced repairs it at its next start (Tynn #1153).
        mark: (p: string, on: boolean) => { try { writeCliUpdateMark(runtimeDir(deps.home), p, on); } catch { /* the update goes on; only the next start knows less */ } },
    });
    /** Genie's own copy, at the newest this PHP can run, and first on Genie's PATH: judged by what `composer` answers after. */
    const composerUpdate = async (row?: (step: string | null) => void) => {
        const def = HOST_TOOLS.find((t) => t.name === 'composer')!;
        const before = await probeInstalled(def, execFileRunner);
        const outcome = await composer.install(true, (step) => { busyLine(step); if (step) row?.(step); });
        if (outcome.kind === 'refused') return outcome;
        if (outcome.kind === 'not-installed') return { kind: 'unchanged' as const, installed: before, reason: outcome.reason };
        return repairOutcome({ tool: 'composer', wanted: null, before, after: await probeInstalled(def, execFileRunner), exitCode: 0 });
    };
    /** The default Rust is Genie's: no rustup has it, so its newest is installed as every other version is (Tynn #984). */
    const rustIsGenies = (tool: string): boolean => (tool === 'rustc' || tool === 'cargo') && listDefaults(linkOf()).rust !== null;
    const rustUpdate = async (tool: string, row?: (step: string | null) => void) => {
        const def = HOST_TOOLS.find((t) => t.name === tool)!;
        const before = await probeInstalled(def, execFileRunner);
        await languageFeed.ready('rust');
        const to = newestOfLines('rust')[0]?.version;
        if (to === undefined) return { kind: 'refused' as const, reason: `${VENDOR.rust} could not be read, so Genie does not know the newest Rust` };
        const outcome = await fromVendor('rust', to, () => installRustVersion(to, true, { ...rustVersionsPorts(), progress: (step) => { busyLine(step); if (step) row?.(step); } }));
        if (outcome.kind === 'refused') return outcome;
        if (outcome.kind === 'not-installed') return { kind: 'unchanged' as const, installed: before, reason: outcome.reason };
        const set = setLanguageDefault('rust', to);
        if (set.kind === 'refused') return { kind: 'unchanged' as const, installed: before, reason: set.reason };
        return repairOutcome({ tool, wanted: to, before, after: await probeInstalled(def, execFileRunner), exitCode: 0 });
    };
    // An agent CLI's row Update (Tynn #734) updates the program the agents run, read again from the same resolution.
    const AGENT_CLI_PROVIDER: Readonly<Record<string, string>> = { 'claude-code': 'claude', codex: 'codex' };
    const probeRunner: typeof execFileRunner = (binary, args, options) => {
        const provider = Object.values(AGENT_CLI_PROVIDER).find((p) => [binary, ...args].some((word) => new RegExp(`(?:^|[\\\\/])${p}(?:\\.cmd|\\.exe)?$`, 'i').test(word)));
        // An older Claude desktop's own `claude` on PATH opens that app: never asked for a version (Tynn #1229). The row's
        // version is the health check's, of the program the agents run.
        const opens = provider !== undefined && opensDesktopApp(provider, { platform: process.platform, env: process.env, isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } } });
        const run = async () => (opens ? { stdout: '', exitCode: 1, streams: { stdout: '', stderr: '' } } : execFileRunner(binary, args, options));
        return provider !== undefined && deps.cliReading ? deps.cliReading(provider, run) : run();
    };
    const onSavedPath = <T>(look: () => Promise<T>, missing: (found: T) => boolean): Promise<T> => (deps.savedPath ? deps.savedPath.check(look, missing) : look());
    // One that failed is not run again at every start, and its row says so (Tynn #1155).
    const cliFailures = new CliUpdateFailures(join(toolchainDataDir(), 'cli-update-failures.json'));
    // Only the CLIs among these rows are asked: a check goes tool by tool, and one that does not answer takes a minute (Tynn #1229).
    const agentRows = async (statuses: ToolStatus[]): Promise<ToolStatus[]> => withDocker(withUpdateFailures(withProviderHealth(statuses, await Promise.all(statuses.flatMap((s) => AGENT_CLI_PROVIDER[s.tool] ?? []).map((p) => providerHealth.told(p)))), cliFailures));
    // ONE ROW, whole: its program's answer, an agent CLI's health, and how the list stands that says what is newest.
    const listOf = (tool: string): ListState | null => (tool === 'php' ? (process.platform === 'darwin' ? null : phpFeed.state()) : tool === 'rustc' || tool === 'cargo' ? languageFeed.state('rust') : isFeedLang(tool) ? languageFeed.state(tool) : null);
    const rowOf = async (name: string, latest: LatestIndex, signal?: AbortSignal): Promise<ToolStatus> => {
        const run: typeof probeRunner = signal === undefined ? probeRunner : (binary, args, options) => probeRunner(binary, args, { ...options, signal });
        for (;;) {
            const before = changesFor(name);
            const status = await onSavedPath(() => probeToolLive(name, latest, run), (found) => found?.installed === null);
            signal?.throwIfAborted();
            if (status === null) throw new Error('Genie does not manage this tool');
            const row = byItsList((await agentRows([status]))[0]!, listOf(name));
            if (before === changesFor(name)) return row;
        }
    };
    // A LOOK AT ALL OF THEM WAITS A FEW SECONDS FOR EACH (Tynn #984). At its start Genie looks for updates of the agent CLIs, up to 30
    // seconds on a dead line, and nothing else runs them meanwhile: that held the whole page. Such a row comes by itself later.
    const rowOrWhy = (name: string, latest: LatestIndex, signal: AbortSignal): Promise<ToolStatus> => rowOf(name, latest, signal).catch((error: unknown): ToolStatus => ({ tool: name, installed: null, latest: null, tone: 'unknown', source: null, unanswered: true, unchecked: true, problem: error instanceof Error ? error.message : String(error) }));
    const looks = new Soon<ToolStatus>((name, _installed, signal) => rowOrWhy(name, newest.soon, signal), (tool) => deps.newestCame?.(tool), LOOK_MS, changesFor);
    const toolchain: NonNullable<FeaturePorts['toolchain']> = {
            // A Broken agent CLI's Repair (Tynn #698): the vendor's installer, step by step, judged by checking it again.
            repairCli: (provider, progress) => afterwards(() => runCliRepair(provider, cliPorts(progress))),
            // Not signed in on the Toolchain: the provider's own login, as the Agent view's Log in opens it (Tynn #698).
            // An agent CLI the health check finds cannot run reads Broken, with why (Tynn #698).
            probe: () => Promise.all(HOST_TOOLS.map(async ({ name }) => await looks.soon(name) ?? stillChecking(name))),
            // Tynn #714: one tool, for the one-at-a-time "Check for updates".
            probeTool: async (name) => looks.late(name) ?? rowOf(name, newest.fully),
            // Asked by a person now: what is still open from before counts no more, the health check of an agent CLI in it neither (Tynn #1769).
            checkTool: (name) => {
                const provider = AGENT_CLI_PROVIDER[name];
                if (looks.drop(name) && provider !== undefined) providerHealth.askAnew(provider);
                return looks.soon(name, undefined, (signal) => rowOrWhy(name, newest.fully, signal));
            },
            update: (tool, version, progress, elevate, options) => afterwards(async () => {
                // Which versions it can go to, before one is chosen (Tynn #984).
                if (isFeedLang(tool)) await languageFeed.ready(tool);
                return composerIsGenies(tool)
                    ? composerUpdate(progress)
                    : rustIsGenies(tool)
                    ? rustUpdate(tool, progress)
                    : AGENT_CLI_PROVIDER[tool] !== undefined
                    ? recordedCliUpdate(cliFailures, AGENT_CLI_PROVIDER[tool]!, cliVersion(providerHealth.latest(AGENT_CLI_PROVIDER[tool]!)?.version ?? null), version ?? null,
                        () => runCliUpdate(AGENT_CLI_PROVIDER[tool]!, cliPorts((step) => { busyLine(step); if (step) progress?.(step); }), version ?? null))
                    : runUpdate(tool, { platform: process.platform as Platform, packageManager: await packageManager(), pacman }, longRunner, version ?? null, languageUpdates(progress), elevate, { ...(options?.systemUpdate === true ? { systemUpdate: true } : {}), progress });
            }),
            updateHeld: (tool, from, to) => (AGENT_CLI_PROVIDER[tool] !== undefined ? cliFailures.held(AGENT_CLI_PROVIDER[tool]!, from, to) : null),
            // The row's in-progress state, pushed: which update, and its step (genie#1306).
            now: Date.now,
            // THE UPDATE GUARD's input, read at the moment of the click: running sessions with their provider, Genie-run
            // processes with their command, running service engines by name.
            activity: () => deps.activity(),
            ...(deps.cliDrain ? { cliDrain: deps.cliDrain } : {}),
            // Tynn #973: `elevate` is the host's, bound to the client that clicked (genie-host's effectsFor).
            install: (tool, consent, elevate, options) => afterwards(async () => {
                if (composerIsGenies(tool)) return composer.install(consent, busyLine);
                const outcome = await installTool(tool, consent, { ...toolchainOps(), ...(elevate ? { elevate } : {}) }, options);
                const provider = AGENT_CLI_PROVIDER[tool];
                if (provider !== undefined && outcome.kind !== 'refused') providerHealth.outdated(provider);
                return outcome;
            }),
            // Tynn #970: Docker's Start, one elevated batch for the client that clicked, judged by `docker info` after.
            startDocker: (elevate) => startDocker({ platform: process.platform as Platform, run: execFileRunner, user: linuxUser(), elevate }),
            preview: async (tool) => {
                if (composerIsGenies(tool)) return { label: 'Genie downloads it from getcomposer.org and checks it', elevated: false };
                // Docker on Linux (Tynn #970): the preview names the group step the install would run, for this account.
                const account = tool === 'docker' && process.platform === 'linux' ? await dockerAccount(execFileRunner, linuxUser()) : undefined;
                const plan = planInstall({ tool, platform: process.platform as Platform, packageManager: await packageManager(), ...(account ? { account } : {}) });
                return 'refused' in plan ? { refused: plan.refused } : { label: plan.label, elevated: plan.elevated };
            },
            // Repaired in the host environment: every future agent and site reads
            // the new PHP_INI_SCAN_DIR and PATH with no host restart (P5a.2; config is hot-swappable).
            repair: async () => {
                const report = await checkAndRepair(toolchainOps());
                return report;
            },
            // T4: managed PHP versions (main/php-versions.ts) — the installer's progress is the same pushed busy line.
            php: {
                // With php.net's own list from before nothing waits (Tynn #984): a newer one is shown when it is here. Without one the
                // list waits on php.net at most 5 s (the feed caches for 6 h): past that it shows the catalog in use.
                list: async (pins) => {
                    const before = phpFeed.catalog(), failed = phpFeed.state().problem !== undefined, read = phpFeed.refresh();
                    if (before.source === 'live') {
                        void read.then(async (now) => { if ((now !== before || failed !== (phpFeed.state().problem !== undefined)) && deps.phpPatch?.changed) deps.phpPatch.changed(await phpView(pins)); }).catch(() => undefined);
                        return phpView(pins);
                    }
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    await Promise.race([read, new Promise((resolve) => { timer = setTimeout(resolve, 5_000); })]);
                    if (timer !== undefined) clearTimeout(timer);
                    return phpView(pins);
                },
                install: async (version, consent) => { await phpFeed.refresh(); return installPhpVersion(version, consent, phpVersionsPorts()); },
                remove: (version, pins) => { removing('PHP', version); return removePhpVersion(version, typeof pins === 'function' ? pins() : pins, phpVersionsBase()); },
                // Tynn #1066: the runtime a version's build needs, installed by the person's click (asks for administrator).
                installVcRuntime: async (version) => {
                    try { return await installPhpRuntime(version, phpVersionsBase(), (min) => ensureVcRuntimeAtLeast(min, vcRuntimePorts(), { install: true })); } finally { deps.busy(null); }
                },
                // Tynn #1066: the security patches due in each installed line, installed, the default and sites moved, told.
                applyDue: async (progress) => {
                    const catalogBefore = phpFeed.catalog();
                    const p = deps.phpPatch;
                    const result = await applyDuePhpUpdates({
                        refresh: () => phpFeed.refresh(),
                        managed: () => managedPhp(phpVersionsBase()),
                        install: (version, step) => installPhpVersion(version, true, { ...phpVersionsPorts(), progress: (s) => { busyLine(s); step(s); } }),
                        defaultVersion: () => listDefaults(linkOf()).php,
                        replaceOlder: (update) => older.replace('php', update),
                        failedBefore: (version) => older.failure('php', version),
                        // Php.net is asked without a lane; one is taken for a patch that is due, and held until what it replaces is gone.
                        turn: (run) => inLane(langLane('php'), 'the PHP security update', run),
                        sites: () => p?.sites() ?? [],
                        notices: p?.notices ?? silentNotices,
                        tellAgents: (workspaceId, subject, text) => p?.tellAgents(workspaceId, subject, text) ?? Promise.resolve(),
                        ...(p?.log ? { log: p.log } : {}),
                    }, progress);
                    // What the Toolchain shows moves with it: a patch installed, or php.net's catalog read anew.
                    if (p?.changed && (result.updated.length > 0 || phpFeed.catalog() !== catalogBefore)) {
                        const pins = (p.sites()).flatMap((s) => (s.pin ? [{ host: s.host, pin: s.pin }] : []));
                        try { p.changed(await phpView(pins)); } catch { /* the next scan shows it */ }
                    }
                    return result;
                },
            },
            // The person's Check for updates and Try again (Tynn #984).
            languages: { read: async (langs) => { await Promise.all([languageFeed.read(langs), langs?.includes('php') ? inTime(phpFeed.refresh({ force: true }), 20_000) : undefined]); } },
            // Genie's own Node (main/node-versions.ts) — same busy line.
            node: {
                list: () => listed('node', () => listNodeVersions(nodeVersionsPorts())),
                // An installed Node becomes the one Genie runs at once (and at every launch after): the owner's "genie
                // has its own install path".
                install: async (version, consent) => {
                    const outcome = await fromVendor('node', version, () => installNodeVersion(version, consent, nodeVersionsPorts()));
                    // Windows' build keeps node at the top of its folder. Elsewhere it is bin/, and which Node is the default
                    // there is the shims row (TC3, plan .ai/plans/genie-2-toolchain-rest.md), not a PATH-first here.
                    if (outcome.kind === 'installed' && process.platform === 'win32') preferGenieNode(toolchainOps(), outcome.dir);
                    return outcome;
                },
                remove: (version) => { removing('Node', version); return removeNodeVersion(version, nodeVersionsPorts()); },
            },
            ...(process.platform === 'darwin' ? {} : { composer: { view: () => composer.view(), removeAlias: (file: string, text: string, consent: boolean) => composer.removeAlias(file, text, consent), pass: composerPass } }),
            // The machine's own PATH (the owner's decision 3): the fixed `current` entries, once, with consent.
            machinePath: (() => {
                const composerBin = (): string[] => (process.platform === 'darwin' ? [] : [composerDirs(toolchainDataDir(), process.platform).bin]);
                const mpPorts = (): MachinePathPorts => ({ platform: process.platform as Platform, home: userHome(), entries: [...defaultPathEntries(toolchainDataDir(), process.platform as Platform), ...composerBin()], later: composerBin(), fs: nodeMachinePathFs(), run: longRunner });
                const targets = (): string[] => process.platform === 'win32' ? ['the user PATH (HKCU\\Environment)'] : ['.profile', '.bash_profile', '.bashrc', '.zprofile', '.zshrc'].filter((f, i) => i === 0 || nodeMachinePathFs().exists(join(userHome(), f))).map((f) => join(userHome(), f));
                return {
                    status: async () => ({ ...(await machinePathStatus(mpPorts())), entries: mpPorts().entries, targets: targets() }),
                    apply: (consent: boolean) => applyMachinePath(consent, mpPorts()),
                    remove: () => removeMachinePath(mpPorts()),
                };
            })(),
            // Each language's default: the `current/<lang>` link, applied to Genie's PATH at once (and at every launch).
            defaults: {
                list: () => listDefaults(linkOf()),
                set: (lang, version) => setLanguageDefault(lang, version),
            },
            // Tynn #1237: a new patch takes the older one's place, and what earlier updates left goes at each check.
            older: {
                replace: (lang, installed, replaces) => older.replace(lang, { installed, replaces }),
                chose: (lang, version) => older.chose(lang, version),
                left: (lang, version) => older.left(lang, version),
                look: (lang) => older.look(lang),
                removeOlder: (lang, versions) => older.removeOlder(lang, versions),
                holds: (lang, version, anyway) => older.holds(lang, version, anyway),
                runs: runsNow,
                tidy: () => eachLanguage<PatchOutcome>(lanes, (lang) => older.replace(lang)),
                kept: () => Object.fromEntries(DEFAULT_LANGS.flatMap((lang) => managedOf(lang).flatMap((m) => { const why = older.why(lang, m.version); return why === undefined ? [] : [[`${lang}:${m.version}`, why]]; }))),
            },
            // Genie's own Go (main/go-versions.ts) — same busy line. Its default is `defaults` above.
            go: {
                list: () => listed('go', () => listGoVersions(goVersionsPorts())),
                install: (version, consent) => fromVendor('go', version, () => installGoVersion(version, consent, goVersionsPorts())),
                remove: (version) => { removing('Go', version); return removeGoVersion(version, goVersionsPorts()); },
            },
            // Genie's own Python (main/python-versions.ts) — same busy line. Windows now; macOS/Linux are TC4b.
            python: {
                list: () => listed('python', () => listPythonVersions(pythonVersionsPorts())),
                install: (version, consent) => fromVendor('python', version, () => installPythonVersion(version, consent, pythonVersionsPorts())),
                remove: (version) => { removing('Python', version); return removePythonVersion(version, pythonVersionsPorts()); },
            },
            // Genie's own .NET SDKs (main/dotnet-versions.ts) — same busy line.
            dotnet: {
                list: () => listed('dotnet', () => listDotnetVersions(dotnetVersionsPorts())),
                install: (version, consent) => fromVendor('dotnet', version, () => installDotnetVersion(version, consent, dotnetVersionsPorts())),
                remove: (version) => { removing('.NET SDK', version); return removeDotnetVersion(version, dotnetVersionsPorts()); },
            },
            // Genie's own Rust (main/rust-versions.ts) — same busy line.
            rust: {
                list: () => listed('rust', () => listRustVersions(rustVersionsPorts())),
                install: (version, consent) => fromVendor('rust', version, () => installRustVersion(version, consent, rustVersionsPorts())),
                remove: (version) => { removing('Rust', version); return removeRustVersion(version, rustVersionsPorts()); },
            },
            // Genie's own Ruby (main/ruby-versions.ts) — same busy line. Linux; Windows and macOS wait on the owner.
            ruby: {
                list: () => listed('ruby', () => listRubyVersions(rubyVersionsPorts())),
                install: (version, consent) => fromVendor('ruby', version, () => installRubyVersion(version, consent, rubyVersionsPorts())),
                remove: (version) => { removing('Ruby', version); return removeRubyVersion(version, rubyVersionsPorts()); },
            },
            // Genie's one Playwright browser install (main/playwright-browsers.ts, Tynn #604) — same busy line.
            playwright: {
                list: () => listPlaywrightBrowsers(playwrightPorts(), async () => (await newestPlaywright.soon('playwright'))?.version ?? null),
                install: async (version, browsers, consent) => {
                    const outcome = await installPlaywrightBrowsers(version, browsers, consent, playwrightPorts());
                    // What Genie starts from now on uses the set just installed, without a restart (Tynn #604).
                    if (outcome.kind === 'installed' || outcome.kind === 'already-installed') applyPlaywrightEnv({ env: processEnv, fs: nodeToolchainFs(), dataDir: toolchainDataDir() });
                    return outcome;
                },
            },
            // Genie's own Java (main/java-versions.ts; Temurin) — same busy line. Windows and Linux.
            java: {
                list: () => listed('java', () => listJavaVersions(javaVersionsPorts())),
                install: (version, consent) => fromVendor('java', version, () => installJavaVersion(version, consent, javaVersionsPorts())),
                remove: (version) => { removing('Java', version); return removeJavaVersion(version, javaVersionsPorts()); },
            },
        };
    return lanes ? laneToolchain(toolchain, lanes, process.platform as Platform) : toolchain;
}

/** A window's old PATH must never undo the host's newly installed/default toolchain at the next agent start. */
export function adoptFeatureEnvironment(home: string, incoming: Readonly<Record<string, string>>, target: NodeJS.ProcessEnv = process.env,
    platform: Platform = process.platform as Platform): void {
    adoptWindowEnv(target, incoming, platform);
    restoreHostEnvironment(home, target, platform);
}

/**
 * The host's own toolchain environment (PATH order, PHP's ini, each language's default, PLAYWRIGHT_BROWSERS_PATH), from its
 * files. genie-host runs this at boot, before anything is spawned: since Launcher L4 the launcher starts the host, so it no
 * longer inherits a client's process.env that the client's boot had restored (beta.67 regression). And after each window env.
 */
export function restoreHostEnvironment(home: string, target: NodeJS.ProcessEnv = process.env, platform: Platform = process.platform as Platform): void {
    const env = { get: (key: string) => target[key], set: (key: string, value: string) => { target[key] = value; }, unset: (key: string) => { delete target[key]; } };
    const dataDir = join(home, 'genie2-toolchain');
    restoreToolchainEnv({ platform, env, fs: nodeToolchainFs(), dataDir });
    restoreComposerPath({ platform, env, toolchainDir: dataDir });
    restoreDefaultsEnv({ platform, env, fs: nodeLinkFs(platform), toolchainDir: dataDir });
}
