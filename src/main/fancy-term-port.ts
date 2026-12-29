import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { win32 } from 'node:path';
import { PROGRAM_LOOKUP_VARIABLE, batchPathRefusalWords, batchRefusalWords, findBatchFile, findProgram, notFoundWords, unsafeBatchArgument, variableInBatchPath, type LookupPorts } from '../core/program-lookup.js';
import { ptyShellLaunch } from '../core/shell-launch.js';
import { fanOut } from '../core/fan-out.js';
import { TerminalOutputCounter, type TerminalDataPosition, type TerminalPosition } from '../core/terminal-stream.js';
import {
    configureInProcessBackend,
    detectShells,
    inProcessBackend,
    parseCommandLine,
    resolveDefaultShell,
} from '@particle-academy/fancy-term-host';
import type { PtyOpened, PtyPort, PtySpawnOptions } from './terminal-host.js';
import { terminalCloser, type ClosingPorts } from './terminal-closing.js';

/**
 * `fancy-term-host` behind Genie's `PtyPort`.
 *
 * The engine is Fancy's and does the real work — the pty, bounded scrollback, snapshot and
 * replay, retained ptys, the OSC-7 cwd hook. This file is the mapping onto the four verbs and
 * two subscriptions `TerminalHost` asks for, and nothing more: the port is deliberately smaller
 * than the engine's `PtyBackend`, so that Genie cannot drift into reimplementing what the
 * package owns.
 *
 * ## The one rule holds here too
 *
 * Nothing in this file can name an agent. `PtySpawnOptions` is a cwd, an optional command and
 * a size; `TerminalHost` adds a workspace. There is no path from an `AgentId` to this spawn,
 * and `test/no-agent-pty.test.ts` counts that at the host.
 *
 * ## Dependency shape, decided by the owner 2026-10-10
 *
 * `@xterm/*` are `fancy-term`'s declared peers. They are NOT declared in genie2's `package.json` —
 * npm installs peers on its own — and the manifest stays Fancy and Prism only. Fancy bounded the
 * xterm ranges (`<6`, `<0.11`) in `fancy-term@0.6.1` so a new major can no longer resolve silently.
 * The pty is `fancy-pty`'s, which `fancy-term-host` depends on by a range: the lockfile decides which
 * one Genie has (test/terminal-packages-1303.test.ts). `node-pty` is gone since 0.13 (Tynn #1303).
 */

/** The slice of `PtyBackend` this adapter uses. Injected so the mapping is testable without a pty. */
export interface HostBackend {
    create(opts: {
        id: string;
        cwd: string;
        shell?: string;
        args?: string[];
        cols?: number;
        rows?: number;
        /** Extra env overrides, merged on top of the engine's process.env. */
        env?: Record<string, string>;
    }): { id: string; pid: number; shell: string; existing: boolean; scrollback: string };
    write(id: string, data: string): boolean;
    resize(id: string, cols: number, rows: number): boolean;
    kill(id: string): boolean;
    getScrollback(id: string): string | undefined;
    /** Whether the engine holds a live pty under this id (`PtyBackend.isLive`). Optional so a test double may leave it out. */
    isLive?(id: string): boolean;
    on(event: 'data', listener: (id: string, data: string) => void): unknown;
    on(event: 'exit', listener: (id: string, payload: { exitCode: number; signal?: number }) => void): unknown;
    /** A shell's folder, learned from OSC-7 by the engine's cwd hook (debounced; `track_cwd` gates the hook). */
    on(event: 'cwd', listener: (id: string, cwd: string) => void): unknown;
}

export interface FancyTermPortOptions {
    /** The user's login shell, when a terminal names no command. The engine resolves it. */
    defaultShell: () => { command: string; args: string[] };
    /** Which shell runs a `shell: true` command line (core/shell-launch.ts). Defaults to this process's platform. */
    platform?: NodeJS.Platform;
    /** Where a program is looked for. Defaults to this machine's. */
    lookup?: LookupPorts;
    /**
     * WINDOWS: what a bare `bash` starts (Tynn #1044), the Git Bash Terminals open; `null` = none here. Absent = no
     * override, and `bash` is looked up on PATH like any program. Elsewhere it is never asked.
     */
    gitBash?: () => string | null;
    /** For a person's terminals: Codex in front is asked to quit before its terminal ends (terminal-closing.ts). Absent or `null` = every pty ends at once. */
    closing?: ClosingPorts | null;
}

export interface GitBashPorts {
    /** The Git Bash Terminals open (fancy-term-host's own detection: fixed install folders), or `null`. */
    readonly installed: () => string | null;
    /** Where `git` is looked for: this machine's PATH, absolute entries only, never the working folder. */
    readonly lookup: LookupPorts;
}

const realIsFile = (path: string): boolean => { try { return statSync(path).isFile(); } catch { return false; } };

/**
 * WINDOWS' GIT BASH: the one Terminals open (fixed install folders under Program Files and LocalAppData), else the bash.exe
 * beside the `git` on PATH (Git\cmd\git.exe or Git\bin\git.exe → Git\bin\bash.exe: Git installed elsewhere, C:\tools\git,
 * scoop), else `null`. Never the working folder: neither source looks there.
 */
export function detectedGitBash(ports: GitBashPorts = { installed: () => detectShells().find((s) => s.id === 'git-bash')?.command ?? null, lookup: { platform: process.platform, env: process.env } }): string | null {
    const installed = ports.installed();
    if (installed) return installed;
    const git = findProgram('git', ports.lookup);
    if (git === null || !win32.isAbsolute(git)) return null;
    const bash = win32.join(win32.dirname(git), '..', 'bin', 'bash.exe');
    return (ports.lookup.isFile ?? realIsFile)(bash) ? bash : null;
}

/**
 * A BARE `bash` ON WINDOWS IS GIT BASH (Tynn #1044). Looked up on PATH it is System32's bash.exe, WSL's launcher, because
 * System32 comes before Git: a kept process's or a flow's `bash -c …` ran in Linux, with Linux's PHP, beside a workspace
 * whose toolchain is Windows'. The Git Bash Terminals open runs it instead; with none installed, PATH as before. Never a
 * bash.exe in the working folder: this path comes from fixed install folders, and the PATH lookup skips the working folder.
 */
function bareBash(command: string, platform: NodeJS.Platform, gitBash: (() => string | null) | undefined): string | null {
    if (platform !== 'win32' || !gitBash || !/^bash(\.exe)?$/i.test(command)) return null;
    return gitBash();
}

/**
 * CODEX STARTED IN A GENIE TERMINAL RUNS ON ITS OWN, not on a shared background server: with this variable there, and nothing
 * in it, Codex keeps its server inside its own process and runs its commands here as before. In every terminal Genie opens,
 * kept processes and sign-ins too, unless the name already has a value here or in the terminal's own settings (an empty one
 * counts); one the person's shell profile sets comes later and wins. Nothing is written to Codex's folder or a profile.
 *
 * THE SHARED SERVER from a Genie terminal: Codex 0.180.0 takes any value for one, an empty one too, so the variable is taken away
 * in that shell: `env -u CODEX_EXEC_SERVER_URL codex`, in PowerShell `Remove-Item Env:CODEX_EXEC_SERVER_URL` first.
 */
const CODEX_SERVER_VARIABLE = 'CODEX_EXEC_SERVER_URL';

function codexOnItsOwn(platform: NodeJS.Platform, ...given: ReadonlyArray<Readonly<Record<string, string | undefined>>>): Record<string, string> {
    // Windows reads a variable's name in any case.
    const same = (name: string) => (platform === 'win32' ? name.toUpperCase() : name) === CODEX_SERVER_VARIABLE;
    return given.some((env) => Object.entries(env).some(([name, value]) => value !== undefined && same(name))) ? {} : { [CODEX_SERVER_VARIABLE]: ' ' };
}

/**
 * What a terminal goes without (Tynn #752), as the engine takes it: a name with `undefined` is not in the program's environment at all, where an
 * empty value would be. Under the name THIS process has it by too: Windows reads a name in any case, and the engine lays these over process.env.
 */
function takenAway(platform: NodeJS.Platform, without: readonly string[]): Record<string, string> {
    const same = (name: string) => (platform === 'win32' ? name.toUpperCase() : name), named = new Set(without.map(same));
    return Object.fromEntries([...without, ...Object.keys(process.env).filter((name) => named.has(same(name)))].map((name) => [name, undefined as unknown as string]));
}

export function fancyTermPort(backend: HostBackend, options: FancyTermPortOptions): PtyPort {
    /*
     * One subscription on the engine, fanned out to however many listeners the host has.
     *
     * `PtyBackend.on` is an EventEmitter with no `off` in the port's contract, so subscribing
     * per listener would leak one engine listener per closed window — the previous build's
     * exact leak. Subscribe once, keep our own set, hand back real unsubscribes.
     */
    const counters = new Map<string, TerminalOutputCounter>();
    const dataListeners = new Set<(id: string, data: string, position?: TerminalDataPosition) => void>();
    const exitListeners = new Set<(id: string, exitCode: number, position?: TerminalPosition) => void>();
    const cwdListeners = new Set<(id: string, cwd: string) => void>();
    const closer = options.closing ? terminalCloser(backend, options.closing) : null;
    /** Each live pty's process, for the closer. */
    const pids = new Map<string, number>();
    const closing = (id: string): boolean => closer?.closing(id) ?? false;
    // Each listener on its own (core/fan-out.ts): one that throws never reaches the engine, whose final flush during a
    // pty's exit is where a throw costs the exit.
    backend.on('data', (id, data) => {
        const position = counters.get(id)?.append(data);
        fanOut(dataListeners, position ? [id, data, position] : [id, data], 'terminal data');
    });
    backend.on('exit', (id, payload) => {
        // The engine reports `{ exitCode, signal? }`; the host wants the code. Flattening here
        // keeps `TerminalHost` ignorant of the engine's payload shape.
        const position = counters.get(id)?.snapshot(); counters.delete(id); pids.delete(id);
        fanOut(exitListeners, position ? [id, payload.exitCode, position] : [id, payload.exitCode], 'terminal exit');
    });
    // A shell's folder after `cd` (Tynn #1140): TerminalHost keeps it, so a moved workspace reopens the terminal there.
    backend.on('cwd', (id, cwd) => { fanOut(cwdListeners, [id, cwd], 'terminal cwd'); });

    return {
        open(spawn: PtySpawnOptions): PtyOpened {
            // The engine keys a pty on a caller-chosen id. Minted here, never by the renderer:
            // a renderer-chosen id that collided would JOIN an existing pty (`existing: true`)
            // rather than open a new one, silently.
            const id = `term_${randomUUID()}`;
            // A command line asked to run through the shell is (`&&`, pipes, quoting); otherwise it is split as before.
            // On Windows the line travels in the environment, never in the argv (genie#1428: a pty's argv cannot carry a quote to cmd).
            const shellLine = spawn.command && spawn.shell ? ptyShellLaunch(options.platform ?? process.platform, options.defaultShell, spawn.command, { ...process.env, ...(spawn.env ?? {}) }) : null;
            const { command, args } = shellLine ?? (spawn.command ? parseCommandLine(spawn.command) : options.defaultShell());
            const launchEnv = shellLine?.env ?? {};

            // A whole path, always: the engine's own search must never see a bare name, whichever engine this is. Nothing found starts nothing, and the words say so.
            const lookup = options.lookup ?? { platform: options.platform ?? process.platform, env: process.env };
            const program = bareBash(command, lookup.platform, options.gitBash) ?? findProgram(command, lookup) ?? findBatchFile(command, lookup);
            if (program === null) throw new Error(notFoundWords(command, lookup));
            const unsafe = unsafeBatchArgument(program, args);
            if (unsafe !== null) throw new Error(batchRefusalWords(command, unsafe));
            const variable = lookup.platform === 'win32' ? variableInBatchPath(program, { ...process.env, ...(spawn.env ?? {}) }) : null;
            if (variable !== null) throw new Error(batchPathRefusalWords(command, variable));

            // A quiet pty already has an epoch. Count at the one producer subscription, before fan-out or reentrant create output.
            counters.set(id, new TerminalOutputCounter(randomUUID()));
            try {
                const created = backend.create({
                    id,
                    cwd: spawn.cwd,
                    shell: program,
                    args,
                    ...(spawn.cols === undefined ? {} : { cols: spawn.cols }),
                    ...(spawn.rows === undefined ? {} : { rows: spawn.rows }),
                    // The caller's only when given: a plain shell gets the user's environment and the two names below, nothing else.
                    // GENIE_TERMINAL_ID in EVERY terminal (§6.9): the id is minted above, so the shell is born knowing which terminal it is.
                    // A caller's own GENIE_TERMINAL_ID wins (the Take Over host mints an attribution id of its own); the engine merges this over process.env.
                    env: { ...takenAway(options.platform ?? process.platform, spawn.without ?? []), GENIE_TERMINAL_ID: id, ...codexOnItsOwn(options.platform ?? process.platform, process.env, spawn.env ?? {}), ...(spawn.env ?? {}), ...launchEnv, ...(spawn.personal ? { [PROGRAM_LOOKUP_VARIABLE]: undefined as unknown as string } : {}) },
                });
                // An engine that could not start the process answers a non-positive pid rather than
                // throwing (fancy-term-host 0.10.0-rc.1 on the installed app: the helper could not be
                // executed from inside app.asar). That is NOT an open terminal, and handing it back
                // as one puts a pane on screen with nothing behind it and no error anywhere (§5).
                if (!(created.pid > 0)) {
                    backend.kill(created.id);
                    throw new Error(`the terminal engine could not spawn ${created.shell || command} (pid ${created.pid}) in ${spawn.cwd}`);
                }
                pids.set(created.id, created.pid);
                return { id: created.id, pid: created.pid, shell: created.shell, scrollback: created.scrollback };
                } catch (error) { counters.delete(id); throw error; }
        },
        position: id => counters.get(id)?.snapshot() ?? null,
        // A terminal being ended is gone for whoever asks: nothing typed reaches it any more.
        write: (id, data) => !closing(id) && backend.write(id, data),
        resize: (id, cols, rows) => !closing(id) && backend.resize(id, cols, rows),
        kill: (id) => {
            const pid = pids.get(id);
            return closer && pid !== undefined ? closer.close(id, pid) : backend.kill(id);
        },
        ...(closer ? { settled: (withinMs: number) => closer.settled(withinMs) } : {}),
        scrollback: (id) => backend.getScrollback(id),
        // Asked of the engine every time (the supervisor's liveness check): never a set this adapter remembers.
        ...(backend.isLive ? { isLive: (id: string) => !closing(id) && backend.isLive!(id) } : {}),
        onData(listener) {
            dataListeners.add(listener);
            return () => dataListeners.delete(listener);
        },
        onExit(listener) {
            exitListeners.add(listener);
            return () => exitListeners.delete(listener);
        },
        onCwd(listener) {
            cwdListeners.add(listener);
            return () => { cwdListeners.delete(listener); };
        },
    };
}

/** The engine's snapshot port, with nothing behind it: Genie saves no scrollback (the owner's decision 2, 2026-11-02; plan §13). */
export const NO_SNAPSHOTS = { writeSnapshot: () => null, readSnapshot: () => null, deleteSnapshot: () => {}, encrypting: () => false };

/**
 * The REAL engine, wired for this process.
 *
 * `fancy-term-host`'s in-process backend wants two ports: settings (which gate the cwd hook
 * and detached terminals) and a snapshot store, which here keeps nothing.
 *
 * Settings come from a tiny literal rather than a settings subsystem that does not exist yet:
 * cwd tracking on, detached terminals off. A missing key makes the engine apply its default.
 */
/**
 * The engine's settings port over GENIE'S settings (§6.5). fancy-term-host speaks 'on' / 'off' for
 * the keys it gates on (the OSC-7 cwd hook, read LIVE from Genie's settings; detached terminals, always off); read LIVE so a change in the
 * Settings surface reaches the engine on its next look. A key Genie has no value for is left to the
 * engine's own default. This replaces a literal that made the two settings change nothing.
 */
export function engineSettingsFrom(values: () => Readonly<Record<string, boolean | string>>): { get(key: string): string | undefined } {
    return {
        get: (key) => {
            // genie-host owns the terminals and keeps them past a window's quit: the engine never detaches one (Tynn #416).
            if (key === 'detached_terminals') return 'off';
            if (key !== 'track_cwd') return undefined;
            const v = values()[key];
            return typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'string' ? v : undefined;
        },
    };
}

export function realFancyTermPort(settingsValues: () => Readonly<Record<string, boolean | string>> = () => ({ track_cwd: true })): PtyPort {
    const settings = engineSettingsFrom(settingsValues);
    configureInProcessBackend({
        settings,
        snapshots: NO_SNAPSHOTS,
    });
    return fancyTermPort(inProcessBackend(), { defaultShell: () => resolveDefaultShell(settings), gitBash: detectedGitBash });
}
