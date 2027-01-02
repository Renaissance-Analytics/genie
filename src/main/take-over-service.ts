import { randomUUID } from 'node:crypto';
import { Coalescer, realSchedule } from '../core/coalesce.js';
import type { AgentRecord } from '../core/identity.js';
import { takeOverWords, type PluginSeen } from '../core/plugin-words.js';
import type { NeedsTool } from '../core/provider-program.js';
import type { TakeOverProbe } from '../core/observed.js';
import type { NoTynn } from '../core/take-over-tynn.js';
import type { Caller } from './mcp-tools.js';
import { takeOverRefused, type TakeOverHost } from './take-over-host.js';
import type { TakeOverLaunch } from './take-over-launch.js';

/**
 * TAKE OVER, OWNED BY GENIE-HOST (Tynn #553, host split P5d.5c). Who has a TUI open is decided in one place, so a client's click
 * works with every window closed, a window opened later sees that TUI, and nobody starts a second one on the same agent.
 * This host never opens a window: whoever clicked opens its own, on the terminal it is answered with.
 */

/** How often a window hears about a TUI that keeps printing. Starting and ending are told at once. */
export const TAKE_OVER_PUSH_MS = 1_000;

export type TakeOverStart = { ok: true; terminalId: string; started?: boolean; /** Why its agent has no Tynn in it, which its window says (Tynn #1230). */ noTynn?: NoTynn } | { ok: false; reason: string; needs?: NeedsTool };

export interface TakeOverView {
    readonly live: Readonly<Record<string, TakeOverProbe>>;
    readonly callers: Readonly<Record<string, Caller>>;
}

export interface TakeOverServicePorts {
    readonly host: TakeOverHost;
    find(id: string): AgentRecord | null;
    workspacePath(record: AgentRecord): string | null;
    /** The provider's own CLI, resolved the way a session resolves it, with what Genie starts it with (take-over-launch.ts). */
    launchFor(record: AgentRecord, /** What this one window is known by to Genie's server. */ caller: string, /** The person's own settings, none of the project's. */ ownSettingsOnly: boolean): Promise<TakeOverLaunch>;
    /**
     * THE WORKSPACE'S VERDICT AS IT IS NOW (Tynn #364), the one its agents read (genie-host's `hostUntrustedNow`): read at each
     * click, never kept. `true` = not trusted, or not read yet.
     */
    untrustedNow(record: AgentRecord): boolean;
    /** Why its provider's CLI may not start now (it is being replaced, Tynn #1153), or `null`. */
    heldNow?(record: AgentRecord): string | null;
    /** Resolves once nothing of Genie's reads in its account's folder (Tynn #1378), or it waited long enough. */
    folderFree?(record: AgentRecord): Promise<void>;
    /** Why the terminal just opened was not started, or `null` once it was (`TerminalHost.startRefusal`). */
    startRefusal?(terminalId: string): Promise<string | null>;
    /** A plugin the project brings that its TUI is not to load (Tynn #1192), or `null`. Absent = nobody looks. */
    projectPlugin?(record: AgentRecord, cwd: string): Promise<PluginSeen | null>;
    /** Into the agent's chat. */
    say?(record: AgentRecord, words: string): void;
    onChange(view: TakeOverView): void;
    /** A new one is being opened: a session's start that still waits does not follow it (Tynn #1277). */
    opening?(record: AgentRecord): void;
    readonly schedule?: (ms: number, fn: () => void) => () => void;
    readonly now?: () => number;
}

export class TakeOverService {
    readonly #ports: TakeOverServicePorts;
    readonly #push: Coalescer<'view'>;
    /** The starts being prepared, by agent: a second click waits for the first and finds its TUI. */
    readonly #starting = new Map<string, Promise<TakeOverStart>>();
    /** What a terminal just opened leaves out, until it is known to run. */
    readonly #leftOut = new Map<string, PluginSeen>();

    constructor(ports: TakeOverServicePorts) {
        this.#ports = ports;
        this.#push = new Coalescer<'view'>({ intervalMs: TAKE_OVER_PUSH_MS, flush: () => ports.onChange(this.view()), schedule: ports.schedule ?? realSchedule, now: ports.now ?? Date.now });
        ports.host.onChange(() => this.#push.request('view'));
    }

    async start(agentId: unknown): Promise<TakeOverStart> {
        if (typeof agentId !== 'string') return { ok: false, reason: 'No agent named.' };
        const going = this.#starting.get(agentId);
        if (going) { const first = await going; return first.ok ? { ...first, started: false } : first; }
        const start = this.#start(agentId);
        this.#starting.set(agentId, start);
        try { return await start; } finally { this.#starting.delete(agentId); }
    }

    async #start(agentId: string): Promise<TakeOverStart> {
        const asked = this.#mayStart(agentId);
        if (!asked.ok) return asked;
        // Already open: found, and nothing is made for it.
        if (this.#ports.host.probe(asked.record.id) !== null) return this.#ports.host.start(asked.record, asked.path, '', { window: false });
        // Before anything is made for it. What stands on its answer is asked again below.
        let seen: PluginSeen | null;
        try { seen = await this.#ports.projectPlugin?.(asked.record, asked.path) ?? null; }
        catch { return { ok: false, reason: 'Genie could not read the project’s Claude settings, so it opened nothing. Try again.' }; }
        this.#ports.opening?.(asked.record);
        const caller = `takeover_${randomUUID()}`;
        const launch = await this.#ports.launchFor(asked.record, caller, seen !== null);
        if (!launch.ok) return launch;
        await this.#ports.folderFree?.(asked.record);
        // Asked again: trust, the account or the workspace may have changed while the key was read.
        const now = this.#mayStart(agentId);
        let started: TakeOverStart;
        try { started = now.ok ? this.#ports.host.start(now.record, now.path, launch.command, { window: false, caller, noTynn: launch.noTynn, env: launch.env, ended: () => { launch.ended(); } }) : now; }
        catch (error) { started = { ok: false, reason: takeOverRefused(error instanceof Error ? error.message : String(error)) }; }
        if (!started.ok || started.started === false) launch.ended();
        else if (seen !== null) this.#leftOut.set(started.terminalId, seen);
        return started;
    }

    #mayStart(agentId: string): { ok: true; record: AgentRecord; path: string } | { ok: false; reason: string } {
        const record = this.#ports.find(agentId);
        if (!record) return { ok: false, reason: `No agent is registered as ${agentId}.` };
        const path = this.#ports.workspacePath(record);
        if (path === null) return { ok: false, reason: `${record.name}'s workspace is not registered.` };
        // A TUI already open is found, not started: nothing new runs. A new one is the provider's own CLI in the folder, which
        // loads the folder's settings, hooks and MCP servers with nothing of Genie's in the way: only in a trusted workspace.
        // No prompt of its own: the person says yes once, on the workspace's Trust step (Tynn #618).
        if (this.#ports.host.probe(record.id) === null && this.#ports.untrustedNow(record)) {
            return { ok: false, reason: `${record.name}'s workspace is not trusted, so Genie does not open its provider's own CLI there: the folder's settings, hooks and MCP servers would run. Trust this workspace on its page, then Take Over.` };
        }
        const held = this.#ports.host.probe(record.id) === null ? this.#ports.heldNow?.(record) ?? null : null;
        if (held !== null) return { ok: false, reason: held };
        return { ok: true, record, path };
    }

    /** The click: {@link start}, answered once its terminal runs. One that was not started is the reason, never an empty window (Tynn #1303), and a second click on it hears the same. */
    async open(agentId: unknown): Promise<TakeOverStart> {
        const started = await this.start(agentId);
        if (!started.ok) return started;
        const refused = await this.#ports.startRefusal?.(started.terminalId) ?? null;
        // Said once, by whichever click hears first that it runs.
        const seen = this.#leftOut.get(started.terminalId), record = this.#ports.find(agentId as string);
        this.#leftOut.delete(started.terminalId);
        if (refused !== null) return { ok: false, reason: takeOverRefused(refused) };
        if (seen !== undefined && record !== null) this.#ports.say?.(record, takeOverWords(seen));
        return started;
    }

    ended(terminalId: string): void {
        this.#leftOut.delete(terminalId);
        this.#ports.host.windowClosed(terminalId);
    }

    view(): TakeOverView {
        return { live: this.#ports.host.live(), callers: this.#ports.host.callers() };
    }

    /** A window's call over the engine link. */
    call(method: string, args: readonly unknown[]): unknown {
        switch (method) {
            case 'status': return this.view();
            case 'start': return this.open(args[0]);
            case 'ended': this.ended(typeof args[0] === 'string' ? args[0] : ''); return null;
            default: throw new Error(`take over has no ${method}`);
        }
    }
}
