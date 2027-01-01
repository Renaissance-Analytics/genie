import { appWakeCapOf } from '../core/app-inbox.js';
import { appMcpAddress, appMcpOf, type AppSite } from '../core/app-mcp.js';
import { chatCommsOf } from '../core/chat-view.js';
import type { CodexNotUsed } from '../core/codex-not-used.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { InboxMessage } from './inbox-store.js';
import { issueWatchPrefsFor } from '../core/issue-watch.js';
import type { TakeOverProbe } from '../core/observed.js';
import { sessionCostOf } from '../core/stream-view.js';
import { lastNumberedTurn } from '../core/turn-numbers.js';
import type { TynnKeyState } from '../core/tynn-key-state.js';
import type { AgentSyncView } from '../core/agent-sync-state.js';
import type { AgentDetail } from '../renderer/bridge.js';
import type { AgentEngine } from './agent-engine.js';
import { raisesApprovals } from './session-host.js';

/**
 * AN AGENT'S DETAIL, AS EVERY SURFACE READS IT (Tynn #551, host split P5d.2): the Agent view's header, its stream, its
 * cost and its mail. One builder for the window (main.ts) and for genie-host, which answers a phone with every window
 * closed — so a phone sees the same agent whichever of them answered.
 */
export interface AgentDetailPorts {
    readonly registry: {
        find(id: AgentId): AgentRecord | null;
        listAgents(): readonly AgentRecord[];
        defaultAgentOf(workspaceId: string): string | null;
        workspaceMcpOff?(workspaceId: string): readonly string[];
    };
    /** The session host: genie-host's own, or a window's link to it. */
    readonly engine: (Pick<AgentEngine, 'probe' | 'ledgerFor' | 'turnsFor' | 'recentStderrFor' | 'rowsFor' | 'refusals'> & Partial<Pick<AgentEngine, 'historyPending' | 'startHeld'>>) | null;
    readonly cwdFor: (record: AgentRecord) => string;
    /** A live Take Over window on it (the window's only); absent = none. */
    readonly takeOver?: (id: AgentId) => TakeOverProbe | null;
    /** Its AgentInbox mail; absent = none known here. */
    readonly mail?: (id: AgentId, limit: number) => readonly InboxMessage[];
    /** Whether the provider's CLI last said it is signed in (Tynn #698, the health book); absent = not measured here. */
    readonly providerSignedIn?: (provider: string) => boolean;
    /** What is the matter with its Tynn key on this machine (Tynn #1289); null or absent = nothing known to be. */
    readonly tynnKeyState?: (agentId: string) => TynnKeyState | null;
    /** The entries of its workspace's .codex/config.toml that Genie switched off (Tynn #1246). */
    readonly codexSwitchedOff?: (record: AgentRecord) => readonly CodexNotUsed[];
    /** Its workspace's sites, for its app MCP servers' addresses (Tynn #1033). Absent = this host runs none, and its page has no such list. */
    readonly appSites?: (workspaceId: string) => readonly AppSite[];
    /** How its settings stand with Tynn (Tynn #1005); null or absent = nothing to say. */
    readonly tynnSync?: (agentId: string) => AgentSyncView | null;
}

export function agentDetailFor(ports: AgentDetailPorts, agentId: AgentId): AgentDetail | null {
    const record = ports.registry.find(agentId);
    const host = ports.engine;
    if (!record || !host) return null;
    // A live Take Over window makes this agent OBSERVED here too — the same probe the Dashboard row reads, so the
    // Agent view and the board cannot disagree about what Genie can see of it (§4.2: tabs by fidelity).
    const takeOver = ports.takeOver?.(record.id) ?? null;
    // Read FIRST: the first read is what asks the engine for the ledger, and what it then says of it is about this read.
    const rows = host.ledgerFor(record.id);
    const tynnKey = ports.tynnKeyState?.(record.id) ?? null;
    const tynnSync = ports.tynnSync?.(record.id) ?? null;
    // Of Codex's own files, which only a Codex agent reads.
    const notUsed: readonly CodexNotUsed[] = record.provider !== 'codex' ? [] : [...(ports.codexSwitchedOff?.(record) ?? []), ...(record.mcpLeftOut ?? []).map(({ name, file }) => ({ kind: 'left-out' as const, name, file }))];
    return {
        agent: {
            id: record.id,
            workspaceId: record.workspaceId,
            name: record.name,
            provider: record.provider,
            // Every registered agent speaks ACP; `observed` while its Take Over window is open; `remote` belongs to
            // another workstation.
            fidelity: takeOver ? 'observed' : 'declared',
            cwd: ports.cwdFor(record),
            dailyBudgetUsd: record.dailyBudgetUsd ?? null,
            // The app wake cap in force (Tynn #1053): its own, or the default.
            appWakeCap: appWakeCapOf(record),
            mode: record.mode,
            accessScope: record.accessScope,
            // Chosen agents (Tynn #526): only when the choice is on.
            ...(Array.isArray(record.accessAgents) ? { accessAgents: record.accessAgents } : {}),
            autoApprove: record.autoApprove === true,
            manageTabs: record.manageTabs === true,
            drivePages: record.drivePages === true,
            // Its MCP servers (Tynn #628): the ones switched off, and every one a session reported.
            ...(record.mcpOff && record.mcpOff.length > 0 ? { mcpOff: record.mcpOff } : {}),
            ...(record.skillsOff && record.skillsOff.length > 0 ? { skillsOff: record.skillsOff } : {}),
            ...(record.mcpSeen && record.mcpSeen.length > 0 ? { mcpSeen: record.mcpSeen } : {}),
            ...(record.mcpOn && record.mcpOn.length > 0 ? { mcpOn: record.mcpOn } : {}),
            ...(notUsed.length > 0 ? { codexNotUsed: notUsed } : {}),
            // The MCP servers of its workspace's apps that it is given (Tynn #1033).
            ...(ports.appSites ? { appMcp: appMcpOf(record).map((e) => ({ name: e.name, address: appMcpAddress(e, ports.appSites!(record.workspaceId)) })) } : {}),
            // What its workspace has off by default, which it inherits where it made no choice.
            ...((ports.registry.workspaceMcpOff?.(record.workspaceId) ?? []).length > 0 ? { workspaceMcpOff: ports.registry.workspaceMcpOff!(record.workspaceId) } : {}),
            // What it hears from IssueWatch now: its own setting, or the default its place in the workspace gives it (Tynn #806).
            issueWatch: issueWatchPrefsFor(record, ports.registry.listAgents(), ports.registry.defaultAgentOf(record.workspaceId)),
            permissions: record.permissions ?? 'all',
            // The model CHOSEN (null = the provider's default); the one IN USE is the session's, as reported.
            model: record.model ?? null,
            instructions: record.instructions ?? null,
            // Whether this agent can ask for approval at all (the driver's own claim, or a Claude agent set to ask before
            // shell commands); a Take Over window says nothing.
            raisesApprovals: takeOver ? null : raisesApprovals(record.provider, record.permissions),
        },
        session: host.probe(record.id),
        // The agent's recorded history, then this run (Claude does not replay a resumed conversation).
        rows,
        // Not yet its conversation (Tynn #659): the engine is still reading or sending it. Always said, so a later detail
        // that is whole says so too.
        rowsPending: host.historyPending?.(record.id) ?? false,
        // The number the Turns column shows for the latest turn, so the pill (`Turn 12 · running`) agrees with it.
        turns: lastNumberedTurn(rows) || host.turnsFor(record.id),
        // The engine's own recent words, for the process-ended block (the board's error state).
        log: host.recentStderrFor(record.id),
        // The session's running total, from the latest usage report (claude reports it; codex does not). `null` means
        // there is no Cost row — never a `$0.00`, which would claim the work was free.
        cost: sessionCostOf(host.rowsFor(record.id)),
        refusal: host.refusals.get(record.id) ?? null,
        // Not a failure: it starts by itself (Tynn #1159).
        ...(host.startHeld?.(record.id) === true ? { refusalHeld: true } : {}),
        // Its provider's CLI is signed out (Tynn #698): the Agent view offers Log in beside Start.
        ...(ports.providerSignedIn && !ports.providerSignedIn(record.provider) ? { providerSignedOut: true } : {}),
        ...(tynnKey ? { tynnKey } : {}),
        ...(tynnSync ? { tynnSync } : {}),
        takeOver,
        // Its AgentInbox mail — with other agents AND the person (an FTQ answer is the person's) — for the mail rows in its
        // chat (core/chat-view.ts `chatCommsOf`).
        comms: ports.mail ? chatCommsOf(ports.mail(record.id, 50), (id) => ports.registry.listAgents().find((a) => a.id === id)?.name ?? null) : null,
    };
}
