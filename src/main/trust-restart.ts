import type { AgentId, AgentRecord } from '../core/identity.js';
import type { StartWhy } from '../core/start-why.js';
import type { SessionHost } from './session-host.js';

export type RestartAnswer = { ok: true } | { ok: false; reason: string | null };

export interface TrustRestartPorts {
    readonly host: Pick<SessionHost, 'stop' | 'ended' | 'deliverOwed'>;
    readonly find: (id: AgentId) => AgentRecord | null | undefined;
    /** Its workspace's folder is gone (P7): the words for it. */
    readonly folderGone: (record: AgentRecord) => string | null;
    readonly start: (record: AgentRecord, how: { why: StartWhy }) => Promise<RestartAnswer>;
}

/** A RESTART GENIE DOES BY ITSELF, the graceful one: stop, the old run ended, the same conversation started, what it was owed. */
export const trustRestart = (ports: TrustRestartPorts) => async (id: AgentId, why: 'signed-in' | 'mcp-recovery' | 'trust'): Promise<RestartAnswer> => {
    const { host } = ports;
    const record = ports.find(id);
    if (!record) return { ok: false, reason: null };
    // Refused before the stop, so a running agent is left as it was.
    const gone = ports.folderGone(record);
    if (gone !== null) return { ok: false, reason: gone };
    host.stop(id);
    const verdict = await host.ended(id);
    if (verdict && !verdict.verified && verdict.survivors.length > 0) return { ok: false, reason: `${record.name}'s previous run did not end, so it was not started again: ${verdict.reason}` };
    const started = await ports.start(record, { why });
    if (!started.ok) return started;
    await host.deliverOwed(id);
    return { ok: true };
};
