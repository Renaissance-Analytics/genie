import { open, type FileHandle } from 'node:fs/promises';
import type { SessionStore } from '@particle-academy/prism-harness';
import { threadKeyFor, type AgentId } from './identity.js';
import { olderLines, OLDER_PAGE_BYTES, OLDER_PAGE_LINES, type OlderAsk } from './older-chat.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';
import { historyRow, linesFromEndOf, ThreadStore, type HistoryRow } from './thread-store.js';
import { utf8Bytes } from './tool-row-bound.js';

/**
 * THE CONVERSATION BEFORE THE LEDGER (Tynn #1252). A ledger opens on the newest rows of an agent's log, bounded in rows and
 * bytes, and tool rows and debug notices fill them: one log's newest 3,000 rows held 3 messages. This reads what came before
 * for the CHAT: a page of the rows its messages are made of, newest page first, back to the first message.
 *
 * What it costs: the place to start is found by `position` in a few small reads, not by a scan; from there the log is read
 * backwards in chunks the event loop runs between, and a line is parsed only when its kind is one the chat shows. One call
 * reads at most `scanBytes`, so a long stretch of tool rows is several calls, each saying where the next one goes on.
 * Nothing is read when an agent starts: only a chat on screen asks.
 */

/** The most of the log one page reads. A stretch with no messages in it ends the page here, with more to come. */
export const OLDER_SCAN_BYTES = 32 * 1024 * 1024;

/** The kinds the chat is made of (core/chat-view.ts `chatMessages`), and what decides whether a message waits or was delivered. */
const SHOWN = new Set(['turn', 'run', 'stopped', 'message', 'think', 'divider', 'prompt_delivery']);
/** Where a page may end once it is full: nothing before one of these changes a message after it (chat-view.ts `chatTailStart`). */
const ENDS_A_PAGE = new Set(['turn', 'run', 'stopped']);
/** Kinds the chat reads together with their neighbour: a row left out between two of them is said (`left out` below). */
const JOINS = new Set(['think', 'divider']);

/** `{"position":<n>,"message":{"kind":"<kind>"`: how the store writes an entry. */
const HEAD = /^\{"position":(\d+(?:\.\d+)?),"message":\{"kind":"([a-z_]+)"/;
const HEAD_BYTES = 96;
const SEEK_BYTES = 16 * 1024;

export interface MessagesPage {
    /** Oldest first. */
    readonly rows: readonly HistoryRow[];
    /** The next page is before this position; `null` = there is nothing before these rows. */
    readonly before: number | null;
}

type Entry = { readonly position: number; readonly debug: boolean; readonly row: HistoryRow | null };

/** What a stored line is, parsed only when the chat may show it. `null` = not an entry (a line a fault left): skipped. */
function entryOf(line: Buffer, run: string | undefined): Entry | null {
    const head = HEAD.exec(line.toString('latin1', 0, HEAD_BYTES));
    if (head !== null && !SHOWN.has(head[2]!) && !(head[2] === 'notice' && line.includes('"carried"'))) {
        return { position: Number(head[1]), debug: head[2] === 'notice' && line.includes('"level":"debug"'), row: null };
    }
    let entry: Record<string, unknown>;
    try { entry = JSON.parse(line.toString('utf8')) as Record<string, unknown>; } catch { return null; }
    const message = entry?.['message'];
    if (typeof entry?.['position'] !== 'number' || typeof message !== 'object' || message === null || Array.isArray(message)) return null;
    const row = historyRow({ position: entry['position'], message, recordedAt: typeof entry['recorded_at'] === 'string' ? entry['recorded_at'] : '' }, run === undefined ? {} : { run });
    const kind = row?.event.kind ?? '';
    const shown = row !== null && (SHOWN.has(kind) || (row.event.kind === 'notice' && row.event.carried !== undefined));
    return { position: entry['position'], debug: row?.event.kind === 'notice' && row.event.level === 'debug', row: shown ? row : null };
}

/** The row as a page carries it: without the content kept for sending a draft again, and never larger than the page. */
function slim(row: HistoryRow, maxBytes: number): HistoryRow {
    let event: StreamEvent = row.event;
    if (event.kind === 'message' && event.pending) event = { ...event, pending: { ...event.pending, content: null } };
    if (utf8Bytes(JSON.stringify(event)) <= maxBytes) return { ...row, event };
    // One character is at most six bytes of JSON.
    const cut = (text: string): string => `${text.slice(0, Math.floor(maxBytes / 8))}…`;
    if (event.kind === 'message' || event.kind === 'think') event = { ...event, text: cut(event.text) };
    else if (event.kind === 'notice' && event.carried) event = { ...event, carried: { ...event.carried, text: cut(event.carried.text) } };
    return { ...row, event };
}

/** Where the first line at or after `from` begins, before `to`; `null` = none begins there. */
async function lineStart(handle: FileHandle, from: number, to: number): Promise<number | null> {
    if (from === 0) return 0;
    const chunk = Buffer.allocUnsafe(SEEK_BYTES);
    for (let at = from - 1; at < to;) {
        const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, to - at), at);
        if (bytesRead === 0) return null;
        const newline = chunk.subarray(0, bytesRead).indexOf(0x0a);
        if (newline !== -1) return at + newline + 1 < to ? at + newline + 1 : null;
        at += bytesRead;
    }
    return null;
}

/**
 * WHERE IN A LOG THE ROWS BEFORE `before` END, in bytes: the start of its first line at or past that position, found by
 * halving the file (positions only grow down a log). A line that does not say its position is passed over.
 */
async function endOfRowsBefore(path: string, before: number): Promise<number> {
    let handle: FileHandle;
    try { handle = await open(path, 'r'); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
        throw error;
    }
    try {
        let found = (await handle.stat()).size;
        const head = Buffer.alloc(HEAD_BYTES);
        let low = 0, high = found;
        while (low < high) {
            const middle = low === 0 && high === found ? 0 : Math.floor((low + high) / 2);
            let start = await lineStart(handle, middle, found);
            let position: number | null = null;
            while (start !== null) {
                const { bytesRead } = await handle.read(head, 0, HEAD_BYTES, start);
                const says = /^\{"position":(\d+(?:\.\d+)?),/.exec(head.toString('latin1', 0, bytesRead));
                if (says !== null) { position = Number(says[1]); break; }
                start = await lineStart(handle, start + 1, found);
            }
            if (start === null || position === null) high = middle;
            else if (position >= before) { found = start; high = middle; }
            else low = start + 1;
            if (high > found) high = found;
        }
        return found;
    } finally {
        await handle.close();
    }
}

/** A page of the chat's rows before `ask.before` (`null` = before the end of the log). `run`: the run whose rows are already live. */
export async function readMessagesBefore(store: SessionStore, agentId: AgentId, ask: OlderAsk, options: { run?: string; scanBytes?: number } = {}): Promise<MessagesPage> {
    if (!(store instanceof ThreadStore)) return { rows: [], before: null };
    const { before, from } = ask;
    const wanted = Math.max(1, Math.min(OLDER_PAGE_LINES, ask.lines ?? OLDER_PAGE_LINES));
    const scanBytes = options.scanBytes ?? OLDER_SCAN_BYTES;
    const key = threadKeyFor(agentId);
    const newestFirst: HistoryRow[] = [];
    let last = before ?? Number.POSITIVE_INFINITY;
    let lines = 0, bytes = 0, read = 0;
    /** Rows left out since the last one kept (`rows`), and those of them the chat reads past anyway (`debug`). */
    let out = { rows: 0, debug: 0 };
    const page = (next: number | null): MessagesPage => {
        // A page that kept nothing says so too: the thoughts either side of it are two.
        const oldest = newestFirst.at(-1);
        if (next !== null) leftOut(oldest?.event.kind ?? 'think', oldest?.position ?? last);
        return { rows: newestFirst.reverse(), before: next };
    };
    /** LEFT OUT, SAID: two thoughts with a tool call between them are two, so the page says rows were there. */
    const leftOut = (kind: string, position: number): void => {
        if (JOINS.has(kind) && out.rows > (kind === 'divider' ? out.debug : 0)) newestFirst.push({ event: { kind: 'earlier', count: out.rows, turns: 0 }, at: null, position: position - 0.5 });
    };

    // The active log first and its segments after: one that rotates while this runs is then in the list, its rows passed over.
    const sources = async function* (): AsyncGenerator<string> {
        yield store.logFile(key);
        for (const segment of await store.segmentsNewestFirst(key)) yield segment.path;
    };
    for await (const path of sources()) {
        const end = Number.isFinite(last) ? await endOfRowsBefore(path, last) : undefined;
        if (end === 0) continue;
        for await (const chunk of linesFromEndOf(path, end)) {
            for (const line of chunk) {
                const entry = entryOf(line, options.run);
                read += line.length + 1;
                if (entry === null || entry.position >= last) continue;
                if (from !== undefined && entry.position < from) return page(from);
                if (entry.row === null) {
                    out.rows += 1;
                    if (entry.debug) out.debug += 1;
                    last = entry.position;
                } else {
                    const row = slim(entry.row, OLDER_PAGE_BYTES);
                    const size = utf8Bytes(JSON.stringify(row));
                    if (newestFirst.length > 0 && bytes + size > OLDER_PAGE_BYTES) return page(last);
                    const newer = newestFirst.at(-1)?.event.kind;
                    leftOut(newer !== undefined && JOINS.has(newer) ? newer : row.event.kind, newestFirst.at(-1)?.position ?? last);
                    out = { rows: 0, debug: 0 };
                    newestFirst.push(row);
                    bytes += size;
                    lines += olderLines(row.event);
                    last = entry.position;
                    if (lines >= wanted && ENDS_A_PAGE.has(row.event.kind)) return page(last);
                }
                if (read >= scanBytes) return page(last);
            }
        }
    }
    return page(null);
}

/** The page as a window gets it: each row under the id the ledger gives it (`session-host.ts` `ledgerFor`). */
export function pageRows(agentId: AgentId, page: MessagesPage): TimedEvent[] {
    return page.rows.map((r) => ({ id: `${agentId}:h${r.position}`, event: r.event, at: r.at }));
}
