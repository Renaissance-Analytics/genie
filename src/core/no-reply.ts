import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';
import { continuesReply } from './whole-replies.js';

/**
 * A TURN NOBODY ASKED FOR, ANSWERED WITH NOTHING (Tynn #1425). A helper's or a background task's report starts a turn of the
 * agent's own; when there is nothing to say about it Claude Code answers these words. They answer nobody, so the chat leaves
 * them out. The Agent view shows them: nothing is hidden for good.
 */
export const NO_REPLY = 'No response requested.';

type Message = Extract<StreamEvent, { kind: 'message' }>;

/**
 * The rows the chat leaves out. Only a turn whose WHOLE answer is {@link NO_REPLY}, and only one that is known to be nobody's:
 * its marker names nobody, and no message reached the agent in it. `working` = its last turn goes on, so words that may still
 * become these are held back rather than shown and taken away again.
 */
export function unaskedNothing(rows: readonly TimedEvent[], working = false): ReadonlySet<string> {
    const out = new Set<string>();
    let unasked = false;
    let replies: { ids: string[]; event: Message }[] = [];
    const end = (goesOn: boolean): void => {
        const only = replies.length === 1 ? replies[0]! : null;
        const text = only?.event.text.trim() ?? '';
        if (unasked && only && (text === NO_REPLY || (goesOn && text !== '' && NO_REPLY.startsWith(text)))) for (const id of only.ids) out.add(id);
        replies = [];
    };
    for (const { id, event: e } of rows) {
        if (e.kind === 'turn') { end(false); unasked = e.by === null; }
        else if (e.kind === 'finished' || e.kind === 'stopped' || e.kind === 'run') { end(false); unasked = false; }
        else if (e.kind === 'prompt_delivery' && e.status === 'sent') unasked = false;
        else if (e.kind === 'message') {
            const last = replies.at(-1);
            if (e.speaker !== 'agent') unasked = false;
            else if (last && continuesReply(e, last.event.text)) { last.ids.push(id); last.event = e; }
            else if (e.text.trim() !== '') replies.push({ ids: [id], event: e });
        }
    }
    end(working);
    return out;
}
