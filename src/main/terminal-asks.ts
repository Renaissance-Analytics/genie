import type { DeckItem } from '../core/deck.js';
import { asksAgain, halfDrawn, needsPerson, openLine, sameLine, seenTail, terminalAskItem, TERMINAL_ASK_DECK_PREFIX } from '../core/terminal-surface.js';
import type { TerminalHost } from './terminal-host.js';

/** A terminal an agent opened. */
export interface OpenedByAgent {
    readonly terminalId: string;
    readonly workspaceId: string;
    readonly agentId: string;
    readonly agentName: string;
    /** Opened for the person: it waits until it ends, or the person says that it is done. */
    readonly forPerson: boolean;
}
interface Watched extends OpenedByAgent {
    /** Since when it waits for the person; `null`: it does not. */
    since: number | null;
    /** What it asked once was answered: only a line that still stands open is an ask then. */
    answered: boolean;
    /** The line that asked and stood open when the person said Done; `null` once a line is entered. Drawn again, it is no new ask. */
    putAway: string | null;
}
type Terminals = Pick<TerminalHost, 'list' | 'onData' | 'onWrite' | 'onChange' | 'scrollback'>;

/** As much of what it printed as is kept: a whole screen, so that its beginning is known. */
const RAW_TAIL = 16_000;
/** As much of that as is read at each piece that comes, with the marks a terminal draws with. */
const READ = 4_000;

/**
 * AN AGENT'S TERMINAL THAT WAITS FOR THE PERSON (Tynn #1821): one item on the Deck, on its agent's row and in the count, kept by this host
 * until it is answered. It was one signal to one window: closed, loaded again or during Do Not Disturb, nothing showed it.
 *
 * - It WAITS when it was opened for the person, or when what it printed asks for them (a password, a code, a yes or no).
 * - It is OVER when the terminal ends, when the person puts it away, and, for what it printed, when a line is entered in it or what it
 *   prints next no longer asks. One that asks again waits again; it is one item, however often it asks.
 * - It outlives every window, and ends with this host: so does its terminal (main/pty-ledger.ts: a pty never outlives its owner).
 */
export class TerminalAsks {
    readonly #terminals: Terminals;
    readonly #now: () => number;
    readonly #here = new Map<string, Watched>();
    readonly #tails = new Map<string, string>();
    readonly #listeners = new Set<() => void>();

    constructor(terminals: Terminals, now: () => number = Date.now) {
        this.#terminals = terminals; this.#now = now;
        terminals.onData((id, data) => { this.#printed(id, data); });
        terminals.onWrite((id, data) => { this.#entered(id, data); });
        terminals.onChange(() => { this.#listed(); });
    }

    /** An agent opened it. One that has ended by now asks for nobody. */
    opened({ terminalId, workspaceId, agentId, agentName, forPerson }: OpenedByAgent): void {
        if (!this.#terminals.list().some((t) => t.id === terminalId)) return;
        this.#here.set(terminalId, { terminalId, workspaceId, agentId, agentName, forPerson, since: forPerson ? this.#now() : null, answered: false, putAway: null });
        this.#changed();
        // What it printed before it was told of.
        this.#printed(terminalId, this.#terminals.scrollback(terminalId) ?? '');
    }

    items(): DeckItem[] { return [...this.#here.values()].flatMap((w) => (w.since === null ? [] : [terminalAskItem({ ...w, since: w.since })])); }

    /** The person says that it is done. `false`: nothing of it waits. */
    done(itemId: string): boolean {
        const w = itemId.startsWith(TERMINAL_ASK_DECK_PREFIX) ? this.#here.get(itemId.slice(TERMINAL_ASK_DECK_PREFIX.length)) : undefined;
        if (!w || w.since === null) return false;
        const raw = this.#tails.get(w.terminalId) ?? '', half = halfDrawn(raw), tail = seenTail((half < 0 ? raw : raw.slice(0, half)).slice(-READ));
        // Of a screen that was drawn to its last empty line: the last line with words on it.
        const shown = half < 0 ? '' : seenTail(raw.slice(-READ)).trimEnd();
        w.putAway = asksAgain(tail) ? openLine(tail) : asksAgain(shown) ? openLine(shown) : null;
        this.#over(w);
        // Of a screen that is half drawn the rest comes yet, and is read with its beginning.
        if (half >= 0) this.#tails.set(w.terminalId, raw.slice(half));
        return true;
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    #over(w: Watched): void { w.since = null; w.answered = true; this.#tails.delete(w.terminalId); this.#changed(); }

    #printed(id: string, data: string): void {
        const w = this.#here.get(id);
        if (!w || data === '') return;
        const raw = ((this.#tails.get(id) ?? '') + data).slice(-RAW_TAIL), tail = seenTail(raw.slice(-READ));
        this.#tails.set(id, raw);
        if (w.forPerson && w.since !== null) return;
        // One that was answered waits for as long as a line stands open that asks, and by nothing it printed before that line.
        const asks = w.answered ? asksAgain(tail) && !(w.putAway !== null && sameLine(openLine(tail), w.putAway)) : needsPerson(tail);
        // A screen that is only half drawn takes no ask away, and after an answer it brings none.
        if (asks === (w.since !== null) || ((w.answered || !asks) && halfDrawn(raw) >= 0)) return;
        if (!asks) { this.#over(w); return; }
        w.since = this.#now();
        this.#changed();
    }

    /** A line entered answers what it printed. One opened for the person may ask for more: it is over when it ends. */
    #entered(id: string, data: string): void {
        const w = this.#here.get(id);
        if (!w || !/[\r\n]/.test(data)) return;
        if (w.putAway !== null) { w.putAway = null; this.#tails.delete(id); }
        if (w.since !== null && !w.forPerson) this.#over(w);
    }

    #listed(): void {
        const there = new Set(this.#terminals.list().map((t) => t.id));
        let changed = false;
        for (const id of [...this.#here.keys()]) {
            if (there.has(id)) continue;
            this.#here.delete(id); this.#tails.delete(id);
            changed = true;
        }
        if (changed) this.#changed();
    }

    #changed(): void { for (const listener of [...this.#listeners]) listener(); }
}
