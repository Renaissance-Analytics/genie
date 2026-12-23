import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ChatDetail } from '../core/chat-view.js';
import { CHAT_LIVE_LINES } from '../core/chat-window.js';
import { CHAT_FILL_LINES, holdsLines, ledgerCut, NO_OLDER, type OlderAsk, type OlderPages, type OlderReply } from '../core/older-chat.js';
import type { TimedEvent } from '../core/stream-view.js';
import type { GenieBridge } from './bridge.js';

export type AskOlder = (agentId: string, ask: OlderAsk) => Promise<OlderReply>;

/**
 * THE PAGES OF ONE CHAT BEFORE ITS LEDGER (Tynn #1252): what `chatThreadFrom` puts in front of the rows the host pushes. One
 * page is asked for at a time; an answer for a chat no longer open, or for pages since dropped, is thrown away.
 *
 * THE LEDGER MOVES ON when its agent starts again: it is then the newest rows of a longer log. The rows between where it
 * began and where it begins now are read at once (`#gap`), so the pages already read stay and nothing is missing.
 */
export class OlderChat {
    readonly #ask: AskOlder;
    readonly #listeners = new Set<() => void>();
    #pages: OlderPages = NO_OLDER;
    /** Where the ledger begins: the pages end here. `null` = it holds no recorded row. */
    #boundary: number | null = null;
    /** How many rows the ledger says are before it. More of them before the same row: some were put back (Tynn #1251). */
    #earlier = 0;
    /** Where the next page ends. */
    #next: number | null = null;
    /** Counts the times the pages were dropped or moved: an answer to an ask from before is not used. */
    #turn = 0;

    constructor(ask: AskOlder) { this.#ask = ask; }

    get pages(): OlderPages { return this.#pages; }
    readonly now = (): OlderPages => this.#pages;
    readonly subscribe = (listener: () => void): (() => void) => {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    };

    #set(pages: Partial<OlderPages>): void {
        this.#pages = { ...this.#pages, ...pages };
        for (const l of [...this.#listeners]) l();
    }

    /** The chat on screen, and its ledger as it is now. */
    sync(agentId: string, ledger: readonly TimedEvent[]): void {
        const cut = ledgerCut(ledger);
        const same = this.#pages.agentId === agentId;
        if (cut === null) {
            if (!same || this.#pages.more || this.#pages.paged) this.#start(agentId, null, false);
            return;
        }
        const first = ledger[0]!.event, earlier = first.kind === 'earlier' ? first.count : 0, asBefore = earlier === this.#earlier;
        this.#earlier = earlier;
        if (same && (this.#pages.more || this.#pages.paged) && cut.before === this.#boundary && asBefore) return;
        const was = this.#boundary;
        if (same && this.#pages.rows.length > 0 && was !== null && cut.before !== null && cut.before > was) void this.#gap(was, cut.before);
        else this.#start(agentId, cut.before, true);
    }

    #start(agentId: string, boundary: number | null, more: boolean): void {
        this.#turn += 1;
        this.#boundary = boundary;
        this.#next = boundary;
        this.#set({ ...NO_OLDER, agentId, more });
    }

    async #gap(from: number, to: number): Promise<void> {
        const turn = ++this.#turn;
        const agentId = this.#pages.agentId!;
        this.#boundary = to;
        this.#set({ loading: true, problem: null });
        let rows: readonly TimedEvent[] = [];
        for (let before = to; before > from;) {
            const reply = await this.#read(agentId, { before, from });
            if (turn !== this.#turn) return;
            // Not read, or not getting anywhere: the pages start again from where the ledger begins now.
            if (!reply.ok || (reply.before !== null && reply.before >= before)) { this.#start(agentId, to, true); return; }
            rows = [...reply.rows, ...rows];
            before = reply.before ?? from;
        }
        this.#set({ rows: [...this.#pages.rows, ...rows], loading: false });
    }

    /** The next page, when there is one and none is on its way. After a failure only `retry` asks again. */
    load(): void {
        const { agentId, more, loading, problem } = this.#pages;
        if (agentId === null || !more || loading || problem !== null) return;
        void this.#page(agentId);
    }

    retry(): void {
        if (this.#pages.problem === null) return;
        this.#set({ problem: null });
        this.load();
    }

    async #page(agentId: string): Promise<void> {
        const turn = this.#turn;
        const before = this.#next;
        this.#set({ loading: true });
        const reply = await this.#read(agentId, { before });
        if (turn !== this.#turn) return;
        if (!reply.ok) { this.#set({ loading: false, problem: reply.reason }); return; }
        // Every page ends before the one asked from; an answer that does not would be asked for without end.
        if (reply.before !== null && before !== null && reply.before >= before) { this.#set({ loading: false, problem: 'the history did not go further back' }); return; }
        this.#next = reply.before;
        this.#set({ rows: reply.rows.length > 0 ? [...reply.rows, ...this.#pages.rows] : this.#pages.rows, more: reply.before !== null, loading: false, paged: true });
    }

    async #read(agentId: string, ask: OlderAsk): Promise<OlderReply> {
        try { return await this.#ask(agentId, ask); }
        catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
    }
}

/** Whether the chat needs another page: it holds less than a few screenfuls, or than the person has paged back to. */
export function needsOlder(pages: OlderPages, ledger: readonly TimedEvent[], lines: number): boolean {
    if (!pages.more || pages.loading || pages.problem !== null) return false;
    const wanted = lines > CHAT_LIVE_LINES ? lines : CHAT_FILL_LINES;
    return !holdsLines(ledger, wanted) && !holdsLines([...pages.rows, ...ledger], wanted);
}

const NEVER = (): (() => void) => () => {};
const NONE = (): undefined => undefined;

/**
 * The pages for the chat on screen, asked for as they are needed; `retry` after one failed. `pages` is absent when this
 * window cannot ask: the chat is then its ledger, as before.
 */
export function useOlderChat(bridge: GenieBridge | null, detail: ChatDetail | null, lines: number): { pages: OlderPages | undefined; retry: () => void } {
    const store = useMemo(() => (bridge?.agents?.olderMessages ? new OlderChat((id, ask) => bridge.agents.olderMessages!(id, ask)) : null), [bridge]);
    const pages = useSyncExternalStore<OlderPages | undefined>(store?.subscribe ?? NEVER, store?.now ?? NONE, store?.now ?? NONE);
    useEffect(() => {
        if (store === null || detail === null || detail.rowsPending === true) return;
        store.sync(detail.agent.id, detail.rows);
        if (needsOlder(store.pages, detail.rows, lines)) store.load();
    }, [store, detail, lines, pages]);
    const retry = useMemo(() => () => store?.retry(), [store]);
    return { pages, retry };
}
