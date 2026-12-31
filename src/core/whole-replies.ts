import type { StreamEvent } from './stream-event.js';

/**
 * ONE REPLY, WHOLE (Tynn #1235). Mail or the person's message can arrive while an agent is writing: the ledger then holds
 * the reply's words before it, that row, and a row marked `continues` with the reply's WHOLE text. The mark is the
 * session's, from the provider's message id; no text is read to guess at one.
 *
 * The whole text goes where the reply began, and the row that carried it is gone. A `continues` row whose beginning is not
 * in `rows` (a window that starts after it) is a whole reply as it stands. A turn marker always ends a reply, so nothing
 * is joined across one. A thought cut in two is one as well ({@link joinThoughts}).
 */
export function wholeReplies<R extends { readonly event: StreamEvent }>(cut: readonly R[]): readonly R[] {
    const rows = joinThoughts(cut);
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

/** More of a thought, put to the words of it that came before. */
export function moreOfThought<T extends { readonly event: StreamEvent }>(row: T, more: StreamEvent): T {
    if (row.event.kind !== 'think' || more.kind !== 'think') return row;
    return { ...row, event: { ...row.event, text: row.event.text + more.text, ...(typeof more.estimate === 'number' ? { estimate: more.estimate } : {}) } };
}

/**
 * ONE THOUGHT, WHOLE (Tynn #1542): a row arrived in the middle of it (a helper started), and its next words are a row that `joins` it. They go
 * where the thought began, whatever stands between. With no beginning in `rows` (a window that starts after it) they stand as they are.
 */
export function joinThoughts<R extends { readonly event: StreamEvent }>(rows: readonly R[]): readonly R[] {
    if (!rows.some((r) => r.event.kind === 'think' && r.event.joins === true)) return rows;
    const out: R[] = [];
    let thought = -1;
    for (const row of rows) {
        if (row.event.kind === 'think') {
            if (row.event.joins === true && thought >= 0) { out[thought] = moreOfThought(out[thought]!, row.event); continue; }
            thought = out.length;
        }
        out.push(row);
    }
    return out;
}

/** What stands at the end of a message cut because it is too large for a page (core/thread-pages.ts). */
export const TOO_LONG = '\n\n… The rest of this message is too long to show here.';

/**
 * Whether this row takes the place of the agent's message before it, whose text is `before`. The mark says it; `before`
 * only refuses it: a beginning that was never written (an empty one, a write that failed) leaves ANOTHER reply standing
 * before this row, and that one must not be replaced. Where a page cut either text ({@link TOO_LONG}), what is left of
 * both is compared: they were cut at different lengths (Tynn #1254).
 */
export function continuesReply(event: StreamEvent, before = ''): boolean {
    if (event.kind !== 'message' || event.continues !== true) return false;
    const whole = uncut(event.text), begun = uncut(before);
    return whole.startsWith(begun) || (whole !== event.text && begun.startsWith(whole));
}

const uncut = (text: string): string => (text.endsWith(TOO_LONG) ? text.slice(0, -TOO_LONG.length) : text);
