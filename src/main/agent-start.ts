import type { AgentId, AgentRecord } from '../core/identity.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import type { StartRefused } from '../core/start-refused.js';
import type { StartHow } from './session-host.js';

/**
 * EVERY SESSION STARTS THROUGH HERE (Tynn #1277), so a setting changed on another machine is in force at the agent's next session
 * and not the one after: what Tynn has is looked at first, for a moment (`beforeStart` has its own end), and the session starts on
 * the agent's record as it is then. An agent that already runs is not looked at.
 */
export interface AgentStartPorts {
    start(record: AgentRecord, cwd: string, how?: StartHow): { ok: true } | StartRefused;
    running(id: AgentId): boolean;
    find(id: string): AgentRecord | null;
    beforeStart(id: string): Promise<void>;
    stopping(): boolean;
    changed?(id: AgentId): void;
}
export type AgentStart = (record: AgentRecord, cwd: string, how?: StartHow) => Promise<{ ok: true } | StartRefused>;

export function agentStart(ports: AgentStartPorts): { readonly start: AgentStart; readonly starting: (id: string) => boolean } {
    const start: AgentStart = async (record, cwd, how) => {
        if (record.workspaceId === OS_WORKSPACE || ports.running(record.id)) return ports.start(record, cwd, how);
        const was = ports.find(record.id);
        await ports.beforeStart(record.id);
        const now = ports.find(record.id);
        // Taken off this computer, or Genie began to close, while Tynn was asked.
        if (was !== null && now === null) return { ok: false, reason: `${record.name} is no longer on this computer.` };
        if (ports.stopping()) return { ok: false, reason: 'Genie is shutting down; new agent sessions wait for restart.' };
        if (now === null) return ports.start(record, cwd, how);
        // A start asked for with no conversation stays one. Another provider has a conversation of its own; else the caller's is the newest known.
        const anew = record.threadId === null && was !== null && was.threadId !== null;
        return ports.start({ ...now, threadId: anew ? null : now.provider === record.provider ? record.threadId : now.threadId }, cwd, how);
    };
    return { start, starting: () => false };
}
