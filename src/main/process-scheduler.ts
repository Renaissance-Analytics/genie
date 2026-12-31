import type { Fired, HeldClock } from './update-hold.js';
import { nextCronAfter } from '../core/cron.js';
import type { LastRunStatus, ScheduledRun } from '../core/scheduled-task.js';
import { UNTRUSTED_REASON, type KeptProcess, type ProcessBook } from './process-book.js';
import type { ProcessStatus, ProcessSupervisor } from './process-supervisor.js';

/**
 * SCHEDULED TASKS' CLOCK (genie#1204) — Genie 1's host-layer scheduler (main/terminal/process-scheduler.ts at
 * v0.7.0-beta.342), ported onto Genie 2's process book and supervisor. It decides WHEN; the supervisor runs.
 *
 * - **Never polls.** One timer, aimed at the nearest due among the ENABLED scheduled tasks; it re-plans after each fire and
 *   on every change to the book. A paused task, or one in a sleeping workspace (Genie 1's genie#672), is not armed.
 * - **Missed runs are not caught up.** The next due is always computed forward from now: a Genie that was closed at 03:00
 *   does not run the nightly job at launch (Genie 1's rule: a backlog firing at once is worse than a skipped night).
 * - **One-shot.** A `command` fire starts the kept process through the supervisor with restart `never`, exactly as the
 *   person's Start would, in its folder, with its workspace's env; its exit is the run's outcome (0 ok, else failed).
 * - **Overlap guard.** A task whose previous run is still going is SKIPPED — never a second copy beside the first.
 * - **agent-nudge** hands the prompt to the agent AS THE TASK (Genie 1's genie#543: the sender names the task); delivery
 *   waits for the agent's turn to end, never landing inside one (Genie 1 delivered through AgentInbox's idle gate). The
 *   outcome is whether it could be delivered.
 * - **Run now** runs a task once, enabled or paused (Genie 1's run-now) — not in a sleeping workspace.
 * - **Every run is kept with what happened** (Tynn #860; the owner: "I have scheduled jobs failing but no idea why"): its
 *   start and end, its outcome, the REASON in the words of whatever refused it (no such agent, not running, an exit code,
 *   the error), and for a nudge the text it handed over. The book keeps the last few (core/scheduled-task.ts `withRun`).
 */

export type RunNowResult = 'started' | 'ok' | 'failed' | 'skipped' | 'held';

/** What a nudge came to (Tynn #860): delivered, or why not. */
export type NudgeOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: string; /** Nothing went wrong: it is kept, and goes when the agent is started (Tynn #1771). */ readonly kept?: true };

export interface ProcessSchedulerDeps {
    readonly book: Pick<ProcessBook, 'scheduledTasks' | 'recordScheduledRun' | 'onChange'>;
    readonly supervisor: Pick<ProcessSupervisor, 'start' | 'status' | 'onChange'>;
    readonly envFor: (workspaceId: string) => Readonly<Record<string, string>>;
    /**
     * THE PROCESS'S OWN APP CREDENTIAL (genie#1345): `GENIE_INBOX_URL` / `GENIE_INBOX_TOKEN` minted for THIS process, laid
     * over the service env at each start so it can report to an agent of its workspace. Never part of `envFor`. Absent = none.
     */
    readonly appEnv?: (process: { readonly kind: 'process'; readonly id: string; readonly name: string; readonly workspaceId: string }) => Readonly<Record<string, string>>;
    readonly asleep: (workspaceId: string) => boolean;
    /** Deliver `text` to the agent at `address`, from the task named `from` — now, or when its turn ends. False = nowhere to deliver. */
    readonly nudge: (address: string, text: string, from: string) => boolean | NudgeOutcome | Promise<boolean | NudgeOutcome>;
    readonly now: () => number;
    readonly schedule: (fn: () => void, ms: number) => () => void;
    /** SAFE MODE (Tynn #386): while on, no scheduled task is armed or fired; Run now is the person's and still runs. */
    readonly safeMode?: () => boolean;
    /**
     * THE WORKSPACE'S VERDICT, READ WHEN IT ACTS (Tynn #364): a task of a workspace not trusted is not armed, and a fire or a
     * Run now is held, kept with why. Absent = trusted.
     */
    readonly trust?: (workspaceId: string) => 'trusted' | 'untrusted' | 'unread';
}

export class ProcessScheduler implements HeldClock {
    readonly #deps: ProcessSchedulerDeps;
    #cancel: (() => void) | null = null;
    /** Stopped for good ("Shut down everything", P5a.3): nothing is armed, fired or run from here. */
    #stopped = false;
    /** An update or a quit is on (Tynn #1535): nothing fires; what came due is made up for, once, after it. */
    #held = false;
    /** When each task last fired here: what came due before that is not made up for beside it. */
    readonly #fired = new Map<string, number>();
    #tellFired: (id: string, at: number) => void = () => undefined;
    /** Command runs in flight: the task id → its run's start, settled when the supervisor reports its exit. */
    readonly #inFlight = new Map<string, { at: number; done: Promise<void>; finish: () => void }>();
    /** Outcome writes not yet on disk (and not yet told to the book's listeners) — `settled()` waits for these too. */
    readonly #recording = new Set<Promise<void>>();

    constructor(deps: ProcessSchedulerDeps) {
        this.#deps = deps;
        deps.book.onChange(() => this.plan());
        deps.supervisor.onChange((s) => this.#exited(s));
    }

    /** Aim the one timer at the nearest due among enabled, awake scheduled tasks; nothing armed = no timer. */
    plan(): void {
        this.#cancel?.();
        this.#cancel = null;
        if (this.#stopped || this.#held) return;
        // SAFE MODE (Tynn #386): no scheduled task is armed; leaving plans again (genie-host). Run now is the person's.
        if (this.#deps.safeMode?.() === true) return; // safe mode holds
        const now = this.#deps.now();
        let at: number | null = null;
        let due: string[] = [];
        for (const p of this.#deps.book.scheduledTasks()) {
            if (!p.wanted || this.#deps.asleep(p.workspaceId) || this.#untrusted(p.workspaceId)) continue;
            const t = nextCronAfter(p.schedule!.cron, now, undefined);
            if (t === null) continue;
            if (at === null || t < at) { at = t; due = [p.id]; } else if (t === at) due.push(p.id);
        }
        if (at === null) return;
        const target = at;
        const ids = due;
        this.#cancel = this.#deps.schedule(() => this.#fire(ids, target), Math.max(0, target - now));
    }

    hold(): void { this.#held = true; this.plan(); }

    onFired(tell: (id: string, at: number) => void): void { this.#tellFired = tell; }

    release(): void { this.#held = false; this.plan(); }

    /** The tasks that came due while nothing could fire, each once however often it did (Tynn #1535). */
    makeUp(since: number, _landed: readonly unknown[] = [], fired: Fired = new Map()): void {
        if (this.#stopped || this.#deps.safeMode?.() === true) return;
        const now = this.#deps.now();
        this.#runAll(this.#deps.book.scheduledTasks().filter((p) => {
            if (!p.wanted || this.#deps.asleep(p.workspaceId) || this.#untrusted(p.workspaceId)) return false;
            const at = nextCronAfter(p.schedule!.cron, Math.max(since, this.#fired.get(p.id) ?? since, fired.get(p.id) ?? since), undefined);
            return at !== null && at <= now;
        }));
    }

    /** Run a task once, now — enabled or paused. Answers what happened ('started' = a command is running). */
    async runNow(id: string): Promise<RunNowResult> {
        const p = this.#deps.book.scheduledTasks().find((x) => x.id === id);
        if (!p) throw new Error(`no scheduled task ${id}`);
        if (this.#stopped || this.#held) return 'held';
        return this.#run(p);
    }

    /**
     * Resolves when no command run is in flight AND every run's outcome is written (and told to the book's listeners).
     *
     * genie#1250: this used to wait on `#inFlight` alone, and a run leaves `#inFlight` the moment its exit is seen,
     * BEFORE its outcome is written. So it resolved with the write still to come (a timer-fired nudge's write was never
     * tracked at all). In the tests the late write told its book's listeners after the test had ended, and that test's
     * scheduler re-planned, arming a timer inside the NEXT test (PR #1247's CI). Whoever awaits this now gets a finished run.
     */
    async settled(): Promise<void> {
        while (this.#inFlight.size > 0 || this.#recording.size > 0) {
            await Promise.all([...[...this.#inFlight.values()].map((r) => r.done), ...this.#recording]);
        }
    }

    /** Stop for good — "Shut down everything" (host-shutdown.ts): the timer cancelled, and a fire already due runs nothing. */
    stop(): void {
        this.#stopped = true;
        this.#cancel?.();
        this.#cancel = null;
    }

    #fire(ids: readonly string[], slot: number): void {
        this.#cancel = null;
        if (this.#stopped || this.#deps.safeMode?.() === true) return;
        const tasks = this.#deps.book.scheduledTasks().filter((p) => ids.includes(p.id) && p.wanted);
        // Re-plan FIRST, so the next due is held whatever the runs do.
        this.plan();
        this.#runAll(tasks, slot);
    }

    #runAll(tasks: readonly KeptProcess[], slot = this.#deps.now()): void {
        // The timer may come a moment before the slot it was set for.
        const at = Math.max(slot, this.#deps.now());
        for (const p of tasks) { this.#fired.set(p.id, at); this.#tellFired(p.id, at); }
        for (const p of tasks) void this.#run(p).catch((error: unknown) => console.error(`[genie] scheduled task ${p.name}: ${error instanceof Error ? error.message : String(error)}`));
    }

    #untrusted(workspaceId: string): boolean {
        return this.#deps.trust?.(workspaceId) === 'untrusted';
    }

    async #run(p: KeptProcess): Promise<RunNowResult> {
        if (this.#deps.asleep(p.workspaceId)) return 'held';
        const at = this.#deps.now();
        // Not trusted now (Tynn #364): nothing runs, and the run is kept saying why.
        if (this.#untrusted(p.workspaceId)) {
            await this.#record(p.id, { at, endedAt: at, status: 'skipped', reason: UNTRUSTED_REASON });
            return 'held';
        }
        const schedule = p.schedule!;
        const live = this.#deps.supervisor.status(p.id);
        if (this.#inFlight.has(p.id) || live?.state === 'running' || live?.state === 'restarting') {
            await this.#record(p.id, { at, endedAt: at, status: 'skipped', reason: 'its previous run was still running, so this one did not start' });
            return 'skipped';
        }
        if (schedule.kind === 'agent-nudge') {
            // In flight from the moment it fires: the nudge may answer later (the agent host's promise, the host split),
            // and `settled()` must still cover the run and its write (genie#1250).
            let finishNudge!: () => void;
            const nudged = new Promise<void>((r) => { finishNudge = r; });
            this.#inFlight.set(p.id, { at, done: nudged, finish: finishNudge });
            try {
                const prompt = schedule.prompt ?? '';
                let outcome: NudgeOutcome;
                try {
                    const answer = await this.#deps.nudge(schedule.agent ?? '', prompt, p.name);
                    outcome = answer === true ? { ok: true } : answer === false ? { ok: false, reason: `${schedule.agent ?? 'the agent'} could not take it (Genie had nowhere to deliver it)` } : answer;
                } catch (error) {
                    outcome = { ok: false, reason: `the delivery failed: ${error instanceof Error ? error.message : String(error)}` };
                }
                const ended = this.#deps.now();
                await this.#record(p.id, outcome.ok
                    ? { at, endedAt: ended, status: 'ok', sent: prompt }
                    : { at, endedAt: ended, status: outcome.kept ? 'skipped' : 'failed', reason: outcome.reason, sent: prompt });
                return outcome.ok ? 'ok' : outcome.kept ? 'held' : 'failed';
            } finally {
                this.#inFlight.delete(p.id);
                finishNudge();
            }
        }
        let finish!: () => void;
        const done = new Promise<void>((r) => { finish = r; });
        this.#inFlight.set(p.id, { at, done, finish });
        try {
            const env = { ...this.#deps.envFor(p.workspaceId), ...(this.#deps.appEnv?.({ kind: 'process', id: p.id, name: p.name, workspaceId: p.workspaceId }) ?? {}) };
            this.#deps.supervisor.start({ id: p.id, workspaceId: p.workspaceId, name: p.name, command: p.command, cwd: p.cwd, restart: 'never', ...(Object.keys(env).length > 0 ? { env: { ...env } } : {}) });
        } catch (error) {
            this.#inFlight.delete(p.id);
            finish();
            await this.#record(p.id, { at, endedAt: this.#deps.now(), status: 'failed', reason: `it could not start: ${error instanceof Error ? error.message : String(error)}` });
            throw error;
        }
        return 'started';
    }

    #exited(s: ProcessStatus): void {
        const run = this.#inFlight.get(s.id);
        if (!run) return;
        if (s.state !== 'exited' && s.state !== 'failed' && s.state !== 'stopped') return;
        this.#inFlight.delete(s.id);
        const status: LastRunStatus = s.state === 'exited' && s.exitCode === 0 ? 'ok' : 'failed';
        const reason = status === 'ok' ? null
            : s.state === 'stopped' ? 'it was stopped before it finished'
            : s.state === 'failed' ? (s.reason ?? 'it failed to run')
            : `exited with code ${s.exitCode ?? 'unknown'}`;
        void this.#record(s.id, { at: run.at, endedAt: this.#deps.now(), status, ...(reason === null ? {} : { reason }) }).finally(() => run.finish());
    }

    /** Every outcome write is tracked until it has landed, so `settled()` covers it whichever path started it. */
    #record(id: string, run: ScheduledRun): Promise<void> {
        const write: Promise<void> = this.#deps.book.recordScheduledRun(id, run).catch(() => {}).finally(() => { this.#recording.delete(write); });
        this.#recording.add(write);
        return write;
    }
}
