import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { app, dialog } from 'electron';
import { LAUNCHER_ENV } from '../core/launcher-link.js';
import { pidAlive } from './engine-launch.js';
import { launcherProgram } from './launcher-place.js';
import { genieRoot, runtimeDir } from './paths.js';
import { openThroughLauncher } from './through-launcher.js';

/*
 * THE PROCESS OF A GENIE OPENED PAST ITS LAUNCHER (Tynn #1456; entry.ts sends it here before any of Genie's window loads).
 * With a Genie window already open, Electron's single-instance lock has given that window what was asked, and this process
 * ends. With none, the launcher is started and opens Genie; this process shows nothing but a failure.
 */

/** How long the launcher may take to refuse. One that still runs then has become the launcher. */
const WAIT_MS = 15_000;

function start(program: string, args: readonly string[]): Promise<number | 'running' | 'failed'> {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const name of LAUNCHER_ENV) delete env[name];
    return new Promise((resolve) => {
        const child = spawn(program, [...args], { detached: true, stdio: 'ignore', windowsHide: false, env });
        const waited = setTimeout(() => resolve('running'), WAIT_MS);
        const ended = (how: number | 'failed'): void => { clearTimeout(waited); resolve(how); };
        child.once('error', () => ended('failed'));
        child.once('exit', (code) => ended(code ?? 1));
        child.unref();
    });
}

async function run(): Promise<void> {
    if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
    // The window the launcher opens takes this lock next.
    app.releaseSingleInstanceLock();
    const why = await openThroughLauncher({
        program: () => launcherProgram({
            runtimeDir: runtimeDir(genieRoot()), execPath: process.execPath, platform: process.platform, env: process.env, home: homedir(),
            read: (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } },
            exists: existsSync, alive: pidAlive,
        }),
        start,
        log: (line) => console.log(`[genie] ${line}`),
    }, process.argv);
    if (why !== null) dialog.showErrorBox('Genie', why);
    app.exit(why === null ? 0 : 1);
}

void run();
