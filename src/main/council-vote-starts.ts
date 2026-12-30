import { COUNCIL_SENDER } from '../core/council-mail.js';
import type { AgentId } from '../core/identity.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import { AGENT_SCOPED_METHODS } from '../core/remote-protocol.js';
import type { CouncilStore } from './council-store.js';
import type { HostWake } from './host-mail-wake.js';
import type { SessionHost } from './session-host.js';

/**
 * A SESSION STARTED ONLY FOR A VOTE GIVES ITS PLACE BACK (Tynn #1442). Nothing in Genie ends a session that has no work, so where
 * a workspace has fewer places than a council has members, the first ones to vote kept the places and the rest were never asked.
 *
 * ONLY WHAT GENIE STARTED ITSELF, FOR A VOTE AND NOTHING ELSE, and only when a member of the same workspace waits for the place.
 * Whatever else came to it, by whomever, makes it a session like any other, and so does anything Genie cannot tell: it stays. What is
 * known of a start is kept in memory alone, so after a restart of Genie every session stays.
 *
 * IT IS AS IT WAS BEFORE: no session, its conversation kept, no notice and no sound; one line in its Activity says what happened.
 */
export interface VoteStartPorts {
    readonly host: Pick<SessionHost, 'probe' | 'runOf' | 'quiet' | 'workWaiting' | 'drainFacts' | 'rowsFor' | 'stop' | 'ended'>;
    /** Its mail nobody has taken yet. */
    readonly unread: (agent: string) => readonly { readonly from: string }[];
    /** A question of its own waits for the person. */
    readonly asks: (agent: string) => boolean;
    readonly agent: (agent: string) => { readonly workspaceId: string } | null;
    readonly store: () => Pick<CouncilStore, 'open' | 'awaited' | 'standing' | 'councils'> | null;
    /** One quiet line in the agent's Activity. */
    readonly record: (agent: string, line: string) => void;
    readonly log: (line: string) => void;
}

/** Why a session is left as it is. */
export type Stays = 'not_for_a_vote' | 'other_run' | 'not_voted' | 'still_to_vote' | 'at_work' | 'background' | 'question' | 'mail' | 'other_work';
interface Asked { readonly council: string; readonly ref: string }
interface Mark { readonly run: number; readonly asked: readonly Asked[] }

/** What a person does with an agent, from any window or phone: its page read, its box typed in, anything pressed there. */
const heard = (method: string, args: readonly unknown[]): string | null =>
    typeof args[0] === 'string' && (method === 'chatDrafts.save' || (AGENT_SCOPED_METHODS as readonly string[]).includes(method)) ? args[0] : null;

export class VoteStarts {
    readonly #p: VoteStartPorts;
    readonly #marks = new Map<string, Mark>();
    /** Whom Genie is starting now, and whether a person came to it meanwhile. */
    readonly #starting = new Map<string, { opened: boolean }>();
    readonly #ending = new Map<string, Promise<void>>();

    constructor(ports: VoteStartPorts) { this.#p = ports; }

    /** Genie's own start of an agent for its mail. What waits for the agent is read before, since its mail is taken at once. */
    async starting(agent: string, start: () => Promise<HostWake>): Promise<HostWake> {
        const asked = this.#onlyVotes(agent);
        if (asked === null || this.#starting.has(agent)) return start();
        const meanwhile = { opened: false };
        this.#starting.set(agent, meanwhile);
        try {
            const woke = await start(), run = this.#p.host.runOf(agent as AgentId);
            if (woke.ok && woke.started && run !== null && !meanwhile.opened) this.#marks.set(agent, { run, asked });
            return woke;
        } finally { this.#starting.delete(agent); }
    }

    /** What it must vote on, when it has no session and nothing but its councils' mail waits for it. */
    #onlyVotes(agent: string): readonly Asked[] | null {
        const workspace = this.#p.agent(agent)?.workspaceId;
        if (workspace === undefined || workspace === OS_WORKSPACE || this.#p.host.probe(agent as AgentId) !== null) return null;
        const mail = this.#p.unread(agent);
        if (mail.length === 0 || mail.some((m) => m.from !== COUNCIL_SENDER)) return null;
        const asked = this.#owes(agent);
        return asked.length > 0 ? asked : null;
    }

    #owes(agent: string): readonly Asked[] {
        const store = this.#p.store();
        return store === null ? [] : store.open().filter(({ council, ref }) => store.awaited(council, ref)?.members.some((m) => m.member === agent) === true);
    }

    /** A call of a window or a phone, before it is answered. */
    heard(method: string, args: readonly unknown[]): void {
        const agent = heard(method, args);
        if (agent === null) return;
        this.#marks.delete(agent);
        const now = this.#starting.get(agent);
        if (now) now.opened = true;
    }

    /** Why this agent's session is not ended; null: it may be. */
    stays(agent: string): Stays | null {
        const mark = this.#marks.get(agent), store = this.#p.store(), { host } = this.#p, id = agent as AgentId;
        if (!mark || store === null) return 'not_for_a_vote';
        if (host.runOf(id) !== mark.run) return 'other_run';
        if (!mark.asked.every(({ council, ref }) => store.standing(council, ref).seats.some((s) => s.member === agent && s.vote !== null))) return 'not_voted';
        if (this.#owes(agent).length > 0) return 'still_to_vote';
        if (!host.quiet(id) || host.workWaiting(id)) return 'at_work';
        const { background, openCalls } = host.drainFacts(id);
        if (background || openCalls > 0) return 'background';
        if (this.#p.asks(agent)) return 'question';
        if (this.#p.unread(agent).length > 0) return 'mail';
        // Everything this run was told: its councils' mail, and nothing else.
        const told = host.rowsFor(id).flatMap(({ event: e }) => (e.kind === 'message' && e.speaker !== 'agent' && e.recoveredFrom === undefined ? [e] : []));
        return told.every((e) => e.speaker === 'peer' && e.peerName === 'genie' && e.mail !== undefined && e.mail.length > 0 && e.mail.every((m) => m.from === COUNCIL_SENDER)) ? null : 'other_work';
    }

    /** A place for this agent, from one session that was started only for a vote; false: there is none. */
    async free(agent: string): Promise<boolean> {
        const workspace = this.#p.agent(agent)?.workspaceId;
        if (workspace === undefined) return false;
        for (const id of [...this.#marks.keys()]) {
            if (id === agent || this.#p.agent(id)?.workspaceId !== workspace || this.stays(id) !== null) continue;
            await this.#end(id);
            return true;
        }
        return false;
    }

    /** Nothing is waited for between the last look and the stop: a message is either there to be seen, or comes after it. */
    #end(agent: string): Promise<void> {
        const { asked } = this.#marks.get(agent)!, store = this.#p.store()!, { host, record, log } = this.#p;
        const names = [...new Set(asked.map((a) => store.councils().find((c) => c.id === a.council)?.name ?? a.council))];
        this.#marks.delete(agent);
        host.stop(agent as AgentId);
        const ended = (async () => {
            try {
                const verdict = await host.ended(agent as AgentId);
                if (verdict !== null && !verdict.verified) log(`a session that was started for a vote may not have ended: ${verdict.reason}`);
            } finally { this.#ending.delete(agent); }
        })();
        this.#ending.set(agent, ended);
        record(agent, `Started for a vote in ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : names[0]!}, voted, and stopped again.`);
        return ended;
    }

    /** Its session is ending after a vote: a start waits for that and then goes on, so what was sent to it starts it again. */
    over(agent: string): Promise<void> | null { return this.#ending.get(agent) ?? null; }
}
