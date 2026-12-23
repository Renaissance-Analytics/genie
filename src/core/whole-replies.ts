import type { StreamEvent } from './stream-event.js';

/**
 * ONE REPLY, WHOLE (Tynn #1235). Mail or the person's message can arrive while an agent is writing: the ledger then holds
 * the reply's words before it, that row, and a row marked `continues` with the reply's WHOLE text. The mark is the
 * session's, from the provider's message id; no text is read to guess at one.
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
        const before = reply >= 0 ? out[reply]!.event : null;
        if (before?.kind === 'message' && continuesReply(e, before.text)) {
            out[reply] = { ...out[reply]!, event: e };
            continue;
        }
        if (e.kind === 'turn') reply = -1;
        else if (e.kind === 'message' && e.speaker === 'agent') reply = out.length;
        out.push(row);
    }
    return out;
}

/**
 * Whether this row takes the place of the agent's message before it, whose text is `before`. The mark says it; `before`
 * only refuses it: a beginning that was never written (an empty one, a write that failed) leaves ANOTHER reply standing
 * before this row, and that one must not be replaced.
 */
export function continuesReply(event: StreamEvent, before = ''): boolean {
    return event.kind === 'message' && event.continues === true && event.text.startsWith(before);
}
