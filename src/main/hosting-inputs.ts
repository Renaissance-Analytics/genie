import { dockerApp } from './docker-desktop.js';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Platform } from '../core/toolchain.js';
import { caddyBinPath, userCaddyCopy } from './caddy-runtime.js';
import type { HostingOptions } from './hosting-compose.js';
import type { PhpCachePorts } from './php-cache.js';
import { systemRootsPem } from './php-trust-host.js';
import { managedPhp, nodePhpVersionsFs, phpVersionsRoot, refreshAllManagedInis, refreshManagedIni, resolvePhpCgi, type PhpCaPort, type PhpCgiPorts } from './php-versions.js';
import { phpWorkerAnswers, siteAnswers } from './port-probe.js';
import { runtimeDir } from './paths.js';
import { ensurePhpCaBundle, nodeToolchainFs, phpCaBundleNow, phpWorkerEnv, processEnv, toolchainPaths } from './toolchain-ops.js';
import { toolchainTrash } from './tree-trash.js';
import type { CommandRunner } from './toolchain-prober.js';
import { execFileRunner } from './toolchain-runner.js';

/**
 * WHAT GENIE-HOST BUILDS ITS HOSTING WITH (the host split, P5a): the machine inputs main.ts once handed its own
 * composition — the bundled Caddy (run from the per-user copy), the site readiness probe, PHP's workers, pins and trust
 * bundle, and Genie 1's CA and database — computed here with no Electron. What only Electron knows (Genie 1's userData,
 * the app data folder, the resources folder) the window passed in the host's environment when it started it
 * (main.ts `hostEnv`); a host started without one goes without that input, and SAYS SO in Hosting (`problems`).
 *
 * P6 NOTE: the host copied to `~/.genie/host/<hash>/` (#1545) must be started with the same three inputs — they are the
 * window's to pass at every spawn, whoever spawns it.
 */
export interface HostMachinePaths {
    /** Genie 2's own home (`GENIE_HOME`). */
    readonly home: string;
    /** Electron's `userData` — Genie 1's folder: its database, its `.gen` CA, its toolchain (`GENIE_V1_USERDATA`). */
    readonly v1UserData: string | null;
    /** Electron's `appData` (`GENIE_APPDATA`): Genie 1's mirror of its CA folder. */
    readonly appData: string | null;
    /** The install's resources folder, where the bundled Caddy is (`GENIE_RESOURCES`). */
    readonly resources: string | null;
    /** Each input the host was started without (or that is not a folder), with what goes without it. The Caddy one first. */
    readonly problems: readonly string[];
    /** Why there is no bundled Caddy, when it is because of a launch input; null otherwise. */
    readonly noCaddyReason: string | null;
}

/** The paths, from the host's environment (engine-launch.ts sets them from main.ts's `hostEnv`). */
export function hostMachinePaths(env: NodeJS.ProcessEnv, home: string, isDir: (path: string) => boolean = realIsDir): HostMachinePaths {
    const problems: string[] = [];
    let noCaddyReason: string | null = null;
    const input = (key: string, what: string, without: string): string | null => {
        const value = env[key];
        if (!value) {
            problems.push(`genie-host was started without ${what} (${key}): ${without}. Quit Genie and start it again to start a host that has it.`);
            return null;
        }
        if (!isDir(value)) {
            problems.push(`genie-host was given ${key}=${value}, which is not a folder: ${without}.`);
            return null;
        }
        return value;
    };
    const resources = input('GENIE_RESOURCES', 'the install’s resources folder', 'there is no bundled Caddy, so https://<name>.gen in external browsers is off — the in-app browser still works');
    if (resources === null) noCaddyReason = problems[0]!;
    const v1UserData = input('GENIE_V1_USERDATA', 'Genie 1’s folder', 'Genie 1’s certificate authority, service engines and toolchain PHP are not taken over or found');
    const appData = input('GENIE_APPDATA', 'the app data folder', 'Genie 1’s mirror of its certificate authority is not looked for');
    return { home, v1UserData, appData, resources, problems, noCaddyReason };
}

function realIsDir(path: string): boolean {
    try { return statSync(path).isDirectory(); } catch { return false; }
}

/** The CA bundle Genie's managed PHP is given (genie#1334). */
function phpCaOf(toolchainDataDir: string): PhpCaPort {
    const ports = () => ({ platform: process.platform as Platform, fs: nodeToolchainFs(), dataDir: toolchainDataDir, run: ((binary, args) => execFileRunner(binary, args, { timeoutMs: 120_000 })) as CommandRunner });
    return { current: () => phpCaBundleNow(ports()), ensure: () => ensurePhpCaBundle(ports()) };
}

/** What genie-host's look at PHP's cache files reads and writes (main/php-cache.ts, Tynn #1245). */
export function phpCacheInputs(home: string): Pick<PhpCachePorts, 'toolchainDir' | 'versions' | 'prepare' | 'remove'> {
    const toolchainDir = join(home, 'genie2-toolchain');
    const php = { platform: process.platform as PhpCgiPorts['platform'], root: phpVersionsRoot(toolchainDir), fs: nodePhpVersionsFs(), ca: phpCaOf(toolchainDir) };
    return { toolchainDir, versions: () => managedPhp(php).map((m) => m.version), prepare: () => { refreshAllManagedInis(php); }, remove: (path) => toolchainTrash.finish(path) };
}

export async function hostHostingOptions(paths: HostMachinePaths, log: (line: string) => void): Promise<HostingOptions> {
    const platform = process.platform;
    const toolchainDataDir = join(paths.home, 'genie2-toolchain');
    const phpCa = phpCaOf(toolchainDataDir);
    const phpCgiBase = (): PhpCgiPorts => ({
        platform: platform as PhpCgiPorts['platform'],
        root: phpVersionsRoot(toolchainDataDir),
        fs: nodePhpVersionsFs(),
        ca: phpCa,
        toolchainPhp: { path: process.env['PATH'] ?? '', genieRoots: [...(paths.v1UserData ? [join(paths.v1UserData, 'toolchain')] : []), toolchainDataDir], cacheDir: join(toolchainDataDir, 'php-opcache') },
    });
    let caddyBin: string | null = null;
    for (const problem of paths.problems) log(problem);
    const bundled = paths.resources ? caddyBinPath(paths.resources, platform) : null;
    // A resources folder with no Caddy in it (genie-cloud's, P10.1d, when none was installed): Hosting names where it looked.
    let noCaddyHere: string | null = null;
    if (bundled === null) {
        if (paths.resources) {
            const looked = join(paths.resources, 'runtime', platform === 'win32' ? 'caddy.exe' : 'caddy');
            noCaddyHere = `there is no Caddy at ${looked}, so https://<name>.gen in external browsers is off`;
            log(noCaddyHere);
        }
    } else {
        const copy = await userCaddyCopy(bundled, join(runtimeDir(paths.home), 'caddy-bin'));
        if (copy.error) log(`[caddy] ${copy.error}`);
        caddyBin = copy.path;
    }
    return {
        caddyBin,
        // Only genie-host's own hosting can start Docker (Tynn #1156): a test's composition is never given this.
        dockerApp: dockerApp(),
        siteProbe: (port, options) => siteAnswers(port, options),
        phpWorkerAnswers: (port) => phpWorkerAnswers(port),
        phpWorkerEnv: () => phpWorkerEnv(processEnv),
        phpSystemRoots: () => systemRootsPem(platform, (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } }, toolchainPaths(toolchainDataDir).bundle),
        resolvePhpCgi: (pin) => resolvePhpCgi(pin, phpCgiBase()),
        preparePhpCgi: (pin) => refreshManagedIni(pin, phpCgiBase()),
        v1CaDirs: [...new Set([...(paths.v1UserData ? [join(paths.v1UserData, 'host-gen')] : []), ...(paths.appData ? [join(paths.appData, 'Genie', 'host-gen')] : [])])],
        ...(paths.v1UserData ? { v1Services: { database: join(paths.v1UserData, 'genie.db') } } : {}),
        frontDoorPort: 0,
        ...(paths.noCaddyReason ? { noCaddyReason: paths.noCaddyReason } : noCaddyHere ? { noCaddyReason: noCaddyHere } : {}),
        // The Caddy one is Hosting's front-door line already; the others are lines of their own.
        problems: paths.problems.filter((p) => p !== paths.noCaddyReason),
    };
}
