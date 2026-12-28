import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { agentConfigWrite } from '../core/agent-config.js';
import { configKeyOf } from '../core/agent-folder.js';
import { CARRY_OVER_BYTES, CARRY_OVER_ROWS } from '../core/carry-over.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { nodeAgentConfigFs } from './agent-config-host.js';
import { moveToTrash } from './agent-trash.js';
import type { SyncAnswer } from '../core/agent-sync-state.js';
import { sessionHostPort, type AgentOpsHostEngine } from './agent-ops-host-port.js';
import type { AgentStart } from './agent-start.js';
import { deleteAgent, diagnose, listModels, previewDelete, putBackCodexEntryFor, renameAgent, renewTynnKey, repairClaudeConfigFor, switchOffCodexEntryFor, restartAgent, settleTynnSync, setAccessAgents, setAccessScope, setAppWakeCap, setAutoApprove, setBudget, setDrivePages, setIssueWatch, setMcpServer, setManageTabs, setSkill, setMode, setModel, setPermissions, switchDriver, type AgentOpsPorts } from './agent-ops-host.js';
import type { AgentEngine } from './agent-engine.js';
import type { Finished } from './attention-store.js';
import type { HostApiDeps } from './host-api.js';
import type { Registry } from './registry.js';

/**
 * AGENT OPERATIONS, ONE WIRING FOR EVERY PROCESS THAT ANSWERS THEM (Tynn #553, host split P5d.5a).
 *
 * The window and genie-host answer the same `agents.*` calls with the same operations (agent-ops-host.ts). What differs is
 * where the registry, the session host and the model list come from, so those are the only things each one passes. A client
 * with every window closed gets exactly what a window gives it, because there is no second copy to drift.
 */

/** What a process answering agent operations needs of its session host. */
export type AgentOpsEngine = AgentOpsHostEngine & Pick<AgentEngine, 'prompt' | 'historyRows'>;

export interface AgentOpsWiring {
    registry(): Registry | null;
    engine(): AgentOpsEngine | null;
    /** Each provider's models, asked of the CLI an agent of it launches with, once, kept until Refresh. */
    readonly models: AgentOpsPorts['models'];
    readonly cwdFor: AgentOpsPorts['cwdFor'];
    readonly startRefusal: AgentOpsPorts['startRefusal'];
    /** The finished items in attention: how a handoff asked for before a delete is seen to have landed. */
    finished(): readonly Finished[];
    readonly providerInstalled: AgentOpsPorts['providerInstalled'];
    readonly providerProblem?: AgentOpsPorts['providerProblem'];
    readonly providerAgain?: AgentOpsPorts['providerAgain'];
    /** What the provider's own status call last said (Tynn #698, the health book). */
    readonly signedIn: AgentOpsPorts['signedIn'];
    readonly applyOnStart?: AgentOpsPorts['applyOnStart'];
    /** Starts a session on what Tynn has for the agent (agent-start.ts, Tynn #1277). Absent = the engine's own start. */
    readonly startSession?: AgentStart;
    /** A new Tynn key for this agent, for this machine's person (Tynn #1289). Absent = none is made here. */
    readonly renewTynnKey?: AgentOpsPorts['renewTynnKey'];
    /** An agent leaves this computer: its Tynn key here is taken back (Tynn #1016). */
    readonly leaveTynn?: AgentOpsPorts['leaveTynn'];
    readonly hasTynnKey?: AgentOpsPorts['hasTynnKey'];
    readonly archive?: AgentOpsPorts['archive'];
    /** Whose value of a setting it is, this machine's or Tynn's (Tynn #1005). */
    readonly tynnSync?: AgentOpsPorts['tynnSync'];
    /** Another name for an agent (agent-rename.ts, Tynn #1277). */
    readonly renaming?: AgentOpsPorts['renaming'];
    /** One writer of a workspace's agent config (workspace-config.ts configWriter). */
    readonly withConfig?: <T>(path: string, run: () => Promise<T>) => Promise<T>;
    readonly repairClaudeConfig?: AgentOpsPorts['repairClaudeConfig'];
    readonly chatNotice?: AgentOpsPorts['chatNotice'];
    readonly codexEntries?: AgentOpsPorts['codexEntries'];
    /** The host's lifecycle log: a changed setting is one line of it (Tynn #1053). Absent = nothing is logged. */
    readonly log?: AgentOpsPorts['log'];
}

export function agentOpsPorts(wiring: AgentOpsWiring): AgentOpsPorts {
    const registry = () => wiring.registry()!;
    const workspaceOf = (record: AgentRecord) => wiring.registry()?.snapshot().workspaces?.find((w) => w.id === record.workspaceId)?.path ?? null;
    return {
        registry: {
            find: (id) => wiring.registry()?.find(id as AgentId) ?? null,
            forget: (id) => registry().forget(id),
            clearThread: (id) => registry().clearThread(id),
            setProvider: (id, provider, options) => registry().setProvider(id, provider, options),
            setBudget: (id, usd) => registry().setBudget(id, usd),
            setAppWakeCap: (id, cap) => registry().setAppWakeCap(id, cap),
            setMode: (id, mode) => registry().setMode(id, mode),
            setAccessScope: (id, scope) => registry().setAccessScope(id, scope),
            setAccessAgents: (id, ids) => registry().setAccessAgents(id, ids),
            setAutoApprove: (id, on) => registry().setAutoApprove(id, on),
            setManageTabs: (id, on) => registry().setManageTabs(id, on),
            setDrivePages: (id, on) => registry().setDrivePages(id, on),
            setMcpOff: (id, off, on) => registry().setMcpOff(id, off, on),
            setSkillsOff: (id, off) => registry().setSkillsOff(id, off),
            workspaceMcpOff: (workspaceId) => wiring.registry()?.workspaceMcpOff(workspaceId) ?? [],
            setIssueWatch: (id, setting) => registry().setIssueWatch(id, setting),
            setPermissions: (id, permissions) => registry().setPermissions(id, permissions),
            setModel: (id, model) => registry().setModel(id, model),
        },
        // The real session host (agent-ops-host-port.ts — the same wiring the restart tests drive).
        host: { ...sessionHostPort(wiring.engine), ...(wiring.startSession ? { start: wiring.startSession } : {}) },
        ...(wiring.models ? { models: wiring.models } : {}),
        cwdFor: wiring.cwdFor,
        workspacePathFor: workspaceOf,
        // What a provider switch carries (Tynn story #380): the agent's rows, asked of the agent host, which reads its own store.
        history: async (record) => (await wiring.engine()?.historyRows(record.id, { limit: CARRY_OVER_ROWS, maxBytes: CARRY_OVER_BYTES }))?.rows ?? [],
        toTrash: async (record, rels) => { const workspace = workspaceOf(record); return workspace ? moveToTrash(workspace, rels) : { ok: true, undo: async () => {} }; },
        realPath: async (path) => { try { return await realpath(path); } catch { return null; } },
        // Ask for a handoff before an unmount/delete: Genie asks, the agent's imDone lands in attention; 45 s, as Genie 1.
        handoff: {
            ask: (id, text) => wiring.engine()?.prompt(id, text, 'genie') ?? false,
            landedSince: (id, since) => wiring.finished().some((f) => f.agentId === id && f.handoff !== null && Date.parse(f.at) >= since),
            now: Date.now,
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            waitMs: 45_000,
            pollMs: 1_000,
        },
        linkedSystems: () => [],
        providerInstalled: wiring.providerInstalled,
        ...(wiring.providerProblem ? { providerProblem: wiring.providerProblem } : {}),
        ...(wiring.providerAgain ? { providerAgain: wiring.providerAgain } : {}),
        signedIn: wiring.signedIn,
        ...(wiring.applyOnStart ? { applyOnStart: wiring.applyOnStart } : {}),
        ...(wiring.chatNotice ? { chatNotice: wiring.chatNotice } : {}),
        ...(wiring.codexEntries ? { codexEntries: wiring.codexEntries } : {}),
        ...(wiring.repairClaudeConfig ? { repairClaudeConfig: wiring.repairClaudeConfig } : {}),
        ...(wiring.log ? { log: wiring.log } : {}),
        ...(wiring.leaveTynn ? { leaveTynn: wiring.leaveTynn } : {}),
        ...(wiring.hasTynnKey ? { hasTynnKey: wiring.hasTynnKey } : {}),
        ...(wiring.archive ? { archive: wiring.archive } : {}),
        ...(wiring.renewTynnKey ? { renewTynnKey: wiring.renewTynnKey } : {}),
        ...(wiring.tynnSync ? { tynnSync: wiring.tynnSync } : {}),
        ...(wiring.renaming ? { renaming: wiring.renaming } : {}),
        setPurpose: async (record, purpose) => {
            const workspace = workspaceOf(record);
            if (!workspace) return { ok: false, reason: 'This agent’s workspace is not open here.' };
            const fs = nodeAgentConfigFs(), path = join(workspace, 'project.json');
            const write = async (): Promise<SyncAnswer> => {
                const text = await fs.readText(path);
                // The entry as it stands, also one that says no purpose yet: its provider and model stay.
                const agents = (text === null ? null : JSON.parse(text) as { agents?: Record<string, object> } | null)?.agents ?? {};
                // It may stand there under the name the agent had (Tynn #1277).
                const key = configKeyOf(agents, record) ?? record.name;
                const next = agentConfigWrite(text, { [key]: { ...agents[key], purpose } });
                if (!next.ok) return next;
                if (next.backup) await fs.writeTextAtomic(join(workspace, next.backup.name), next.backup.text);
                if (next.changed) await fs.writeTextAtomic(path, next.text);
                return { ok: true };
            };
            try { return await (wiring.withConfig ? wiring.withConfig(workspace, write) : write()); }
            catch { return { ok: false, reason: 'project.json could not be changed.' }; }
        },
        startRefusal: wiring.startRefusal,
    };
}

/** The host API's `agents.*`, over those ports. Every write refreshes what clients see the moment it ends (`touch`). */
export function agentOpsApi(ops: AgentOpsPorts, touch: () => void, engine: () => Pick<AgentEngine, 'toolOutput' | 'attachment' | 'olderMessages'> | null): HostApiDeps['agentOps'] {
    return {
        restart: (id, kind, why) => restartAgent(ops, id, kind, why ?? (kind === 'fresh' ? 'fresh' : 'restart')).finally(touch),
        repairClaudeConfig: (id, agreed) => repairClaudeConfigFor(ops, id, agreed).finally(touch),
        switchOffCodexEntry: (id, agreed) => switchOffCodexEntryFor(ops, id, agreed).finally(touch),
        putBackCodexEntry: (id, entry) => putBackCodexEntryFor(ops, id, entry).finally(touch),
        previewDelete: (id, outcome, also) => previewDelete(ops, id, outcome, also),
        delete: (id, outcome, also, handoff) => deleteAgent(ops, id, outcome, also, { handoff }).finally(touch),
        switchDriver: (id, to) => switchDriver(ops, id, to).finally(touch),
        setBudget: (id, usd) => setBudget(ops, id, usd).finally(touch),
        setAppWakeCap: (id, cap) => setAppWakeCap(ops, id, cap).finally(touch),
        setMode: (id, mode) => setMode(ops, id, mode).finally(touch),
        setAccessScope: (id, scope) => setAccessScope(ops, id, scope).finally(touch),
        setAccessAgents: (id, ids) => setAccessAgents(ops, id, ids).finally(touch),
        setAutoApprove: (id, on) => setAutoApprove(ops, id, on).finally(touch),
        setManageTabs: (id, on) => setManageTabs(ops, id, on).finally(touch),
        setDrivePages: (id, on) => setDrivePages(ops, id, on).finally(touch),
        setMcpServer: (id, name, on) => setMcpServer(ops, id, name, on).finally(touch),
        setSkill: (id, name, on) => setSkill(ops, id, name, on).finally(touch),
        setIssueWatch: (id, setting) => setIssueWatch(ops, id, setting).finally(touch),
        setPermissions: (id, permissions) => setPermissions(ops, id, permissions).finally(touch),
        setModel: (id, model) => setModel(ops, id, model).finally(touch),
        rename: (id, to) => renameAgent(ops, id, to).finally(touch),
        renewTynnKey: (id, revokeUnused) => renewTynnKey(ops, id, revokeUnused).finally(touch),
        settleTynnSync: (id, choice, key, seen) => settleTynnSync(ops, id, choice, key, seen).finally(touch),
        models: (id, refresh) => listModels(ops, id, refresh),
        diagnose: (id) => diagnose(ops, id),
        // A tool row's whole output, read by the agent host from its own store (Tynn story #386).
        toolOutput: (id, toolCallId) => engine()?.toolOutput(id as AgentId, toolCallId) ?? Promise.resolve({ ok: false as const, reason: 'Genie’s agents are not running yet' }),
        attachment: (id, attachmentId) => engine()?.attachment(id as AgentId, attachmentId) ?? Promise.resolve({ ok: false as const, reason: 'Genie’s agents are not running yet' }),
        olderMessages: (id, ask) => engine()?.olderMessages(id as AgentId, ask) ?? Promise.resolve({ ok: false as const, reason: 'Genie’s agents are not running yet' }),
    };
}
