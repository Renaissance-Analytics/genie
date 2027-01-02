import { orphanReport, orphansUnder, type RunningProcess } from './upgrade.js';
import { changelogBetween, trackChangelog, type NotesTrack, type ReleaseLike, type UpdateChangelog } from '../core/update-notes.js';
import { DEFAULT_UPDATE_CHANNEL, updaterConfigFor, type UpdateChannel } from '../core/update-channel.js';
import type { AgentDrainOutcome, AgentDrainProgress, ShutdownReason } from '../core/agent-shutdown-drain.js';
import { classifyUpdate } from '../core/update-kind.js';

/**
 * THE UPDATE HOST — §7, wired.
 *
 * `update-channel.ts` carries the channel settings and `upgrade.ts` the orphan scan; until this file nothing CALLED
 * the library, so "check for updates" could not run — the §0.8 failure in a new coat
 * (configured, tested, inert). This host is the one place `electron-updater` is driven from,
 * behind `UpdaterPort` so `test/updater.test.ts` proves every rule without a feed.
 *
 * ## The rules, in one place
 *
 * - A check reports `available <version>` or `none`. **Nothing downloads by itself**
 *   (`autoDownload: false` reaches the library, and this host never calls `download` for you).
 * - A check while one is in flight is REJOINED — one library call, one answer, every caller.
 * - `download()` before `available` and `install()` before `downloaded` are refused as RETURN
 *   VALUES (`false` / `null`), never as silent no-ops: a UI that asked gets told.
 * - §7.2: `install()` first terminates every process running from the install directory —
 *   only those (`orphansUnder`: never our own pid, never a sibling install) — and returns the
 *   report naming them, then hands over to the library's `quitAndInstall`.
 * - An error is a phase with the library's message; the next check clears it.
 *
 * ## The state is honest (§5)
 *
 * `version`, `percent`, `checkedAt` and `error` are `null` until known. `idle` means "never
 * checked"; `none` means "checked, and there is nothing" — different claims, different phases.
 */

export type UpdatePhase =
    | 'idle'
    | 'checking'
    | 'none'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error';

export interface UpdateState {
    phase: UpdatePhase;
    /** The version on offer, from `available` onwards. */
    version: string | null;
    /** Download progress 0–100 while downloading; 100 once downloaded. */
    percent: number | null;
    /** The library's message, in the `error` phase only. */
    error: string | null;
    /** An install that failed while everything still ran (Tynn #1146), said with its error: nothing was stopped for it, or only agents that were ready. */
    notInstalled?: 'nothing-stopped' | 'agents-go-on';
    /** When the last check ANSWERED (not when it started). */
    checkedAt: number | null;
    /** This check was explicitly requested; absent for scheduled checks and completed successful answers. */
    userInitiated?: boolean;
    /**
     * What is in the update (Genie 1's upgrade window): every version after the running one up to the offered one, with
     * its "What's new" — from GitHub's releases (core/update-notes.ts). `null` = still fetching; `'unavailable'` = could
     * not be fetched (offline); absent = not asked (no releases source).
     */
    changelog?: UpdateChangelog | 'unavailable' | null;
    /**
     * RESTART TO INSTALL, AS IT GOES (genie#1201), in the `installing` phase: the agents stopping (`left` of `agents`),
     * then what runs from the install directory being closed, then the restart. The window's restart screen says it.
     */
    installing?: InstallProgress;
    /** What the update on offer changes (Tynn #413): only the window (`client-only`), or genie-host too. Absent = nothing on offer. */
    scope?: import('../core/update-kind.js').UpdateScope;
    /** Under the launcher (Tynn #1058 L6): how many updates it has ready. Absent = no launcher (the old pill and screen). */
    launcher?: { ready: number };
}

export interface InstallProgress {
    step: 'waiting' | 'agents' | 'processes' | 'restarting';
    agents: number;
    left: number;
    reason?: ShutdownReason;
    waiting?: AgentDrainProgress['waiting'];
    moving?: AgentDrainProgress['moving'];
    movesCancel?: AgentDrainProgress['movesCancel'];
    deadline?: number;
    interrupted?: AgentDrainOutcome['interrupted'];
}

/** The seam to `electron-updater`. `electron-updater-port.ts` is the only real implementation. */
export interface UpdaterPort {
    /**
     * Called once before anything else with `updaterConfigFor(channel)`, and again only when the
     * update channel CHANGES (`UpdateHost.setChannel`). Each call replaces the last.
     */
    configure(channel: { allowPrerelease: boolean; autoDownload: boolean }): void;
    /**
     * Resolves the offered version, or `null` when there is none. Rejects on a library error. `hostHash` and
     * `engineProtocol` are what the release feed says of the offered genie-host (Tynn #413); absent = not said.
     */
    check(): Promise<{ version: string; hostHash?: string | null; engineProtocol?: number | null; scope?: import('../core/update-kind.js').UpdateScope; launcher?: { ready: number }; notes?: readonly NotesTrack[] } | null>;
    /** Downloads the update found by the last check, reporting progress 0–100. */
    download(onProgress: (percent: number) => void): Promise<void>;
    /** Quits and runs the installer. Does not return in the real implementation. */
    quitAndInstall(): void | Promise<void>;
    /**
     * Make the install ready BEFORE anything is stopped (P5b: the helper has the update in hand). A rejection stops the
     * install there, in words, with every agent and site still running. Absent = nothing to make ready.
     */
    prepareInstall?(): Promise<void>;
    /**
     * The launcher's own update, when it has one, before a host update begins (Tynn #1234): once the host drains, the launcher
     * puts its own off. Settles when the launcher that will swap this host is the one running, updated or not; never rejects.
     */
    launcherFirst?(): Promise<void>;
    /**
     * Who installs takes it over, with every agent at a safe point and before anything is stopped (Tynn #1146) or any window
     * leaves (Tynn #1129); it starts nothing before this host has ended. A rejection ends the install in words with everything
     * still running. Absent = `quitAndInstall` hands it over itself (the helper).
     */
    handOver?(): Promise<void>;
    /**
     * Right before this host ends for an update it handed over (Tynn #1146): who took it is started again when it is gone. It has the
     * update in writing. Bounded, never rejects; `false` = nobody is there.
     */
    beforeExit?(): Promise<boolean>;
    /** The install will not happen (Tynn #729): the helper's upgrade lease from `prepareInstall` is given back. */
    releaseInstall?(): Promise<void>;
}

/**
 * The live agents at an upgrade: the safe-point wait, then the end of every session (§7.4).
 * No handoff file is required: each agent resumes its own thread. Tynn #616 adds a notice and
 * a bounded current-turn/early-thumb wait before the existing record-and-stop path.
 */
export interface DrainAgentsPort {
    live(): ReadonlyArray<{ id: string; name: string }>;
    /** End every session; resolves once each stop has ended, reporting how many are still stopping as they do. */
    stopAll(onLeft?: (left: number) => void): Promise<void> | void;
    waitForSafe?(reason: ShutdownReason, progress: (state: AgentDrainProgress) => void): Promise<AgentDrainOutcome>;
    /** The person will not wait; `cancel-moves`: only the moves that are waited for are ended, and the wait goes on. */
    force?(how?: 'cancel-moves'): boolean;
    release?(): void;
    /**
     * Who comes back, on disk, before the launcher is asked (Tynn #1146). A rejection ends the install with everything still running;
     * what it resolves with takes the record back when the launcher refuses. Absent = only `stopAll` writes it.
     */
    record?(): Promise<() => Promise<void>>;
}


export interface UpdateHostOptions {
    port: UpdaterPort;
    /** Where the running app is installed; what §7.2's teardown scans for. */
    installDir: string;
    ownPid: number;
    /** Every process the OS can describe, when asked (asynchronously in the app: genie#1201). */
    processes: () => readonly RunningProcess[] | Promise<readonly RunningProcess[]>;
    /** Terminate one process; `false` when it could not be. */
    kill: (pid: number) => boolean | Promise<boolean>;
    /** How long install waits for the agents to finish stopping before it goes on regardless (and says so). */
    stopWaitMs?: number;
    clock?: () => number;
    /** Windows paths compare case-insensitively; defaults to the platform's rule. */
    caseInsensitive?: boolean;
    /** Runs `fn` after `ms`; `setTimeout` unless a test wants to hold the quit in its hand. */
    defer?: (fn: () => void, ms: number) => void;
    /** The live agents whose sessions end with the upgrade; absent = a test of the teardown alone. */
    agents?: DrainAgentsPort;
    /** The update channel at construction; `DEFAULT_UPDATE_CHANNEL` (dev) when absent. `setChannel` changes it later. */
    channel?: UpdateChannel;
    /** The version running now — where "what is in this update" starts. */
    runningVersion?: string;
    /** Genie's published releases (GitHub's releases API); absent = no changelog is fetched. */
    releases?: () => Promise<readonly ReleaseLike[]>;
    /** Each step of the stop, and how many are left in it, from the launcher's yes on (core/stop-progress.ts): one that stands still is ended. */
    stopping?: (step: string, left?: number) => void;
    /** What else the install stops, after the agents and before the teardown scan (P5b: genie-host's hosting, P5a.3's order). */
    stopHosted?: () => Promise<void>;
    /** Other pids whose trees the teardown scan leaves alone (P5b: the updater helper, the window that asked). */
    spare?: () => readonly number[];
    /** The genie-host running now: what an offer is compared with to know whether it changes the host (Tynn #413). */
    running?: import('../core/update-kind.js').RunningHost;
}

/**
 * How long `install()` holds the quit after answering.
 *
 * Long enough for the IPC reply carrying the §7.2 report to reach the renderer and for the
 * renderer to paint "installing" — measured: with the quit in the same tick, the reply never
 * arrived and the page was gone before it could (Windows VM, 2026-10-10). Short enough that
 * nobody sees a pause after pressing "restart to install".
 */
export const QUIT_DELAY_MS = 250;

/** How long restart-to-install waits for the agents' stops before installing anyway (genie#1201). */
export const INSTALL_STOP_WAIT_MS = 30_000;

export interface InstallResult {
    killed: readonly RunningProcess[];
    /** `orphanReport` — names every process that had to be stopped, or says none were. */
    report: string;
}

const IDLE: UpdateState = { phase: 'idle', version: null, percent: null, error: null, checkedAt: null };

/**
 * When Genie checks BY ITSELF: once shortly after boot, then every half hour. v1 checked at
 * boot and opened the sheet; 2.0.0-beta.5 never checked unless a script or a remote call asked,
 * so an installed Genie 2 could not learn that the next build existed (genie2#91). The interval
 * was four hours until the owner (2026-10-13): "it should not be every 4 hours, that is too
 * long." A check is one small feed read, so thirty minutes costs nothing. Nothing downloads by
 * itself — the check only moves the state to `available`, which the header's update chip shows;
 * downloading and installing stay the user's two clicks.
 */
export const AUTO_CHECK = { initialMs: 10_000, intervalMs: 30 * 60 * 1000 } as const;

export class UpdateHost {
    private current: UpdateState = IDLE;
    private inFlight: Promise<UpdateState> | null = null;
    private readonly listeners = new Set<(state: UpdateState) => void>();
    private readonly clock: () => number;
    private last: InstallResult | null = null;
    private currentChannel: UpdateChannel;
    private drainReturnState: UpdateState | null = null;
    private retryInstallState: UpdateState | null = null;
    private drainGeneration = 0;

    constructor(private readonly options: UpdateHostOptions) {
        this.clock = options.clock ?? Date.now;
        this.currentChannel = options.channel ?? DEFAULT_UPDATE_CHANNEL;
        options.port.configure(updaterConfigFor(this.currentChannel));
    }

    /** The channel the library was last told. */
    channel(): UpdateChannel {
        return this.currentChannel;
    }

    /**
     * Follow the `update_channel` setting (the owner, 2026-10-12: "stable and dev update channels").
     * Re-configures the library only on a CHANGE; the same channel again is a no-op. The next check
     * — automatic or asked for — sees the new channel's releases.
     */
    setChannel(channel: UpdateChannel): void {
        if (channel === this.currentChannel) return;
        this.currentChannel = channel;
        this.options.port.configure(updaterConfigFor(channel));
    }

    state(): UpdateState {
        return this.current;
    }

    /** Quit shares the host's safe-point gate. The caller records/stops only after this resolves. */
    prepareQuit(): Promise<AgentDrainOutcome> {
        return this.waitForAgents('quit').catch((error: unknown) => { this.cancelDrain(); throw error; });
    }
    forceDrain(how?: 'cancel-moves'): boolean { return this.drainReturnState !== null && (this.options.agents?.force?.(how) ?? false); }
    /** Shutdown failed/was abandoned, or its exit hook returned because this host survived. */
    cancelDrain(): void {
        const previous = this.drainReturnState;
        this.drainReturnState = null;
        this.drainGeneration += 1;
        try { this.options.agents?.release?.(); }
        finally { if (previous) this.set(previous); }
    }

    private waitForAgents(reason: ShutdownReason): Promise<AgentDrainOutcome> {
        if (this.drainReturnState === null) { this.drainReturnState = this.current; this.drainGeneration += 1; }
        const generation = this.drainGeneration;
        const agents = this.options.agents;
        if (!agents?.waitForSafe) return Promise.resolve({ interrupted: [], forced: false, timedOut: false });
        return agents.waitForSafe(reason, (state) => {
            if (generation !== this.drainGeneration) return;
            this.set({ ...this.current, phase: 'installing', installing: { step: 'waiting', reason, agents: agents.live().length, left: state.waiting.length, ...state } });
        }).then((outcome) => {
            if (generation === this.drainGeneration) this.set({ ...this.current, phase: 'installing', installing: { step: 'agents', reason, agents: agents.live().length, left: agents.live().length, interrupted: outcome.interrupted } });
            return outcome;
        });
    }

    /**
     * Arm the automatic checks: one after `initialMs`, then one every `intervalMs`, each only
     * when a check makes sense (idle, none, error or available — never while a download or an
     * install is in progress; while downloading or downloaded, the timer re-reads missing notes instead). Returns the stop; after it, a timer that still fires does nothing.
     * The scheduler is injected so a test can count the timers and fire them by hand.
     */
    startAutoCheck(schedule: (fn: () => void, ms: number) => () => void, timing: { initialMs: number; intervalMs: number } = AUTO_CHECK): () => void {
        let stopped = false;
        let cancel: (() => void) | null = null;
        const arm = (ms: number): void => {
            cancel = schedule(() => {
                cancel = null;
                if (stopped) return;
                const phase = this.current.phase;
                const canCheck = phase === 'idle' || phase === 'none' || phase === 'error' || phase === 'available';
                if (!canCheck) {
                    // A downloading or downloaded update is not re-checked (that would drop the download), but notes
                    // that were missing are read again (beta.38, 2026-10-22). `available` re-reads them through check().
                    if (phase === 'downloading' || phase === 'downloaded') void this.refreshNotes();
                    arm(timing.intervalMs);
                    return;
                }
                void this.check(false).catch(() => undefined).finally(() => { if (!stopped) arm(timing.intervalMs); });
            }, ms);
        };
        arm(timing.initialMs);
        return () => { stopped = true; cancel?.(); cancel = null; };
    }

    onChange(listener: (state: UpdateState) => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /** The release notes between the running version and `offered`; set on the state while `offered` is still on offer. */
    #fetchChangelog(offered: string): Promise<void> {
        const releases = this.options.releases;
        const running = this.options.runningVersion;
        if (!releases || !running) return Promise.resolve();
        const tracks = this.#notesTracks;
        return releases().then(
            (list) => (tracks.length > 0 ? trackChangelog(list, tracks, offered) : changelogBetween(list, running, offered)),
            () => 'unavailable' as const,
        ).then((changelog) => {
            if (this.current.version !== offered) return;
            // A failed re-read never wipes notes already shown; it only says "unavailable" when there was nothing.
            const held = this.current.changelog;
            if (changelog === 'unavailable' && held && held !== 'unavailable') return;
            this.set({ ...this.current, changelog });
        });
    }

    /** The tracks the offer changes, whose own releases carry its notes (a launcher's offer); empty = the single app's. */
    #notesTracks: readonly NotesTrack[] = [];
    #notesInFlight: Promise<UpdateState> | null = null;

    /**
     * READ THE NOTES AGAIN (the owner, 2026-10-22, on beta.38: "No release notes were published for this update"). The
     * notes are fetched once when a check finds an update; a release that was public before its body was written, or a
     * machine that was offline at that moment, kept the empty answer for as long as the update was on offer. This fetches
     * again — the update window calls it when it opens, the auto-check while an update is downloading or downloaded —
     * whenever what is held is not the whole story: none, unavailable or partial. A complete changelog is not fetched
     * again, and nothing is fetched when no update is on offer. Concurrent calls share one fetch.
     */
    refreshNotes(): Promise<UpdateState> {
        const { phase, version, changelog } = this.current;
        const onOffer = phase === 'available' || phase === 'downloading' || phase === 'downloaded';
        if (!onOffer || !version || !this.options.releases || !this.options.runningVersion) return Promise.resolve(this.current);
        const complete = changelog && changelog !== 'unavailable' && changelog.groups.length > 0 && !changelog.partial;
        if (complete) return Promise.resolve(this.current);
        if (this.#notesInFlight) return this.#notesInFlight;
        this.#notesInFlight = this.#fetchChangelog(version).then(() => this.current).finally(() => { this.#notesInFlight = null; });
        return this.#notesInFlight;
    }

    /** Explicit checks (including tray/IPC) retain attention on failure; the scheduler opts out. */
    check(userInitiated = true): Promise<UpdateState> {
        // While a quit or an upgrade waits, its screen stays: it holds the ways out (Tynn #1778).
        if (this.drainReturnState !== null) return Promise.resolve(this.current);
        this.retryInstallState = null;
        if (this.inFlight) {
            // A person can join a scheduled check. Keep its single library call, but own the answer as requested.
            if (userInitiated && this.current.phase === 'checking' && !this.current.userInitiated) this.set({ ...this.current, userInitiated: true });
            return this.inFlight;
        }
        // A recheck has not disproved the known offer. Keep its window present until a new answer arrives (#670).
        const heldOffer = { version: this.current.version, ...(this.current.changelog !== undefined ? { changelog: this.current.changelog } : {}) };
        this.set({ phase: 'checking', ...heldOffer, percent: null, error: null, checkedAt: this.current.checkedAt, ...(userInitiated ? { userInitiated: true } : {}) });
        this.inFlight = this.options.port.check().then(
            (found) => {
                const checkedAt = this.clock();
                this.#notesTracks = found?.notes ?? [];
                if (found) {
                    const fetching = this.options.releases && this.options.runningVersion ? { changelog: null } : {};
                    // What it changes (Tynn #413): the window alone, or genie-host too. Said with the offer, kept until it is installed.
                    // A launcher states it (L6: it knows whether the host is on offer); the feed's hash says it otherwise.
                    const scope = found.scope ?? classifyUpdate(found, this.options.running);
                    this.answered({ phase: 'available', version: found.version, percent: null, error: null, checkedAt, scope, ...(found.launcher ? { launcher: found.launcher } : {}), ...fetching });
                    if ('changelog' in fetching) void this.#fetchChangelog(found.version);
                }
                else this.answered({ phase: 'none', version: null, percent: null, error: null, checkedAt });
                return this.current;
            },
            (error: unknown) => {
                const message = error instanceof Error ? error.message : String(error);
                // Read the current intent, so a user who joined this background check is not lost.
                this.answered({ phase: 'error', ...heldOffer, percent: null, error: message, checkedAt: this.clock(), ...(this.current.userInitiated ? { userInitiated: true } : {}) });
                return this.current;
            },
        ).finally(() => { this.inFlight = null; });
        return this.inFlight;
    }

    /** Download what the last check found. `false` when there is nothing to download. */
    async download(): Promise<boolean> {
        if (this.current.phase !== 'available') return false;
        const version = this.current.version;
        this.set({ ...this.current, phase: 'downloading', percent: 0 });
        try {
            await this.options.port.download((percent) => {
                if (this.current.phase === 'downloading') this.set({ ...this.current, percent });
            });
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            this.set({ ...this.current, phase: 'error', error: message });
            return false;
        }
        this.set({ phase: 'downloaded', version, percent: 100, error: null, checkedAt: this.current.checkedAt, ...(this.current.scope ? { scope: this.current.scope } : {}), ...(this.current.launcher ? { launcher: this.current.launcher } : {}), ...(this.current.changelog !== undefined ? { changelog: this.current.changelog } : {}) });
        return true;
    }

    /**
     * §7.2 then install. `null` when nothing is downloaded. Otherwise every process running
     * from the install directory is terminated FIRST, the report is returned to the caller
     * (who shows it), and the library is told to quit and install — `QUIT_DELAY_MS` later, so
     * the answer leaves the process before the process leaves.
     */
    install(): Promise<InstallResult> | null {
        const ready = this.current.phase === 'downloaded' ? this.current : this.current.phase === 'error' ? this.retryInstallState : null;
        if (!ready) return null;
        this.retryInstallState = ready;
        this.drainReturnState = ready;
        this.drainGeneration += 1;
        // No handoff file is required; working agents get a bounded chance to finish safely first.
        let live: ReadonlyArray<{ id: string; name: string }>;
        // A CLIENT-ONLY UPDATE (Tynn #413) ends none: genie-host and its agents keep running through it.
        try { live = ready.scope?.kind === 'client-only' ? [] : this.options.agents?.live() ?? []; }
        catch (error: unknown) { return Promise.resolve(this.failedInstall(error, 'nothing-stopped')); }
        /*
         * "INSTALLING" FIRST (genie#1201; the owner: "the whole Genie UI freezes, turns a pale white … We need a better UX
         * during that time"). This used to stop every agent, read every process and kill each inside the click's own
         * call, synchronously, and only then say so. Now the window has its restart screen before any of it starts, and
         * the work below waits without holding main.
         */
        this.set({ ...ready, phase: 'installing', error: null, installing: { step: 'agents', agents: live.length, left: live.length } });
        return this.finishInstall(live).catch((error: unknown) => this.failedInstall(error));
    }

    /** The update on offer changes only the window (Tynn #413): installing it keeps genie-host and its agents running. */
    clientOnly(): boolean {
        return this.current.scope?.kind === 'client-only';
    }

    /** The report of the install that ran last (the drain's words first, then §7.2's), for the UI that missed the return value. */
    lastInstall(): InstallResult | null {
        return this.last;
    }

    private async finishInstall(live: ReadonlyArray<{ id: string; name: string }>): Promise<InstallResult> {
        const progress = (installing: InstallProgress): void => { this.set({ ...this.current, phase: 'installing', installing }); };
        // READY BEFORE ANYTHING STOPS (P5b): the helper has the update in hand, or nothing is stopped and the person is told.
        if (this.options.port.prepareInstall) {
            try {
                await this.options.port.prepareInstall();
            } catch (error: unknown) {
                return this.failedInstall(error, 'nothing-stopped');
            }
        }
        // The helper is ready. Ask for safe points before recording who was actually interrupted.
        // Legacy/testing ports without a safe-point gate retain their synchronous stop setup.
        // Not a client-only one (Tynn #413): the host keeps its agents, and what it hosts, through it, so nothing drains.
        const clientOnly = this.clientOnly();
        const drain = this.options.agents?.waitForSafe && !clientOnly ? await this.waitForAgents('upgrade') : { interrupted: [], forced: false, timedOut: false };
        // An agent that was ready early has ended by now, and starts again by itself when the update does not happen.
        const ended = clientOnly || !this.options.agents?.waitForSafe || live.length === 0 ? 'nothing-stopped' : 'agents-go-on';
        // STILL THERE? (Tynn #729) The drain can last minutes; before anything irreversible, the helper is asked again — a
        // helper that went is started and waited for, or the upgrade fails in words with everything still running.
        if (this.options.port.prepareInstall) {
            try {
                await this.options.port.prepareInstall();
            } catch (error: unknown) {
                return this.failedInstall(error, ended);
            }
        }
        let undoRecord = async (): Promise<void> => {};
        if (this.options.agents?.record && !clientOnly) {
            try {
                undoRecord = await this.options.agents.record();
            } catch (error: unknown) {
                return this.failedInstall(new Error(`Genie could not write down which agents to start again (${error instanceof Error ? error.message : String(error)})`), ended);
            }
        }
        /*
         * TAKEN WHILE EVERYTHING STILL RUNS (Tynn #1146). This host cannot start again what it stops below: only the host after
         * it does, from the record. So the launcher says yes first, with every agent at a safe point and nothing stopped; it waits
         * for this host's end before it starts anything. A no ends the update here. After a yes there is no way back in this
         * process: whatever else goes wrong, it goes to its end, and the launcher has one host run after it.
         */
        if (this.options.port.handOver) {
            try {
                await this.options.port.handOver();
            } catch (error: unknown) {
                await undoRecord().catch(() => undefined);
                return this.failedInstall(error, ended);
            }
        }
        const says = (step: string, left?: number): void => { if (!clientOnly) this.options.stopping?.(step, left); };
        const interrupted = drain.interrupted;
        const stopping = (step: 'agents' | 'processes' | 'restarting', left: number): InstallProgress => ({ step, agents: live.length, left, ...(interrupted.length ? { interrupted } : {}) });
        // §7.4: the existing record-before-stop path remains the only restore-roster writer.
        let stillStopping = 0;
        if (this.options.agents && !clientOnly) {
            let left = live.length;
            says('agents', left);
            const stopped = Promise.resolve(this.options.agents.stopAll((n) => { left = n; says('agents', n); progress(stopping('agents', n)); })).then(() => true, () => true);
            let bound: ReturnType<typeof setTimeout> | undefined;
            const timedOut = new Promise<false>((r) => { bound = setTimeout(() => r(false), this.options.stopWaitMs ?? INSTALL_STOP_WAIT_MS); });
            const allStopped = await Promise.race([stopped, timedOut]);
            clearTimeout(bound);
            if (!allStopped) stillStopping = left;
        }
        progress(stopping('processes', stillStopping));
        says('processes');
        // What else the install stops before the scan (P5b: genie-host's sites and front door, P5a.3's order; containers stay).
        if (!clientOnly) await this.options.stopHosted?.().catch(() => undefined);
        says('what is left');
        let unseen = '';
        const running = await Promise.resolve().then(() => this.options.processes()).catch((error: unknown): readonly RunningProcess[] => {
            unseen = ` What else ran from Genie’s folder could not be looked at (${error instanceof Error ? error.message : String(error)}).`;
            return [];
        });
        const orphans = orphansUnder(
            running,
            this.options.installDir,
            [this.options.ownPid, ...(this.options.spare?.() ?? [])],
            this.options.caseInsensitive,
        );
        await Promise.all(orphans.map((p) => Promise.resolve(this.options.kill(p.pid)).catch(() => false)));
        // Every window leaves on `restarting`, and only the launcher's swap opens Genie again: it was taken above (Tynn #1129).
        progress(stopping('restarting', stillStopping));
        says('restart');
        const report = clientOnly ? 'Only the window was updated; genie-host and every agent kept running. ' : this.options.agents ? `${endedReport(live)}${stillStopping > 0 ? ` (${stillStopping} still stopping when the installer started)` : ''}. ` : '';
        const cutOff = interrupted.length > 0 ? `Stopped mid-turn: ${interrupted.map((a) => a.name).join(', ')}${drain.timedOut ? ' (120-second wait expired)' : drain.forced ? ' (Upgrade now chosen)' : ''}. ` : '';
        const result: InstallResult = { killed: orphans, report: `${report}${cutOff}${unseen ? unseen.trim() : orphanReport(orphans)}` };
        this.last = result;
        (this.options.defer ?? ((fn, ms) => { setTimeout(fn, ms); }))(() => {
            try {
                const exiting = this.options.port.quitAndInstall();
                // The real host's exit promise never returns: process.exit ends it. A returning
                // exit hook means this host survived, so the hold and updater phase must recover.
                if (exiting) void exiting.then(() => this.cancelDrain(), (error: unknown) => { this.failedInstall(error); });
                else this.cancelDrain();
            } catch (error: unknown) { this.failedInstall(error); }
        }, QUIT_DELAY_MS);
        return this.last;
    }

    private failedInstall(error: unknown, stillRuns?: UpdateState['notInstalled']): InstallResult {
        const message = error instanceof Error ? error.message : String(error);
        try { this.cancelDrain(); } catch { /* phase recovery still happens if one release observer failed */ }
        try { void Promise.resolve(this.options.port.releaseInstall?.()).catch(() => undefined); } catch { /* the helper also leaves when the link closes */ }
        const { installing: _dropped, notInstalled: _before, ...rest } = this.current;
        this.set({ ...rest, phase: 'error', error: message, ...(stillRuns ? { notInstalled: stillRuns } : {}) });
        const result: InstallResult = { killed: [], report: `Not installed: ${message.replace(/[.]$/, '')}.${stillRuns === 'nothing-stopped' ? ' Nothing was stopped.' : stillRuns ? ' Agents that had stopped for it start again by themselves.' : ''}` };
        this.last = result;
        return result;
    }

    /** What a check found. One that began before a quit or an upgrade waits leaves that screen alone; its answer stands after the wait. */
    private answered(next: UpdateState): void {
        if (this.drainReturnState !== null) this.drainReturnState = next;
        else this.set(next);
    }

    private set(next: UpdateState): void {
        this.current = next;
        for (const l of this.listeners) { try { l(next); } catch { /* a window observer never owns shutdown */ } }
    }
}

/** The sessions an upgrade ended, by name, and that each resumes its own thread; or that none were running. */
function endedReport(live: ReadonlyArray<{ id: string; name: string }>): string {
    if (live.length === 0) return 'no agents were running';
    return `Ended ${live.length} agent session${live.length === 1 ? '' : 's'} (${live.map((a) => a.name).join(', ')}); each resumes its own thread when started again`;
}
