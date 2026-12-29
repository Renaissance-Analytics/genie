/**
 * HOW LONG SESSIONS' STARTS WAIT FOR TYNN (Tynn #1277), and then go on with what this computer has: its settings and its key.
 * ALL OF THEM TOGETHER in one minute, whatever they ask: many agents started one after another, or one that asks two things, do not
 * each wait for a Tynn that is slow.
 */
export const START_WAIT_MS = 4_000;
const START_WAIT_EVERY_MS = 60_000;

export interface StartWait {
    /** What is left of it now. */
    left(): number;
    /** What the work answers, or `null` once the wait is over; the work itself is not ended. A failure is the caller's. */
    within<T>(work: Promise<T>): Promise<T | null>;
}
const timer = (ms: number, run: () => void): (() => void) => { const t = setTimeout(run, ms); return () => clearTimeout(t); };

export function startWait(options: { readonly ms?: number | undefined; readonly schedule?: (ms: number, run: () => void) => () => void } = {}): StartWait {
    const all = options.ms ?? START_WAIT_MS, schedule = options.schedule ?? timer;
    let from = 0, spent = 0, waiting = 0, since = 0;
    const left = (): number => {
        const now = Date.now();
        if (waiting === 0 && Math.abs(now - from) >= START_WAIT_EVERY_MS) { from = now; spent = 0; }
        return all - spent - (waiting > 0 ? now - since : 0);
    };
    return {
        left,
        async within<T>(work: Promise<T>): Promise<T | null> {
            const ms = Math.max(0, left());
            if (waiting++ === 0) since = Date.now();
            let stop = (): void => {}, over = false;
            try { return await Promise.race([work, new Promise<null>((done) => { stop = schedule(ms, () => { over = true; done(null); }); })]); }
            finally {
                stop();
                if (--waiting === 0) spent += Math.max(0, Date.now() - since);
                // A timer may ring a moment before the clock says so (Windows): the wait is used up all the same.
                if (over) spent = Math.max(spent, all);
            }
        },
    };
}
