import type { AccountRecord, ProviderAccountHome } from '../core/accounts.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { choosesCloud, choosesProvider, cloudEnv, type CloudPlace } from '../core/cloud-accounts.js';
import { pathOnCloud } from './cloud-launch.js';
import { type Burst, type TakeOverProbe } from '../core/observed.js';
import { randomUUID } from 'node:crypto';
import { takeOverEnv } from '../core/take-over-env.js';
import type { NoTynn } from '../core/take-over-tynn.js';
import type { TerminalsApi } from './terminals-host.js';

/**
 * TAKE OVER — §1, the only TUI support there is:
 *
 * > **Take Over** opens a terminal **in a new window** running whatever TUI the user chooses.
 * > That window is a separate, new session — it never attaches a managed agent to a pty; it is
 * > **not managed by Genie** — Genie does not start it, stop it, restart it or revive it; and
 * > it is visible as an **Observed row** so the user can see it exists.
 *
 * This host does exactly the click: it asks `TerminalHost` for a terminal in the agent's
 * WORKSPACE running the TUI, opens a window on it, and then only WATCHES — bytes and when. The
 * link from agent to terminal lives in this host's own map, for the Observed row, and nowhere
 * else: nothing with an `agentId` reaches the terminal host or the pty port, which
 * `test/take-over-host.test.ts` counts.
 *
 * ## What "not managed" means in code
 *
 * There is no `stop`, `restart` or `revive` on this class, on purpose — what cannot be
 * expressed cannot be done by a later refactor. When the TUI exits the take-over simply ends;
 * when the window closes the terminal is closed, because the window IS the session.
 *
 * ## What is NOT here yet, said plainly
 *
 * §1 says the TUI gets "Genie's MCP available in it". genie2 has no MCP server yet (§6.9's
 * loopback server is not built), so no `GENIE_MCP_URL` is set — not a fake one, not a stale
 * one. The TUI runs without Genie's tools until that server exists.
 */

export interface TakeOverOptions {
    /** The provider's active account, asked at each click: the TUI runs in its own folder (Tynn #1183), as its agents do. */
    accountFor?: (record: AgentRecord) => ProviderAccountHome | null;
    /** The folder of the `az` Genie installed, for an account on Microsoft Foundry (Tynn #1460). */
    azure?: (() => string | null) | undefined;
    /** Make the active account's own folder ready for a launch in it (Tynn #1182), as for its agents; words when it cannot be: nothing opens. */
    prepareAccount?: (record: AgentRecord, cwd: string) => string | null | void;
    /** The agent's chat is where the TUI looks for it (Tynn #1244), on every account. Never throws. */
    chatReady?: (record: AgentRecord) => void;
    terminals: Pick<TerminalsApi, 'open' | 'close' | 'onData' | 'onExit'>;
    /** Open (or re-open — the opener decides whether that means focus) a window on a route. */
    openWindow: (route: string) => void;
    clock?: () => number;
    /**
     * The Genie MCP server, when one is running: its loopback URL and this process's bearer token.
     * `null` means no server — and then NO environment is set, not a fake URL, not a stale one.
     * The TUI reads GENIE_MCP_URL / GENIE_MCP_TOKEN / GENIE_TERMINAL_ID from its environment.
     */
    mcp?: (() => { mcpUrl: string; token: string } | null) | undefined;
}

/** Why a Take Over waits: nothing else runs in an account's folder while it is being signed in (Tynn #1183). */
export function takeOverSignInWords(account: Pick<AccountRecord, 'label' | 'configDir'>, busy: (configDir: string) => boolean): string | null {
    return account.configDir !== undefined && busy(account.configDir) ? `${account.label} is being signed in right now. Finish or cancel that first, then Take Over.` : null;
}

/** The TUI was not started: what the person who clicked is told (Tynn #1303). */
export const takeOverRefused = (reason: string): string => `Take Over did not open: ${reason}`;

interface Live {
    terminalId: string;
    /** What its calls to Genie's server name it by: this window's alone, and nobody's when it is over. */
    callerId: string;
    provider: string;
    /** The account's own folder it runs in; absent for the CLI's default one. */
    configDir?: string;
    startedAt: number;
    lastOutputAt: number | null;
    bursts: Burst[];
    /** Why its agent has no Tynn in it (Tynn #1230), for whoever opens its window. */
    noTynn: NoTynn | undefined;
    /** What was made for this TUI goes with it (take-over-launch.ts). */
    ended: () => void;
}

/** How many bursts to remember. A minute of bars needs twelve; this is ten minutes at 1 Hz. */
const BURSTS_KEPT = 600;

/** Genie going, the window closing and the TUI's own end can each say it: the first counts. */
function once(fn: (() => void) | undefined): () => void {
    let left = fn;
    return () => { const now = left; left = undefined; now?.(); };
}

export class TakeOverHost {
    readonly #terminals: TakeOverOptions['terminals'];
    readonly #accountFor: TakeOverOptions['accountFor'];
    readonly #azure: TakeOverOptions['azure'];
    readonly #prepareAccount: TakeOverOptions['prepareAccount'];
    readonly #chatReady: TakeOverOptions['chatReady'];
    readonly #listeners = new Set<() => void>();
    readonly #openWindow: (route: string) => void;
    readonly #clock: () => number;
    readonly #mcp: () => { mcpUrl: string; token: string } | null;
    /** GENIE_TERMINAL_ID values this host minted, back to the agent they were minted for. */
    readonly #callers = new Map<string, { agentId: AgentId; agentName: string; workspaceId: string; workspacePath: string }>();
    readonly #live = new Map<AgentId, Live>();

    constructor(options: TakeOverOptions) {
        this.#terminals = options.terminals;
        this.#accountFor = options.accountFor;
        this.#azure = options.azure;
        this.#prepareAccount = options.prepareAccount;
        this.#chatReady = options.chatReady;
        this.#openWindow = options.openWindow;
        this.#clock = options.clock ?? (() => Date.now());
        this.#mcp = options.mcp ?? (() => null);

        // Every terminal's output arrives here; only a take-over's is an agent's activity. A
        // build somebody ran in the workspace panel must not draw bars on an agent's row.
        this.#terminals.onData((id, data) => {
            const entry = this.#byTerminal(id);
            if (!entry) return;
            const at = this.#clock();
            entry.lastOutputAt = at;
            entry.bursts.push({ at, bytes: data.length });
            if (entry.bursts.length > BURSTS_KEPT) entry.bursts.splice(0, entry.bursts.length - BURSTS_KEPT);
            this.#changed();
        });

        // The TUI ended. The take-over simply ends with it — no restart, no revive, no fault.
        this.#terminals.onExit((id) => {
            for (const [agentId, entry] of this.#live) {
                if (entry.terminalId === id) { this.#forget(agentId, entry); entry.ended(); this.#changed(); }
            }
        });
    }

    /**
     * The click. Opens the TUI in a terminal in the agent's workspace and a window on it.
     *
     * One take-over per agent: a second click re-opens the window (focus) rather than starting
     * a second TUI on the same persona. AGENT.md names no provider (Tynn story #380): nothing in
     * it refuses a Take Over.
     */
    /**
     * `window: false` (Tynn #529 part A): the click came from ANOTHER machine, whose own Take Over window attaches to this
     * terminal over the link — no window here. `started` then says whether this click started the TUI (the remote window
     * may end it) or found one already open (not its to end).
     *
     * `caller` is what its connection to Genie's server already names (Tynn #1230), `tui` the whole command line, `env` what the program is given beside it, and `ended` what to do when it is over (take-over-launch.ts).
     */
    start(record: AgentRecord, cwd: string, tui: string, options: { window?: boolean; caller?: string; noTynn?: NoTynn | undefined; env?: Readonly<Record<string, string>> | undefined; ended?: () => void } = {}): { ok: true; terminalId: string; started?: boolean; noTynn?: NoTynn } | { ok: false; reason: string } {
        const window = options.window !== false;
        const existing = this.#live.get(record.id);
        if (existing) {
            if (window) this.#openWindow(`genie://takeover/${existing.terminalId}`);
            return window ? { ok: true, terminalId: existing.terminalId } : { ok: true, terminalId: existing.terminalId, started: false, ...(existing.noTynn ? { noTynn: existing.noTynn } : {}) };
        }

        // The attribution id the TUI will pass as `terminalId` on every tool call. Minted HERE, before
        // the pty exists, because the environment must be in place at spawn; the pty's own id is a
        // different key and stays the terminal host's. This host is the one place that maps the two.
        const mcp = this.#mcp();
        const callerId = options.caller ?? `takeover_${randomUUID()}`;
        let configDir: string | undefined, cloud: CloudPlace | undefined;
        if (this.#accountFor) {
            const account = this.#accountFor(record);
            if (!account || account.provider !== record.provider) return { ok: false, reason: 'The agent’s provider account is unavailable; repair its account before Take Over.' };
            // Not with an API key (Tynn #1452): Genie gives a key only to the agents it runs itself.
            if (account.method === 'key') return { ok: false, reason: `${account.label ?? 'This account'} works with an API key, and Take Over does not open on such an account. Switch to another account first.` };
            // An account Genie added has a folder of its own (Tynn #1011, Codex #1190); the provider's main one names none (Tynn #753).
            configDir = account.configDir;
            cloud = account.cloud;
            this.#chatReady?.(record);
            const refused = configDir !== undefined ? this.#prepareAccount?.(record, cwd) : null;
            if (typeof refused === 'string') return { ok: false, reason: refused };
        }
        const env = mcp === null && configDir === undefined && options.env === undefined ? undefined : {
            ...options.env,
            ...(mcp === null ? {} : takeOverEnv({ mcpUrl: mcp.mcpUrl, token: mcp.token, terminalId: callerId })),
            ...(configDir === undefined ? {} : { [record.provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: configDir }),
        };
        // On somebody's cloud (Tynn #752) it is that account's names alone that say who asks and who pays, as for its agents.
        const paid = cloud === undefined ? {} : { env: { ...env, ...pathOnCloud(cloud, process.env, this.#azure), ...cloudEnv(cloud) }, without: Object.keys(process.env).filter((name) => (choosesProvider(name) || choosesCloud(name)) && !Object.hasOwn({ ...env, ...cloudEnv(cloud!) }, name)) };
        // A WORKSPACE terminal. There is no agent parameter to pass, which is the point.
        let opened: { id: string };
        try { opened = this.#terminals.open({ workspaceId: record.workspaceId, cwd, command: tui, personal: true, limited: false, ...(env === undefined ? {} : { env }), ...paid }); }
        catch (error) { return { ok: false, reason: takeOverRefused(error instanceof Error ? error.message : String(error)) }; }
        if (mcp !== null) this.#callers.set(callerId, { agentId: record.id, agentName: record.name, workspaceId: record.workspaceId, workspacePath: cwd });
        this.#live.set(record.id, { terminalId: opened.id, callerId, provider: record.provider, ...(configDir === undefined ? {} : { configDir }), startedAt: this.#clock(), lastOutputAt: null, bursts: [], noTynn: options.noTynn, ended: once(options.ended) });
        this.#changed();
        if (!window) return { ok: true, terminalId: opened.id, started: true, ...(options.noTynn ? { noTynn: options.noTynn } : {}) };
        this.#openWindow(`genie://takeover/${opened.id}`);
        return { ok: true, terminalId: opened.id };
    }

    /** Who a GENIE_TERMINAL_ID this host minted belongs to — the MCP tools' `resolveCaller`. `null` for any other id. */
    callerFor(terminalId: string): { agentId: AgentId; agentName: string; workspaceId: string; workspacePath: string } | null {
        return this.#callers.get(terminalId) ?? null;
    }

    /** Every Take Over terminal's caller (the host split, P3.1): genie-host resolves these agents' calls to its tools. */
    callers(): Record<string, { agentId: AgentId; agentName: string; workspaceId: string; workspacePath: string }> {
        return Object.fromEntries(this.#callers);
    }

    /** What is known about this agent's TUI, or `null` — never a fake Observed row. */
    probe(agentId: AgentId): TakeOverProbe | null {
        const entry = this.#live.get(agentId);
        if (!entry) return null;
        return { terminalId: entry.terminalId, startedAt: entry.startedAt, lastOutputAt: entry.lastOutputAt, bursts: [...entry.bursts] };
    }

    /** The user closed the window. The window IS the session, so the terminal goes with it. */
    windowClosed(terminalId: string): void {
        for (const [agentId, entry] of this.#live) {
            if (entry.terminalId !== terminalId) continue;
            this.#forget(agentId, entry);
            this.#terminals.close(terminalId);
            entry.ended();
            this.#changed();
        }
    }

    /** Genie is going, and its terminals with it: their ends may not be heard any more. */
    shutDown(): void {
        for (const entry of this.#live.values()) entry.ended();
    }

    /** How many TUIs run in this account's folder (Tynn #1183): the folder stays while there is one. */
    openIn(configDir: string): number {
        return [...this.#live.values()].filter((entry) => entry.configDir === configDir).length;
    }

    /** Whether one of the provider's TUIs runs in that account's folder, its default one included (Tynn #1378). */
    runsIn(account: { readonly provider: string; readonly configDir?: string }): boolean {
        return [...this.#live.values()].some((entry) => entry.provider === account.provider && entry.configDir === account.configDir);
    }

    /** Every open TUI, as {@link probe} reads each. */
    live(): Record<string, TakeOverProbe> {
        return Object.fromEntries([...this.#live.keys()].map((id) => [id, this.probe(id)!]));
    }

    /** Something a reader would see changed: a TUI started or ended, or one printed. */
    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #forget(agentId: AgentId, entry: Live): void {
        this.#live.delete(agentId);
        this.#callers.delete(entry.callerId);
    }

    #changed(): void {
        for (const listener of this.#listeners) listener();
    }

    #byTerminal(terminalId: string): Live | null {
        for (const entry of this.#live.values()) {
            if (entry.terminalId === terminalId) return entry;
        }
        return null;
    }
}
