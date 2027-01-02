import { reconnectDelay } from '../core/mobile.js';

/**
 * A HOST THAT WENT AWAY IS DIALLED AGAIN BY ITSELF (Tynn #651; the owner, 2026-11-12: "updating host machines need to
 * reconnect after they upgrade"). A Tynn workstation's window said the drop with Retry and stayed there: a host that
 * upgraded, quit or restarted needed a click on every client. The window keeps the connection's intent instead.
 *
 * - `dropped()`: the link was up and went away. The hold is `lost` ("The connection to aion was lost. Connecting again…"); the host
 *   is dialled with backoff (`reconnectDelay`: 0.5 s doubling to 15 s), and a dial that connects lifts the hold. Gone past
 *   `giveUpAfterMs` (5 min; a try planned before they are over is still made, at most 15 s later), the hold lifts with no connection: the window shows that last dial's failure, with Retry.
 * - `skewed()`: the host answered on a Genie older than this client needs. The hold is `skew` (the update sentence), and
 *   the host is dialled again until it answers on a new enough build: updating it restarts it, and nothing tells this
 *   window when that is done. Never given up on while the window is open, and backed off (`skewDelay`: 20 s, 40 s, 80 s…
 *   capped at 5 min) because each dial asks Tynn for a way in: every 20 s, a window left open was ~4,300 Tynn calls a day.
 * - `accessChanged()`: Tynn took the access back, which a changed role does too (Tynn #1587). The hold is `changed`, and the host
 *   is dialled once, a new way in asked of Tynn as ever. Whatever comes of it, no dial follows by itself; and the connection it
 *   gave being taken back within a minute is not asked about again, so nothing goes round in a circle.
 * - `ended()`: the connection ended for a reason that is no restart, such as Tynn having been silent (Tynn #1587). The hold is
 *   `ended`, the window says that reason, and the host is dialled again: for as long as Tynn does not answer (`silentDelay`: 5 s
 *   doubling to a minute), and once it does, for `giveUpAfterMs` as after a drop.
 * - `up()`: there is a connection, whoever made it (Tynn #1736): the run is over. It is good only once it has held for `HOLDS_MS`: one lost
 *   before that goes on where the tries stood, with the same waiting time and the same five minutes.
 * - `retryNow()`: the person pressed Retry. One dial now, the backoff started over; its outcome decides as above.
 *
 * `dial` says how a dial went: `connected`, `skew` (an older host), `failed`, or `over` (Tynn #1320: Tynn says the way in is
 * gone, a share link cancelled or expired; the hold lifts at once and the window shows that, with Retry). One run at a time; `stop()` ends it.
 */
export type HostHold = 'lost' | 'changed' | 'ended' | 'skew' | null;
/** `unanswered`: Tynn did not answer, which says nothing about the host. */
export type DialOutcome = 'connected' | 'skew' | 'failed' | 'unanswered' | 'over';

export interface HostReconnect {
    up(): void;
    dropped(): void;
    skewed(): void;
    accessChanged(): void;
    ended(): void;
    retryNow(): void;
    /** The person disconnected: the run ends and the hold lifts; a later drop starts a new one. */
    cancel(): void;
    stop(): void;
}

export const HOST_GIVE_UP_MS = 5 * 60_000;
export const HOST_SKEW_FIRST_MS = 20_000;
export const HOST_SKEW_MAX_MS = 5 * 60_000;
/**
 * How long a connection has to hold before it counts as good. A machine that lets a window in and then drops it does so within a few
 * seconds: at once, or as its Genie goes down. Ten seconds is longer than that and shorter than the longest wait between two tries (15 s),
 * and a person whose connection held for longer is right to expect the next try at once.
 */
export const HOLDS_MS = 10_000;
/** A connection got by asking again that is taken back within this is not asked about a second time. */
export const ACCESS_SETTLES_MS = 60_000;

/** How long before older-host dial `attempt` (0-based): 20 s doubling, capped at 5 min. */
export function skewDelay(attempt: number): number {
    return Math.min(HOST_SKEW_MAX_MS, HOST_SKEW_FIRST_MS * 2 ** Math.max(0, Math.min(attempt, 10)));
}

/** How long before the next dial after `attempt` + 1 that Tynn did not answer: 5 s doubling, capped at a minute. */
export function silentDelay(attempt: number): number {
    return Math.min(60_000, 5_000 * 2 ** Math.max(0, Math.min(attempt, 10)));
}

export function hostReconnect(input: {
    dial: () => Promise<DialOutcome>;
    schedule: (ms: number, fn: () => void) => () => void;
    now: () => number;
    onHold: (hold: HostHold) => void;
    onGiveUp?: () => void;
    delay?: (attempt: number) => number;
    giveUpAfterMs?: number;
    skewDelay?: (attempt: number) => number;
}): HostReconnect {
    const delay = input.delay ?? reconnectDelay;
    const giveUpAfter = input.giveUpAfterMs ?? HOST_GIVE_UP_MS;
    const skewWait = input.skewDelay ?? skewDelay;
    let hold: HostHold = null;
    let attempt = 0;
    let skewAttempt = 0;
    let silentAttempt = 0;
    /** Since when the host does not come back; `null`: not found out yet. */
    let since: number | null = null;
    /** When the last connection came. */
    let upAt = Number.NEGATIVE_INFINITY;
    /** When the last connection got by asking again came up. */
    let regainedAt = Number.NEGATIVE_INFINITY;
    // Each run has its own number: a dial that settles after a stop, a Retry or a new run decides nothing.
    let run = 0;
    let cancel: () => void = () => {};
    let stopped = false;

    const setHold = (next: HostHold): void => { hold = next; input.onHold(next); };
    const end = (): void => { run += 1; cancel(); cancel = () => {}; };

    /** The tries start over. */
    const fresh = (): void => { attempt = 0; silentAttempt = 0; skewAttempt = 0; since = null; };
    const held = (): boolean => input.now() - upAt >= HOLDS_MS;
    /** A connection is gone, or another takes its place: only one that had held starts the tries over. */
    const gone = (): void => { if (held()) fresh(); };
    const up = (): void => {
        if (stopped) return;
        if (hold === null) gone();
        if (hold === 'changed') regainedAt = input.now();
        upAt = input.now();
        end();
        if (hold !== null) setHold(null);
    };
    const tooLong = (): boolean => since !== null && input.now() - since >= giveUpAfter;
    const giveUp = (): void => { end(); if (hold !== null) setHold(null); input.onGiveUp?.(); };

    /** The host is dialled again from here on, for that reason. A run that is on goes on. */
    const begin = (why: 'lost' | 'ended'): void => {
        if (stopped || hold !== null) return;
        // One that did not hold was let in, so Tynn did answer, whatever ended it.
        const answered = why === 'lost' || !held();
        gone();
        if (answered) since ??= input.now();
        if (tooLong()) { giveUp(); return; }
        end();
        setHold(why);
        later(run, delay(attempt++));
    };

    const settle = (mine: number, outcome: DialOutcome): void => {
        if (stopped || mine !== run) return;
        if (outcome === 'connected') { up(); return; }
        if (outcome === 'over') { end(); setHold(null); return; }
        if (outcome === 'skew') {
            // Found, and too old: whatever comes after its update has five minutes of its own.
            attempt = 0;
            since = null;
            if (hold !== 'skew') setHold('skew');
            later(mine, skewWait(skewAttempt++));
            return;
        }
        if (hold === 'ended' && outcome === 'unanswered') {
            later(mine, silentDelay(silentAttempt++));
            // Tynn's silence is not the host's: its five minutes count from when Tynn answers.
            attempt = 1;
            since = null;
            return;
        }
        if (hold === 'lost' || hold === 'ended') {
            since ??= input.now();
            if (tooLong()) { giveUp(); return; }
            later(mine, delay(attempt++));
            return;
        }
        // Still too old, or not answering mid-update: dialled again, the update sentence kept.
        if (hold === 'skew') { later(mine, skewWait(skewAttempt++)); return; }
        // A Retry that failed, or the one question after the access changed: said with Retry.
        end();
        if (hold !== null) setHold(null);
    };
    const dialNow = (mine: number): void => { void input.dial().then((o) => o, () => 'failed' as const).then((o) => settle(mine, o)); };
    const later = (mine: number, ms: number): void => {
        cancel = input.schedule(ms, () => { if (!stopped && mine === run) dialNow(mine); });
    };

    return {
        up,
        dropped: () => begin('lost'),
        ended: () => begin('ended'),
        skewed: () => {
            if (stopped || hold === 'skew') return;
            gone();
            attempt = 0;
            since = null;
            end();
            setHold('skew');
            later(run, skewWait(skewAttempt++));
        },
        accessChanged: () => {
            if (stopped) return;
            gone();
            end();
            if (hold === 'changed' || input.now() - regainedAt < ACCESS_SETTLES_MS) { if (hold !== null) setHold(null); return; }
            setHold('changed');
            dialNow(run);
        },
        retryNow: () => {
            if (stopped) return;
            fresh();
            end();
            if (hold !== null) setHold(null);
            dialNow(run);
        },
        cancel: () => { fresh(); end(); if (hold !== null) setHold(null); },
        stop: () => { stopped = true; end(); },
    };
}
