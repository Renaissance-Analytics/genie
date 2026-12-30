import type { PromptBlock } from './prompt-content.js';
import type { NoticeMail, StreamEvent } from './stream-event.js';

/**
 * `carried`: kept for the next run after an interrupt it could not confirm (Tynn #702); a new run does not make it undelivered.
 * `withdrawn`: the person took it back while it was still queued (Tynn #843): the agent never got it, and no Restart owes it.
 * `unsettled`: its run ended, and whether it was read is still to be looked up (Tynn #1214).
 */
export type PromptDelivery = 'queued' | 'sent' | 'undelivered' | 'discarded' | 'unconfirmed' | 'carried' | 'withdrawn' | 'unsettled';

/**
 * What the person can do with a message Genie holds for them (`resolvePrompt`): `send` / `discard` an undelivered draft;
 * `withdraw` / `edit` one still QUEUED for the turn's end (Tynn #843) — taken out of the queue before delivery, `withdraw`
 * keeping it in the thread marked Withdrawn, `edit` dropping it from the thread because its words went back to the composer.
 */
export type PromptAction = 'send' | 'discard' | 'withdraw' | 'edit';

export function isPromptAction(v: unknown): v is PromptAction {
    return v === 'send' || v === 'discard' || v === 'withdraw' || v === 'edit';
}

/** Unacknowledged input from an earlier run is a draft, never silently sent on a restart. */
export function promptDeliveries(rows: readonly { event: StreamEvent }[]): Map<string, PromptDelivery> {
    const states = new Map<string, PromptDelivery>();
    for (const { event: e } of rows) {
        if (e.kind === 'run') {
            for (const [id, status] of states) if (status === 'queued') states.set(id, 'undelivered');
        } else if (e.kind === 'message' && e.pending) states.set(e.pending.id, 'queued');
        else if (e.kind === 'prompt_delivery') states.set(e.id, e.status);
    }
    return states;
}

/** Held for the agent's next run (a move, a restart, an update): the chat says it is sent when the agent is back. */
export const waitsForNextRun = (status: PromptDelivery | undefined): boolean => status === 'queued' || status === 'carried';

/** One the next run is owed: never delivered, or given to a run that ended before it was read. */
export const isOwed = (status: PromptDelivery | undefined): boolean => status === 'queued' || status === 'undelivered' || status === 'carried';

export interface HeldPrompt {
    readonly id: string;
    /** `you`, or who sent it. */
    readonly by: string | null;
    readonly text: string;
    readonly content: readonly PromptBlock[] | null;
    readonly attachments: readonly string[];
    readonly mail: readonly NoticeMail[] | undefined;
}

/** The messages whose rows hold what is needed to send them (again), each once, in the order written. */
export function heldPrompts(rows: readonly { event: StreamEvent }[]): HeldPrompt[] {
    const held = new Map<string, HeldPrompt>();
    for (const { event: e } of rows) {
        if (e.kind === 'message' && e.pending) {
            if (!held.has(e.pending.id)) held.set(e.pending.id, { id: e.pending.id, by: e.speaker === 'you' ? 'you' : e.peerName, text: e.text, content: e.pending.content, attachments: e.attachments ?? [], mail: e.mail });
        } else if (e.kind === 'prompt_delivery' && e.prompt && !held.has(e.id)) {
            held.set(e.id, { id: e.id, by: e.prompt.by ?? 'you', text: e.prompt.text, content: e.prompt.content, attachments: e.prompt.attachments ?? [], mail: e.prompt.mail });
        }
    }
    return [...held.values()];
}
