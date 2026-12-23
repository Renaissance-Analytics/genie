import type { StreamEvent } from './stream-event.js';

/**
 * ONE REPLY, WHOLE (Tynn #1235). Mail or the person's message can arrive while an agent is writing: the ledger then holds
 * the reply's words before it, that row, and a row marked `continues` with the reply's WHOLE text. The mark is the
 * session's, from the provider's message id; nothing here reads the text.
 *
 * The whole text goes where the reply began, and the row that carried it is gone. A `continues` row whose beginning is not
 * in `rows` (a window that starts after it) is a whole reply as it stands. A turn marker always ends a reply, so nothing
 * is joined across one.
 */
export function wholeReplies<R extends { readonly event: StreamEvent }>(rows: readonly R[]): readonly R[] {
    if (!rows.some((r) => continuesReply(r.event))) return rows;
    const out: R[] = [];
    let reply = -1;
    for (const row of rows) {
        const e = row.event;
        if (continuesReply(e) && reply >= 0) {
            out[reply] = { ...out[reply]!, event: e };
            continue;
        }
        if (e.kind === 'turn') reply = -1;
        else if (e.kind === 'message' && e.speaker === 'agent') reply = out.length;
        out.push(row);
    }
    return out;
}

/** Whether this row takes the place of the agent's message before it. */
export function continuesReply(event: StreamEvent): boolean {
    return event.kind === 'message' && event.continues === true;
}
