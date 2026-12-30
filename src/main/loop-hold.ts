/**
 * WHETHER THE LOOP IS STILL AT WHAT CAME IN DURING A LONG HOLD (Tynn #1629). While something computes, calls wait unread and their callers
 * may give up; once it goes on, it reads them one after the other. Only of those can it be said that they waited through it.
 *
 * It has caught up as soon as it WAITS for something to do: Node counts that time (`eventLoopUtilization().idle`), so no number of turns or
 * of calls has to be guessed.
 */

import { performance } from 'node:perf_hooks';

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
    #last = 0;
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
        const now = this.#now(), gap = now - this.#last - BEAT_MS;
        this.#last = now;
        if (gap >= this.#longMs) this.#heldAt = this.#idle();
    }

    /** Whether what is read now waited through a long hold. */
    catchingUp(): boolean {
        if (this.#timer === null) return false;
        // What is read first may be read before the timer has its turn.
        if (this.#now() - this.#last - BEAT_MS >= this.#longMs) this.beat();
        if (this.#heldAt !== null && this.#idle() - this.#heldAt >= WAITED_MS) this.#heldAt = null;
        return this.#heldAt !== null;
    }
}
