import { closeSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { ACP_PROVIDERS } from '../core/engine.js';
import { withoutSignIn, type ProviderAccountHome } from '../core/accounts.js';
import { cannotRunWords, cliAnswers, couldNotCheck, judgeProviderHealth, type CommandAnswer, type ProgramFile, type ProviderHealth, type UncheckedProvider } from '../core/provider-health.js';
import { shownLine } from '../core/claude-start-failure.js';
import { barredError, barredFile } from './barred-file.js';
import { providerLogin } from '../core/provider-login.js';
import type { CopyUsed } from '../core/provider-copies.js';
import { ownCopies } from '../core/provider-own-copies.js';
import { providerChoiceFile, readProviderChoice } from './provider-choice.js';
import { barredProgram, npmShimTarget, occupiedBy, providerCopy, providerOnPath, resolveProviderProgram, terminalProgram } from '../core/provider-program.js';
import { platformArgv, type Platform } from '../core/toolchain.js';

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
    /** Why a path that is there could not be looked at (Tynn #1259); `null` when it is just not there. Absent = not asked. */
    readonly barred?: (path: string) => string | null;
    /** The program the person chose for this provider (Tynn #577), or `null`. */
    readonly chosen: (provider: string) => string | null;
    readonly now: () => number;
    /** The names in a folder, none when it is not there: the copies other apps keep (Tynn #1229). Absent = not looked for. */
    readonly names?: (dir: string) => readonly string[];
    readonly run: (binary: string, args: readonly string[], options?: { readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>>; readonly input?: string; readonly endInputOnOutput?: string }) => Promise<{ readonly exitCode: number; readonly stdout: string; readonly streams?: { readonly stdout: string; readonly stderr: string } }>;
}

/**
 * A CLI of 200 MB the machine has not read before (just installed or updated, or the first start after a restart) is read
 * whole by its virus scanner first: 20 s was not enough on a slow one, and cutting it off made the next try begin again (#1229).
 */
const VERSION_TIMEOUT_MS = 60_000;
const STATUS_TIMEOUT_MS = 30_000;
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
    if (program.kind === 'found' && (program.using !== 'path' || ports.platform !== 'win32')) {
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

/**
 * How to run the located program with `args`: a native program directly; an npm shim through cmd.exe, as a person's would. A script that
 * Genie found behind another wrapper is not what the name on PATH would start, so it gets its node (Tynn #1730); so does a shim in a
 * folder whose name cmd would read as its own.
 */
export function argvFor(provider: string, program: ProgramFile, args: readonly string[], ports: ProviderHealthPorts): [string, string[]] {
    if (ports.platform !== 'win32') return [program.via ?? program.path, [...args]];
    if (RUNS_DIRECTLY.test(program.path)) return [program.path, [...args]];
    const shim = program.via !== undefined && /[.](cmd|bat)$/i.test(program.via) ? program.via : null;
    const behind = shim === null ? undefined : npmShimTarget(ports.readText(shim));
    const npms = shim !== null && behind !== undefined && win32.join(win32.dirname(shim), behind) === program.path;
    if (!npms || /[&%^]/.test(shim)) {
        const start = terminalProgram(provider, npms ? shim : program.path, ports);
        // Refused, or a batch file: the one on PATH says for itself what is wrong. The script is never given to cmd.
        if (start.refused === undefined && start.itself !== null) return [start.itself[0]!, [...start.itself.slice(1), ...args]];
    }
    return platformArgv(provider, args, 'win32' as Platform, { platform: 'win32', env: ports.env as NodeJS.ProcessEnv, isFile: ports.isFile });
}

/** Provider command failures are measurements; a mismatched account is refused before running. */
export async function checkProviderHealth(provider: string, ports: ProviderHealthPorts, account?: ProviderAccountHome): Promise<ProviderHealth> {
    const program = locateProviderProgram(provider, ports);
    const measured = await measure(provider, ports, program, account);
    const occupied = occupiedBy(provider, ports);
    const health = occupied === null ? measured : { ...measured, occupied };
    if (program === null || program.configured === true) return health;
    return { ...health, copy: providerCopy(provider, program.using ?? 'path', program.via ?? program.path, program.path, ports) };
}

async function measure(provider: string, ports: ProviderHealthPorts, program: Located, account?: ProviderAccountHome): Promise<ProviderHealth> {
    if (account && account.provider !== provider) throw new Error('The status probe needs an account of its provider');
    // Not to be looked at is not "not there" (Tynn #1259): there is no answer, and the check ends as one that could not be made.
    const barred = program === null ? barredProgram((seen) => { locateProviderProgram(provider, { ...ports, ...seen }); }, ports)
        : program.exists ? null : ((why) => (why === null || why === undefined ? null : { path: program.path, why }))(ports.barred?.(program.path));
    if (barred !== null) throw barredError(barred.path, barred.why);
    const { names } = ports;
    const kept = program === null && names ? ownCopies(provider, { platform: ports.platform, isFile: ports.isFile, names, variable: (name) => (ports.platform === 'win32' ? variable(ports.env, name) : ports.env[name]) }) : [];
    const base = { provider, arch: ports.arch, checkedAt: ports.now(), ownCopies: kept.map((copy) => copy.app) };
    const before = judgeProviderHealth({ ...base, program, version: null, status: null });
    if (program === null || program.configured === true || (before.fault !== null && !before.installed)) return before;
    const version = await answer(ports, ...argvFor(provider, program, ['--version'], ports), VERSION_TIMEOUT_MS);
    const ran = judgeProviderHealth({ ...base, program, version, status: null });
    if (!cliAnswers(ran)) return ran;
    // On a cloud account (Tynn #752), or with an API key (Tynn #1452), nobody signs in to the provider itself: its status would say signed out.
    const statusArgs = account && withoutSignIn(account) ? null : providerLogin(provider)?.status.split(/\s+/).slice(1) ?? null;
    const own = account?.configDir !== undefined ? { [provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: account.configDir } : undefined;
    const status = statusArgs === null ? null : await answer(ports, ...argvFor(provider, program, statusArgs, ports), STATUS_TIMEOUT_MS, own);
    return judgeProviderHealth({ ...base, program, version, status });
}

/**
 * THE BOOK every "is this provider installed / signed in" question reads: the last measurement per provider. Before a
 * check has answered it claims nothing (installed, signed in), as before; a check that throws leaves it not measured, with why.
 */
export class ProviderHealthBook {
    readonly #check: (provider: string, own: boolean, signal?: AbortSignal) => Promise<ProviderHealth>;
    readonly #latest = new Map<string, ProviderHealth>();
    readonly #inFlight = new Map<string, { answer: Promise<ProviderHealth | null>; readonly end: AbortController }>();
    /** Why the last check of a provider came to no answer (Tynn #1259). */
    readonly #unchecked = new Map<string, string>();

    readonly #log: (line: string) => void;

    /** `own`: asked by the update or repair that holds the CLI, which must not wait for that hold (Tynn #1163). `signal`: ends what it runs (`askAnew`). `log`: told why a check came to no answer. */
    constructor(check: (provider: string, own: boolean, signal?: AbortSignal) => Promise<ProviderHealth>, log: (line: string) => void = () => {}) {
        this.#check = check;
        this.#log = log;
    }

    latest(provider: string): ProviderHealth | null {
        return this.#latest.get(provider) ?? null;
    }

    installed(provider: string): boolean {
        return this.#latest.get(provider)?.installed ?? true;
    }

    /** Why a CLI that is there does not run, in words; `null` when it runs, is not there, or was not measured. */
    problem(provider: string): string | null {
        const health = this.#latest.get(provider);
        return health ? cannotRunWords(health) : null;
    }

    signedIn(provider: string): boolean {
        return this.#latest.get(provider)?.signedIn !== false;
    }

    /** Why it could not be checked, in words; `null` when it was, or was not asked yet. */
    unchecked(provider: string): string | null {
        return this.#unchecked.get(provider) ?? null;
    }

    /** Measured now, for what the person reads: a check that came to no answer is said as that, never left out (Tynn #1259). */
    async told(provider: string): Promise<ProviderHealth | UncheckedProvider> {
        // A second time when the first was overtaken by an install (`outdated`): it has no reason of its own to give.
        const health = await this.refresh(provider) ?? (this.unchecked(provider) === null ? await this.refresh(provider) : null);
        return health ?? couldNotCheck(provider, this.unchecked(provider) ?? 'The check came to no answer.');
    }

    /** Asked before somebody is told it cannot run (Diagnose, a switch): a reading that says so is taken again (Tynn #1229). */
    async again(provider: string): Promise<void> {
        if (!this.installed(provider)) await this.refresh(provider);
    }

    /** Measure one provider now (one check at a time per provider). */
    refresh(provider: string): Promise<ProviderHealth | null> {
        const running = this.#inFlight.get(provider);
        if (running) return running.answer;
        const mine = { answer: Promise.resolve<ProviderHealth | null>(null), end: new AbortController() };
        /** Its answer counts only while it is the check in flight (`outdated`). */
        const settle = (health: ProviderHealth | null, error?: unknown): ProviderHealth | null => {
            if (this.#inFlight.get(provider) !== mine) return this.latest(provider);
            this.#inFlight.delete(provider);
            this.#keep(provider, health, error);
            return health;
        };
        this.#inFlight.set(provider, mine);
        mine.answer = this.#check(provider, false, mine.end.signal).then((health) => settle(health), (error: unknown) => settle(null, error));
        return mine.answer;
    }

    #keep(provider: string, health: ProviderHealth | null, error?: unknown): void {
        if (health) { this.#latest.set(provider, health); this.#unchecked.delete(provider); return; }
        this.#latest.delete(provider);
        const said = shownLine((error instanceof Error ? error.message : String(error ?? '')).split(/\r?\n/)[0]!.trim());
        if (error !== undefined) this.#log(`${provider} could not be checked: ${said}${error instanceof Error && typeof error.cause === 'string' ? ` [${error.cause}]` : ''}`);
        this.#unchecked.set(provider, said === '' ? 'The check stopped and gave no reason.' : /[.!?]$/.test(said) ? said : `${said}.`);
    }

    /**
     * The CLI has changed (an install, an update, a repair): a check still running began before that, so its answer no longer
     * counts and the next `refresh` measures anew. It said "not installed" over an install that had just worked (Tynn #1229).
     */
    outdated(provider: string): void {
        this.#inFlight.delete(provider);
    }

    /** The person asks again while a check still runs: that one is ended, so the CLI does not run once for each press (Tynn #1769). */
    askAnew(provider: string): void {
        const running = this.#inFlight.get(provider);
        this.outdated(provider);
        running?.end.abort();
    }

    /** Measure it now, for the update or repair of that CLI: beside a check that waits for the update to end. */
    measureNow(provider: string): Promise<ProviderHealth | null> {
        return this.#check(provider, true).then(
            (health) => { this.outdated(provider); this.#keep(provider, health); return health; },
            (error: unknown) => { this.#keep(provider, null, error); return null; },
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
        barred: barredFile,
        names: (dir) => { try { return readdirSync(dir); } catch { return []; } },
        now: Date.now, run,
    };
}
