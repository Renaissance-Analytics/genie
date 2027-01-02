/**
 * Safe points before an upgrade or quit (Tynn #616). No handoff file is required: the existing
 * shutdown record restores each session once. An idle agent is safe immediately; a working one
 * gets a notice and may finish its turn or acknowledge early. The deadline is fleet-wide.
 *
 * READY MEANS STOPPED (Tynn #1535), where the caller gives `end` (the whole host's drain, never a CLI update's or a move's): Claude
 * starts a reply by itself when a background task or a helper of its ends, whatever Genie holds, so an agent that was ready began again
 * and was cut later. Its session is ended as soon as it is ready: its reply is over, or it gave its thumbsUp. One with only background
 * work gets no notice and is ended too; an idle one with nothing in the background can start nothing, and stays until the common stop.
 * Never in the middle of a tool call, its own or a helper's (a push, a file edit), for up to {@link OPEN_CALL_WAIT_MS}.
 */
export type ShutdownReason = 'upgrade' | 'quit';
export interface ShutdownAgent { readonly id: string; readonly name: string; readonly running: boolean; readonly inTurn: boolean;
    /** It has work in the background, so its provider may start a reply by itself. */
    readonly background?: boolean;
    /** Tool calls under way, its own and its helpers'. */
    readonly openCalls?: number; }
export interface AgentDrainProgress { readonly waiting: readonly { id: string; name: string }[]; readonly deadline: number;
    /** How many are ready: idle, or stopped already. Only where agents are ended when they are ready. */
    readonly ready?: number;
    /** The workspaces on their way to another folder, which are waited for before the agents, without a limit (Tynn #1778). */
    readonly moving?: readonly string[];
    /** Whether those moves can be cancelled from here; `asked`: they were. Absent from an older host, which would take a cancel for "go on now". */
    readonly movesCancel?: boolean | 'asked'; }
/** An agent whose session was ended before the common stop; `interrupted`: in the middle of a turn. */
export interface EndedAgent { readonly id: string; readonly interrupted: boolean }
export interface AgentDrainOutcome { readonly interrupted: readonly { id: string; name: string }[]; readonly forced: boolean; readonly timedOut: boolean; }
export interface AgentDrainDeps {
    readonly agents: () => readonly ShutdownAgent[];
    readonly notify: (id: string, text: string) => void;
    readonly hold?: () => void;
    readonly release?: () => void;
    /** End this agent's session now: it is ready. Absent = every session stays until the caller stops them. */
    readonly end?: (id: string, interrupted: boolean) => void;
    /** The wait was called off: start the ones that were ended again. */
    readonly restart?: (ended: readonly EndedAgent[]) => void;
    readonly now?: () => number;
}
export const AGENT_DRAIN_WAIT_MS = 120_000;
/** How long a tool call under way may hold back the end of an agent that is ready. */
export const OPEN_CALL_WAIT_MS = 20_000;
interface Wait {
    /** Ready, and not stopped yet: since when. */
    leaving: Map<string, number>;
    ready: number;
    waiting: Map<string, { id: string; name: string }>;
    deadline: number;
    progress: (state: AgentDrainProgress) => void;
    resolve: (outcome: AgentDrainOutcome) => void;
    timer: ReturnType<typeof setTimeout> | null;
    bound: ReturnType<typeof setTimeout> | null;
}
export class AgentShutdownDrain {
    readonly #deps: AgentDrainDeps;
    #result: Promise<AgentDrainOutcome> | null = null;
    #finished = false;
    #forceRequested = false;
    #held = false;
    #ended: readonly EndedAgent[] = [];
    #active: Wait | null = null;

    constructor(deps: AgentDrainDeps) { this.#deps = deps; }

    /** Recovery only: keep work held at a natural safe point until shutdown commits or fails. */
    release(): void {
        if (this.#active) this.#finish(false, false);
        this.#result = null;
        this.#forceRequested = false;
        this.#finished = false;
        if (this.#held) {
            this.#held = false;
            this.#deps.release?.();
        }
        const ended = this.#ended;
        this.#ended = [];
        if (ended.length > 0) this.#deps.restart?.(ended);
    }

    /** The agents ended because they were ready: they come back after the restart as every other one does. */
    ended(): readonly EndedAgent[] { return this.#ended; }

    /** One of them does not come back after all: the person stopped it in the wait. */
    drop(id: string): void { this.#ended = this.#ended.filter((a) => a.id !== id); }
    /** It does: started again after that, or stopped still when another wait began. */
    add(agent: EndedAgent): void { this.#ended = [...this.#ended.filter((a) => a.id !== agent.id), agent]; }

    /** Whom the wait is for now, and how many are ready; `null` = no wait is on. */
    now(): { readonly waiting: readonly { id: string; name: string }[]; readonly ready: number } | null {
        return this.#active === null ? null : { waiting: [...this.#active.waiting.values()], ready: this.#active.ready };
    }

    begin(reason: ShutdownReason, progress: (state: AgentDrainProgress) => void): Promise<AgentDrainOutcome> {
        if (this.#result) return this.#result;
        this.#finished = false;
        let working: readonly ShutdownAgent[] = [];
        try { working = this.#deps.agents().filter((a) => a.running && a.inTurn); } catch { /* unreadable is not a reason to hang shutdown */ }
        const deadline = this.#now() + AGENT_DRAIN_WAIT_MS;
        const result = new Promise<AgentDrainOutcome>((resolve) => {
            this.#active = { leaving: new Map(), ready: 0, waiting: new Map(working.map(({ id, name }) => [id, { id, name }])), deadline, progress, resolve, timer: null, bound: null };
        });
        this.#result = result;
        // The bound is an elapsed timer too: a wall-clock correction cannot lengthen the wait.
        this.#active!.bound = setTimeout(() => this.#finish(false, true), AGENT_DRAIN_WAIT_MS);
        // A notice never interrupts a tool or cancels a turn. Providers that cannot steer may queue
        // it; a natural turn end is sufficient. Hold subsequent work after offering these notices.
        for (const agent of working) {
            try {
                this.#deps.notify(agent.id, `Genie is about to ${reason === 'upgrade' ? 'upgrade' : 'quit'}. Finish your current turn at a safe point; do not start new work. If you are ready sooner, call thumbsUp with reason "shutdown". Genie waits up to 120 seconds, then stops remaining turns and restores your session after restart.`);
            } catch { /* an unreachable agent still has the same bound and remains visible */ }
        }
        this.#held = true;
        try { this.#deps.hold?.(); } catch { this.#finish(false, false); return result; }
        if (this.#forceRequested) { this.#finish(true, false); return result; }
        this.#tick();
        return result;
    }

    acknowledge(id: string): boolean {
        const active = this.#active;
        if (!active || active.leaving.has(id)) return false;
        if (this.#deps.end && active.waiting.has(id)) active.leaving.set(id, this.#now());
        else if (!active.waiting.delete(id)) return false;
        this.#tick();
        return true;
    }

    force(): boolean {
        if (!this.#active) {
            // The button can arrive while the installer helper is being prepared, before begin.
            // A late duplicate after completion must not arm an unrelated future shutdown.
            if (this.#finished) return false;
            this.#forceRequested = true;
            return true;
        }
        this.#finish(true, false);
        return true;
    }

    #now(): number { return (this.#deps.now ?? Date.now)(); }

    #tick(): void {
        const active = this.#active;
        if (!active) return;
        if (active.timer !== null) { clearTimeout(active.timer); active.timer = null; }
        let live: Map<string, ShutdownAgent>;
        try { live = new Map(this.#deps.agents().map((a) => [a.id, a])); }
        catch { this.#finish(false, false); return; }
        for (const id of active.waiting.keys()) {
            const agent = live.get(id);
            if (!agent?.running || (!this.#deps.end && !agent.inTurn)) { active.waiting.delete(id); active.leaving.delete(id); }
        }
        if (this.#deps.end) this.#endReady(active, live);
        try { active.progress({ waiting: [...active.waiting.values()], deadline: active.deadline, ...(this.#deps.end ? { ready: active.ready } : {}) }); }
        catch { /* a failed observer never owns the promise or its deadline */ }
        if (this.#active !== active) return; // An observer may have cancelled/forced this wait.
        if (active.waiting.size === 0) { this.#finish(false, false); return; }
        if (this.#now() >= active.deadline) { this.#finish(false, true); return; }
        active.timer = setTimeout(() => this.#tick(), Math.min(250, active.deadline - this.#now()));
    }

    /** Ends whoever is ready (`end`), and counts them; whom a tool call holds back stays among those the wait is for. */
    #endReady(active: Wait, live: ReadonlyMap<string, ShutdownAgent>): void {
        const now = this.#now();
        let idle = 0;
        for (const agent of live.values()) {
            const { id, name, inTurn } = agent;
            if (!agent.running) continue;
            // Asked to finish, and still in that turn.
            if (active.waiting.has(id) && inTurn && !active.leaving.has(id)) continue;
            if (!active.waiting.has(id) && !inTurn && agent.background !== true) { idle += 1; continue; }
            // Ready; or its provider began a reply after the notice, or has background work that would let it.
            if (!active.leaving.has(id)) active.leaving.set(id, now);
            if (!active.waiting.has(id)) active.waiting.set(id, { id, name });
            if ((agent.openCalls ?? 0) > 0 && now - active.leaving.get(id)! < OPEN_CALL_WAIT_MS) continue;
            active.waiting.delete(id);
            active.leaving.delete(id);
            try { this.#deps.end!(id, inTurn); } catch { idle += 1; continue; /* it is stopped with all the others */ }
            this.#ended = [...this.#ended.filter((a) => a.id !== id), { id, interrupted: inTurn }];
        }
        active.ready = idle + this.#ended.length;
    }

    #finish(forced: boolean, timedOut: boolean): void {
        const active = this.#active;
        if (!active) return;
        this.#active = null;
        this.#result = null;
        this.#finished = true;
        this.#forceRequested = false;
        if (active.timer !== null) clearTimeout(active.timer);
        if (active.bound !== null) clearTimeout(active.bound);
        // Even a thumb is an early acknowledgement, not a claim that inTurn is false. Record the
        // actual turns about to be stopped, so the existing restart path resumes exactly those.
        let interrupted: AgentDrainOutcome['interrupted'] = [];
        const cut = new Set(this.#ended.filter((a) => a.interrupted).map((a) => a.id));
        try { interrupted = this.#deps.agents().filter((a) => (a.running && a.inTurn) || cut.has(a.id)).map(({ id, name }) => ({ id, name })); }
        catch { /* the roster could not be read; resolve, without inventing interrupted identities */ }
        active.resolve({ interrupted, forced, timedOut });
    }
}
