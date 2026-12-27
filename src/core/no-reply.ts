import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';
import { continuesReply } from './whole-replies.js';

/**
 * A TURN NOBODY ASKED FOR, ANSWERED WITH NOTHING (Tynn #1425). A helper's or a background task's report starts a turn of the
 * agent's own; when there is nothing to say about it Claude Code answers these words. They answer nobody, so the chat
 * and the Dashboard leave them out, and the chat the thoughts of that turn. The Agent view shows all of it: nothing is hidden
 * for good.
 */
export const NO_REPLY = 'No response requested.';

type Message = Extract<StreamEvent, { kind: 'message' }>;

/**
 * ONE TURN, AS ITS ROWS ARRIVE: the one place that says what is left out. Only a turn whose WHOLE answer is {@link NO_REPLY},
 * and only one that is known to be nobody's: its marker names nobody, and no message reached the agent in it.
 */
export class UnaskedTurn {
    #unasked = false;
    #replies: { readonly ids: string[]; event: Message }[] = [];
    #thoughts: string[] = [];

    /** A row arrived. The answer: the rows of the turn it ended that stay left out. */
    take({ id, event: e }: TimedEvent): readonly string[] {
        if (e.kind === 'turn' || e.kind === 'finished' || e.kind === 'stopped' || e.kind === 'run') {
            const out = this.leftOut(false);
            this.#replies = [];
            this.#thoughts = [];
            this.#unasked = e.kind === 'turn' && e.by === null;
            return out;
        }
        if (e.kind === 'prompt_delivery' && e.status === 'sent') this.#unasked = false;
        else if (e.kind === 'think') this.#thoughts.push(id);
        else if (e.kind === 'message') {
            const last = this.#replies.at(-1);
            if (e.speaker !== 'agent') this.#unasked = false;
            // More of the newest row, or of the reply it interrupted.
            else if (last && (last.ids.at(-1) === id || continuesReply(e, last.event.text))) { if (last.ids.at(-1) !== id) last.ids.push(id); last.event = e; }
            else if (e.text.trim() !== '') this.#replies.push({ ids: [id], event: e });
        }
        return [];
    }

    /** What of the turn as it stands is left out. `goesOn`: words that may still become {@link NO_REPLY} are held back too, rather than shown and taken away again. */
    leftOut(goesOn: boolean): readonly string[] {
        const only = this.#unasked && this.#replies.length === 1 ? this.#replies[0]! : null;
        const text = only?.event.text.trim() ?? '';
        return only !== null && (text === NO_REPLY || (goesOn && mayBecome(text))) ? [...only.ids, ...this.#thoughts] : [];
    }
}

const mayBecome = (text: string): boolean => text !== '' && NO_REPLY.startsWith(text);

/** The rows left out of `rows`. `working` = the last turn goes on. */
export function unaskedNothing(rows: readonly TimedEvent[], working = false): ReadonlySet<string> {
    const turn = new UnaskedTurn();
    const out = new Set<string>();
    for (const row of rows) for (const id of turn.take(row)) out.add(id);
    for (const id of turn.leftOut(working)) out.add(id);
    return out;
}

/** The same for the rows from `start` on, whose first turn may have begun before it. Reads nothing when no reply there could be left out. */
export function unaskedNothingFrom(rows: readonly TimedEvent[], start: number, working: boolean): ReadonlySet<string> {
    let any = false;
    for (let i = start; i < rows.length && !any; i += 1) any = mayBeNoReply(rows[i]!.event);
    if (!any) return new Set();
    let from = start;
    while (from > 0 && rows[from]!.event.kind !== 'turn') from -= 1;
    return unaskedNothing(rows.slice(from), working);
}

/** Whether these could be the words, from the row alone. */
export function mayBeNoReply(e: StreamEvent): boolean {
    return e.kind === 'message' && e.speaker === 'agent' && mayBecome(e.text.trim());
}
