import { isBuiltinFlowId } from '../core/builtin-flows.js';
import type { BuiltinFlows } from './builtin-flows.js';
import type { StopAnswer } from './flow-scheduler.js';
import type { Actor, ArmResult, FlowRecord, FlowRun, FlowStore } from './flow-store.js';
import type { FlowScheduler } from './flow-scheduler.js';
import { schedulesIn } from './flow-store.js';

/**
 * FLOWS, GENIE-HOST'S (the host split, P3.3d: plan §11e). The flows file, the scheduler, the runner and the file triggers
 * live in the host, so an armed flow fires on the host's clock — its prompts reach the host's sessions, its commands the
 * host's supervisor, its tool steps the host's tools — with no window. A window (the canvas editor, the Flows tab, the
 * Deck's "flows running") reads every flow from a replica and edits, arms and runs them through the host.
 */

export interface FlowsDump {
    /** Each flow, and why it is held when its workspace is not trusted now (`held`, Tynn #364). */
    readonly flows: readonly FlowRecord[];
    readonly inFlight: number;
}

export interface FlowsServiceOptions {
    /** Why a workspace's flows are held now (Tynn #364: "held: workspace not trusted"), or `null`. Absent = none is. */
    readonly held?: (workspaceId: string) => string | null;
}

export type FlowsEvent = { readonly kind: 'dump'; readonly dump: FlowsDump } | { readonly kind: 'run'; readonly flowId: string; readonly run: FlowRun };

const WINDOW_CALLS = new Set(['create', 'update', 'arm', 'disarm', 'remove', 'runNow', 'stopRun']);

/** An agent actor as it crossed the process boundary, checked field by field; anything else is not one. */
function agentActor(v: unknown): Actor | null {
    const a = v as { kind?: unknown; id?: unknown; name?: unknown } | null;
    return a !== null && typeof a === 'object' && a.kind === 'agent' && typeof a.id === 'string' && typeof a.name === 'string' ? { kind: 'agent', id: a.id, name: a.name } : null;
}

/** The flows as a window, compose and the `flows` tool use them: the store itself, or the host's through the replica. */
export type FlowsApi = Pick<FlowsReplica, 'get' | 'list' | 'schedules' | 'create' | 'update' | 'arm' | 'disarm' | 'remove' | 'onChange' | 'onRun'>;
/** The scheduler as a window uses it: run one now, and how many are running (the Deck's signal). */
export type FlowSchedulerApi = Pick<FlowsReplica, 'runNow' | 'inFlightCount' | 'stopRun'>;

export class FlowsService {
    #store: FlowStore | null = null;
    #scheduler: FlowScheduler | null = null;
    /** The Flows Genie brings (Tynn #513): counted as running here, and in no list a window or a tool can change. */
    #builtins: BuiltinFlows | null = null;
    readonly #listeners = new Set<(event: FlowsEvent) => void>();
    readonly #held: ((workspaceId: string) => string | null) | undefined;

    /** Served at once; the flows are attached when they open (genie-host opens them at the first window's v1 import). */
    constructor(parts?: { store: FlowStore; scheduler: FlowScheduler; builtins?: BuiltinFlows }, options: FlowsServiceOptions = {}) {
        this.#held = options.held;
        if (parts) this.attach(parts);
    }

    /** What the flows' status reads moved (a workspace's verdict, Tynn #364): every window is told again. */
    changed(): void {
        if (this.#store) this.#emit({ kind: 'dump', dump: this.dump() });
    }

    /** Null until the flows are open. */
    builtins(): BuiltinFlows | null { return this.#builtins; }

    attach(parts: { store: FlowStore; scheduler: FlowScheduler; builtins?: BuiltinFlows }): void {
        this.#store = parts.store;
        this.#scheduler = parts.scheduler;
        this.#builtins = parts.builtins ?? null;
        parts.builtins?.onChange(() => this.changed());
        parts.store.onChange(() => this.#emit({ kind: 'dump', dump: this.dump() }));
        parts.store.onRun((flowId, run) => this.#emit({ kind: 'run', flowId, run }));
        this.#emit({ kind: 'dump', dump: this.dump() });
    }

    dump(): FlowsDump {
        const flows = (this.#store?.list() ?? []).map((flow) => {
            const held = this.#held?.(flow.workspaceId) ?? null;
            return held === null ? flow : { ...flow, held };
        });
        return { flows, inFlight: (this.#scheduler?.inFlightCount() ?? 0) + (this.#builtins?.inFlightCount() ?? 0) };
    }

    onEvent(listener: (event: FlowsEvent) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    async call(method: string, args: readonly unknown[]): Promise<unknown> {
        if (!WINDOW_CALLS.has(method)) throw new Error(`a window cannot call flows.${method}`);
        if (!this.#store || !this.#scheduler) throw new Error('the flows are still opening; try again in a moment');
        // The one door of every window, client and agent's `flows` tool: what Genie brings is not theirs to change, arm or run here.
        if (typeof args[0] === 'string' && isBuiltinFlowId(args[0])) throw new Error('that Flow is built into Genie: it cannot be changed, armed or run from here');
        // Who pressed it (Tynn #839): an agent's Run now names the agent (the MCP tool, through genie-host); anything else is the person's.
        if (method === 'runNow') return this.#scheduler.runNow(String(args[0]), agentActor(args[1]) ?? { kind: 'user' });
        // A window is the PERSON's (Tynn #833): its Stop is theirs, whatever it says.
        if (method === 'stopRun') return this.#scheduler.stopRun(String(args[0]), { kind: 'user' });
        if (method === 'arm' || method === 'disarm' || method === 'remove') {
            if (!this.#store.get(String(args[0]))) throw new Error(`no flow ${String(args[0])}`);
        }
        return (this.#store as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!(...args);
    }

    /** Stop a run as `by` — the host's own callers (the agents' `flows` tool decides who may, Tynn #833). */
    async stopRun(id: string, by: Actor): Promise<StopAnswer> {
        if (!this.#scheduler) return { ok: false, reason: 'the flows are still opening; nothing was stopped' };
        return this.#scheduler.stopRun(id, by);
    }

    #emit(event: FlowsEvent): void {
        for (const l of [...this.#listeners]) {
            try { l(event); } catch { /* one window's listener never costs another's */ }
        }
    }
}

/** genie-host's flows, as a window reads and drives them (P3.3d). Reads synchronous; every change the host's. */
export class FlowsReplica {
    #dump: FlowsDump = { flows: [], inFlight: 0 };
    readonly #changeListeners = new Set<() => void>();
    readonly #runListeners = new Set<(flowId: string, run: FlowRun) => void>();
    readonly #call: (method: string, args: readonly unknown[]) => Promise<unknown>;

    constructor(call: (method: string, args: readonly unknown[]) => Promise<unknown>) {
        this.#call = call;
    }

    apply(event: FlowsEvent): void {
        if (event.kind === 'dump') {
            this.#dump = event.dump;
            for (const l of [...this.#changeListeners]) l();
            return;
        }
        for (const l of [...this.#runListeners]) l(event.flowId, event.run);
    }

    get(id: string): FlowRecord | null { return this.#dump.flows.find((f) => f.id === id) ?? null; }
    list(workspaceId?: string): FlowRecord[] { return this.#dump.flows.filter((f) => workspaceId === undefined || f.workspaceId === workspaceId); }
    /** A flow's workspace (Tynn #1057: the workspace a run's sound is cued on); `null` = not a flow here. */
    workspaceOf(flowId: string): string | null { return this.#dump.flows.find((f) => f.id === flowId)?.workspaceId ?? null; }
    /** The flow's name, as its record says it (Tynn #1134: a run's sound names it). */
    nameOf(flowId: string): string | null { return this.#dump.flows.find((f) => f.id === flowId)?.name ?? null; }
    inFlightCount(): number { return this.#dump.inFlight; }
    /** A flow's schedules, read from its document as the store reads them. */
    schedules(id: string): ReturnType<FlowStore['schedules']> { const flow = this.get(id); return flow ? schedulesIn(flow.document) : []; }

    async create(input: { workspaceId: string; name: string; document: unknown; by: Actor; armed?: boolean }): Promise<FlowRecord> { return (await this.#call('create', [input])) as FlowRecord; }
    async update(id: string, patch: { name?: string; document?: unknown }, by: Actor): Promise<FlowRecord> { return (await this.#call('update', [id, patch, by])) as FlowRecord; }
    async arm(id: string, by: Actor): Promise<ArmResult> { return (await this.#call('arm', [id, by])) as ArmResult; }
    async disarm(id: string, by: Actor): Promise<FlowRecord> { return (await this.#call('disarm', [id, by])) as FlowRecord; }
    async remove(id: string): Promise<boolean> { return (await this.#call('remove', [id])) as boolean; }
    async runNow(id: string, by?: Actor): Promise<FlowRun> { return (await this.#call('runNow', by && by.kind === 'agent' ? [id, by] : [id])) as FlowRun; }
    /** The person's Stop on the flow's run in flight (Tynn #833): a window's call is always the person's. */
    async stopRun(id: string, _by: Actor = { kind: 'user' }): Promise<StopAnswer> { return (await this.#call('stopRun', [id])) as StopAnswer; }

    onChange(listener: () => void): () => void {
        this.#changeListeners.add(listener);
        return () => { this.#changeListeners.delete(listener); };
    }

    onRun(listener: (flowId: string, run: FlowRun) => void): () => void {
        this.#runListeners.add(listener);
        return () => { this.#runListeners.delete(listener); };
    }
}
