import type { AgentId, AgentRecord } from '../core/identity.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import type { StartRefused } from '../core/start-refused.js';
import type { StartHow } from './session-host.js';

/**
 * EVERY SESSION STARTS THROUGH HERE (Tynn #1277), so a setting changed on another machine is in force at the agent's next session
 * and not the one after: what Tynn has is looked at first, for a moment (`beforeStart` has its own end), and the session starts on
 * the agent's record as it is then. An agent that already runs is not looked at. Whatever becomes of the question, the session starts.
 */
export interface AgentStartPorts {
    start(record: AgentRecord, cwd: string, how?: StartHow): { ok: true } | StartRefused;
    running(id: AgentId): boolean;
    find(id: string): AgentRecord | null;
    beforeStart(id: string): Promise<void>;
    stopping(): boolean;
    /** `starting` changed: its page is told. */
    changed?(id: AgentId): void;
}
/** What its page says of an agent meanwhile. */
export const ASKING_FIRST = 'Genie looks for this agent’s newest settings in Tynn, for a few seconds at most.';
export type AgentStart = (record: AgentRecord, cwd: string, how?: StartHow) => Promise<{ ok: true } | StartRefused>;

export function agentStart(ports: AgentStartPorts): { readonly start: AgentStart; /** It is about to start, and Tynn is asked first. */ readonly starting: (id: string) => boolean } {
    const asking = new Map<string, number>();
    const mark = (id: AgentId, by: 1 | -1): void => {
        const n = (asking.get(id) ?? 0) + by;
        if (n > 0) asking.set(id, n); else asking.delete(id);
        ports.changed?.(id);
    };
    const start: AgentStart = async (record, cwd, how) => {
        if (record.workspaceId === OS_WORKSPACE || ports.running(record.id)) return ports.start(record, cwd, how);
        const was = ports.find(record.id);
        mark(record.id, 1);
        try { return await asked(record, cwd, how, was); } finally { mark(record.id, -1); }
    };
    const asked = async (record: AgentRecord, cwd: string, how: StartHow | undefined, was: AgentRecord | null): Promise<{ ok: true } | StartRefused> => {
        try { await ports.beforeStart(record.id); } catch { /* It starts with what is here. */ }
        const now = ports.find(record.id);
        // Taken off this computer, or Genie began to close, while Tynn was asked.
        if (was !== null && now === null) return { ok: false, reason: `${record.name} is no longer open on this computer.` };
        if (ports.stopping()) return { ok: false, reason: 'Genie is shutting down; new agent sessions wait for restart.' };
        if (now === null) return ports.start(record, cwd, how);
        // A start asked for with no conversation stays one. Another provider has a conversation of its own; else the caller's is the newest known.
        const anew = record.threadId === null && was !== null && was.threadId !== null;
        return ports.start({ ...now, threadId: anew ? null : now.provider === record.provider ? record.threadId : now.threadId }, cwd, how);
    };
    return { start, starting: (id) => asking.has(id) };
}
