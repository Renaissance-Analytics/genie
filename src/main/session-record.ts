import type { AgentId } from '../core/identity.js';
import type { Registry } from './registry.js';
import type { EngineHostOptions } from './session-engine-server.js';
import type { SessionHost } from './session-host.js';

type HostOptions = ConstructorParameters<typeof SessionHost>[0];

/** What a session tells that belongs on its agent's record: read when the agent is started again. */
export type SessionTells = Pick<EngineHostOptions, 'onThreadId' | 'onCarryOverSent' | 'onRedockSent' | 'markGenieWords' | 'onPlan' | 'onTurnNumbered'> & Required<Pick<HostOptions, 'onProviderStop'>>;

/**
 * WHAT A SESSION TELLS IS WRITTEN BY GENIE-HOST, AND BY IT ALONE (Tynn #1685): its conversation, its last turn, its plan and what
 * was already sent to it. Only a window wrote these down, so an agent on a machine without one (every cloud workstation) began a
 * new conversation at each start of Genie. Windows are not told any more: a second writer is always a step behind, and would put
 * back a chat the person has cleared meanwhile. A window of an older host still hears them and writes, for that host does not.
 *
 * Written AT ONCE, in the call that tells it: what this host changes on the record after it (a cleared chat, another provider)
 * is after it on the disk too.
 */
export class SessionRecord {
    #agents: Registry | null = null;
    /** Told before this host had read its agents. */
    #early: (() => void)[] = [];
    /** The conversation each agent told last. */
    readonly #conversation = new Map<AgentId, string>();
    readonly #say: (line: string) => void;

    constructor(say: (line: string) => void) { this.#say = say; }

    /** The agents are read: what was told before is written now, in its order. */
    readonly ready = (agents: Registry): void => {
        this.#agents = agents;
        for (const write of this.#early.splice(0)) write();
    };

    readonly tells: SessionTells = {
        onThreadId: (id, threadId, provider) => {
            this.#conversation.set(id, threadId);
            this.#write(id, 'the conversation', async (agents) => {
                // Another one was told while this waited, or its provider is one the agent has left.
                if (this.#conversation.get(id) !== threadId || agents.find(id)?.provider !== provider) return;
                const r = await agents.recordThread(id, threadId);
                if (!r.ok) throw new Error(r.reason);
            });
        },
        onCarryOverSent: (id, sent) => { this.#write(id, 'that the earlier conversation was sent', (agents) => agents.clearCarryOver(id, sent)); },
        onRedockSent: (id, at) => { this.#write(id, 'that the new place was told', (agents) => agents.clearRedock(id, at)); },
        markGenieWords: (id) => { this.#write(id, 'that Genie’s own words were sent', (agents) => agents.markGenieWords(id)); },
        onPlan: (id, steps) => { this.#write(id, 'the plan', (agents) => agents.setPlan(id, steps)); },
        onTurnNumbered: (id, n) => { this.#write(id, 'the last turn', (agents) => agents.setLastTurn(id, n)); },
        onProviderStop: (id, stops) => { this.#write(id, 'that its provider stopped a turn', (agents) => agents.setProviderStop(id, stops)); },
    };

    #write(id: AgentId, what: string, how: (agents: Registry) => Promise<unknown>): void {
        const agents = this.#agents;
        if (agents === null) { this.#early.push(() => { this.#write(id, what, how); }); return; }
        // An agent added a moment ago may not be in this list yet.
        const written = agents.find(id) ? how(agents) : agents.refresh().then(() => (agents.find(id) ? how(agents) : undefined));
        written.catch((error: unknown) => { this.#say(`${what} of agent ${id} could not be written down: ${error instanceof Error ? error.message : String(error)}`); });
    }
}
