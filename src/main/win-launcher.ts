import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launcherLink } from '../core/launcher-link.js';

/**
 * genie-launch.exe (the launcher, native/launcher, Rust: its `detach`, `job` and `pipe-owner-only` modes; #1628, #1639, Tynn #1058): how Genie starts a process on Windows when what it
 * inherits, or what it starts, matters. `detach` starts genie-host inheriting only its log and NUL (never the window's
 * other handles, a DevTools socket among them); `job` runs a git read inside a kill-on-close job object, so ending the read
 * ends everything it started however it started it.
 *
 * Where it is: first the launcher that started this process (GENIE_LAUNCHER_EXE, core/launcher-link.ts: Genie.exe in the
 * NSIS folder, Tynn #1058 L3, where these modes now live); then, in the single-app install, `resources/bin`
 * (electron-builder's extraResources) — read from the process's own
 * resources path, or from GENIE_RESOURCES in genie-host (the window passes it); in a dev or CI tree, `build/win-launcher`
 * (scripts/build-win-launcher.mjs). `null` off Windows, or where it was not built (a dev machine with no MSVC): the
 * caller then starts the process with Node's spawn, as before.
 */
export const WIN_LAUNCHER = 'genie-launch.exe';

export function winLauncherPath(options: {
    readonly platform?: NodeJS.Platform;
    /** The launcher that started this process; absent = GENIE_LAUNCHER_EXE's. */
    readonly launcher?: string | null;
    readonly resources?: readonly (string | undefined)[];
    readonly devRoot?: string;
    readonly exists?: (path: string) => boolean;
} = {}): string | null {
    if ((options.platform ?? process.platform) !== 'win32') return null;
    const exists = options.exists ?? existsSync;
    const resources = options.resources ?? [(process as NodeJS.Process & { resourcesPath?: string }).resourcesPath, process.env['GENIE_RESOURCES']];
    const devRoot = options.devRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const launcher = options.launcher === undefined ? launcherLink(process.env)?.launcherExe ?? null : options.launcher;
    const candidates = [
        ...(launcher ? [launcher] : []),
        ...resources.filter((r): r is string => typeof r === 'string' && r.length > 0).map((r) => join(r, 'bin', WIN_LAUNCHER)),
        join(devRoot, 'build', 'win-launcher', WIN_LAUNCHER),
    ];
    return candidates.find((p) => exists(p)) ?? null;
}

/**
 * THIS INSTALL'S OWN PROGRAM, worked out from where this code runs and from nothing else (Tynn #1193: it asks Windows Hello).
 * What the environment names is not looked at. `from` is the folder of the host's bundle, `…/dist/main`. One place for each way Genie is installed:
 *
 *  - started by the launcher: the host is `<local>/Genie/host/<build>/app` (native/launcher/src/layout.rs), and the launcher
 *    `<local>/Programs/Genie/Genie.exe`, the installer's one folder (electron-builder.yml: per user, one click, no choice of folder);
 *  - the single app: beside the host's copy, where host-runtime.ts puts it; or the install's `resources/bin` when no copy could be made;
 *  - a tree it was built in: `build/win-launcher`.
 *
 * `null`: it is not there. The caller refuses; it never looks further.
 */
export function ownLauncherPath(options: { readonly platform?: NodeJS.Platform; readonly from?: string; readonly exists?: (path: string) => boolean } = {}): string | null {
    if ((options.platform ?? process.platform) !== 'win32') return null;
    const app = dirname(dirname(options.from ?? dirname(fileURLToPath(import.meta.url)))), over = dirname(app);
    const own = basename(app) === 'app' && basename(dirname(over)) === 'host' ? join(dirname(dirname(dirname(over))), 'Programs', 'Genie', 'Genie.exe')
        : basename(over) === 'host' ? join(app, WIN_LAUNCHER)
        : basename(app) === 'app.asar' ? join(over, 'bin', WIN_LAUNCHER)
        : join(app, 'build', 'win-launcher', WIN_LAUNCHER);
    return (options.exists ?? existsSync)(own) ? own : null;
}
