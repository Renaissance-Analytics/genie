import { utf8Bytes, utf8Head } from './tool-row-bound.js';

/**
 * WHAT ONE FRAME TO ANOTHER MACHINE HOLDS OF AN AGENT (Tynn #1260). A push over the connection's cap is not sent at all, so
 * nothing in it may be larger than the frame: a row that is stays in its place, with its beginning and the words that it is
 * too large to show here; mail and log lines, which are kept beside the rows, give way to them.
 */

/** How much of a row too large to send is still shown. */
const SHOWN_BYTES = 4 * 1024;

const size = (value: unknown): number => utf8Bytes(JSON.stringify(value) ?? '');

export function sizeWords(bytes: number): string {
    return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The row itself, or, when it alone is over `maxBytes`, its beginning and why there is no more of it. */
export function fitRow<R extends { readonly id: string }>(row: R, maxBytes: number): R {
    if (maxBytes === Number.POSITIVE_INFINITY) return row;
    const bytes = size(row);
    if (bytes <= maxBytes) return row;
    const why = `This is too large to show here (${sizeWords(bytes)}). It is whole on the machine this agent runs on.`;
    const event = (row as { event?: Record<string, unknown> }).event;
    const text = typeof event?.['text'] === 'string' ? utf8Head(event['text'], Math.min(SHOWN_BYTES, Math.floor(maxBytes / 8))) : null;
    const said = text === null ? why : `${text}…\n\n${why}`;
    if (event?.['kind'] === 'message') return { ...row, event: { kind: 'message', speaker: event['speaker'], peerName: event['peerName'] ?? null, text: said, ...(typeof event['sendId'] === 'string' ? { sendId: event['sendId'] } : {}) } };
    if (event?.['kind'] === 'think') return { ...row, event: { kind: 'think', text: said, tokens: null, ...(event['joins'] === true ? { joins: true } : {}) } };
    if (event?.['kind'] === 'tool') {
        const { toolCallId, name, title, status, toolKind, parentToolCallId } = event;
        return { ...row, event: { kind: 'tool', toolCallId, name, title: typeof title === 'string' ? utf8Head(title, 400) : null, status, toolKind, rawInput: null, output: why, ...(parentToolCallId === undefined ? {} : { parentToolCallId }) } };
    }
    return { ...row, event: { kind: 'notice', level: 'warning', message: why } };
}

/** The newest of a list that fit in `maxBytes` (the lists of a detail are oldest first). */
function newestOf(list: readonly unknown[], maxBytes: number): unknown[] {
    let bytes = 2, from = list.length;
    while (from > 0) {
        bytes += size(list[from - 1]) + 1;
        if (bytes > maxBytes) break;
        from -= 1;
    }
    return list.slice(from);
}

/** An agent's detail without its rows, held to half of `maxBytes` so the rows have the other half: its newest mail and log lines. */
export function fitDetail<D extends Record<string, unknown>>(detail: D, maxBytes: number): D {
    if (size(detail) <= maxBytes / 2) return detail;
    const out: Record<string, unknown> = { ...detail };
    for (const key of ['comms', 'log']) if (Array.isArray(out[key])) out[key] = newestOf(out[key], Math.floor(maxBytes / 6));
    return out as D;
}

/** What is left for the rows beside `detail` in a frame of `frameBytes`. */
export function roomForRows(detail: unknown, frameBytes: number): number {
    return Math.max(16 * 1024, frameBytes - 2 * 1024 - size(detail));
}
