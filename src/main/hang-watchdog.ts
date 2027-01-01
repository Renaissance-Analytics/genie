import { EXIT_UNSEEN, HANG_MS, LOST_GRACE_MS, RELAUNCH_MAX, RELAUNCH_WINDOW_MS, RSS_EVERY_MS, UNKNOWN_HEADER, mainStalls, parseBeat, toMb, type CrashHeader, type CrashRecord, type LostExit, type RssSample, type RunningAgentNote } from '../core/crash-record.js';

/**
 * GENIE-HOST'S HANG WATCHDOG (Tynn story #386; spec `.ai/plans/genie-crash-safe-mode-reporting-spec.md` §1).
 *
 * Two of the owner's crashes on 2026-11-06 were window-main HANGS: lifecycle.log silent for about 4 minutes, then a new
 * boot — no shutdown line, no Windows event, no dump. A watchdog inside the frozen process cannot run, so it is here, in
 * the host that survives the window: window main beats over the engine link every second (`engine.heartbeat`, a
 * notification with its pid and its RSS), and this tracks the last beat per window CONNECTION.
 *
 *  - HANG: no beat for {@link HANG_MS} from a window that has beaten and is still connected → a `hang` record (the last
 *    lifecycle lines, main's stall lines from them, the memory samples, the running agents with their current turn's
 *    last tool name and size — no content), then the frozen process is ENDED (`kill`: taskkill /F on Windows, SIGKILL
 *    elsewhere; one pid, never a tree, so this host — and the agents it runs — survive). Once per connection.
 *  - RSS: every {@link RSS_EVERY_MS}, `rss window=<MB> host=<MB>` in lifecycle.log (the window's from its newest beat),
 *    so a sudden death — the third crash: a 26 s gap and nothing else — leaves the last reading behind.
 *  - LOST: a window connection that drops with no goodbye (`bye`, sent when its quit ran to its end) is checked after
 *    {@link LOST_GRACE_MS}: its process gone, and this host not ending itself (its own end writes the clean-exit marker),
 *    it is a `lost` record with its last beat and RSS. A window still alive only lost its link; it reconnects.
 *
 * A GAP IN THIS HOST'S OWN CLOCK (the machine asleep, or this host's loop held) HOLDS JUDGMENT for {@link STALL_GRACE_MS}:
 * the tick runs every second, so a tick that comes over 5 s late says the host was not running, and a window's beats sent
 * meanwhile are still waiting in its socket, read just after that late tick. Once they have had that time to land, a
 * window's real silence is what counts. A hung window stays silent; a window whose beats were queued does not.
 *
 * A GAP FAR BEYOND ANY LOOP STALL ({@link SLEEP_GAP_MS}: the machine slept) STARTS EVERY WAIT AGAIN FROM THE WAKE: the
 * window slept too, and on a loaded machine (or throttled) it can take well over a few seconds to beat again. Silence
 * before the sleep does not count, so a window is judged hung only after a full {@link HANG_MS} of silence awake. A false
 * hang kills the person's window; a real one after a sleep is still recorded, 30 s later. The loop stalls that hid real
 * hangs (3.5 to 12 s) are far under this, so they still get only the short grace above.
 *
 * History: a gap first RESTARTED every wait, then (2026-11-06) took the stalled time off each window's silence. On a
 * loaded machine both missed real hangs: omarchy-test, the 61.2 gate's hang row (2026-11-12), the host's loop 3.5, 8.4
 * and 11.6 s late inside a 40 s hold left about 16 s of counted silence, and the second hang was never recorded. Each late
 * tick is logged with the CPU this host spent across it and its memory: busy (its own work) or not run at all.
 */

/** A tick this late says the host itself did not run (sleep, or its own loop held). */
const CLOCK_GAP_MS = 5_000;
/** After such a tick, how long the beats a window sent meanwhile have to land before its silence is judged. */
const STALL_GRACE_MS = 3_000;
/** A tick this late says the machine slept (no loop stall seen on a loaded machine comes near it): waits restart at the wake. */
const SLEEP_GAP_MS = 60_000;
const SAMPLES_KEPT = 60;

export interface HangWatchdogOptions {
    readonly now?: () => number;
    /** The 1 s tick; answers its stop. Default `setInterval`, unref'd: the watchdog never holds a host that is otherwise done. */
    readonly every?: (fn: () => void, ms: number) => () => void;
    readonly write: (record: CrashRecord) => void;
    /** Ends a frozen window's process (taskkill /F on Windows, SIGKILL elsewhere): one pid, never a tree. */
    readonly kill: (pid: number) => Promise<unknown> | unknown;
    readonly alive: (pid: number) => boolean;
    /** This host's own RSS, in bytes. */
    readonly hostRss: () => number;
    /** The running agents, each with its current turn's last tool name and size (core/crash-record.ts `runningAgentNote`). */
    readonly agents: () => RunningAgentNote[];
    /** This host's CPU time so far, in ms (`process.cpuUsage`): what a late tick is logged with. Absent = not said. */
    readonly cpuMs?: () => number;
    /** The last lifecycle lines (crash-records.ts `readLifecycleTail`). */
    readonly lifecycle: () => string[];
    readonly log: (line: string) => void;
    /** The common header (crash-records.ts `crashHeader`): this host's version, build, OS and uptime. */
    readonly header: () => CrashHeader;
    /** Starts a new window after a hung one was ended (genie-host: the installed Genie from the window's launch spec). Absent = none. */
    readonly relaunch?: () => void;
    /**
     * Resolves once an ended window's process and the sockets it held are gone, or `false` at its bound (genie-host:
     * window-release.ts). The new window is started after it either way. Absent = straight after the kill.
     */
    readonly released?: (pid: number) => Promise<boolean>;
    /** Each hang: when, how many within the window of {@link RELAUNCH_WINDOW_MS}, and whether a new window was started. */
    readonly onHang?: (hang: { at: number; hangs: number; relaunched: boolean }) => void;
    /**
     * How a window genie-host STARTED itself ended (after a hang, or an update): its exit code and signal, or `null` for
     * a pid it did not start (#711). Absent = none known.
     */
    readonly exitOf?: (pid: number) => { code: number | null; signal: string | null } | null;
    /** The window's OWN exit record for `pid`, written at or after `since` (its first beat), or `null` (#711). */
    readonly ownExit?: (pid: number, since: number) => { reason: string; code: number | null } | null;
    readonly hangMs?: number;
    readonly lostMs?: number;
    readonly rssEveryMs?: number;
}

interface Watched {
    pid: number;
    /** Its first beat on this connection: which window, by when it came (#711). */
    firstBeatAt: number;
    lastBeatAt: number;
    rss: number;
    route: string | null;
    heap: { used: number; limit: number } | null;
    /** How long it had been silent when its link dropped. */
    silentBeforeDrop: number | null;
    bye: boolean;
    /** The watchdog ended it for a hang: recorded once, and never again as lost. */
    ended: boolean;
    droppedAt: number | null;
}

export class HangWatchdog {
    readonly #o: HangWatchdogOptions;
    readonly #now: () => number;
    readonly #windows = new Map<string, Watched>();
    readonly #samples: RssSample[] = [];
    #stop: (() => void) | null = null;
    #lastTick: number;
    #lastCpu: number | null = null;
    #lastRssAt: number;
    #newestRss: { at: number; rss: number; pageRss?: number } | null = null;
    #shuttingDown = false;
    /** When each recent hang was: the relaunch cap's window. */
    #hangTimes: number[] = [];

    constructor(options: HangWatchdogOptions) {
        this.#o = options;
        this.#now = options.now ?? Date.now;
        this.#lastTick = this.#now();
        this.#lastRssAt = this.#lastTick;
    }

    start(): void {
        if (this.#stop) return;
        this.#lastTick = this.#now();
        this.#lastRssAt = this.#lastTick;
        const every = this.#o.every ?? ((fn: () => void, ms: number) => {
            const timer = setInterval(fn, ms);
            timer.unref?.();
            return () => clearInterval(timer);
        });
        this.#stop = every(() => this.#tick(), 1_000);
    }

    stop(): void {
        this.#stop?.();
        this.#stop = null;
    }

    /** A window's beat (`engine.heartbeat`), by its connection. A frame that is not a beat is ignored. */
    beat(connId: string, value: unknown): void {
        const beat = parseBeat(value);
        if (beat === null) return;
        const now = this.#now();
        const known = this.#windows.get(connId);
        const heap = beat.heapUsed !== undefined && beat.heapLimit !== undefined ? { used: beat.heapUsed, limit: beat.heapLimit } : null;
        if (known) {
            known.pid = beat.pid;
            known.lastBeatAt = now;
            known.rss = beat.rss;
            if (beat.route !== undefined) known.route = beat.route;
            if (heap !== null) known.heap = heap;
            if (beat.bye) known.bye = true;
        } else {
            this.#windows.set(connId, { pid: beat.pid, firstBeatAt: now, lastBeatAt: now, rss: beat.rss, route: beat.route ?? null, heap, silentBeforeDrop: null, bye: beat.bye === true, ended: false, droppedAt: null });
        }
        this.#newestRss = { at: now, rss: beat.rss, ...(beat.rendererRss !== undefined ? { pageRss: beat.rendererRss } : {}) };
    }

    /** A window's connection closed. Without a goodbye it is checked for a LOST window after the grace. */
    dropped(connId: string): void {
        const w = this.#windows.get(connId);
        if (!w) return;
        if (w.bye || w.ended || this.#shuttingDown) { this.#windows.delete(connId); return; }
        w.droppedAt = this.#now();
        w.silentBeforeDrop = w.droppedAt - w.lastBeatAt;
    }

    /** This host is ending (it writes the clean-exit marker last): no window that drops with it is lost, and none is ended. */
    shuttingDown(): void {
        this.#shuttingDown = true;
    }

    samples(): readonly RssSample[] {
        return this.#samples;
    }

    /** No hang is judged before this: a late tick's grace for the beats that were waiting behind it. */
    #judgeAfter = 0;

    #tick(): void {
        try {
            const now = this.#now();
            const gap = now - this.#lastTick;
            this.#lastTick = now;
            const cpu = this.#safe(() => this.#o.cpuMs?.() ?? null, null);
            const cpuSpent = cpu !== null && this.#lastCpu !== null ? Math.round(cpu - this.#lastCpu) : null;
            this.#lastCpu = cpu;
            if (gap > CLOCK_GAP_MS) {
                // The beats a window sent meanwhile land after this tick: judged again once they have had time to (no hang
                // before then). A dropped window's grace still pauses: the host held is not the window gone.
                this.#judgeAfter = now + STALL_GRACE_MS;
                const stalled = gap - 1_000;
                const slept = gap > SLEEP_GAP_MS;
                for (const w of this.#windows.values()) {
                    if (slept) w.lastBeatAt = Math.max(w.lastBeatAt, now);
                    if (w.droppedAt !== null) w.droppedAt = Math.min(now, w.droppedAt + stalled);
                }
                const rss = toMb(this.#safe(() => this.#o.hostRss(), 0));
                // It used the processor for most of that time, so it was awake: its own work held its loop (Tynn #1748).
                const worked = cpuSpent !== null && cpuSpent >= gap / 2;
                const why = worked ? "this host's loop was held by its own work" : slept ? 'the machine slept' : 'asleep, or its loop held';
                this.#o.log(`hang watchdog: this host's clock jumped ms=${gap} cpu_ms=${cpuSpent ?? '-'} host_rss_mb=${rss} (${why}); ${slept ? 'the window waits start again from now' : `the window waits are judged again after ${STALL_GRACE_MS} ms`}`);
            }
            if (now - this.#lastRssAt >= (this.#o.rssEveryMs ?? RSS_EVERY_MS)) {
                this.#lastRssAt = now;
                this.#sampleRss(now);
            }
            if (this.#shuttingDown) return;
            for (const [connId, w] of this.#windows) {
                if (w.droppedAt !== null) {
                    if (now - w.droppedAt >= (this.#o.lostMs ?? LOST_GRACE_MS)) {
                        this.#windows.delete(connId);
                        if (!this.#safe(() => this.#o.alive(w.pid), true)) this.#lost(w, now);
                    }
                    continue;
                }
                if (!w.ended && !w.bye && now >= this.#judgeAfter && now - w.lastBeatAt >= (this.#o.hangMs ?? HANG_MS)) this.#hang(w, now);
            }
        } catch (error) {
            // The watchdog's own fault never takes the host down with it.
            try { this.#o.log(`hang watchdog: a tick failed: ${error instanceof Error ? error.message : String(error)}`); } catch { /* nothing left */ }
        }
    }

    #sampleRss(now: number): void {
        // The window's reading only while a window beats: a reading older than the sampling period is nobody's now.
        const windowMb = this.#newestRss !== null && now - this.#newestRss.at <= (this.#o.rssEveryMs ?? RSS_EVERY_MS) ? toMb(this.#newestRss.rss) : null;
        const hostMb = toMb(this.#safe(() => this.#o.hostRss(), 0));
        this.#samples.push({ at: new Date(now).toISOString(), windowMb, hostMb });
        if (this.#samples.length > SAMPLES_KEPT) this.#samples.splice(0, this.#samples.length - SAMPLES_KEPT);
        // The window's page beside it when the window sampled one (what grew before the owner's oom, 2026-11-06).
        const pageMb = windowMb !== null && this.#newestRss?.pageRss !== undefined ? toMb(this.#newestRss.pageRss) : null;
        this.#o.log(`rss window=${windowMb === null ? '-' : windowMb}${pageMb !== null ? ` page=${pageMb}` : ''} host=${hostMb}`);
    }

    #hang(w: Watched, now: number): void {
        w.ended = true;
        // THE CAP: a 4th hang within 10 minutes is recorded and NOT reopened — no relaunch loop.
        this.#hangTimes = [...this.#hangTimes.filter((t) => now - t < RELAUNCH_WINDOW_MS), now];
        const hangs = this.#hangTimes.length;
        const relaunch = this.#o.relaunch !== undefined && hangs <= RELAUNCH_MAX;
        const lifecycle = this.#safe(() => this.#o.lifecycle(), []);
        const record: CrashRecord = {
            ...this.#safe(() => this.#o.header(), UNKNOWN_HEADER),
            kind: 'hang',
            at: new Date(now).toISOString(),
            windowPid: w.pid,
            lastBeatAt: new Date(w.lastBeatAt).toISOString(),
            lifecycle,
            stalls: this.#safe(() => mainStalls(lifecycle), []),
            memory: [...this.#samples],
            agents: this.#safe(() => this.#o.agents(), []),
            relaunched: relaunch,
            hangsRecent: hangs,
        };
        this.#safe(() => this.#o.write(record), undefined);
        this.#o.log(`hang window pid=${w.pid} silent_ms=${now - w.lastBeatAt} hangs_10min=${hangs}: recorded, and the window is ended (this host and its agents keep running)${relaunch ? '; a new window is started' : this.#o.relaunch ? `; NOT reopened: ${hangs} hangs within 10 minutes` : ''}`);
        this.#safe(() => this.#o.onHang?.({ at: now, hangs, relaunched: relaunch }), undefined);
        // The new window only after the frozen one is ended: its single-instance lock is free by then. Ended or not, the
        // person is never left with Genie silently gone (the tray lives in the window's process).
        // And only once it has LET GO (Tynn #400; window-release.ts): its process and the sockets it held are gone, bounded.
        const reopen = (): void => { if (relaunch) this.#safe(() => this.#o.relaunch?.(), undefined); };
        const letGo = (): Promise<unknown> => {
            if (!relaunch || this.#o.released === undefined) return Promise.resolve(true);
            try { return Promise.resolve(this.#o.released(w.pid)); } catch { return Promise.resolve(false); }
        };
        let ending: Promise<unknown>;
        try { ending = Promise.resolve(this.#o.kill(w.pid)); } catch { ending = Promise.resolve(false); }
        void ending.then(letGo, letGo).then(reopen, reopen);
    }

    #lost(w: Watched, now: number): void {
        // HOW IT ENDED, as far as anyone saw (#711): the exit genie-host saw for a window it started, else the window's own
        // exit record (an exit path it caught), else nothing — and the record says what that leaves.
        const child = this.#safe(() => this.#o.exitOf?.(w.pid) ?? null, null);
        const own = child === null ? this.#safe(() => this.#o.ownExit?.(w.pid, w.firstBeatAt) ?? null, null) : null;
        const exit: LostExit | null = child !== null ? { code: child.code, signal: child.signal, seenBy: 'genie-host' } : own !== null ? { code: own.code, signal: null, seenBy: 'window', reason: own.reason } : null;
        const record: CrashRecord = {
            ...this.#safe(() => this.#o.header(), UNKNOWN_HEADER),
            kind: 'lost',
            at: new Date(now).toISOString(),
            windowPid: w.pid,
            lastBeatAt: new Date(w.lastBeatAt).toISOString(),
            lastRssMb: toMb(w.rss),
            lifecycle: this.#safe(() => this.#o.lifecycle(), []),
            memory: [...this.#samples],
            window: {
                pid: w.pid,
                firstBeatAt: new Date(w.firstBeatAt).toISOString(),
                route: w.route,
                heapMb: w.heap === null ? null : toMb(w.heap.used),
                heapLimitMb: w.heap === null ? null : toMb(w.heap.limit),
                silentMsBeforeDrop: w.silentBeforeDrop,
            },
            exit,
            ...(exit === null ? { exitUnseen: EXIT_UNSEEN } : {}),
        };
        this.#safe(() => this.#o.write(record), undefined);
        const how = exit === null ? 'its exit was not seen' : `exit code=${exit.code ?? '-'} signal=${exit.signal ?? '-'} seen by ${exit.seenBy}`;
        this.#o.log(`lost window pid=${w.pid} since=${new Date(w.firstBeatAt).toISOString()} silent_ms=${w.silentBeforeDrop ?? '-'} heap_mb=${w.heap === null ? '-' : `${toMb(w.heap.used)}/${toMb(w.heap.limit)}`}: its link dropped with no goodbye and the process is gone; ${how}`);
    }

    #safe<T>(fn: () => T, fallback: T): T {
        try { return fn(); } catch { return fallback; }
    }
}
