import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ChatDetail } from '../core/chat-view.js';
import { CHAT_LIVE_LINES } from '../core/chat-window.js';
import { MOBILE_TAIL } from '../core/mobile-wire.js';
import { CHAT_FILL_LINES, holdsLines, ledgerCut, linesHeld, NO_OLDER, PHONE_FILL_LINES, PHONE_PAGE, type OlderAsk, type OlderPages, type OlderReply } from '../core/older-chat.js';
import type { TimedEvent } from '../core/stream-view.js';
import type { GenieBridge } from './bridge.js';

export type AskOlder = (agentId: string, ask: OlderAsk) => Promise<OlderReply>;
/** `tail`: the window this surface has on the ledger; `page`: the bounds of each page it asks for. Absent = a desktop's. */
export interface OlderKind {
    readonly tail?: number;
    readonly page?: { readonly lines: number; readonly bytes: number };
}
/** The phone's (Tynn #1254): the ledger's newest rows, and pages small enough for a slow mobile link. */
export const PHONE_OLDER: OlderKind = { tail: MOBILE_TAIL, page: PHONE_PAGE };

/**
 * THE PAGES OF ONE CHAT BEFORE ITS LEDGER (Tynn #1252): what `chatThreadFrom` puts in front of the rows the host pushes. One
 * page is asked for at a time; an answer for a chat no longer open, or for pages since dropped, is thrown away.
 *
 * THE LEDGER MOVES ON when its agent starts again: it is then the newest rows of a longer log. The rows between where it
 * began and where it begins now are read at once (`#gap`), so the pages already read stay and nothing is missing.
 */
export class OlderChat {
    #ask: AskOlder;
    readonly #kind: OlderKind;
    readonly #listeners = new Set<() => void>();
    #pages: OlderPages;
    /** Where the ledger begins: the pages end here. `null` = it holds no recorded row. */
    #boundary: number | string | null = null;
    /** How many rows the ledger says are before it. More of them before the same row: some were put back (Tynn #1251). */
    #earlier = 0;
    /** Where the next page ends. */
    #next: number | string | null = null;
    /** Counts the times the pages were dropped or moved: an answer to an ask from before is not used. */
    #turn = 0;

    constructor(ask: AskOlder, kind: OlderKind = {}) {
        this.#ask = ask;
        this.#kind = kind;
        this.#pages = this.#none();
    }

    #none(): OlderPages { return { ...NO_OLDER, ...(this.#kind.tail !== undefined ? { tail: this.#kind.tail } : {}) }; }

    /**
     * ASKED THROUGH ANOTHER CONNECTION FROM HERE ON: a phone that slept is back on a new one. The pages stay; what the old
     * connection could not answer, or its Genie was too old for, is asked again.
     */
    connect(ask: AskOlder): void {
        if (ask === this.#ask) return;
        this.#ask = ask;
        if (this.#pages.problem !== null) this.#set({ problem: null, tooOld: false });
    }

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
    sync(agentId: string, ledger: readonly TimedEvent[], rowsBefore?: number): void {
        const cut = ledgerCut(ledger, this.#kind.tail, rowsBefore);
        const same = this.#pages.agentId === agentId;
        if (cut === null) {
            if (!same || this.#pages.more || this.#pages.paged) this.#start(agentId, null, false);
            return;
        }
        const first = ledger[0]!.event, earlier = first.kind === 'earlier' ? first.count : 0, asBefore = earlier === this.#earlier;
        this.#earlier = earlier;
        if (same && (this.#pages.more || this.#pages.paged) && cut.before === this.#boundary && asBefore) return;
        const was = this.#boundary;
        if (same && this.#pages.rows.length > 0 && typeof was === 'number' && typeof cut.before === 'number' && cut.before > was) void this.#gap(was, cut.before);
        else this.#start(agentId, cut.before, true);
    }

    #start(agentId: string, boundary: number | string | null, more: boolean): void {
        this.#turn += 1;
        this.#boundary = boundary;
        this.#next = boundary;
        this.#set({ ...this.#none(), agentId, more, tooOld: false });
    }

    async #gap(from: number, to: number): Promise<void> {
        const turn = ++this.#turn;
        const agentId = this.#pages.agentId!;
        this.#boundary = to;
        this.#set({ loading: true, problem: null });
        let rows: readonly TimedEvent[] = [];
        for (let before = to; before > from;) {
            const reply = await this.#read(agentId, { before, from });
            const next: number | string | null = reply.ok ? reply.before : null;
            if (turn !== this.#turn) return;
            // Not read, or not getting anywhere: the pages start again from where the ledger begins now.
            if (!reply.ok || typeof next === 'string' || (next !== null && next >= before)) { this.#start(agentId, to, true); return; }
            rows = [...reply.rows, ...rows];
            before = next ?? from;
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
        this.#set({ problem: null, tooOld: false });
        this.load();
    }

    async #page(agentId: string): Promise<void> {
        const turn = this.#turn;
        const before = this.#next;
        const through = this.#ask;
        this.#set({ loading: true });
        const reply = await this.#read(agentId, { before });
        if (turn !== this.#turn) return;
        // Lost with the connection it was asked on, and there is another by now: asked again there, not said.
        if (!reply.ok && through !== this.#ask) { this.#set({ loading: false }); return; }
        if (!reply.ok) { this.#set({ loading: false, problem: reply.reason, tooOld: reply.tooOld === true }); return; }
        // Every page ends before the one asked from; an answer that does not would be asked for without end.
        if (reply.before !== null && (reply.before === before || (typeof reply.before === 'number' && typeof before === 'number' && reply.before > before))) { this.#set({ loading: false, problem: 'the history did not go further back' }); return; }
        this.#next = reply.before;
        this.#set({ rows: reply.rows.length > 0 ? [...reply.rows, ...this.#pages.rows] : this.#pages.rows, more: reply.before !== null, loading: false, paged: true });
    }

    async #read(agentId: string, ask: OlderAsk): Promise<OlderReply> {
        try { return await this.#ask(agentId, { ...ask, ...this.#kind.page }); }
        catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
    }
}

/** Whether the chat needs another page: it holds less than a few screenfuls, or than the person has paged back to. */
export function needsOlder(pages: OlderPages, ledger: readonly TimedEvent[], lines: number): boolean {
    return lacksLines(pages, ledger, lines > CHAT_LIVE_LINES ? lines : CHAT_FILL_LINES);
}

/** Whether there is a page to ask for, and the chat holds fewer lines than `wanted`. */
export function lacksLines(pages: OlderPages, ledger: readonly TimedEvent[], wanted: number): boolean {
    if (!pages.more || pages.loading || pages.problem !== null) return false;
    return !holdsLines(ledger, wanted) && !holdsLines([...pages.rows, ...ledger], wanted);
}

const NOT_ASKED: AskOlder = async () => ({ ok: false, reason: 'this Genie is not connected' });

/**
 * The pages of the chat on screen, asked for while `lacks` says the chat needs more. A phone's page comes from one
 * machine, so its pages stay through a reconnect; another bridge on a desktop can be another machine, and starts again.
 */
function usePages(bridge: GenieBridge | null, detail: ChatDetail | null, kind: OlderKind, lacks: (pages: OlderPages) => boolean): { pages: OlderPages | undefined; retry: () => void } {
    const machine = kind.tail === undefined ? bridge : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const store = useMemo(() => new OlderChat(NOT_ASKED, kind), [machine, kind]);
    const ask = useMemo<AskOlder | null>(() => (bridge?.agents?.olderMessages ? (id, a) => bridge.agents.olderMessages!(id, a) : null), [bridge]);
    const pages = useSyncExternalStore(store.subscribe, store.now, store.now);
    useEffect(() => {
        // A short copy's first row is not where its ledger begins (Tynn #1748).
        if (ask === null || detail === null || detail.rowsPending === true || detail.rowsKept === true) return;
        store.connect(ask);
        store.sync(detail.agent.id, detail.rows, detail.rowsBefore);
        if (lacks(store.pages)) store.load();
    });
    const retry = useMemo(() => () => store.retry(), [store]);
    return { pages: ask === null ? undefined : pages, retry };
}

/**
 * The pages for the chat on screen, asked for as they are needed; `retry` after one failed. `pages` is absent when this
 * window cannot ask: the chat is then its ledger, as before.
 */
export function useOlderChat(bridge: GenieBridge | null, detail: ChatDetail | null, lines: number): { pages: OlderPages | undefined; retry: () => void } {
    return usePages(bridge, detail, DESKTOP_OLDER, (pages) => needsOlder(pages, detail!.rows, lines));
}
const DESKTOP_OLDER: OlderKind = {};

/** What the phone's chat needs of it: the pages, one more of them, and another try at one that failed. */
export interface PhoneOlder {
    readonly pages: OlderPages | undefined;
    readonly showEarlier: () => void;
    readonly retry: () => void;
}

/** THE PHONE'S (Tynn #1254): a few screens by itself, then one page each time the person asks for what came before. */
export function usePhoneOlder(bridge: GenieBridge | null, detail: ChatDetail | null): PhoneOlder {
    const [want, setWant] = useState<{ agentId: string | null; lines: number }>({ agentId: null, lines: PHONE_FILL_LINES });
    const lines = detail !== null && want.agentId === detail.agent.id ? want.lines : PHONE_FILL_LINES;
    const { pages, retry } = usePages(bridge, detail, PHONE_OLDER, (p) => lacksLines(p, detail!.rows, lines));
    const showEarlier = (): void => {
        if (detail === null || pages === undefined || !pages.more || pages.loading || pages.problem !== null) return;
        // One line more than it holds: the next page that has any words is enough.
        setWant({ agentId: detail.agent.id, lines: linesHeld(pages.agentId === detail.agent.id ? [...pages.rows, ...detail.rows] : detail.rows) + 1 });
    };
    return { pages, showEarlier, retry };
}
