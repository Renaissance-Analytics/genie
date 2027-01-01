/**
 * WHETHER THE LOOP IS STILL AT WHAT CAME IN DURING A LONG HOLD (Tynn #1629). While something computes, calls wait unread and their callers
 * may give up; once it goes on, it reads them one after the other. Only of those can it be said that they waited through it.
 *
 * A hold is counted from the last time the loop WAITED for something to do (Node counts that time: `eventLoopUtilization().idle`), so several
 * right after each other are one: a call can lie unread through more than one of them. It has caught up as soon as it waits again.
 *
 * A LOOP THAT IS BUSY AND GOES ROUND IS NOT HELD. It may have no moment with nothing to do for minutes, and still reads each call at once.
 * A call is read within a few rounds ({@link ROUNDS}); after as many in a row of which none took its share of a long hold, whatever lay
 * there has been read, and has not waited that long.
 */

import { performance } from 'node:perf_hooks';

/**
 * A caller has gone because its own patience ended, so this is the shortest patience of the clients Genie knows, each measured with its
 * own defaults on Linux and Windows against a server that never answers (2026-12-30):
 *
 *   Claude Code 2.1.358    starting 25 s, a tool call 60 s, a curl it runs in a command 12 min
 *   Codex (client 0.180.0) starting 30 s, a tool call 300 s
 *   curl, and PowerShell's Invoke-RestMethod, as Genie's own hooks use them: still waiting after 13 min
 *
 * None of them ended only its own side of the connection while a tool call waited; Codex does so for the DELETE it closes its session with
 * as it ends, which is no tool call. A person who stops a turn, or a program that ends, can go sooner: that call still runs after a
 * shorter hold.
 */
export const LONG_HOLD_MS = 25_000;
/** How often the loop shows that it goes on. */
const BEAT_MS = 200;
/** From the connection that is taken up to the call that begins: two or three rounds, and some to spare. */
const ROUNDS = 5;
/** Asking what is there takes a few microseconds each time, and counts as waiting too. */
const WAITED_MS = 1;

export interface LoopHoldOptions {
    readonly longMs?: number | undefined;
    readonly now?: () => number;
    /** How long the loop has had nothing to do since it began, in ms. */
    readonly idle?: () => number;
}

export class LoopHold {
    readonly #longMs: number;
    readonly #now: () => number;
    readonly #idle: () => number;
    /** When it last showed that it goes on, and its idle time then. */
    #last = 0;
    #idleThen = 0;
    /** How long it has been busy since it last waited for something to do. */
    #busy = 0;
    /** How many rounds in a row were short. */
    #short = 0;
    /** The idle time at the end of the last long hold; `null` = it has caught up. */
    #heldAt: number | null = null;
    #timer: ReturnType<typeof setInterval> | null = null;

    constructor({ longMs = LONG_HOLD_MS, now = () => performance.now(), idle = () => performance.eventLoopUtilization().idle }: LoopHoldOptions = {}) {
        this.#longMs = longMs;
        this.#now = now;
        this.#idle = idle;
    }

    start(): void {
        if (this.#timer !== null) return;
        this.#last = this.#now();
        this.#idleThen = this.#idle();
        this.#busy = this.#short = 0;
        this.#timer = setInterval(() => this.beat(), BEAT_MS);
        this.#timer.unref();
    }

    stop(): void {
        if (this.#timer !== null) clearInterval(this.#timer);
        this.#timer = null;
        this.#heldAt = null;
    }

    /** The loop goes on. */
    beat(): void {
        const now = this.#now(), idle = this.#idle(), gap = now - this.#last, waited = idle - this.#idleThen;
        this.#last = now;
        this.#idleThen = idle;
        // It waits only until the timer is due, so what kept the timer came after that.
        this.#busy = waited >= WAITED_MS ? gap - waited : this.#busy + gap;
        this.#short = gap - BEAT_MS >= this.#longMs / ROUNDS ? 0 : this.#short + 1;
        if (this.#short >= ROUNDS) { this.#busy = this.#short = 0; this.#heldAt = null; }
        if (this.#busy >= this.#longMs) this.#heldAt = idle;
    }

    /** Whether what is read now waited through a long hold. */
    catchingUp(): boolean {
        if (this.#timer === null) return false;
        // What is read first may be read before the timer has its turn.
        if (this.#now() - this.#last - BEAT_MS >= this.#longMs / ROUNDS) this.beat();
        if (this.#heldAt !== null && this.#idle() - this.#heldAt >= WAITED_MS) this.#heldAt = null;
        return this.#heldAt !== null;
    }
}
