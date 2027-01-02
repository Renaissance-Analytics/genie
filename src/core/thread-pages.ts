import { open, type FileHandle } from 'node:fs/promises';
import type { SessionStore } from '@particle-academy/prism-harness';
import { threadKeyFor, type AgentId } from './identity.js';
import { OLDER_LEAST_BYTES, olderLines, OLDER_PAGE_BYTES, OLDER_PAGE_LINES, positionIn, type OlderAsk } from './older-chat.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';
import { historyRow, linesFromEndOf, ThreadStore, type HistoryRow } from './thread-store.js';
import { utf8Bytes } from './tool-row-bound.js';
import { TOO_LONG as CUT } from './whole-replies.js';
import { ofRefusal } from './deploy-refusal.js';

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

/** What a stored notice the chat shows has in its line: only a reason to parse it, {@link shownInChat} decides (Tynn #1427). */
const NOTICE_SIGNS = ['"carried"', '"helper"', '"chat":true', '"ran":'];
/** The one tool whose answer the chat may show, and its call: the same (Tynn #883). */
const mayBeRefusal = (line: Buffer): boolean => line.includes('deploy"') || (line.includes('refused') && line.includes('rules'));
const shownInChat = (event: StreamEvent): boolean => SHOWN.has(event.kind) || ofRefusal(event) || (event.kind === 'notice' && (event.carried !== undefined || event.helper !== undefined || event.chat === true || event.ran !== undefined));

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
    if (head !== null && !SHOWN.has(head[2]!) && !(head[2] === 'notice' && NOTICE_SIGNS.some((sign) => line.includes(sign))) && !(head[2] === 'tool' && mayBeRefusal(line))) {
        return { position: Number(head[1]), debug: head[2] === 'notice' && line.includes('"level":"debug"'), row: null };
    }
    let entry: Record<string, unknown>;
    try { entry = JSON.parse(line.toString('utf8')) as Record<string, unknown>; } catch { return null; }
    const message = entry?.['message'];
    if (typeof entry?.['position'] !== 'number' || typeof message !== 'object' || message === null || Array.isArray(message)) return null;
    const row = historyRow({ position: entry['position'], message, recordedAt: typeof entry['recorded_at'] === 'string' ? entry['recorded_at'] : '' }, run === undefined ? {} : { run });
    const shown = row !== null && shownInChat(row.event);
    return { position: entry['position'], debug: row?.event.kind === 'notice' && row.event.level === 'debug', row: shown ? row : null };
}

/** The row as a page carries it: without the content kept for sending a draft again, and never larger than the page. */
function slim<R extends PageRow>(row: R, maxBytes: number): R {
    let event: StreamEvent = row.event;
    if (event.kind === 'message' && event.pending) event = { ...event, pending: { ...event.pending, content: null } };
    if (event.kind === 'prompt_delivery' && event.prompt) { const { prompt: _kept, ...row } = event; event = row; }
    const size = utf8Bytes(JSON.stringify(event));
    if (size <= maxBytes) return { ...row, event };
    const text = event.kind === 'message' || event.kind === 'think' ? event.text : event.kind === 'notice' ? event.carried?.text ?? '' : '';
    let kept = text;
    // By what its characters come to in JSON, and again when the ones kept come to more than the average.
    for (let room = maxBytes - 2048 - (size - utf8Bytes(JSON.stringify(text))); utf8Bytes(JSON.stringify(kept)) > room && kept !== '';) kept = kept.slice(0, Math.floor(kept.length * Math.max(0, Math.min(0.95, room / utf8Bytes(JSON.stringify(kept))))));
    if (event.kind === 'message' || event.kind === 'think') event = { ...event, text: kept + CUT };
    else if (event.kind === 'notice' && event.carried) event = { ...event, carried: { ...event.carried, text: kept + CUT } };
    return { ...row, event };
}

type PageRow = { readonly event: StreamEvent; readonly at: number | null };
/** A row's id and the JSON around it, counted beside what it says. */
const ROW_BYTES = 96;

/** A PAGE BEING READ, newest row first: what it keeps, what it left out, and when it is full. */
class Page<R extends PageRow> {
    readonly #newestFirst: R[] = [];
    readonly #most: { readonly lines: number; readonly bytes: number };
    /** The row that says rows were left out, before `near` (or where the page has come to, when it kept none). */
    readonly #leftOut: (count: number, near: R | null) => R;
    #lines = 0;
    #bytes = 0;
    /** Rows left out since the last one kept, and those of them the chat reads past anyway. */
    #out = { rows: 0, debug: 0 };

    constructor(ask: OlderAsk, leftOut: (count: number, near: R | null) => R) {
        this.#most = { lines: Math.max(1, Math.min(OLDER_PAGE_LINES, ask.lines ?? OLDER_PAGE_LINES)), bytes: Math.max(OLDER_LEAST_BYTES, Math.min(OLDER_PAGE_BYTES, ask.bytes ?? OLDER_PAGE_BYTES)) };
        this.#leftOut = leftOut;
    }

    /** LEFT OUT, SAID: two thoughts with a tool call between them are two, so the page says rows were there. */
    #say(kind: string): void {
        if (JOINS.has(kind) && this.#out.rows > (kind === 'divider' ? this.#out.debug : 0)) this.#newestFirst.push(this.#leftOut(this.#out.rows, this.#newestFirst.at(-1) ?? null));
        this.#out = { rows: 0, debug: 0 };
    }

    skip(debug: boolean): void {
        this.#out.rows += 1;
        if (debug) this.#out.debug += 1;
    }

    /** `no-room`: it was not taken, the page ends after it. `full`: it was, and the page ends with it. */
    add(whole: R): 'no-room' | 'full' | 'more' {
        const row = slim(whole, this.#most.bytes);
        const size = utf8Bytes(JSON.stringify(row.event)) + ROW_BYTES;
        if (this.#newestFirst.length > 0 && this.#bytes + size > this.#most.bytes) return 'no-room';
        const newer = this.#newestFirst.at(-1)?.event.kind;
        this.#say(newer !== undefined && JOINS.has(newer) ? newer : row.event.kind);
        this.#newestFirst.push(row);
        this.#bytes += size;
        this.#lines += olderLines(row.event);
        return this.#lines >= this.#most.lines && ENDS_A_PAGE.has(row.event.kind) ? 'full' : 'more';
    }

    /** Its rows, oldest first. `more`: others come before it, and a page that kept nothing says that too. */
    close(more: boolean): R[] {
        if (more) this.#say(this.#newestFirst.at(-1)?.event.kind ?? 'think');
        return this.#newestFirst.reverse();
    }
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
    const { from } = ask;
    const scanBytes = options.scanBytes ?? OLDER_SCAN_BYTES;
    const key = threadKeyFor(agentId);
    let last = typeof ask.before === 'number' ? ask.before : Number.POSITIVE_INFINITY;
    let read = 0;
    const kept = new Page<HistoryRow>(ask, (count, near) => ({ event: { kind: 'earlier', count, turns: 0 }, at: null, position: (near?.position ?? last) - 0.5 }));
    const page = (next: number | null): MessagesPage => ({ rows: kept.close(next !== null), before: next });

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
                const taken = entry.row === null ? 'more' : kept.add(entry.row);
                if (taken === 'no-room') return page(last);
                last = entry.position;
                if (entry.row === null) kept.skip(entry.debug);
                if (taken === 'full') return page(last);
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

/**
 * THE PAGE BEFORE A ROW OF THE LEDGER ITSELF (Tynn #1254): a phone is sent only the newest rows of the ledger, so what comes
 * before its first one may be rows of the run now going, which the log's pages leave out. Read from the ledger the host
 * holds, back to its recorded rows; from there on the log answers (`before` is a position). `null` = no such row now.
 */
export function readLedgerBefore(ledger: readonly TimedEvent[], ask: OlderAsk): { rows: TimedEvent[]; before: number | string | null } | null {
    const at = ledger.findIndex((r) => r.id === ask.before);
    if (at < 0) return null;
    let last = ledger[at]!.id;
    const kept = new Page<TimedEvent>(ask, (count, near) => ({ id: `${near?.id ?? last}~before`, event: { kind: 'earlier', count, turns: 0 }, at: null }));
    const page = (before: number | string | null) => ({ rows: kept.close(before !== null), before });
    for (let i = at - 1; i >= 0; i -= 1) {
        const row = ledger[i]!;
        // A row of the log. Any other id is a row of a run, whose position its host does not keep.
        const position = positionIn(row.id);
        if (position !== null) return page(position + 1);
        // The ledger's own first row says it was cut, with no recorded row after it: the log, from its end.
        if (i === 0 && row.event.kind === 'earlier') return page(Number.MAX_SAFE_INTEGER);
        const taken = shownInChat(row.event) ? kept.add(row) : 'more';
        if (taken === 'no-room') return page(last);
        last = row.id;
        if (!shownInChat(row.event)) kept.skip(row.event.kind === 'notice' && row.event.level === 'debug');
        if (taken === 'full') return page(last);
    }
    return page(null);
}
