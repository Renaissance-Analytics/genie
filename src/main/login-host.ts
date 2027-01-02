import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_SIGNS_IN_IN_THE_BROWSER } from '../core/claude-accounts.js';
import type { AccountMethod, ProviderAccountHome } from '../core/accounts.js';
import { providerLogin } from '../core/provider-login.js';
import { commandWord, terminalProgram, type NeedsTool, type ProviderStartPorts } from '../core/provider-program.js';
import { removeScratch } from './scratch-area.js';
import { realProgramPorts } from './session-host.js';
import type { TerminalHost } from './terminal-host.js';

/**
 * THE LOGIN WINDOW (the owner, 2026-10-18: "it should open this in a throwaway window that auto loads the tui in a scratch
 * folder and then prompts the login command if possible. if not, make sure the window … includes a loud notice that
 * tells the user what to do").
 *
 * `start(provider)` makes a fresh scratch folder under the caller's scratch (`<root>/cache/tmp/<this process>`, P7), runs the provider's own login there
 * (`core/provider-login.ts`) — or, for a provider Genie has no login for, its own CLI — and opens it in a window of its own
 * (`genie://takeover/<id>?login=<provider>`), whose notice says what to do. One login per ACCOUNT (Tynn #479): a second click on
 * the same account brings the same window back, and another account of the provider signs in beside it. It runs in genie-host;
 * a window only shows the terminal. The terminal is killed and removed, and the folder deleted, on every way the step ends:
 * the status answered, the status failed, `cancel`, or `dispose` (Genie 1's wizard did the same on close, cancel or finish).
 *
 * When that terminal ends, the provider's status command is asked (exit 0 = signed in) in the same folder; signed in,
 * `onSignedIn` brings THAT ACCOUNT's signed-out agents back. The scratch folder is removed either way — it is the one
 * path this host created, removed by that exact path.
 */
/**
 * SIGNED IN THROUGH GENIE: the agents the provider signed out are restarted, and — the account may be another one now (Tynn
 * #699: the owner switched accounts at his limit and his agent never resumed) — every agent held on that provider's limit is
 * released and what waited goes, as when the limit resets.
 */
export function afterSignedIn(provider: string, deps: { signedOutAgents: (provider: string, accountId?: string) => readonly string[]; restart: (id: string) => void; resumeLimit: (provider: string, accountId?: string) => void }, accountId?: string): void {
    // One account's sign-in resumes that account's agents and that account's hold, never another account's (Tynn #479).
    for (const id of accountId === undefined ? deps.signedOutAgents(provider) : deps.signedOutAgents(provider, accountId)) deps.restart(id);
    if (accountId === undefined) deps.resumeLimit(provider);
    else deps.resumeLimit(provider, accountId);
}

/** The sign-in terminal a Take Over route shows, or `null` when the route is not a sign-in's. */
export function loginTerminalOf(route: string): string | null {
    const prefix = 'genie://takeover/';
    if (!route.startsWith(prefix)) return null;
    const [id, query] = route.slice(prefix.length).split('?');
    return id && query?.startsWith('login=') ? decodeURIComponent(id) : null;
}

/** The Take Over window's route for a sign-in terminal: the window only shows it (Tynn #479). `switching`: no host opens one since Tynn #1190; an older one does. */
export function loginRoute(terminalId: string, provider: string, switching = false, choose?: string): string {
    // A switch may name the account to choose (Tynn #483); the window's steps say it.
    const named = switching && choose ? `&choose=${encodeURIComponent(choose)}` : '';
    return `genie://takeover/${terminalId}?login=${encodeURIComponent(provider)}${switching ? '&switch=1' : ''}${named}`;
}

export interface LoginHostOptions {
    terminals: Pick<TerminalHost, 'open' | 'onExit' | 'close'>;
    openWindow: (route: string) => void;
    /** Run a status command in `cwd`, in the provider's normal home; resolves with its exit code. */
    runStatus: (run: StatusRun, cwd: string) => Promise<number>;
    /** The host book's account, to refuse a provider it does not know; it sets no environment (Tynn #753). */
    accountFor?: (provider: string, accountId?: string) => (ProviderAccountHome & { id?: string; label?: string; configDir?: string; method?: AccountMethod; identity?: { readonly email: string | null } }) | null;
    onSignedIn: (provider: string, accountId?: string) => void;
    /** The provider CLI's resolved path, when it is not simply on PATH (`providerBinary`). */
    binaryFor?: ((provider: string) => string | null) | undefined;
    /** This computer, for how that file is started (provider-program.ts `terminalProgram`). */
    lookup?: ProviderStartPorts | undefined;
    /** The workspace a login terminal belongs to: Genie's own, not a project's. */
    workspaceId?: string | undefined;
    /** The folder a login's throwaway folder is made in: this process's scratch under Genie's root (scratch-area.ts), never the OS temp. */
    scratch: () => string;
    /** Where a throwaway folder that could not be removed is said. */
    log?: (line: string) => void;
}

interface Live {
    /** What the sign-in is keyed by: the ACCOUNT's id (or the provider when no book is composed). */
    key: string;
    provider: string;
    /** The account signed in to; `undefined` when no book is composed. */
    accountId?: string | undefined;
    terminalId: string;
    scratch: string;
}


const OS_WORKSPACE = '__genie__';

/** An unknown provider's name IS the shell line, so it may only be a plain name. A record's provider is checked where it is written (isAcpProvider); this is the last place before a shell. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;
/** A resolved path goes inside double quotes in a shell line. These leave them, or are read inside them: a quote, a line break, cmd's %, a POSIX shell's $ and backtick, and a final backslash, which eats the closing quote. */
const quotable = (path: string, platform: NodeJS.Platform): boolean => !(platform === 'win32' ? /["\r\n%$`]/ : /["\r\n$`]/).test(path) && !path.endsWith('\\');

/** A command to run: `file` with `args`, or with `shell` the whole line in `file`. */
export interface StatusRun { readonly file: string; readonly args: readonly string[]; readonly shell: boolean }
type Run = StatusRun & { readonly refused?: undefined };

/** One of a provider's own commands (`rest`, the words after its name), started as `terminalProgram` decides; or why it is not. */
function runOf(provider: string, binary: string | null, rest: readonly string[], ports: ProviderStartPorts): Run | { readonly refused: string; readonly needs?: NeedsTool } {
    const start = terminalProgram(provider, binary ?? undefined, ports);
    if (start.refused !== undefined) return { refused: `${start.refused}.`, ...(start.needs ? { needs: start.needs } : {}) };
    if (start.itself !== null) return { file: start.itself[0]!, args: [...start.itself.slice(1), ...rest], shell: false };
    if (binary !== null && !quotable(binary, ports.platform)) return { refused: 'the path set for it has a character Genie will not put in a command.' };
    return { file: [binary === null ? provider : `"${binary}"`, ...rest].join(' '), args: [], shell: true };
}

/**
 * A provider's status command, its program the resolved CLI when there is one; `null` for a provider Genie has no status
 * for, or a file Genie will not start.
 */
export function statusCommandFor(provider: string, binary: string | null, ports: ProviderStartPorts = realProgramPorts(process.env)): StatusRun | null {
    const known = providerLogin(provider);
    if (!known) return null;
    const run = runOf(provider, binary, known.status.split(' ').slice(1), ports);
    return run.refused === undefined ? run : null;
}

export class LoginHost {
    readonly #options: LoginHostOptions;
    readonly #live = new Map<string, Live>();

    constructor(options: LoginHostOptions) {
        this.#options = options;
        options.terminals.onExit((id) => {
            for (const [key, live] of this.#live) {
                if (live.terminalId !== id) continue;
                this.#live.delete(key);
                void this.#finish(live);
            }
        });
    }

    start(provider: string, accountId?: string): { ok: true; terminalId: string } | { ok: false; reason: string; needs?: NeedsTool } {
        const known = providerLogin(provider);
        if (!PLAIN_NAME.test(provider)) return { ok: false, reason: 'That provider’s login could not start: its name is not one Genie can run.' };
        let resolvedId: string | undefined;
        if (this.#options.accountFor) {
            const account = this.#options.accountFor(provider, accountId);
            if (!account || account.provider !== provider) return { ok: false, reason: 'The provider account is unavailable; reconnect Genie’s host before logging in.' };
            resolvedId = account.id;
            // A login in a terminal signs in the provider's MAIN home, so it is never the way for an account with a folder of its own (Tynn #1190).
            if (provider === 'codex' && account.configDir !== undefined) return { ok: false, reason: `${account.label ?? 'That account'} signs in in your browser: use Sign in in the Codex account menu.` };
        }
        // NO TERMINAL FOR A CLAUDE SIGN-IN (Tynn #1011; the owner: "I should not see any terminals nor do we store login keys"):
        // every one is prism-acp's hidden login, Anthropic's page in the person's browser (main/claude-sign-ins.ts).
        if (provider === 'claude') return { ok: false, reason: CLAUDE_SIGNS_IN_IN_THE_BROWSER };
        // One sign-in per ACCOUNT: two clicks on one account join it; another account of the provider gets its own (Tynn #479).
        const key = resolvedId ?? provider;
        const existing = this.#live.get(key);
        if (existing) {
            this.#options.openWindow(this.#route(existing));
            return { ok: true, terminalId: existing.terminalId };
        }
        // The provider's documented login, its program the resolved CLI; with none known, the CLI itself.
        const run = runOf(provider, this.#options.binaryFor?.(provider) ?? null, known?.login.split(' ').slice(1) ?? [], this.#lookup());
        if (run.refused !== undefined) return { ok: false, reason: `The ${known?.name ?? provider} login could not start: ${run.refused}`, ...(run.needs ? { needs: run.needs } : {}) };
        const command = run.shell ? run.file : [run.file, ...run.args].map((word) => commandWord(word) ?? word).join(' ');
        let scratch: string;
        try {
            scratch = mkdtempSync(join(this.#options.scratch(), `genie-login-${provider}-`));
        } catch (error) {
            return { ok: false, reason: `The ${known?.name ?? provider} login could not start: its scratch folder could not be made (${(error as Error).message}).` };
        }
        let opened: { id: string };
        try {
            opened = this.#options.terminals.open({ workspaceId: this.#options.workspaceId ?? OS_WORKSPACE, cwd: scratch, command, ...(run.shell ? { shell: true } : {}), limited: false });
        } catch (error) {
            this.#remove(provider, scratch);
            return { ok: false, reason: `The ${known?.name ?? provider} login could not start: ${(error as Error).message}` };
        }
        const live: Live = { key, provider, ...(resolvedId !== undefined ? { accountId: resolvedId } : {}), terminalId: opened.id, scratch };
        this.#live.set(key, live);
        this.#options.openWindow(this.#route(live));
        return { ok: true, terminalId: opened.id };
    }

    /**
     * The person closed or cancelled the sign-in window: its terminal is killed and removed and its folder deleted. Nobody is
     * signed in and no agent moves, so the agent stays on its old account. A key that is not live is nothing to do.
     */
    cancel(key: string): void {
        // By the account's key, or — from a window that only knows the terminal it shows — by that terminal's id.
        const live = this.#live.get(key) ?? [...this.#live.values()].find((l) => l.terminalId === key);
        if (!live) return;
        this.#live.delete(live.key);
        this.#release(live);
    }

    /** Genie's host is going: every sign-in still open is cancelled. */
    dispose(): void {
        for (const live of [...this.#live.values()]) { this.#live.delete(live.key); this.#release(live); }
    }

    /** The one place a sign-in's terminal and folder are removed, whichever way the step ended. It never throws: how the step ended stands, whatever its folder does (Tynn #1362). */
    #release(live: Live): void {
        try { this.#options.terminals.close(live.terminalId); } catch { /* already gone */ }
        this.#remove(live.provider, live.scratch);
    }

    #remove(provider: string, scratch: string): void {
        removeScratch(scratch, `sign-in to ${provider}`, (line) => { this.#options.log?.(line); });
    }

    #lookup(): ProviderStartPorts { return this.#options.lookup ?? realProgramPorts(process.env); }

    #route(live: Live): string {
        return loginRoute(live.terminalId, live.provider);
    }

    async #finish(live: Live): Promise<void> {
        try {
            const status = statusCommandFor(live.provider, this.#options.binaryFor?.(live.provider) ?? null, this.#lookup());
            if (status !== null) {
                const code = await this.#options.runStatus(status, live.scratch).catch(() => 1);
                if (code === 0) this.#options.onSignedIn(live.provider, live.accountId);
            }
        } catch {
            // A failed hand-off is not a reason to leave a terminal behind; the step is over either way.
        } finally {
            this.#release(live);
        }
    }
}
