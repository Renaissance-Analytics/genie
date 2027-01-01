import { HOST_GIVE_UP_MS } from './host-reconnect.js';

/**
 * A WINDOW WHOSE LINK TO A HOST DROPPED DIALS AGAIN (beta.61 blocker, step five; Azure pair gp-11110200, checks 6 and 7).
 * The remote host is genie-host's now: when the Host's genie-host restarts, every link drops, and a client's window that
 * never dialled by itself stayed disconnected, with no badge and not driving. `dropped()` dials the same host again after
 * `delay(attempt)`, and again after each failed dial, until one connects or `stop()`. A dial that connects ends the run;
 * the next drop starts a new one. One run at a time. A connection lost before its dial has said that it connected (Tynn #1736) counts as
 * a dial that failed.
 *
 * `onLift` (Tynn #1763): the window says that it is reconnecting until then, and shows no form. Once in a run: when a dial
 * connects, when one says that only the person can help (`needs-person`: a PIN is asked for), or after `giveUpAfterMs`
 * without the host. Dialling goes on in the last two, so a host that comes back late is found all the same.
 */
export function redialer(input: { dial: () => Promise<boolean | 'needs-person'>; schedule: (ms: number, fn: () => void) => () => void; delay: (attempt: number) => number; now?: () => number; giveUpAfterMs?: number; onLift?: () => void }): { dropped(): void; stop(): void } {
    let running = false, stopped = false, lost = false, attempt = 0, since = 0, held = false;
    const now = input.now ?? Date.now;
    const lift = (): void => { if (held) { held = false; input.onLift?.(); } };
    let cancel: () => void = () => {};
    const next = (): void => {
        if (stopped) return;
        cancel = input.schedule(input.delay(attempt), () => {
            if (stopped) return;
            lost = false;
            void input.dial().then((ok) => ok, () => false).then((ok) => {
                if (stopped) return;
                if (ok === true && !lost) { running = false; attempt = 0; lift(); return; }
                if (ok === 'needs-person' || now() - since >= (input.giveUpAfterMs ?? HOST_GIVE_UP_MS)) lift();
                attempt += 1;
                next();
            });
        });
    };
    return {
        dropped: () => { if (running || stopped) { lost = true; return; } running = true; held = true; since = now(); attempt = 0; next(); },
        stop: () => { stopped = true; running = false; cancel(); },
    };
}
