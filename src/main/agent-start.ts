import type { AgentId, AgentRecord } from '../core/identity.js';
import type { StartRefused } from '../core/start-refused.js';
import type { StartHow } from './session-host.js';

/** Starts at once, asking nobody (Tynn #1277): the shape the tests are written against. */
export interface AgentStartPorts {
    start(record: AgentRecord, cwd: string, how?: StartHow): { ok: true } | StartRefused;
    running(id: AgentId): boolean;
    find(id: string): AgentRecord | null;
    beforeStart(id: string): Promise<void>;
    stopping(): boolean;
}
export type AgentStart = (record: AgentRecord, cwd: string, how?: StartHow) => Promise<{ ok: true } | StartRefused>;
export const agentStart = (ports: AgentStartPorts): AgentStart => async (record, cwd, how) => ports.start(record, cwd, how);
