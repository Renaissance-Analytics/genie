import { RESUME_AFTER_GENIE_RESTART } from '../core/agent-ops.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { StartWhy } from '../core/start-why.js';
import { stoppedFirst } from './agent-start.js';
import type { AgainTry, SessionHost } from './session-host.js';

export type RestartAnswer = { ok: true } | { ok: false; reason: string | null };

export interface TrustRestartPorts {
    readonly host: Pick<SessionHost, 'stop' | 'ended' | 'deliverOwed' | 'cutsTurn' | 'againTry'>;
    readonly find: (id: AgentId) => AgentRecord | null | undefined;
    /** Its workspace's folder is gone (P7): the words for it. */
    readonly folderGone: (record: AgentRecord) => string | null;
    readonly start: (record: AgentRecord, how: { why: StartWhy }) => Promise<RestartAnswer>;
}

/**
 * Ends a run that whoever asks starts again (a new version of its CLI, a workspace that moved); `ok: false` when a process of it is left.
 * `start`: whoever asks, unless the person stopped it meanwhile. `over`: that try is over, however it ended (Tynn #1542). All three in one, so
 * no caller has the one without the others.
 */
export const stopToStartAgain = (host: Pick<SessionHost, 'stop' | 'ended' | 'againTry'>, start: (id: string, resume: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>, tries = new Map<string, AgainTry>()) => ({
    over: (id: string): void => { tries.get(id)?.over(); tries.delete(id); },
    start: async (id: string, resume: boolean): Promise<{ ok: true } | { ok: false; reason: string }> => (tries.get(id)?.wanted() === false ? { ok: false, reason: 'it was stopped' } : start(id, resume)),
    stop: async (id: string): Promise<{ ok: true } | { ok: false; reason: string }> => {
        host.stop(id as AgentId, { again: true });
        const again = host.againTry(id as AgentId);
        tries.get(id)?.over();
        tries.set(id, again);
        const verdict = await host.ended(id as AgentId);
        return verdict && !verdict.verified && verdict.survivors.length > 0 ? { ok: false, reason: verdict.reason } : { ok: true };
    },
});

/** A RESTART GENIE DOES BY ITSELF, the graceful one: stop, the old run ended, the same conversation started, what it was owed. */
export const trustRestart = (ports: TrustRestartPorts) => async (id: AgentId, why: 'signed-in' | 'mcp-recovery' | 'trust'): Promise<RestartAnswer> => {
    const { host } = ports;
    const record = ports.find(id);
    if (!record) return { ok: false, reason: null };
    // Refused before the stop, so a running agent is left as it was.
    const gone = ports.folderGone(record);
    if (gone !== null) return { ok: false, reason: gone };
    const cuts = host.cutsTurn(id);
    host.stop(id, { again: true });
    const again = host.againTry(id);
    try {
        const verdict = await host.ended(id);
        if (verdict && !verdict.verified && verdict.survivors.length > 0) return { ok: false, reason: `${record.name}'s previous run did not end, so it was not started again: ${verdict.reason}` };
        if (!again.wanted()) return { ok: false, reason: stoppedFirst(record.name) };
        const started = await ports.start(record, { why });
        if (!started.ok) return started;
        // Signed in again: who asked for that restart has words of its own for the agent.
        await host.deliverOwed(id, cuts && why !== 'signed-in' ? { text: RESUME_AFTER_GENIE_RESTART[why], by: 'genie', turn: true } : undefined);
        return { ok: true };
    } finally { again.over(); }
};
