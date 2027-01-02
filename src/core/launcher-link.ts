import { isAbsolute, win32 } from 'node:path';
import { parseTrackBuild } from './protocol-version.js';

/**
 * A CLIENT THE LAUNCHER STARTED (Tynn #1058 L3). The launcher (native/launcher) starts genie-client from its track folder
 * (the Genie browser too: the client build the browser's manifest names, with --genie-browser) and tells it two things:
 *
 *  - GENIE_LAUNCHER_EXE: the launcher's own program, whose `detach`, `job` and `pipe-owner-only` modes were genie-launch.exe's
 *    (win-launcher.ts finds them there first);
 *  - GENIE_LAUNCHER_HOST_BUILD: the host build to link to (the running host's, else the installed one).
 *
 * Such a client carries no host bundle (the client package holds no host.js), so it makes no host copy and adopts the host
 * of that build. The client's start and replace branches go altogether in L4. The host is told GENIE_LAUNCHER_EXE too.
 */
export const LAUNCHER_ENV = ['GENIE_LAUNCHER_EXE', 'GENIE_LAUNCHER_HOST_BUILD'] as const;

/** What the launcher gives each host as it starts it (native/launcher/src/host.rs): that host's own, and no later one's. */
const HOST_START_ENV: ReadonlySet<string> = new Set([...LAUNCHER_ENV, 'ELECTRON_RUN_AS_NODE', 'GENIE_HOST_BUILD', 'GENIE_RESOURCES']);

/** The environment of a launcher that a host starts (Tynn #1146): the host's, without what is that host's alone. */
export function launcherEnvFrom(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return Object.fromEntries(Object.entries(env).filter(([name]) => !HOST_START_ENV.has(name)));
}

export interface LauncherLink {
    /** The launcher's program, an absolute path. */
    readonly launcherExe: string;
    /** The host build the launcher named; `null` when it named none (a client-only install). */
    readonly hostBuild: string | null;
}

/** What the launcher told this process; `null` when no launcher started it (a dev run, the single-app install). */
export function launcherLink(env: Readonly<Record<string, string | undefined>>): LauncherLink | null {
    const exe = env.GENIE_LAUNCHER_EXE;
    if (typeof exe !== 'string' || exe.length === 0 || !(isAbsolute(exe) || /^[A-Za-z]:\\/.test(exe))) return null;
    const build = env.GENIE_LAUNCHER_HOST_BUILD;
    const hostBuild = typeof build === 'string' && !build.includes('+') && parseTrackBuild(build) !== null ? build : null;
    return { launcherExe: exe, hostBuild };
}

/**
 * THIS WINDOW'S OWN BUILD: the folder the launcher started it from, `<code>/client/<build>/genie-client` (app.getVersion is
 * the single app's version, not the track's). `null` for a window started any other way: nothing is guessed.
 */
export function clientBuildOf(execPath: string): string | null {
    const [program, build, track] = execPath.split(/[\\/]/).reverse();
    if (track !== 'client' || !build || !/^genie-client(\.exe)?$/i.test(program ?? '')) return null;
    return !build.includes('+') && parseTrackBuild(build) !== null ? build : null;
}

/**
 * OPENED PAST THE LAUNCHER (Tynn #1456): the client's own program, and no launcher named itself. A shortcut, a genie:// link
 * and a pressed notice start it so. A development tree and a Genie of one program are not in a client folder.
 */
export function openedPastTheLauncher(execPath: string, env: Readonly<Record<string, string | undefined>>): boolean {
    return clientBuildOf(execPath) !== null && launcherLink(env) === null;
}

/**
 * THE PROGRAM A genie:// LINK STARTS (Tynn #1456). On Windows this client's own build is removed two updates later, so the
 * links name the launcher's program above the builds, `<code>/client/genie-client.exe` (native/launcher/src/forward.rs),
 * where it stands. `null`: this program, as Electron has it.
 */
export function programForLinks(execPath: string, platform: NodeJS.Platform, exists: (file: string) => boolean): string | null {
    if (platform !== 'win32' || clientBuildOf(execPath) === null) return null;
    const above = win32.join(win32.dirname(win32.dirname(execPath)), win32.basename(execPath));
    return exists(above) ? above : null;
}

/** How main hands that build to its window's preload (an argument of the page's process). */
export const CLIENT_BUILD_ARG = '--genie-client-build=';

/**
 * WHERE THE LAUNCHER'S TRAY OPENS GENIE (Tynn #1058 L5): "Needs you: N" opens the Dashboard (the Deck merged into it, Tynn
 * #730), where a held login's Resume, a signed-out login's Log in and a paused account's Try again live; Settings… and Task
 * Manager… open those. The launcher hands the client `--show <route>`; only these routes are taken, anything else is ignored.
 */
export const LAUNCHER_SHOW_ROUTES = ['genie://dashboard', 'genie://settings', 'genie://hosting?tab=processes'] as const;
export type LauncherShowRoute = (typeof LAUNCHER_SHOW_ROUTES)[number];

/** The route a `--show <route>` in this argv asks for, when it is one the tray offers; `null` otherwise. */
export function launcherShowRoute(argv: readonly string[]): LauncherShowRoute | null {
    const at = argv.lastIndexOf('--show');
    const route = at >= 0 ? argv[at + 1] : undefined;
    return (LAUNCHER_SHOW_ROUTES as readonly string[]).includes(route ?? '') ? (route as LauncherShowRoute) : null;
}
