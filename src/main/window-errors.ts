import { Coalescer, realSchedule } from '../core/coalesce.js';
import type { MainErrorBook } from '../core/main-errors.js';

/** How often at most the window's own errors are said to genie-host: one can come a thousand times a second. */
export const ERRORS_SAID_EVERY_MS = 250;

/**
 * WHAT THIS WINDOW'S PROCESS RECORDED IS SAID TO GENIE-HOST (Tynn #1361), which gives it back in this window's Deck: at once,
 * then at most every ERRORS_SAID_EVERY_MS, and the last state always. `say` reads the book as it is then. It may not throw out
 * of here: that would be an error recorded, said, and thrown again.
 */
export function sayErrors(book: MainErrorBook, say: () => void, clock: { readonly now: () => number; readonly schedule: (ms: number, fn: () => void) => () => void } = { now: Date.now, schedule: realSchedule }): () => void {
    const said = new Coalescer<'errors'>({ intervalMs: ERRORS_SAID_EVERY_MS, now: clock.now, schedule: clock.schedule, flush: () => {
        try { say(); } catch (error) { console.error(`[genie] what this window recorded could not be said to genie-host: ${error instanceof Error ? error.message : String(error)}`); }
    } });
    const off = book.onChange(() => { said.request('errors'); });
    return () => { off(); said.stop(); };
}
