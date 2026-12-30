import { messageLines } from './chat-window.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

/**
 * THE CHAT'S OLDER MESSAGES, what the window and the host agree on (Tynn #1252; the read is core/thread-pages.ts, the
 * window's side renderer/older-chat.ts). No file system here: the window reads this too.
 */

/** A page ends once it holds this many lines of messages … */
export const OLDER_PAGE_LINES = 500;
/** … or this much JSON: one reply is never megabytes, on this machine or to another one. */
export const OLDER_PAGE_BYTES = 256 * 1024;
/** The least a caller may bound a page to. */
export const OLDER_LEAST_BYTES = 4 * 1024;
/**
 * A PHONE'S PAGE (Tynn #1254): about two thirds of a second on a 400 kbit/s link. It fills a phone's screen a few times over
 * by itself; the rest comes a page at a time as the person scrolls.
 */
export const PHONE_PAGE = { lines: 120, bytes: 32 * 1024 } as const;
export const PHONE_FILL_LINES = 60;
/** The lines a chat asks for by itself, when the ledger holds fewer: a few screenfuls. More comes when the person asks. */
export const CHAT_FILL_LINES = 150;

/**
 * `before`: only rows before this position (`null` = from the end of the log), or before the ledger's row of this id: a phone
 * holds only the ledger's newest rows, and one of a run now going has no position. `from`: none before this one (a gap).
 * `bytes`: the most the page may come to, never more than {@link OLDER_PAGE_BYTES}.
 */
export interface OlderAsk {
    readonly before: number | string | null;
    readonly from?: number;
    readonly lines?: number;
    readonly bytes?: number;
}

/**
 * Rows oldest first; `before`: where the next page ends, `null` when the first message is among those read. `tooOld`: the
 * machine runs a Genie from before it could be asked; asking again changes nothing until it is updated.
 */
export type OlderReply = { ok: true; rows: readonly TimedEvent[]; before: number | string | null } | { ok: false; reason: string; tooOld?: true };

const position = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** What a caller sent, narrowed; `null` = not an ask. */
export function olderAsk(value: unknown): OlderAsk | null {
    if (typeof value !== 'object' || value === null) return null;
    const { before, from, lines, bytes } = value as Record<string, unknown>;
    if (before !== null && !position(before) && !(typeof before === 'string' && before !== '' && before.length <= 200)) return null;
    if (from !== undefined && !position(from)) return null;
    if (lines !== undefined && !position(lines)) return null;
    if (bytes !== undefined && !position(bytes)) return null;
    return { before, ...(from !== undefined ? { from } : {}), ...(lines !== undefined ? { lines } : {}), ...(bytes !== undefined ? { bytes } : {}) };
}

/**
 * The lines a row gives the chat to read. A thought is one: it is drawn closed. Mail and provider bookkeeping are none, so
 * neither ever counts as the conversation.
 */
export function olderLines(event: StreamEvent): number {
    if (event.kind === 'message') return (event.mail?.length ?? 0) > 0 ? 0 : messageLines(event);
    if (event.kind === 'think') return event.text.trim() === '' ? 0 : 1;
    return event.kind === 'stopped' || (event.kind === 'divider' && event.phase === undefined) ? 1 : 0;
}

/** The lines of messages these rows hold. */
export function linesHeld(rows: readonly TimedEvent[]): number {
    return rows.reduce((n, r) => n + olderLines(r.event), 0);
}

/** Whether these rows hold at least `lines` lines of messages. Read from the end, only as far as it needs. */
export function holdsLines(rows: readonly TimedEvent[], lines: number): boolean {
    let held = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        held += olderLines(rows[i]!.event);
        if (held >= lines) return true;
    }
    return lines <= 0;
}

/** The position a recorded row's id names (`<agent>:h<position>`), or `null`. A row that was put back has one between two whole ones (Tynn #1251). */
export function positionIn(id: string): number | null {
    const at = /:h(\d+(?:\.\d+)?)$/.exec(id);
    return at === null ? null : Number(at[1]);
}

/**
 * WHERE A LEDGER WAS CUT: its first row says older ones were left out (`session-host.ts` `ledgerFor`), and the first
 * recorded row after it says from which position. `before: null` = it holds no recorded row at all (the read failed), so
 * the pages start from the end of the log. `null` = not cut: everything is in it.
 *
 * `tail`: these are at most a window on the ledger, opened on its newest `tail` rows (a phone's, core/mobile-wire.ts). One
 * that holds fewer has all of it; one that holds that many may not. `rowsBefore` is the host's own word for it (Tynn #1260),
 * and decides: rows too large for one frame are fewer than `tail`, with more before them.
 */
export function ledgerCut(rows: readonly TimedEvent[], tail?: number, rowsBefore?: number): { readonly before: number | string | null } | null {
    if (rows[0]?.event.kind === 'earlier') return { before: positionIn(rows[1]?.id ?? '') };
    if (tail !== undefined && (rowsBefore === undefined ? rows.length >= tail : rowsBefore > 0) && rows[0]) return { before: positionIn(rows[0].id) ?? rows[0].id };
    return null;
}

/** What the window holds of the log before an agent's ledger (renderer/older-chat.ts). */
export interface OlderPages {
    readonly agentId: string | null;
    /** Oldest first, up to where the ledger begins. */
    readonly rows: readonly TimedEvent[];
    /** The log holds more before `rows`. */
    readonly more: boolean;
    readonly loading: boolean;
    /** Why the last page did not come, in the host's words. */
    readonly problem: string | null;
    /** It did not because the machine's Genie is too old to be asked: said, with no Try again. */
    readonly tooOld?: boolean;
    /** The ledger here is a window opened on this many of its newest rows ({@link ledgerCut}). Absent = the whole ledger. */
    readonly tail?: number;
    /** At least one page came: with no more, the chat is at its beginning. */
    readonly paged: boolean;
}

export const NO_OLDER: OlderPages = { agentId: null, rows: [], more: false, loading: false, problem: null, paged: false };
