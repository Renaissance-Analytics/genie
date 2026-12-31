import type { AgentState } from './dashboard-view.js';
import { CRASH_LOOP_MS, type SafeModeView } from './safe-mode.js';

/**
 * STARTING WHAT SAFE MODE HELD DOWN (Tynn #841; the banner is SafeModeBanner.tsx). Safe mode's view says what was running;
 * the estate (the window's own snapshot) says where each thing belongs and how it is now. Both are read here: one list,
 * each thing once, by workspace, and one runner that starts many of them a few at a time.
 */
export type SafeModeKind = 'agent' | 'process' | 'site';
export type StartAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** What the window knows of the things safe mode names. Structural: the snapshot's own rows fit it. */
export interface SafeModeEstate {
    /** In the rail's order. */
    readonly workspaces: readonly { readonly id: string; readonly name: string; readonly color?: string | undefined }[];
    readonly agents: readonly { readonly id: string; readonly name: string; readonly workspaceId: string; readonly state: AgentState; readonly reason: string | null }[];
    readonly processes: readonly { readonly id: string; readonly name: string; readonly workspaceId: string; readonly state: 'running' | 'restarting' | 'stopped' | 'exited' | 'failed'; readonly exitCode?: number | null; readonly reason?: string | undefined; readonly command?: string | undefined }[];
    readonly sites: readonly { readonly id: string; readonly host: string; readonly workspaceId: string; readonly state: 'running' | 'starting' | 'restarting' | 'stopped' | 'exited' | 'failed' | 'external' | 'unservable'; readonly problem: string | null }[];
    /** Whether the agents have been read: until then one that is not listed is not known to be gone. */
    readonly agentsRead: boolean;
}
export const EMPTY_ESTATE: SafeModeEstate = { workspaces: [], agents: [], processes: [], sites: [], agentsRead: false };

export interface SafeModeItemRow {
    readonly key: string;
    readonly kind: SafeModeKind;
    readonly id: string;
    readonly name: string;
    /** `null` = the window does not know its workspace. */
    readonly workspaceId: string | null;
    /** Said beside the name only when another thing in its workspace has the same one. */
    readonly detail: string | null;
}
export interface SafeModeGroup {
    /** The workspace's id; `''` for what has none known. */
    readonly id: string;
    readonly name: string;
    readonly color?: string | undefined;
    readonly items: readonly SafeModeItemRow[];
}

/** What was running, each thing ONCE: agents, then processes, then sites. */
export function safeModeItems(view: SafeModeView, estate: SafeModeEstate): SafeModeItemRow[] {
    const out = new Map<string, SafeModeItemRow>();
    const add = (kind: SafeModeKind, id: string, name: string, workspaceId: string | null) => {
        const key = `${kind}:${id}`;
        if (!out.has(key)) out.set(key, { key, kind, id, name, workspaceId, detail: null });
    };
    for (const id of view.agents) {
        const a = estate.agents.find((x) => x.id === id);
        // Removed since, or its workspace is hibernated: a quit's record can name one, and no Start could reach it.
        if (!a && estate.agentsRead) continue;
        add('agent', id, a?.name ?? id, a?.workspaceId ?? null);
    }
    for (const p of view.processes) add('process', p.id, p.name, estate.processes.find((x) => x.id === p.id)?.workspaceId ?? null);
    for (const s of view.sites) add('site', s.id, s.name, estate.sites.find((x) => x.id === s.id)?.workspaceId ?? null);
    return [...out.values()];
}

/** By workspace, in the rail's order; what has no known workspace last. */
export function safeModeGroups(items: readonly SafeModeItemRow[], estate: SafeModeEstate): SafeModeGroup[] {
    const groups: SafeModeGroup[] = [];
    const known = new Set(estate.workspaces.map((w) => w.id));
    const push = (id: string, name: string, color: string | undefined, mine: readonly SafeModeItemRow[]) => {
        if (mine.length > 0) groups.push({ id, name, ...(color === undefined ? {} : { color }), items: withDetails(mine, estate) });
    };
    for (const w of estate.workspaces) push(w.id, w.name, w.color, items.filter((i) => i.workspaceId === w.id));
    push('', 'Other', undefined, items.filter((i) => i.workspaceId === null || !known.has(i.workspaceId)));
    return groups;
}

/** Two different things with one name say which is which: their kind, or, of one kind, the command each runs. */
function withDetails(items: readonly SafeModeItemRow[], estate: SafeModeEstate): SafeModeItemRow[] {
    const nameOf = (i: SafeModeItemRow) => i.name.trim().toLowerCase();
    return items.map((item) => {
        const twins = items.filter((x) => x !== item && nameOf(x) === nameOf(item));
        if (twins.length === 0) return item;
        if (twins.every((x) => x.kind !== item.kind)) return { ...item, detail: item.kind };
        const command = item.kind === 'process' ? estate.processes.find((p) => p.id === item.id)?.command : undefined;
        return { ...item, detail: command ?? item.kind };
    });
}

export type SafeModeLive = { readonly phase: 'up' | 'starting' | 'down' } | { readonly phase: 'failed'; readonly reason: string };

/** How one is NOW, whoever started it: its own Start, the Hosting tab, another window. */
export function safeModeLive(item: Pick<SafeModeItemRow, 'kind' | 'id'>, estate: SafeModeEstate): SafeModeLive {
    if (item.kind === 'agent') {
        const a = estate.agents.find((x) => x.id === item.id);
        if (!a || a.state === 'stopped') return { phase: 'down' };
        return a.state === 'broken' ? { phase: 'failed', reason: a.reason ?? 'It stopped with an error' } : { phase: 'up' };
    }
    if (item.kind === 'process') {
        const p = estate.processes.find((x) => x.id === item.id);
        // Ended with 0: it ran since Genie started, and is done.
        if (p?.state === 'running' || (p?.state === 'exited' && (p.exitCode ?? 0) === 0)) return { phase: 'up' };
        if (p?.state === 'restarting') return { phase: 'starting' };
        if (p?.state === 'failed' || p?.state === 'exited') return { phase: 'failed', reason: p.reason ?? `It ended with exit code ${p.exitCode ?? '?'}` };
        return { phase: 'down' };
    }
    const s = estate.sites.find((x) => x.id === item.id);
    switch (s?.state) {
        case 'running': case 'external': return { phase: 'up' };
        case 'starting': case 'restarting': return { phase: 'starting' };
        case 'failed': case 'exited': case 'unservable': return { phase: 'failed', reason: s.problem ?? 'It is not being served' };
        default: return { phase: 'down' };
    }
}

/** What a Start pressed here came to. */
export type StartStep = { readonly phase: 'busy' } | { readonly phase: 'done' } | { readonly phase: 'failed'; readonly reason: string };
export type ItemStatus = { readonly kind: 'idle' | 'waiting' | 'starting' | 'started' } | { readonly kind: 'failed'; readonly reason: string };

/** The estate wins over what a click here remembers, except while that click is in flight. `queued` = the run will come to it. */
export function statusOfItem(step: StartStep | undefined, live: SafeModeLive, queued = false): ItemStatus {
    if (step?.phase === 'busy') return { kind: 'starting' };
    if (queued && live.phase !== 'up' && live.phase !== 'starting') return { kind: 'waiting' };
    if (live.phase === 'failed') return { kind: 'failed', reason: live.reason };
    if (live.phase === 'up') return { kind: 'started' };
    if (live.phase === 'starting') return { kind: 'starting' };
    if (step?.phase === 'failed') return { kind: 'failed', reason: step.reason };
    return { kind: step?.phase === 'done' ? 'started' : 'idle' };
}

/** How many start at once. */
export const START_LANES = 3;
/** A lane's least time per start: a site's and a process's Start answers at once, long before the machine has done the work. */
export const START_PACE_MS = 1_000;
/** How often, and how long, a site or a process is watched after its Start answered, before its lane moves on. */
export const SETTLE_STEP_MS = 500;
export const SETTLE_STEPS = 20;
/** A start with no answer by now is said to have failed, so its lane serves the others. */
export const START_LIMIT_MS = 120_000;

/** `pace` a lane between two starts, `settle` watching one come up, `limit` a start's longest wait. */
export type SleepWhy = 'pace' | 'settle' | 'limit';
export type Sleep = (ms: number, why: SleepWhy) => Promise<void>;

export interface StartRun {
    readonly phase: 'running' | 'ended';
    readonly total: number;
    /** Reached so far: started, refused, or found up already. */
    readonly begun: number;
    /** The person pressed Stop. */
    readonly stopped: boolean;
}

export interface StarterPorts {
    /** The one Start each thing's own button calls. */
    readonly start: (kind: SafeModeKind, id: string) => Promise<StartAnswer>;
    readonly live: (item: SafeModeItemRow) => SafeModeLive;
    readonly sleep: Sleep;
    readonly onChange: () => void;
}

/** STARTS ONE, OR MANY A FEW AT A TIME, and keeps what each came to. A failure stops nothing else. */
export class SafeModeStarter {
    readonly #ports: StarterPorts;
    readonly #steps = new Map<string, StartStep>();
    #run: StartRun | null = null;
    #queue: SafeModeItemRow[] = [];
    #lanes = 0;
    #waiting: Array<() => void> = [];

    constructor(ports: StarterPorts) {
        this.#ports = ports;
    }

    step(key: string): StartStep | undefined { return this.#steps.get(key); }
    run(): StartRun | null { return this.#run; }
    queued(key: string): boolean { return this.#queue.some((q) => q.key === key); }

    async startOne(item: SafeModeItemRow): Promise<void> {
        if (this.#steps.get(item.key)?.phase === 'busy') return;
        this.#set(item.key, { phase: 'busy' });
        const answered = this.#ports.start(item.kind, item.id).then(
            (a) => (a.ok ? this.#settled(item) : a),
            (error: unknown): StartAnswer => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }),
        );
        const late = this.#ports.sleep(START_LIMIT_MS, 'limit').then((): StartAnswer => ({ ok: false, reason: `It did not answer within ${START_LIMIT_MS / 60_000} minutes` }));
        const answer = await Promise.race([answered, late]);
        this.#set(item.key, answer.ok ? { phase: 'done' } : { phase: 'failed', reason: answer.reason });
    }

    /** Adds these to the run in progress, or begins one. Resolves when the run has ended. */
    startMany(items: readonly SafeModeItemRow[]): Promise<void> {
        const fresh = items.filter((i) => this.#steps.get(i.key)?.phase !== 'busy' && !this.queued(i.key));
        this.#queue.push(...fresh);
        const now = this.#run?.phase === 'running' ? this.#run : { phase: 'running' as const, total: 0, begun: 0, stopped: false };
        this.#run = { ...now, total: now.total + fresh.length };
        this.#ports.onChange();
        const ended = new Promise<void>((resolve) => { this.#waiting.push(resolve); });
        for (let free = Math.min(START_LANES - this.#lanes, this.#queue.length); free > 0; free -= 1) void this.#lane();
        if (this.#lanes === 0) this.#end();
        return ended;
    }

    /** The estate shows this one up: from here on it is what says so, so one stopped later reads as not started. */
    seenUp(key: string): void {
        if (this.#steps.get(key)?.phase !== 'busy') this.#steps.delete(key);
    }

    /** Nothing more is begun; what is in flight finishes. */
    stop(): void {
        if (this.#run?.phase !== 'running') return;
        this.#queue = [];
        this.#run = { ...this.#run, stopped: true };
        this.#ports.onChange();
    }

    #end(): void {
        if (this.#run?.phase !== 'running') return;
        this.#run = { ...this.#run!, phase: 'ended' };
        this.#ports.onChange();
        for (const resolve of this.#waiting.splice(0)) resolve();
    }

    async #lane(): Promise<void> {
        this.#lanes += 1;
        for (let item = this.#queue.shift(); item; item = this.#queue.shift()) {
            this.#run = { ...this.#run!, begun: this.#run!.begun + 1 };
            this.#ports.onChange();
            // Asked at its turn, not when the run began: one started elsewhere meanwhile is left alone (its Start is a restart).
            const live = this.#ports.live(item).phase;
            if (live === 'up' || live === 'starting') continue;
            await Promise.all([this.startOne(item), this.#ports.sleep(START_PACE_MS, 'pace')]);
        }
        this.#lanes -= 1;
        if (this.#lanes === 0) this.#end();
    }

    /** An agent's Start answers when it is up. A site's or a process's answers when it was asked for: watched until it is. */
    async #settled(item: SafeModeItemRow): Promise<StartAnswer> {
        if (item.kind === 'agent') return { ok: true };
        for (let i = 0; i < SETTLE_STEPS; i += 1) {
            await this.#ports.sleep(SETTLE_STEP_MS, 'settle');
            const live = this.#ports.live(item);
            if (live.phase === 'failed') return { ok: false, reason: live.reason };
            if (live.phase !== 'starting') return { ok: true };
        }
        return { ok: true };
    }

    #set(key: string, step: StartStep): void {
        this.#steps.set(key, step);
        this.#ports.onChange();
    }
}

/** What stopped, as the banner says it (Tynn #1618): on a cloud workstation the machine, by its name; on another person's computer Genie there. `machine` = its name when this window is on another machine. */
export const whatStopped = (view: SafeModeView, machine: string | null): string => (machine === null ? 'Genie' : view.unattended ? machine : `Genie on ${machine}`);

/** The banner's words before anything is started; the cause is its hover. */
export function bannerWords(view: SafeModeView, clock: (at: number) => string, machine: string | null = null): string {
    const who = whatStopped(view, machine);
    const when = view.at === null ? null : clock(view.at);
    return view.crashLoop
        ? `${who} stopped twice within ${CRASH_LOOP_MS / 60_000} minutes${when ? `, last at ${when}` : ''}. Nothing was started.`
        : `${who} stopped unexpectedly${when ? ` at ${when}` : ''}. Nothing was started.`;
}
