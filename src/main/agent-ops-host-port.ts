import type { AgentOpsPorts } from './agent-ops-host.js';
import type { AgentEngine } from './agent-engine.js';
import type { SessionHost } from './session-host.js';

/** The session host's calls this port makes: a window's link to it, or genie-host's own. */
export type AgentOpsHostEngine = Pick<AgentEngine, 'start' | 'stop' | 'ended' | 'probe' | 'modelState' | 'switchModel' | 'settleParked' | 'deliverOwed' | 'forgetShown'> & Partial<Pick<SessionHost, 'againTry' | 'cutsTurn'>>;

/**
 * THE SESSION HOST AS AGENT OPERATIONS SEE IT — the one place the real `SessionHost` is wired into `AgentOpsPorts.host`.
 *
 * main.ts builds its agent-ops ports with this, and the tests that drive `restartAgent` / `switchDriver` against a real
 * host use it too, so a method the wiring forgets is forgotten in the tests as well. `host` is late-bound: main.ts
 * creates the session host after the ports.
 */
export function sessionHostPort(host: () => AgentOpsHostEngine | null): AgentOpsPorts['host'] {
    return {
        start: (record, cwd, how) => host()!.start(record, cwd, how),
        stop: (id, how) => host()!.stop(id, how),
        // Genie's own host alone restarts agents; a window's link has no part in it (Tynn #1542).
        againTry: (id) => host()?.againTry?.(id) ?? { over: () => undefined, wanted: () => true },
        cutsTurn: (id) => host()?.cutsTurn?.(id),
        // How the last stop ended, once it has: restart and switch wait on it. Missing here, the wait was a no-op and a
        // Claude restart inside its stop grace was refused "still stopping", with nothing to retry it (2026-10-22).
        ended: (id) => host()!.ended(id),
        probe: (id) => host()!.probe(id),
        // A running agent's own models, and a switch with no restart (prism-acp 0.22).
        modelState: (id) => host()?.modelState(id) ?? null,
        switchModel: (id, model) => host()?.switchModel(id, model) ?? null,
        // A parked shell question answered by a changed tool setting (genie#1188).
        settleParked: (id, decision) => host()?.settleParked(id, decision) ?? false,
        // What a restart owes the new run (genie#1238): the undelivered resume prompt and drafts, in order, once.
        deliverOwed: (id, then) => host()!.deliverOwed(id, then),
        // A deleted agent's last shown rows go with it (Tynn #647).
        forgetShown: async (id) => { await host()?.forgetShown(id); },
    };
}
