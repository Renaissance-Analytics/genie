import { realSchedule } from '../core/coalesce.js';
import type { DeckItem } from '../core/deck.js';
import { HOST_ERROR_DECK_PREFIX, HOST_ERRORS_MORE_ID, hostErrorItems, sameFault } from '../core/host-errors.js';
import { installMainErrorPolicy, MAIN_ERROR_DECK_PREFIX, MAIN_ERROR_OVERFLOW_ID, MainErrorBook, type ErrorEventSource } from '../core/main-errors.js';

/** How soon after a telling the windows are told again; it doubles while errors keep coming, up to the longest. */
export const TOLD_AGAIN_MS = 250;
export const TOLD_AGAIN_MAX_MS = 10_000;
/** This long without one, and the next is told at once again. */
export const QUIET_MS = 60_000;
/** The most lines about errors the log takes in a minute: each can be a whole stack. */
export const LINES_A_MINUTE = 120;

type Clock = { readonly now: () => number; readonly schedule: (ms: number, fn: () => void) => () => void };

/**
 * WHAT GENIE-HOST SURVIVED (Tynn #1362): its own book of errors nothing caught, kept while it runs, so one raised before any
 * window opened is shown when one does.
 *
 * It can neither raise an error nor slow the host. The policy's handler catches everything. The windows are told after the
 * handler, never in it, and ever more seldom while errors keep coming: telling them builds a snapshot, and an error in that
 * very work would otherwise go round for ever. The log takes a bounded number of lines a minute.
 */
export class HostErrors {
    readonly #book: MainErrorBook;
    readonly #clock: Clock;
    readonly #who: { readonly host: string; readonly version: string };
    #tell: (() => void) | null = null;
    #wait = TOLD_AGAIN_MS / 2;
    #toldAt = -Infinity;
    #pending = false;

    constructor(who: { readonly host: string; readonly version: string }, clock: Clock = { now: Date.now, schedule: realSchedule }) {
        this.#who = who;
        this.#clock = clock;
        this.#book = new MainErrorBook({ now: clock.now, same: sameFault });
        this.#book.onChange(() => { this.#changed(); });
    }

    /** From here `target`'s uncaught errors are recorded and logged, and it keeps running. */
    install(target: ErrorEventSource, log: (line: string) => void): void {
        installMainErrorPolicy(target, this.#book, fewLines(log, this.#clock.now), 'genie-host');
    }

    /** What to do when the windows have something new to read; errors from before are told at once. */
    onChange(tell: () => void): void {
        this.#tell = tell;
        if (this.#book.list().length > 0) this.#changed();
    }

    /** As they are said to one window. Who may see them is asked by the caller (core/full-control.ts). */
    items(here: boolean): DeckItem[] {
        return hostErrorItems(this.#book, { ...this.#who, here });
    }

    /** Dismiss, for everyone. False when it is gone already. */
    dismiss(id: string): boolean {
        if (!id.startsWith(HOST_ERROR_DECK_PREFIX)) return false;
        const gone = this.#book.dismiss(id === HOST_ERRORS_MORE_ID ? MAIN_ERROR_OVERFLOW_ID : MAIN_ERROR_DECK_PREFIX + id.slice(HOST_ERROR_DECK_PREFIX.length));
        // The person waits for it: said now, however seldom errors are told just then.
        if (gone) try { this.#tell?.(); } catch { /* the next snapshot has it */ }
        return gone;
    }

    #changed(): void {
        if (this.#pending || this.#tell === null) return;
        const now = this.#clock.now();
        if (now - this.#toldAt >= QUIET_MS) this.#wait = TOLD_AGAIN_MS / 2;
        this.#pending = true;
        this.#clock.schedule(Math.max(0, this.#toldAt + this.#wait - now), () => {
            this.#pending = false;
            this.#toldAt = this.#clock.now();
            this.#wait = Math.min(this.#wait * 2, TOLD_AGAIN_MAX_MS);
            try { this.#tell?.(); } catch { /* the next snapshot has it; the error itself is recorded and logged */ }
        });
    }
}

/** `log`, for at most LINES_A_MINUTE lines a minute; the first line after that says how many were left out. */
function fewLines(log: (line: string) => void, now: () => number): (line: string) => void {
    let since = -Infinity, written = 0, left = 0;
    return (line) => {
        const at = now();
        if (at - since >= 60_000) { since = at; written = 0; }
        if (written >= LINES_A_MINUTE) { left++; return; }
        written++;
        const missed = left;
        left = 0;
        log(missed > 0 ? `${line}\n(${missed} more errors were not written here)` : line);
    };
}
