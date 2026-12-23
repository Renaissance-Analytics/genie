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
    return rows; // Stub (Tynn #1235).
}

/** Whether this row takes the place of the agent's message before it. */
export function continuesReply(event: StreamEvent): boolean {
    void event;
    return false; // Stub (Tynn #1235).
}
