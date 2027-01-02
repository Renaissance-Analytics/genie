import { GENIE_MANAGED_MCP, MCP_RECOVERY_ATTEMPTS, McpRecovery, missingServers, type McpServerReport } from '../core/mcp-missing.js';
import { reconnectWords, refusedWords, TOOLS_BACK_BOUND_MS } from '../core/mcp-wait.js';
import type { TimeInText } from '../core/timed-text.js';
import type { ServerWaits, ToolServer } from './mcp-server-waits.js';

/**
 * A SERVER GENIE GAVE THE AGENT CAME UP UNUSABLE (genie#1202), recovered by GENIE-HOST (client/host split step 2b-3,
 * Tynn #896). Tynn's tools/list timed out at a restart and the CLI never asked again; no documented reconnect exists, so
 * the session restarts on the same conversation, spaced, and is given up on in words after MCP_RECOVERY_ATTEMPTS, so a
 * server that is really down never makes it loop.
 *
 * NOT AT ONCE (Tynn #1483). A server that says "too many requests" is waited for as long as it says, together with every other agent refused
 * there; that is none of the attempts. And the restart comes after the agent's turn, or, five minutes after the server was ready, between
 * two steps of it (`between`): a turn is not cut for it, nor a message lost.
 *
 * The host hears every session's report itself (its own SessionHost), so this runs with no window connected. It used to
 * run only in a window's process, and with every window closed nothing recovered. Each report also adds the servers it
 * named to the agent's record, so its Settings can list them while it is not running (Tynn #628).
 */
export interface HostMcpRecoveryPorts {
    /** A line in the agent's chat, in the place of the one before it about the same case. */
    readonly notice: (agentId: string, text: string, names: readonly string[], times?: readonly TimeInText[]) => void;
    /** These tools are there. `told`: the chat was told that they were not, and that case is over; else what it has since Genie started, each time that is more than was said before. */
    readonly back: (agentId: string, names: readonly string[], told: boolean) => void;
    /** The graceful restart: stop, the old run ended, the same conversation started again. */
    readonly restart: (agentId: string) => Promise<unknown>;
    readonly noteSeen: (agentId: string, names: readonly string[]) => void;
    readonly now: () => number;
    /** Runs `run` after `ms`; returns its cancel. */
    readonly later: (run: () => void, ms: number) => () => void;
    readonly waits: ServerWaits;
    /** That server as the agent's run was given it; `null` when it is not one to ask (Genie's own, on this computer). */
    readonly serverOf: (agentId: string, name: string) => ToolServer | null;
    readonly inTurn: (agentId: string) => boolean;
    /** Which run of the agent is up; `null` = none. */
    readonly runOf: (agentId: string) => number | null;
    /** Resolves true once its run may be ended: in no turn, or, `afterMs` from now on, between two steps of one. False: that run has ended. */
    readonly between: (agentId: string, afterMs: number) => Promise<boolean>;
}

export interface HostMcpRecovery {
    heard(agentId: string, reports: readonly McpServerReport[]): void;
    dispose(): void;
}

/** So many times in a row "too many requests" is only waited for; then a restart counts as an attempt again. */
const REFUSED_ROUNDS = 5;

export function hostMcpRecovery(ports: HostMcpRecoveryPorts): HostMcpRecovery {
    const recovery = new McpRecovery();
    const recheck = new Map<string, () => void>();
    /** The latest report per agent: what is done after a wait is about what is true THEN, never about the report that began it. */
    const latest = new Map<string, readonly McpServerReport[]>();
    /** Its restart is on its way, one at a time and for that run only: another run reports for itself. A healthy report ends it. */
    const pending = new Map<string, { readonly run: number | null }>();
    const refusedRounds = new Map<string, number>();
    /** Whose chat was told of which servers, and they have not all been there since. */
    const told = new Map<string, Set<string>>();
    /** What was said to be there of whom, each time: the chat looks for a case in ONE of them, so what comes later is said together with the rest. */
    const noted = new Map<string, ReadonlyArray<readonly string[]>>();
    const tell = (agentId: string, text: string, times?: readonly TimeInText[]): void => {
        const names = told.get(agentId) ?? new Set<string>();
        for (const m of missingNow(agentId)) names.add(m.name);
        told.set(agentId, names);
        ports.notice(agentId, text, [...names], times);
    };
    /** Said only of what is really there: a server still on its way, or not given to this run, is not. */
    const there = (agentId: string, reports: readonly McpServerReport[]): void => {
        const up = reports.filter((r) => GENIE_MANAGED_MCP.includes(r.name) && r.status === 'connected' && r.toolCount !== 0).map((r) => r.name);
        const mine = told.get(agentId), before = noted.get(agentId) ?? [];
        if (mine ? ![...mine].every((name) => up.includes(name)) : up.length === 0 || before.some((names) => up.every((name) => names.includes(name)))) return;
        noted.set(agentId, [...before, up]);
        told.delete(agentId);
        ports.back(agentId, mine ? [...mine] : up, mine !== undefined);
    };
    let closed = false;
    const missingNow = (agentId: string): Array<{ name: string; why: string }> => missingServers(latest.get(agentId) ?? [], GENIE_MANAGED_MCP);

    const bringBack = async (agentId: string, mine: { readonly run: number | null }): Promise<void> => {
        const stillMine = (): boolean => !closed && pending.get(agentId) === mine && ports.runOf(agentId) === mine.run;
        const missing = missingNow(agentId), servers = missing.map((m) => ({ name: m.name, server: ports.serverOf(agentId, m.name) })).filter((s): s is { name: string; server: ToolServer } => s.server !== null);
        let refused = false;
        for (const { name, server } of servers) {
            let said = false;
            refused = await ports.waits.ready(server, (untilMs) => {
                if (said || !stillMine()) return;
                said = true;
                const words = refusedWords(name, untilMs, ports.inTurn(agentId));
                tell(agentId, words.text, words.times);
            }) || refused;
            if (!stillMine()) return;
        }
        const rounds = refused ? (refusedRounds.get(agentId) ?? 0) + 1 : 0;
        refusedRounds.set(agentId, rounds);
        if (!refused || rounds > REFUSED_ROUNDS) {
            const said = missing.map((m) => `${m.name} (${m.why})`).join(', ');
            const decision = recovery.decide(agentId, ports.now());
            if (decision.action === 'give-up') tell(agentId, `Still without ${said} after ${decision.attempts} restarts. Genie has stopped retrying; restart this agent once the server answers.`);
            if (decision.action === 'wait' && !recheck.has(agentId)) {
                recheck.set(agentId, ports.later(() => { recheck.delete(agentId); recover(agentId); }, Math.max(0, decision.untilMs - ports.now())));
            }
            if (decision.action !== 'restart') return;
            tell(agentId, reconnectWords(said, decision.attempt, MCP_RECOVERY_ATTEMPTS, ports.inTurn(agentId)));
        }
        const due = ports.now() + TOOLS_BACK_BOUND_MS;
        for (;;) {
            if (!await ports.between(agentId, Math.max(0, due - ports.now())) || !stillMine()) return;
            // Not two at once to the same address, nor into a wait that has begun there meanwhile.
            const left = ports.waits.turn(servers.map(({ server }) => server.url));
            if (left === 0) break;
            await ports.waits.sleep(left);
            if (!stillMine()) return;
        }
        // The next run may report before this has ended.
        pending.delete(agentId);
        await ports.restart(agentId).catch(() => undefined);
    };

    function recover(agentId: string): void {
        const known = pending.get(agentId), run = ports.runOf(agentId);
        if (closed || (known && known.run === run) || recheck.has(agentId) || recovery.gaveUp(agentId) || missingNow(agentId).length === 0) return;
        const mine = { run };
        pending.set(agentId, mine);
        void bringBack(agentId, mine).catch(() => undefined).finally(() => { if (pending.get(agentId) === mine) pending.delete(agentId); });
    }

    return {
        heard: (agentId, reports) => {
            latest.set(agentId, reports);
            if (missingNow(agentId).length === 0) {
                recovery.healthy(agentId);
                there(agentId, reports);
                refusedRounds.delete(agentId);
                pending.delete(agentId);
                recheck.get(agentId)?.();
                recheck.delete(agentId);
            } else recover(agentId);
            ports.noteSeen(agentId, reports.map((r) => r.name));
        },
        dispose: () => { closed = true; for (const cancel of recheck.values()) cancel(); recheck.clear(); pending.clear(); },
    };
}

/** The session host's `onMcpServers`: the engine's own (a linked window still hears it), then the host's recovery. */
export function withMcpRecovery<Id extends string>(pass: (agentId: Id, reports: readonly McpServerReport[]) => void, recovery: HostMcpRecovery): (agentId: Id, reports: readonly McpServerReport[]) => void {
    return (agentId, reports) => {
        pass(agentId, reports);
        recovery.heard(agentId, reports);
    };
}
