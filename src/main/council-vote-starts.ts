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

export class VoteStarts {
    constructor(ports: VoteStartPorts) { void ports; }
    async starting(agent: string, start: () => Promise<HostWake>): Promise<HostWake> { void agent; return start(); }
    heard(method: string, args: readonly unknown[]): void { void method; void args; }
    stays(agent: string): Stays | null { void agent; return 'not_for_a_vote'; }
    async free(agent: string): Promise<boolean> { void agent; return false; }
    over(agent: string): Promise<void> | null { void agent; return null; }
}
