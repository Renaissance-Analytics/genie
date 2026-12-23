import { closeSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { ACP_PROVIDERS } from '../core/engine.js';
import { type ProviderAccountHome } from '../core/accounts.js';
import { cliAnswers, judgeProviderHealth, type CommandAnswer, type ProgramFile, type ProviderHealth } from '../core/provider-health.js';
import { providerLogin } from '../core/provider-login.js';
import type { CopyUsed } from '../core/provider-copies.js';
import { ownCopies } from '../core/provider-own-copies.js';
import { providerChoiceFile, readProviderChoice } from './provider-choice.js';
import { occupiedBy, providerCopy, providerOnPath, resolveProviderProgram } from '../core/provider-program.js';
import { platformArgv, type Platform } from '../core/toolchain.js';
import { processEnv, refreshPersistedPath } from './toolchain-ops.js';

/**
 * A PROVIDER CLI'S HEALTH, MEASURED (Tynn #698) — the main-side half: find the file the agent would run, read its first
 * bytes, and run it for real — `<cli> --version`, then the provider's own no-cost status call (`claude auth status`,
 * `codex login status`). A program that cannot run (the npm placeholder, another processor's build, a shim pointing at
 * nothing) is never run: its bytes already say so. `core/provider-health.ts` judges.
 *
 * An explicit `GENIE2_<PROVIDER>_BINARY` is the person's answer (a stub provider, a pinned build): it is checked to exist
 * and nothing more, as `providerStartProblem` treats it.
 */

export interface ProviderHealthPorts {
    readonly platform: NodeJS.Platform;
    /** This machine's processor, as Node names it. */
    readonly arch: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly isFile: (path: string) => boolean;
    readonly readText: (path: string) => string;
    /** A file's first bytes, or `null` when unreadable. */
    readonly readHead: (path: string) => Uint8Array | null;
    /** Where a link leads (the path itself when it is not one). */
    readonly realpath: (path: string) => string;
    /** What a link names, there or not; `null` when it is no link. */
    readonly linkTarget?: (path: string) => string | null;
    /** The program the person chose for this provider (Tynn #577), or `null`. */
    readonly chosen: (provider: string) => string | null;
    readonly now: () => number;
    /** The names in a folder, none when it is not there: the copies other apps keep (Tynn #1229). Absent = not looked for. */
    readonly names?: (dir: string) => readonly string[];
    /** Read the PATH this machine has NOW into `env` (Windows: an install changes only the next process's). Absent = `env` is it. */
    readonly refreshPath?: () => Promise<void>;
    readonly run: (binary: string, args: readonly string[], options?: { readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>>; readonly input?: string; readonly endInputOnOutput?: string }) => Promise<{ readonly exitCode: number; readonly stdout: string; readonly streams?: { readonly stdout: string; readonly stderr: string } }>;
}

/**
 * A CLI of 200 MB the machine has not read before (just installed or updated, or the first start after a restart) is read
 * whole by its virus scanner first: 20 s was not enough on a slow one, and cutting it off made the next try begin again (#1229).
 */
const VERSION_TIMEOUT_MS = 60_000;
const STATUS_TIMEOUT_MS = 30_000;
/** npm's batch shim names its target relative to itself, in both of its shapes (with a `%_prog%` interpreter, or none). */
const SHIM_TARGET = /"%dp0%\\([^"%\r\n]+)"/;
/**
 * The file an npm shim runs, read the way cmd runs it. The shim's `IF EXIST "%dp0%\node.exe" (SET "_prog=%dp0%\node.exe")
 * ELSE (SET "_prog=node")` is a PROBE for an optional interpreter, not the target: without that node.exe beside it cmd
 * runs `node` from PATH (Tynn #712). So conditionals and assignments are skipped, and the target is the first
 * `"%dp0%\..."` on a line that runs something.
 */
export function npmShimTarget(shimText: string): string | undefined {
    for (const line of shimText.split(/\r?\n/)) {
        if (/^\s*(?:IF\s|SET\s|\))/i.test(line)) continue;
        const target = SHIM_TARGET.exec(line)?.[1];
        if (target) return target;
    }
    return undefined;
}
const RUNS_DIRECTLY =/\.(exe|com)$/i;
const CLAUDE_NPM_PROGRAM = /[\\/]node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]bin[\\/]claude(\.exe)?$/i;

type Located = (ProgramFile & { readonly configured?: boolean; readonly using?: CopyUsed }) | null;

function variable(env: ProviderHealthPorts['env'], name: string): string | undefined {
    const lower = name.toLowerCase();
    return Object.entries(env).find(([key]) => key.toLowerCase() === lower)?.[1];
}

/** For the npm placeholder: is the platform's native package on disk, beside or inside the wrapper package? */
function nativePackage(path: string, ports: ProviderHealthPorts): boolean | null {
    if (!CLAUDE_NPM_PROGRAM.test(path)) return null;
    const p = ports.platform === 'win32' ? win32 : posix;
    const root = p.dirname(p.dirname(path));
    const keys = ports.platform === 'linux' ? [`linux-${ports.arch}`, `linux-${ports.arch}-musl`] : [`${ports.platform}-${ports.arch}`];
    return keys.some((key) => [p.join(root, 'node_modules', '@anthropic-ai', `claude-code-${key}`, 'package.json'), p.join(p.dirname(root), `claude-code-${key}`, 'package.json')].some((f) => ports.isFile(f)));
}

function file(path: string, ports: ProviderHealthPorts, via?: string): ProgramFile {
    const exists = ports.isFile(path);
    const head = exists ? ports.readHead(path) : null;
    const placeholder = head !== null && /native binary not installed/.test(new TextDecoder('latin1').decode(head.subarray(0, 4096)));
    return { path, ...(via !== undefined && via !== path ? { via } : {}), exists, head, ...(placeholder ? { nativePackage: nativePackage(path, ports) } : {}) };
}

/** The file `<provider>` runs as here, or `null` when there is none. */
export function locateProviderProgram(provider: string, ports: ProviderHealthPorts): Located {
    const configured = variable(ports.env, `GENIE2_${provider.toUpperCase()}_BINARY`)?.trim();
    if (configured) return { path: configured, exists: ports.isFile(configured), head: null, configured: true };
    // THE SAME RESOLUTION AN AGENT'S START USES (session-host.ts providerBinary), so what is measured is what runs.
    const program = resolveProviderProgram(provider, ports);
    const first = providerOnPath(provider, ports);
    if (program.kind === 'found' && program.using !== 'path') {
        return { ...file(ports.platform === 'win32' ? program.path : ports.realpath(program.path), ports, program.path), using: program.using };
    }
    if (ports.platform === 'win32') {
        if (program.kind === 'found') return file(program.path, ports, first ?? undefined);
        if (program.kind === 'wrapper') return file(program.file, ports);
        if (first === null) return null;
        if (!/\.(cmd|bat)$/i.test(first)) return file(first, ports);
        const target = npmShimTarget(ports.readText(first));
        return target ? file(win32.join(win32.dirname(first), target), ports, first) : file(first, ports);
    }
    return first === null ? null : file(ports.realpath(first), ports, first);
}

async function answer(ports: ProviderHealthPorts, binary: string, args: readonly string[], timeoutMs: number, env?: Readonly<Record<string, string>>): Promise<CommandAnswer> {
    try {
        // No environment of Genie's making: the provider is asked in its normal home (Tynn #753) -- or, for a Claude account
        // with a directory of its own (Tynn #1011), in that directory, as its launches are.
        const r = await ports.run(binary, args, { timeoutMs, ...(env ? { env } : {}) });
        const output = r.streams ? [r.streams.stdout, r.streams.stderr].filter(Boolean).join('\n') : r.stdout;
        return { exitCode: r.exitCode, output };
    } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        return { exitCode: null, output: '', error: typeof code === 'string' ? code : error instanceof Error ? error.message : String(error) };
    }
}

/** How to run the located program with `args`: a native program directly; an npm shim through cmd.exe, as a person's would. */
export function argvFor(provider: string, program: ProgramFile, args: readonly string[], ports: ProviderHealthPorts): [string, string[]] {
    if (ports.platform !== 'win32') return [program.via ?? program.path, [...args]];
    if (RUNS_DIRECTLY.test(program.path)) return [program.path, [...args]];
    return platformArgv(provider, args, 'win32' as Platform, { platform: 'win32', env: ports.env as NodeJS.ProcessEnv, isFile: ports.isFile });
}

/** Provider command failures are measurements; a mismatched account is refused before running. */
export async function checkProviderHealth(provider: string, ports: ProviderHealthPorts, account?: ProviderAccountHome): Promise<ProviderHealth> {
    let program = locateProviderProgram(provider, ports);
    // "NOT INSTALLED" IS SAID AFTER A SECOND LOOK (Tynn #1229). This process's PATH is a copy from when it started, or from what
    // started it (a launcher open for days), and while Claude Code's own updater swaps its program there is none in its place
    // for a moment. What the second look finds, a start finds too: `env` is the one it reads.
    if (program === null && ports.refreshPath) {
        await ports.refreshPath();
        program = locateProviderProgram(provider, ports);
    }
    const measured = await measure(provider, ports, program, account);
    const occupied = occupiedBy(provider, ports);
    const health = occupied === null ? measured : { ...measured, occupied };
    if (program === null || program.configured === true) return health;
    return { ...health, copy: providerCopy(provider, program.using ?? 'path', program.via ?? program.path, program.path, ports) };
}

async function measure(provider: string, ports: ProviderHealthPorts, program: Located, account?: ProviderAccountHome): Promise<ProviderHealth> {
    if (account && account.provider !== provider) throw new Error('The status probe needs an account of its provider');
    const { names } = ports;
    const kept = program === null && names ? ownCopies(provider, { platform: ports.platform, isFile: ports.isFile, names, variable: (name) => (ports.platform === 'win32' ? variable(ports.env, name) : ports.env[name]) }) : [];
    const base = { provider, arch: ports.arch, checkedAt: ports.now(), ownCopies: kept.map((copy) => copy.app) };
    const before = judgeProviderHealth({ ...base, program, version: null, status: null });
    if (program === null || program.configured === true || (before.fault !== null && !before.installed)) return before;
    const version = await answer(ports, ...argvFor(provider, program, ['--version'], ports), VERSION_TIMEOUT_MS);
    const ran = judgeProviderHealth({ ...base, program, version, status: null });
    if (!cliAnswers(ran)) return ran;
    const statusArgs = providerLogin(provider)?.status.split(/\s+/).slice(1) ?? null;
    const own = account?.configDir !== undefined ? { [provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: account.configDir } : undefined;
    const status = statusArgs === null ? null : await answer(ports, ...argvFor(provider, program, statusArgs, ports), STATUS_TIMEOUT_MS, own);
    return judgeProviderHealth({ ...base, program, version, status });
}

/**
 * THE BOOK every "is this provider installed / signed in" question reads: the last measurement per provider. Before a
 * check has answered it claims nothing (installed, signed in), as before; a check that throws leaves it not measured.
 */
export class ProviderHealthBook {
    readonly #check: (provider: string, own: boolean) => Promise<ProviderHealth>;
    readonly #latest = new Map<string, ProviderHealth>();
    readonly #inFlight = new Map<string, { answer: Promise<ProviderHealth | null> }>();

    /** `own`: asked by the update or repair that holds the CLI, which must not wait for that hold (Tynn #1163). */
    constructor(check: (provider: string, own: boolean) => Promise<ProviderHealth>) {
        this.#check = check;
    }

    latest(provider: string): ProviderHealth | null {
        return this.#latest.get(provider) ?? null;
    }

    installed(provider: string): boolean {
        return this.#latest.get(provider)?.installed ?? true;
    }

    signedIn(provider: string): boolean {
        return this.#latest.get(provider)?.signedIn !== false;
    }

    /**
     * Why an agent on it cannot run, in words; `null` when it can. Asked when somebody asks (Diagnose, a switch), so a reading
     * that says it cannot is taken again first: it may have been installed since, by Genie or not (Tynn #1229).
     */
    async problem(provider: string): Promise<string | null> {
        if (!this.installed(provider)) await this.refresh(provider);
        const now = this.latest(provider);
        return now === null || now.installed ? null : now.words;
    }

    /** Measure one provider now (one check at a time per provider). */
    refresh(provider: string): Promise<ProviderHealth | null> {
        const running = this.#inFlight.get(provider);
        if (running) return running.answer;
        const mine = { answer: Promise.resolve<ProviderHealth | null>(null) };
        /** Its answer counts only while it is the check in flight (`outdated`). */
        const settle = (health: ProviderHealth | null): ProviderHealth | null => {
            if (this.#inFlight.get(provider) !== mine) return this.latest(provider);
            this.#inFlight.delete(provider);
            if (health) this.#latest.set(provider, health);
            else this.#latest.delete(provider);
            return health;
        };
        this.#inFlight.set(provider, mine);
        mine.answer = this.#check(provider, false).then(settle, () => settle(null));
        return mine.answer;
    }

    /**
     * The CLI has changed (an install, an update, a repair): a check still running began before that, so its answer no longer
     * counts and the next `refresh` measures anew. It said "not installed" over an install that had just worked (Tynn #1229).
     */
    outdated(provider: string): void {
        this.#inFlight.delete(provider);
    }

    /** Measure it now, for the update or repair of that CLI: beside a check that waits for the update to end. */
    measureNow(provider: string): Promise<ProviderHealth | null> {
        return this.#check(provider, true).then(
            (health) => { this.outdated(provider); this.#latest.set(provider, health); return health; },
            () => { this.#latest.delete(provider); return null; },
        );
    }

    refreshAll(providers: readonly string[] = ACP_PROVIDERS): Promise<Array<ProviderHealth | null>> {
        return Promise.all(providers.map((p) => this.refresh(p)));
    }
}

/** A file's first 4 KiB. */
function readHead(path: string): Uint8Array | null {
    let fd: number | null = null;
    try {
        fd = openSync(path, 'r');
        const buffer = Buffer.alloc(4096);
        const n = readSync(fd, buffer, 0, buffer.length, 0);
        return new Uint8Array(buffer.subarray(0, n));
    } catch {
        return null;
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

/** The real machine, with the runner the caller's process creates commands through. */
export function realProviderHealthPorts(run: ProviderHealthPorts['run'], env: Readonly<Record<string, string | undefined>> = process.env): ProviderHealthPorts {
    return {
        platform: process.platform, arch: process.arch, env,
        isFile: (path) => { try { return statSync(path).isFile(); } catch { return false; } },
        readText: (path) => { try { return statSync(path).size <= 65_536 ? readFileSync(path, 'utf8') : ''; } catch { return ''; } },
        readHead,
        realpath: (path) => { try { return realpathSync(path); } catch { return path; } },
        linkTarget: (path) => { try { return readlinkSync(path); } catch { return null; } },
        chosen: (provider) => readProviderChoice(providerChoiceFile(), provider),
        names: (dir) => { try { return readdirSync(dir); } catch { return []; } },
        // Into Genie's own environment, which every start reads: only when that is the one asked about.
        ...(env === process.env ? { refreshPath: () => refreshPersistedPath({ platform: process.platform as Platform, run, env: processEnv }) } : {}),
        now: Date.now, run,
    };
}
