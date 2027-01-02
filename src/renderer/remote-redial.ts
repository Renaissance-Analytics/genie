import { HOLDS_MS, HOST_GIVE_UP_MS } from './host-reconnect.js';

/**
 * A WINDOW WHOSE LINK TO A HOST DROPPED DIALS AGAIN (beta.61 blocker, step five; Azure pair gp-11110200, checks 6 and 7).
 * The remote host is genie-host's now: when the Host's genie-host restarts, every link drops, and a client's window that
 * never dialled by itself stayed disconnected, with no badge and not driving. `dropped()` dials the same host again after
 * `delay(attempt)`, and again after each failed dial, until one connects or `stop()`. A dial that connects ends the run;
 * the next drop starts a new one. One run at a time.
 *
 * `up()` (Tynn #1736): there is a connection, whoever made it, such as the person with a PIN: the run is over. It is good only once it has
 * held for `HOLDS_MS` (host-reconnect.ts): one lost before that goes on with the waiting time and the five minutes of the tries before it.
 * `cancel()`: the person disconnected: the run is over, and a later drop starts a new one.
 *
 * `onLift` (Tynn #1763): the window says that it is reconnecting until then, and shows no form. Once in a run: when a dial
 * connects, when one says that only the person can help (`needs-person`: a PIN is asked for), or after `giveUpAfterMs`
 * without the host. Dialling goes on in the last two, so a host that comes back late is found all the same.
 */
export function redialer(input: { dial: () => Promise<boolean | 'needs-person'>; schedule: (ms: number, fn: () => void) => () => void; delay: (attempt: number) => number; now?: () => number; giveUpAfterMs?: number; onLift?: () => void }): { up(): void; dropped(): void; cancel(): void; stop(): void } {
    let running = false, stopped = false, attempt = 0, since: number | null = null, upAt = Number.NEGATIVE_INFINITY, held = false;
    // Each run has its own number: a dial of one that is over decides nothing.
    let run = 0;
    const now = input.now ?? Date.now;
    const late = (): boolean => since !== null && now() - since >= (input.giveUpAfterMs ?? HOST_GIVE_UP_MS);
    const lift = (): void => { if (held) { held = false; input.onLift?.(); } };
    let unschedule: () => void = () => {};
    const end = (): void => { run += 1; running = false; unschedule(); unschedule = () => {}; lift(); };
    const fresh = (): void => { attempt = 0; since = null; };
    /** A connection is gone, or another takes its place: only one that had held starts the tries over. */
    const gone = (): void => { if (now() - upAt >= HOLDS_MS) fresh(); };
    const up = (): void => { if (!running) gone(); upAt = now(); end(); };
    const next = (mine: number): void => {
        unschedule = input.schedule(input.delay(attempt++), () => {
            if (mine !== run) return;
            void input.dial().then((ok) => ok, () => false).then((ok) => {
                if (mine !== run) return;
                if (ok === true) { up(); return; }
                if (ok === 'needs-person' || late()) lift();
                next(mine);
            });
        });
    };
    return {
        up,
        dropped: () => {
            if (running || stopped) return;
            gone();
            since ??= now();
            running = true;
            held = true;
            if (late()) lift();
            next(run);
        },
        cancel: () => { fresh(); end(); },
        stop: () => { stopped = true; held = false; end(); },
    };
}
