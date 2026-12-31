import { reconnectDelay } from '../core/mobile.js';

/**
 * A HOST THAT WENT AWAY IS DIALLED AGAIN BY ITSELF (Tynn #651; the owner, 2026-11-12: "updating host machines need to
 * reconnect after they upgrade"). A Tynn workstation's window said the drop with Retry and stayed there: a host that
 * upgraded, quit or restarted needed a click on every client. The window keeps the connection's intent instead.
 *
 * - `dropped()`: the link was up and went away. The hold is `restarting` ("aion is restarting, reconnecting…"); the host
 *   is dialled with backoff (`reconnectDelay`: 0.5 s doubling to 15 s), and a dial that connects lifts the hold. Gone past
 *   `giveUpAfterMs` (~5 min), the hold lifts with no connection: the window shows that last dial's failure, with Retry.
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
 * - A connection lost before its dial has said that it connected (Tynn #1736) is told by the same calls while a hold is up. The dial
 *   then counts as one that failed: the backoff and the five minutes go on. A way in taken back that early is the no it would be later.
 * - `retryNow()`: the person pressed Retry. One dial now, the backoff started over; its outcome decides as above.
 *
 * `dial` says how a dial went: `connected`, `skew` (an older host), `failed`, or `over` (Tynn #1320: Tynn says the way in is
 * gone, a share link cancelled or expired; the hold lifts at once and the window shows that, with Retry). One run at a time; `stop()` ends it.
 */
export type HostHold = 'restarting' | 'changed' | 'ended' | 'skew' | null;
/** `unanswered`: Tynn did not answer, which says nothing about the host. */
export type DialOutcome = 'connected' | 'skew' | 'failed' | 'unanswered' | 'over';

export interface HostReconnect {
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
    let since: number | null = 0;
    /** When the last connection got by asking again came up. */
    let regainedAt = Number.NEGATIVE_INFINITY;
    // Each run has its own number: a dial that settles after a stop, a Retry or a new run decides nothing.
    let run = 0;
    let cancel: () => void = () => {};
    let stopped = false;
    /** What ended the connection of the dial under way, before that dial has said that it connected. */
    let lost: 'restarting' | 'ended' | null = null;

    const setHold = (next: HostHold): void => { hold = next; input.onHold(next); };
    const end = (): void => { run += 1; cancel(); cancel = () => {}; };

    /** The host is dialled again from here on, for that reason. */
    const begin = (why: 'restarting' | 'ended'): void => {
        end();
        attempt = 0;
        silentAttempt = 0;
        since = why === 'ended' ? null : input.now();
        setHold(why);
        later(run, delay(attempt));
    };

    const settle = (mine: number, told: DialOutcome): void => {
        if (stopped || mine !== run) return;
        let outcome = told;
        if (outcome === 'connected' && hold === 'changed') regainedAt = input.now();
        if (outcome === 'connected' && lost !== null) {
            if (hold !== 'restarting' && hold !== 'ended') { begin(lost); return; }
            if (hold !== lost) setHold(lost);
            outcome = 'failed';
        }
        if (outcome === 'connected' || outcome === 'over') { end(); setHold(null); return; }
        if (outcome === 'skew') {
            if (hold !== 'skew') { setHold('skew'); skewAttempt = 0; } else skewAttempt += 1;
            later(mine, skewWait(skewAttempt));
            return;
        }
        if (hold === 'ended' && outcome === 'unanswered') {
            later(mine, silentDelay(silentAttempt++));
            // Tynn's silence is not the host's: its five minutes count from when Tynn answers.
            attempt = 0;
            since = null;
            return;
        }
        if (hold === 'restarting' || hold === 'ended') {
            since ??= input.now();
            if (input.now() - since >= giveUpAfter) { end(); setHold(null); input.onGiveUp?.(); return; }
            attempt += 1;
            later(mine, delay(attempt));
            return;
        }
        // Still too old, or not answering mid-update: dialled again, the update sentence kept.
        if (hold === 'skew') { skewAttempt += 1; later(mine, skewWait(skewAttempt)); return; }
        // A Retry that failed, or the one question after the access changed: said with Retry.
        end();
        if (hold !== null) setHold(null);
    };
    const dialNow = (mine: number): void => {
        lost = null;
        void input.dial().then((o) => o, () => 'failed' as const).then((o) => settle(mine, o));
    };
    const later = (mine: number, ms: number): void => {
        cancel = input.schedule(ms, () => { if (!stopped && mine === run) dialNow(mine); });
    };

    return {
        dropped: () => {
            if (stopped) return;
            if (hold !== null) { lost = 'restarting'; return; }
            begin('restarting');
        },
        ended: () => {
            if (stopped) return;
            if (hold !== null) { lost = 'ended'; return; }
            begin('ended');
        },
        skewed: () => {
            if (stopped || hold === 'skew') return;
            end();
            setHold('skew');
            skewAttempt = 0;
            later(run, skewWait(skewAttempt));
        },
        accessChanged: () => {
            if (stopped) return;
            end();
            if (hold === 'changed' || input.now() - regainedAt < ACCESS_SETTLES_MS) { if (hold !== null) setHold(null); return; }
            setHold('changed');
            dialNow(run);
        },
        retryNow: () => {
            if (stopped) return;
            end();
            if (hold !== null) setHold(null);
            dialNow(run);
        },
        cancel: () => { end(); if (hold !== null) setHold(null); },
        stop: () => { stopped = true; end(); },
    };
}
