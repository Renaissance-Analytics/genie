import type { TimeInText } from '../core/timed-text.js';
import type { Fired, HeldClock } from './update-hold.js';
import { nextCronAfter } from '../core/cron.js';
import { matchesFileTrigger, type FileAddedProps, type FileTriggerConfig } from '../core/file-trigger.js';
import type { NodeOutcome } from '../core/flow-canvas.js';
import type { RunObserver, RunResume } from './flow-runner.js';
import { mergeStep, type FlowRunStepDetail } from '../core/flow-run-review.js';
import type { Actor, FileFired, FlowRecord, FlowRun, FlowRunStep, FlowStore, MailFired, RunOutcome, Schedule } from './flow-store.js';
import { matchesOutsideMailTrigger, type OutsideMailProps, type OutsideMailTriggerConfig } from '../core/outside-comms.js';

/**
 * FLOWS (§6.6) — the scheduler. ONE timer, set to the nearest due among the ARMED flows'
 * schedule triggers; when it fires, EVERY armed flow due at that instant runs and the timer is set
 * again. Never a poll: nothing ticks, nothing scans on an interval. The store's `onChange` is what
 * re-plans — an arm, a disarm, a document edit, a removal.
 *
 * ## One timer, every flow due at it
 *
 * The timer is one; the flows it fires are all of those due at its instant. Two flows on `* * * * *`
 * are due at the same minute, and both run — the timer is a wake-up, not a choice of which flow wins.
 * (Before this, the timer held ONE flow: the first armed flow in the store's order took every tie, so
 * a second flow on the same schedule was armed and never ran — the Windows acceptance's 2b, 2026-10-15.)
 * A flow with several triggers due at the same instant runs once, from the first of them.
 *
 * ## Every run has an outcome (hosting ship line P4)
 *
 * `run` executes the flow (flow-runner.ts in production) and answers what happened: it RAN, it
 * FAILED with a reason, or it was HELD back with why. A run that throws is a failure with the
 * error's words. Whatever happens is recorded on the flow (`FlowStore.recordRun`), and none of it
 * stops the schedule: the next due is planned first, because a flow that silently stops firing
 * after one bad night is the failure a scheduler exists to prevent.
 *
 * ## Never two copies of one flow
 *
 * A flow whose previous run is still going when it is due again (or when the person presses Run now)
 * is HELD back and says so, rather than starting a second copy beside the first — Genie 1's overlap
 * guard. Different flows run side by side.
 *
 * ## Missed runs are not caught up
 *
 * The next due is always computed forward from now. A Genie that was closed at 03:00 does not run
 * the nightly job at launch, as Genie 1 did not: a backlog firing at once is worse than a skipped night.
 *
 * ## One slot, one run (genie#1363)
 *
 * The timer fires the SLOT it was armed for, and a slot a flow has fired is never planned for that flow again.
 * Node runs timers on a MONOTONIC clock; "now" here is the WALL clock (`Date.now`), which can be stepped or slewed
 * against it. A timer can therefore wake while "now" still reads before its slot: the acceptance suite caught it in
 * 2 of 36 runs on omarchy-test. Re-planned from that "now", the cron's next instant was the slot that had just fired:
 * it was armed again, fired again, and the flow ran twice (or a `held` record was written beside the first). The cure
 * does not depend on why the clocks disagree, or by how much. So each flow's next due is
 * computed from the later of now and the last slot it fired. Late wakes plan forward from now, as above; the wall
 * clock set back after a fire does not repeat a slot that ran. The guard is per flow and kept in memory: a flow
 * that has not fired a slot still runs at it, and a relaunch plans from the clock as it reads.
 *
 * Genie 1 had the same exposure: its `fire()` re-armed `nextFireAfter(expr, new Date())` (process-scheduler.ts),
 * which rounds up to the minute after `from` — a guard against a LATE wake re-running the minute, not an early one.
 *
 * ## Nothing is written after it has settled (genie#1351)
 *
 * `settled()` — what a quit and a test await — waits for every record the scheduler starts, a held one too, not
 * only the runs in flight. `stop()` cancels the timer for good at a quit. A record that cannot be written is
 * reported with the flow's name, never left as a rejection nobody holds.
 */

export type RunResult = { readonly outcome: 'ran' } | { readonly outcome: 'failed' | 'held'; readonly reason: string; readonly steps?: readonly FlowRunStep[] }
    | { readonly outcome: 'stopped'; readonly reason: string; readonly stoppedBy: string; readonly steps?: readonly FlowRunStep[] };

/** What a Stop answers (Tynn #833): it stopped the run, or why it did not (no run going). */
export type StopAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** How the scheduler can end a run it started (Tynn #833): aborted, with who stopped it. */
export interface RunControl {
    readonly signal: AbortSignal;
    /** Who stopped it, once it is stopped: `you` (the person) or an agent's name. */
    stoppedBy(): string | null;
}

/** What would have started a flow during a hold (Tynn #1535). */
export type Landed = { readonly file: FileAddedProps } | { readonly mail: OutsideMailProps };

export interface FlowSchedulerDeps {
    readonly store: FlowStore;
    readonly now: () => number;
    /** Run `fn` after `ms`; returns a cancel. Injected so tests drive time. */
    readonly schedule: (fn: () => void, ms: number) => () => void;
    /**
     * Execute one run of a flow. `trigger` is the schedule that fired, or the flow's first schedule for a
     * Run now (`null` when it has none). Answers the outcome; resolving with nothing means it ran.
     */
    readonly run: (flow: FlowRecord, trigger: Schedule | FileFired | MailFired | null, observer?: RunObserver, resume?: RunResume, control?: RunControl) => Promise<RunResult | void>;
    /** SAFE MODE (Tynn #386): while on, no schedule is armed, no file starts a flow and no interrupted run resumes. */
    readonly safeMode?: () => boolean;
    /**
     * THE WORKSPACE'S VERDICT, READ WHEN IT ACTS (Tynn #364): a flow of a workspace not trusted is not armed, a file starts
     * none of its flows, an interrupted run of its waits, and a Run now is held, recorded with why. Absent = trusted.
     */
    readonly trust?: (workspaceId: string) => 'trusted' | 'untrusted' | 'unread';
}

/** Why a flow did not run (Tynn #364): its workspace is not trusted now. */
export const FLOW_UNTRUSTED_REASON = 'held: workspace not trusted';

export interface Due {
    readonly flowId: string;
    readonly at: number;
}

/** One flow due at the planned instant, with the trigger that makes it due. */
interface DueFlow {
    readonly flowId: string;
    readonly trigger: Schedule;
}

/** The planned instant and every armed flow due at it, in the store's order. */
interface Planned {
    readonly at: number;
    readonly flows: readonly DueFlow[];
}

export class FlowScheduler implements HeldClock {
    readonly #deps: FlowSchedulerDeps;
    #cancel: (() => void) | null = null;
    #next: Planned | null = null;
    /** The flows with a run in flight, each with that run. */
    readonly #running = new Map<string, Promise<FlowRun | null>>();
    /** Each run in flight's Stop (Tynn #833): its abort, and who stopped it. */
    readonly #controls = new Map<string, { controller: AbortController; by: string | null }>();
    /** Records being written outside a run (a held one): `settled()` waits for these too (genie#1351). */
    readonly #records = new Set<Promise<unknown>>();
    /** Each flow's latest slot the timer fired: never planned for that flow again (genie#1363). */
    readonly #fired = new Map<string, number>();
    #tellFired: (id: string, at: number) => void = () => undefined;
    #stopped = false;
    /** An update or a quit is on (Tynn #1535): since when, what landed meanwhile, and what lets the runs under way go on. */
    #held: { landed: Landed[]; told: () => void; on: Promise<void>; go: () => void } | null = null;
    readonly #offChange: () => void;

    constructor(deps: FlowSchedulerDeps) {
        this.#deps = deps;
        // Every change re-plans — an arm, a disarm, an edit, a removal, a recorded run (which leaves the due where it was).
        this.#offChange = deps.store.onChange(() => this.plan());
    }

    /** A QUIT: the timer is cancelled and nothing plans one again. Runs in flight are left to `settled()`. */
    /**
     * STOP A RUN (Tynn #833; the owner: "I should be able to stop a flow"). The run in flight is aborted: the runner ends
     * the step it is on at once (its command killed), nothing after it runs, and it is recorded `stopped` by `by`. Who may
     * stop it is the caller's to decide (the person always; an agent its own flow, or the person's with their approval).
     * Answers at once; the run's record follows. A run already stopped, or none going, answers so and does nothing.
     */
    async stopRun(flowId: string, by: Actor): Promise<StopAnswer> {
        const control = this.#controls.get(flowId);
        if (!control || !this.#running.has(flowId) || control.controller.signal.aborted) {
            return { ok: false, reason: 'no run of this flow is going (not running); nothing was stopped' };
        }
        control.by = by.kind === 'user' ? 'you' : by.name;
        control.controller.abort();
        return { ok: true };
    }

    stop(): void {
        this.#stopped = true;
        this.#offChange();
        this.#cancel?.();
        this.#cancel = null;
        this.#next = null;
    }

    /**
     * NO FLOW MOVES WHILE GENIE STOPS FOR AN UPDATE OR A QUIT (Tynn #1535): no schedule fires, a file or a message that would start a
     * flow is kept, and a run under way begins no further step (`mayStep`). `release` ends that here; the next host calls `makeUp`.
     */
    hold(landed: () => void): void {
        if (this.#held) return;
        let go!: () => void;
        const on = new Promise<void>((resolve) => { go = resolve; });
        this.#held = { landed: [], told: landed, on, go };
        this.plan();
    }

    /** What landed since the hold: the next host starts those flows. */
    kept(): readonly Landed[] { return this.#held?.landed ?? []; }

    release(): void {
        const held = this.#held;
        this.#held = null;
        held?.go();
        this.plan();
    }

    onFired(tell: (id: string, at: number) => void): void { this.#tellFired = tell; }

    /** `null` = a step may begin; else it waits for this. */
    mayStep(): Promise<void> | null { return this.#held?.on ?? null; }

    /** What came due or landed while no flow could run: each flow whose schedule came due runs ONCE, however often it did. */
    makeUp(since: number, landed: readonly Landed[] = [], fired: Fired = new Map()): void {
        if (this.#stopped || this.#deps.safeMode?.() === true) return;
        const now = this.#deps.now();
        for (const flow of this.#deps.store.list()) {
            if (!flow.armed || this.#untrusted(flow.workspaceId)) continue;
            const from = Math.max(since, this.#fired.get(flow.id) ?? since, fired.get(flow.id) ?? since);
            const due = this.#deps.store.schedules(flow.id).find((t) => { const at = nextCronAfter(t.cron, from, t.timezone); return at !== null && at <= now; });
            if (due) this.#startReported(flow, due, 'schedule');
        }
        for (const l of landed) if ('file' in l) this.fileAdded(l.file); else this.outsideMail(l.mail);
    }

    /** Compute the nearest due across armed flows — and every flow due at it — and hold exactly one timer for it. */
    plan(): void {
        this.#cancel?.();
        this.#cancel = null;
        this.#next = null;
        if (this.#stopped || this.#held) return;
        // SAFE MODE (Tynn #386): no schedule is armed; leaving plans again (genie-host), and Run now still runs.
        if (this.#deps.safeMode?.() === true) return; // safe mode holds
        const now = this.#deps.now();
        let at: number | null = null;
        let flows: DueFlow[] = [];
        for (const flow of this.#deps.store.list()) {
            if (!flow.armed || this.#untrusted(flow.workspaceId)) continue;
            // This flow's own nearest due: its first trigger at its earliest instant (one run per flow per instant).
            let mine: { at: number; trigger: Schedule } | null = null;
            // Strictly after the slot this flow last fired, even when the wall clock still reads before it (genie#1363).
            const from = Math.max(now, this.#fired.get(flow.id) ?? now);
            for (const trigger of this.#deps.store.schedules(flow.id)) {
                const t = nextCronAfter(trigger.cron, from, trigger.timezone);
                if (t !== null && (mine === null || t < mine.at)) mine = { at: t, trigger };
            }
            if (mine === null) continue;
            if (at === null || mine.at < at) {
                at = mine.at;
                flows = [{ flowId: flow.id, trigger: mine.trigger }];
            } else if (mine.at === at) {
                flows.push({ flowId: flow.id, trigger: mine.trigger });
            }
        }
        if (at !== null) {
            const due: Planned = { at, flows };
            this.#next = due;
            this.#cancel = this.#deps.schedule(() => this.#fire(due), Math.max(0, at - now));
        }
    }

    /** The nearest due: its instant and the first flow (in the store's order) due at it — every flow due then runs. */
    nextDue(): Due | null {
        return this.#next ? { flowId: this.#next.flows[0]!.flowId, at: this.#next.at } : null;
    }

    /**
     * AT LAUNCH: the runs Genie quit under whose interrupted steps are safe to run again (flow-store.ts `resumable`)
     * RESUME from those steps — the steps already done are not run again; their outputs are handed on as they were — and
     * are recorded `resumed` (genie#1204). The others were recorded stopped when the store opened.
     */
    async resumeInterrupted(): Promise<void> {
        // SAFE MODE: an interrupted run is KEPT as it is, and resumes at the next start out of safe mode.
        if (this.#deps.safeMode?.() === true) return;
        for (const flow of this.#deps.store.interrupted()) {
            const going = flow.inFlight!;
            // Not trusted now (Tynn #364): kept as it is, as safe mode keeps it, for a later start.
            if (this.#running.has(flow.id) || this.#untrusted(flow.workspaceId)) continue;
            const entry = going.entry;
            const schedule = entry ? this.#deps.store.schedules(flow.id).find((s) => s.nodeId === entry) ?? null : null;
            const trigger: Schedule | FileFired | MailFired | null = schedule ?? (entry && going.trigger === 'file' ? { nodeId: entry, file: { workspaceId: flow.workspaceId, path: '', relPath: going.file ?? '', name: '', extension: '', sizeBytes: 0 } }
                // Its outputs are kept and replayed, so only WHICH trigger is read from this (Tynn #1111): the message is not on disk twice.
                : entry && going.trigger === 'mail' ? { nodeId: entry, mail: { id: '', from: '', to: '', toAgentId: '', workspaceId: flow.workspaceId, station: '', text: '', sentAt: '' } } : null);
            const startedAt = Date.parse(going.at) || this.#deps.now();
            const run = this.#execute(flow, trigger, going.trigger, startedAt, { outputs: going.outputs ?? {} }).finally(() => {
                if (this.#running.get(flow.id) === run) this.#running.delete(flow.id);
            });
            this.#running.set(flow.id, run);
        }
    }

    /** How many flows are executing right now — the Deck's "N flows running" signal. */
    inFlightCount(): number {
        return this.#running.size;
    }

    /** Resolves when no run is in flight — what a host awaits before quitting, and what a test awaits. */
    async settled(): Promise<void> {
        while (this.#running.size > 0 || this.#records.size > 0) await Promise.allSettled([...this.#running.values(), ...this.#records]);
    }

    /**
     * The PERSON's Run now: one run of the flow, armed or not, recorded as `manual`. Answers the run as
     * recorded — `held` when the flow's previous run is still going. Throws for a flow that does not exist.
     */
    async runNow(flowId: string, by: Actor = { kind: 'user' }): Promise<FlowRun> {
        const flow = this.#deps.store.get(flowId);
        if (!flow) throw new Error(`no flow ${flowId}`);
        if (this.#held) throw new Error('Genie is updating or closing, so this flow did not start. Run it again once Genie is back.');
        const run = await this.#start(flow, this.#deps.store.schedules(flow.id)[0] ?? null, 'manual', by);
        if (!run) throw new Error(`flow ${flowId} was removed while it ran`);
        return run;
    }

    /**
     * A file landed (the file source, genie#1204): every ARMED flow with a `genie/file_added` trigger it matches runs
     * once — from that trigger, with the file — recorded as a `file` run naming it. A disarmed flow never does.
     * Answers whether any flow took it: the file source keeps watching one nothing took (genie#1361), so a file that
     * settled below a flow's minimum size and then grows past it is offered again.
     */
    fileAdded(event: FileAddedProps): boolean {
        // SAFE MODE: a file that lands starts no flow.
        if (this.#deps.safeMode?.() === true) return false;
        let taken = false;
        for (const flow of this.#deps.store.list()) {
            if (!flow.armed || this.#untrusted(flow.workspaceId)) continue;
            const hit = this.#deps.store.fileTriggers(flow.id).find((t) => matchesFileTrigger(t.config as unknown as FileTriggerConfig, event));
            if (!hit) continue;
            taken = true;
            if (this.#held) { this.#held.landed.push({ file: event }); this.#held.told(); break; }
            this.#startReported(flow, { nodeId: hit.nodeId, file: event }, 'file');
        }
        return taken;
    }

    /**
     * OUTSIDE MAIL (Tynn #1111): an agent on another workstation wrote to an agent here — every ARMED flow with a
     * `genie/outside_mail` trigger it matches (its Workspace is the recipient's) runs once, from that trigger, with the
     * message, recorded as a `mail` run. A disarmed flow, one of a workspace not trusted, and safe mode start nothing.
     * A flow never starts itself: its own mail stays on this workstation (mcp-tools.ts), so it has no `origin`. Answers whether
     * any flow took it.
     */
    outsideMail(mail: OutsideMailProps): boolean {
        if (this.#deps.safeMode?.() === true) return false;
        let taken = false;
        for (const flow of this.#deps.store.list()) {
            if (!flow.armed || this.#untrusted(flow.workspaceId)) continue;
            const hit = this.#deps.store.mailTriggers(flow.id).find((t) => matchesOutsideMailTrigger(t.config as OutsideMailTriggerConfig, mail));
            if (!hit) continue;
            taken = true;
            if (this.#held) { this.#held.landed.push({ mail }); this.#held.told(); break; }
            this.#startReported(flow, { nodeId: hit.nodeId, mail }, 'mail');
        }
        return taken;
    }

    #fire(due: Planned): void {
        this.#cancel = null;
        // This slot is spent for every flow it fires, BEFORE the re-plan: the timer can wake while the wall clock still
        // reads before the slot, and planning from that reading would arm the same slot again (genie#1363).
        for (const d of due.flows) { this.#fired.set(d.flowId, Math.max(due.at, this.#fired.get(d.flowId) ?? due.at)); this.#tellFired(d.flowId, due.at); }
        const flows = due.flows.map((d) => ({ flow: this.#deps.store.get(d.flowId), trigger: d.trigger }));
        // Replan FIRST, so the next due is held whatever the runs do — and so a slow run cannot
        // delay the schedule behind it.
        this.plan();
        // Every flow due at this instant, side by side: one's run never waits on, or replaces, another's.
        if (this.#deps.safeMode?.() === true) return;
        for (const { flow, trigger } of flows) {
            if (!flow || !flow.armed) continue;
            this.#startReported(flow, trigger, 'schedule');
        }
    }

    #untrusted(workspaceId: string): boolean {
        return this.#deps.trust?.(workspaceId) === 'untrusted';
    }

    /** Start a run nobody awaits (a fire, a file): a record that cannot be written is reported, never an unhandled rejection. */
    #startReported(flow: FlowRecord, trigger: Schedule | FileFired | MailFired, kind: FlowRun['trigger']): void {
        this.#start(flow, trigger, kind).catch((error: unknown) => {
            console.error(`[flows] "${flow.name}": the run could not be recorded: ${error instanceof Error ? error.message : String(error)}`);
        });
    }

    #start(flow: FlowRecord, trigger: Schedule | FileFired | MailFired | null, kind: FlowRun['trigger'], by?: Actor): Promise<FlowRun | null> {
        const startedBy = by ? { startedBy: by } : {};
        const startedAt = this.#deps.now();
        const file = trigger !== null && 'file' in trigger ? { file: trigger.file.relPath } : {};
        // Read now (Tynn #364): a workspace not trusted runs none of its flows, a fire due or a Run now; recorded saying why.
        if (this.#untrusted(flow.workspaceId)) {
            const held = this.#record(flow.id, { trigger: kind, outcome: 'held', reason: `${FLOW_UNTRUSTED_REASON}: "${flow.name}" did not run`, startedAt, ...file, ...startedBy });
            this.#records.add(held);
            const done = (): void => { this.#records.delete(held); };
            held.then(done, done);
            return held;
        }
        if (this.#running.has(flow.id)) {
            // A previous run whose prompt waits in an agent's queue (Tynn #704) is still going: this fire is not stacked behind it.
            const inFlightNodes = Object.values(this.#deps.store.get(flow.id)?.inFlight?.nodes ?? {});
            const queued = inFlightNodes.includes('queued');
            const paused = inFlightNodes.includes('paused');
            const held = this.#record(flow.id, { trigger: kind, outcome: 'held', reason: paused ? `the previous run of "${flow.name}" is paused at its agent's provider limit and goes on when it resets; this fire was not stacked behind it` : queued ? `the previous run of "${flow.name}" is still queued behind its agent's current turn; this fire was not stacked behind it` : `the previous run of "${flow.name}" is still going; this one was not started beside it`, startedAt, ...file, ...startedBy });
            this.#records.add(held);
            const done = (): void => { this.#records.delete(held); };
            held.then(done, done);
            return held;
        }
        const run = this.#execute(flow, trigger, kind, startedAt, undefined, by).finally(() => {
            if (this.#running.get(flow.id) === run) this.#running.delete(flow.id);
        });
        this.#running.set(flow.id, run);
        return run;
    }

    async #execute(flow: FlowRecord, trigger: Schedule | FileFired | MailFired | null, kind: FlowRun['trigger'], startedAt: number, resume?: RunResume, by?: Actor): Promise<FlowRun | null> {
        let result: { outcome: RunOutcome; reason?: string; steps?: readonly FlowRunStep[]; stoppedBy?: string };
        // THE RUN'S STOP (Tynn #833): what `stopRun` aborts, and who pressed it.
        const own = { controller: new AbortController(), by: null as string | null };
        this.#controls.set(flow.id, own);
        const control: RunControl = { signal: own.controller.signal, stoppedBy: () => own.by };
        // genie#1204: every node's outcome as the run goes — kept on disk while it is in flight, so a quit mid-run is
        // recorded at the next launch rather than lost — and the Log nodes' lines.
        let nodes: Record<string, NodeOutcome> = {};
        const log: string[] = [];
        /** The times in each of those lines, by its place. */
        const logTimes: (readonly TimeInText[])[] = [];
        const timeline = new Map<string, FlowRunStepDetail>();
        const outputs: Record<string, unknown> = { ...(resume?.outputs ?? {}) };
        const entry = trigger?.nodeId;
        const at = new Date(startedAt).toISOString();
        const fileOf = trigger !== null && 'file' in trigger ? { file: trigger.file.relPath } : {};
        let pause: { resumesAtMs: number | null; agentId: string; agent: string } | null = null;
        const observer: RunObserver = {
            nodes: (outcomes, notBegun = []) => {
                nodes = outcomes;
                void this.#deps.store.markInFlight(flow.id, { at, trigger: kind, ...fileOf, nodes: outcomes, ...(notBegun.length > 0 ? { notBegun } : {}), outputs: { ...outputs }, ...(entry ? { entry } : {}), ...(pause ? { pause } : {}) }).catch(() => {});
            },
            paused: (info) => { pause = info; },
            output: (nodeId, value) => { outputs[nodeId] = value; },
            log: (_nodeId, line, times = []) => { log.push(line); logTimes.push(times); },
            // Tynn #839: what each step did, folded as it goes, recorded with the run.
            step: (nodeId, patch) => { timeline.set(nodeId, mergeStep(timeline.get(nodeId) ?? { nodeId }, patch)); },
        };
        try {
            // Answering nothing means it ran (a run port with nothing to say about its outcome).
            const answered = (await this.#deps.run(flow, trigger, observer, resume, control)) as RunResult | undefined;
            result = answered ?? { outcome: 'ran' };
        } catch (error) {
            result = { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) };
        } finally {
            if (this.#controls.get(flow.id) === own) this.#controls.delete(flow.id);
        }
        return this.#record(flow.id, { trigger: kind, startedAt, ...result, ...fileOf, nodes, log, logTimes, timeline: [...timeline.values()], ...(by ? { startedBy: by } : {}), ...(resume ? { resumed: true } : {}) });
    }

    #record(flowId: string, run: { trigger: FlowRun['trigger']; outcome: RunOutcome; reason?: string; startedAt: number; file?: string; steps?: readonly FlowRunStep[]; nodes?: Readonly<Record<string, NodeOutcome>>; log?: readonly string[]; logTimes?: readonly (readonly TimeInText[])[]; resumed?: boolean; stoppedBy?: string; timeline?: readonly FlowRunStepDetail[]; startedBy?: Actor }): Promise<FlowRun | null> {
        return this.#deps.store.recordRun(flowId, run);
    }
}
