import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/**
 * HOW A PROGRAM IS FOUND ON WINDOWS. By a whole path, from Genie's own PATH, whatever the working folder is. Windows' own search also looks in a working folder and in whatever PATH a spawn was handed, so a program is resolved here first. `.\tool` and other names
 * with a folder in them are the caller's own choice and are left alone. Elsewhere the OS's search is already this.
 *
 * The system's own programs come from the system folder, whatever PATH says. A name not found on PATH becomes a whole path that does not exist, so it fails as not found rather than falling back to a search.
 *
 * Only .exe and .com: what can start with no shell, as Node's own search does. A shim is a shell's to run, and that is the caller's to say.
 */
export const PROGRAM_LOOKUP_VARIABLE = 'NoDefaultCurrentDirectoryInExePath';

export interface ProcessPorts {
    readonly platform: NodeJS.Platform;
    readonly env: NodeJS.ProcessEnv;
    readonly home: () => string;
    readonly chdir: (to: string) => void;
}

/** First thing in every process. The variable passes to what it starts. The folder is its own, never one it was started in. Neither is a reason not to start. */
export function hardenProcess(ports: ProcessPorts = { platform: process.platform, env: process.env, home: homedir, chdir: (to) => process.chdir(to) }): void {
    if (ports.platform !== 'win32') return;
    ports.env[PROGRAM_LOOKUP_VARIABLE] = '1';
    try { ports.chdir(ports.home()); } catch { /* It stays where it is: the variable and the whole paths still hold. */ }
}

export interface LookupPorts {
    readonly platform: NodeJS.Platform;
    readonly env: NodeJS.ProcessEnv;
    readonly isFile?: (path: string) => boolean;
    /** Where answers are kept: absent = the shared one when the real disk is read (no `isFile`), none when `isFile` is given; `null` = none. */
    readonly cache?: ProgramLookupCache | null;
}

/** How long a found program is believed for the same PATH before PATH is walked again (a program put earlier on an unchanged PATH). */
export const PROGRAM_LOOKUP_FRESH_MS = 10_000;
const PROGRAM_LOOKUP_KEPT = 256;

/**
 * THE PATH WALK IS NOT PAID PER CALL (Tynn #790). Every git read resolves `git`, and the walk is a synchronous stat of each
 * PATH entry until the file is found: on genie-host's thread, during a build that changes many files, it was 71 ms of a
 * 224 ms stall on Windows. A FOUND answer is kept for {@link PROGRAM_LOOKUP_FRESH_MS}, keyed on the PATH it was found on
 * and the file names asked for, and a call inside that time touches no disk: a synchronous stat is what blocks the thread
 * when the disk is busy, so not even one is made. A new PATH is a new key, so a toolchain change is seen at once; a file
 * put on or taken off an unchanged PATH is seen once the answer is that old (taken off: until then a start fails as not
 * found, as it would have a moment before). It is the same walk's answer, so the rules above still hold: only absolute
 * entries, never the working folder, which is not part of the key because it never takes part. Not found is never kept:
 * a program installed after is found on the next call. PATHEXT takes no part (only .exe and .com, the walk's own rule).
 */
export class ProgramLookupCache {
    readonly #kept = new Map<string, { readonly path: string; readonly at: number }>();
    readonly #now: () => number;
    /** How many walks of PATH this cache has let through (a measure, for tests). */
    walks = 0;
    constructor(now: () => number = Date.now) { this.#now = now; }

    find(key: string, walk: () => string | null): string | null {
        const kept = this.#kept.get(key);
        if (kept && this.#now() - kept.at < PROGRAM_LOOKUP_FRESH_MS) return kept.path;
        this.#kept.delete(key);
        this.walks += 1;
        const found = walk();
        if (found !== null) {
            if (this.#kept.size >= PROGRAM_LOOKUP_KEPT) this.#kept.clear();
            this.#kept.set(key, { path: found, at: this.#now() });
        }
        return found;
    }

    clear(): void { this.#kept.clear(); }
}

/** The one cache every real lookup in this process shares. */
export const programLookupCache = new ProgramLookupCache();

const WHOLE = /^[A-Za-z]:[\\/]|^\\\\/;
const realIsFile = (path: string): boolean => { try { return statSync(path).isFile(); } catch { return false; } };

function systemRoot(env: NodeJS.ProcessEnv): string {
    const root = env['SystemRoot'] ?? env['SYSTEMROOT'] ?? '';
    return WHOLE.test(root) ? root : 'C:\\Windows';
}

const SYSTEM: Readonly<Record<string, readonly string[]>> = {
    cmd: ['System32', 'cmd.exe'],
    powershell: ['System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'],
    reg: ['System32', 'reg.exe'],
    taskkill: ['System32', 'taskkill.exe'],
    netsh: ['System32', 'netsh.exe'],
    where: ['System32', 'where.exe'],
    schtasks: ['System32', 'schtasks.exe'],
    icacls: ['System32', 'icacls.exe'],
    certutil: ['System32', 'certutil.exe'],
    whoami: ['System32', 'whoami.exe'],
};

/** The first of these file names in an absolute PATH entry, or `null`. A relative entry and the working folder are never looked in. */
function onPath(files: readonly string[], ports: LookupPorts): string | null {
    const isFile = ports.isFile ?? realIsFile;
    const path = ports.env['PATH'] ?? ports.env['Path'] ?? '';
    const cache = ports.cache !== undefined ? ports.cache : ports.isFile ? null : programLookupCache;
    if (!cache) return walkPath(files, path, isFile);
    return cache.find(`${files.join('|')}\0${path}`, () => walkPath(files, path, isFile));
}

function walkPath(files: readonly string[], path: string, isFile: (path: string) => boolean): string | null {
    for (const raw of path.split(';')) {
        const entry = raw.trim().replace(/^"(.*)"$/, '$1');
        if (!WHOLE.test(entry)) continue;
        for (const file of files) {
            const whole = win32.join(entry, file);
            if (isFile(whole)) return whole;
        }
    }
    return null;
}

/** The whole path of what this name would start with no shell, or `null` when nothing would. Windows only; elsewhere the name, as the OS's own search is already this. */
/**
 * A Windows system program's whole path, for text another program runs: a script, or an elevation's target. Those are out of
 * reach of this module's runner, and each has its own search. Not a guess: a name not in the table is refused.
 */
export function systemProgram(name: string, env: NodeJS.ProcessEnv = process.env): string {
    const parts = SYSTEM[name.toLowerCase().replace(/\.exe$/, '')];
    if (!parts) throw new Error(`${name} is not a Windows system program Genie knows the path of`);
    return [systemRoot(env), ...parts].join('\\');
}

export function findProgram(name: string, ports: LookupPorts = { platform: process.platform, env: process.env }): string | null {
    if (ports.platform !== 'win32') return name;
    if (/[\\/]/.test(name) || WHOLE.test(name)) return name;
    const stem = name.replace(/\.(exe|com)$/i, '');
    const system = SYSTEM[stem.toLowerCase()];
    if (system) return win32.join(systemRoot(ports.env), ...system);
    return onPath(/\.(exe|com)$/i.test(name) ? [name] : [`${name}.com`, `${name}.exe`], ports);
}

/** The whole path of a batch file by this name, in an absolute PATH entry only, or `null`. Windows only. Not for a shell's line: the engine starts it as it starts a program. */
export function findBatchFile(name: string, ports: LookupPorts = { platform: process.platform, env: process.env }): string | null {
    if (ports.platform !== 'win32' || /[\\/]/.test(name)) return null;
    return onPath(/\.(cmd|bat)$/i.test(name) ? [name] : [`${name}.cmd`, `${name}.bat`], ports);
}

/** The first program or batch file by this name on PATH, whichever folder comes first: what a shell would start. Windows only. */
export function findStartable(name: string, ports: LookupPorts = { platform: process.platform, env: process.env }): string | null {
    if (ports.platform !== 'win32' || /[\\/]/.test(name)) return null;
    return onPath([`${name}.com`, `${name}.exe`, `${name}.bat`, `${name}.cmd`], ports);
}

/**
 * Windows always runs a batch file through cmd, so an argument can be a command to it however it's quoted. The argument
 * that can't go to one, or `null`. fancy-pty refuses the same set, from 0.5.0.
 */
export function unsafeBatchArgument(program: string, args: readonly string[]): string | null {
    if (!/\.(cmd|bat)$/i.test(program)) return null;
    return args.find((arg) => /[&|<>^%"!\r\n]/.test(arg)) ?? null;
}

/** Why such a start was refused, in words. */
export function batchRefusalWords(command: string, argument: string): string {
    return `${command} is a batch file, and Windows would read part of its argument "${argument}" as a command. Nothing was started.`;
}

/** Variables cmd has without any being set. */
const CMD_OWN = new Set(['CD', 'DATE', 'TIME', 'RANDOM', 'ERRORLEVEL', 'CMDEXTVERSION', 'CMDCMDLINE', 'HIGHESTNUMANODENUMBER', '__CD__', '__APPDIR__', 'PATH', 'PATHEXT', 'COMSPEC', 'PROMPT']);

/**
 * The variable in a batch file's OWN path, as written there, or `null`. cmd puts its value in even between quotes, and then looks
 * for the file in another place. Measured: `&`, `^`, `(`, a lone `%` and a name that is no variable do no harm there.
 */
export function variableInBatchPath(program: string, env: Readonly<Record<string, string | undefined>>): string | null {
    if (!/\.(cmd|bat)$/i.test(program)) return null;
    const set = new Set(Object.keys(env).filter((name) => env[name] !== undefined).map((name) => name.toUpperCase()));
    return program.split('%').slice(1, -1).find((name) => set.has(name.toUpperCase()) || CMD_OWN.has(name.toUpperCase())) ?? null;
}

/** Why such a start was refused, in words. */
export function batchPathRefusalWords(command: string, name: string): string {
    return `${command} is a batch file in a folder whose name holds "%${name}%". Windows would put a variable in its place and not find the file. Nothing was started.`;
}

/** Whether a start was refused for that, by Genie or by fancy-pty: trying again cannot change it. */
export function isBatchRefusal(reason: string): boolean {
    return /is a batch file, and Windows would read part of its argument|is a batch file in a folder whose name holds|refusing to start the batch file/.test(reason);
}

export function resolveProgram(name: string, ports: LookupPorts = { platform: process.platform, env: process.env }): string {
    return findProgram(name, ports) ?? win32.join(systemRoot(ports.env), 'System32', `${name.replace(/\.(exe|com)$/i, '')}.exe`);
}

/**
 * Whether a bare name would start on Linux or macOS, asked as `execvp` asks, which is what a terminal starts with: every place on the
 * PATH in order, one named from the folder it starts in too, an empty one being that folder, past a file that may not be run. Nothing is
 * kept: asked again, it looks again.
 */
export function startsByName(name: string, ports: { readonly env: Readonly<Record<string, string | undefined>>; readonly folder: string; readonly runs: (path: string) => boolean }): boolean {
    return (ports.env['PATH'] ?? '/bin:/usr/bin').split(':').some((place) => ports.runs(posix.resolve(ports.folder, place, name)));
}

/** Why a name can't be started, in words. Names no path that isn't there. */
export function notFoundWords(name: string, _ports: LookupPorts = { platform: process.platform, env: process.env }): string {
    return `"${name}" was not found on this machine's PATH, so nothing was started.`;
}
