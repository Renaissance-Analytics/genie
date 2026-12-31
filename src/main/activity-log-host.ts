import { rename } from 'node:fs/promises';
import { alertsBetween, finishAlerts, type Alert, type AlertSnapshot } from '../core/alert-diff.js';
import { ALERT_KINDS, type AlertKind } from '../core/alerts.js';
import {
    activityClearOf,
    activityLogOf,
    activityPersonOf,
    activitySeeOf,
    logAdd,
    logClear,
    logCuesFor,
    logDeck,
    logOver,
    logPrune,
    logSee,
    reusesDeckId,
    type ActivityCleared,
    type ActivityLogState,
    type ActivityScope,
    type ActivitySee,
} from '../core/activity-log.js';
import { COUNCIL_DECK_PREFIX, firstCouncilDeckId } from '../core/council-deck.js';
import { readIssueWatchSignal } from '../core/issue-watch-signal.js';
import { readMailSignal } from '../core/mail-actions.js';
import type { GateView } from '../core/rate-limit-gate.js';
import { ACTIVITY_LOG_METHODS, RESTRICTED_CALL_CONTEXT, type ActivityLogMethod, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import { cueOfAction, cueOfAlert, cueWanted, type CueAction, type CueAgent, type CueKind, type NewCue, type SoundCue } from '../core/sound-cues.js';
import { readThingSignal } from '../core/thing-sounds.js';
import { COMPLIANCE_DECK_PREFIX } from '../core/compliance/consent.js';
import { firstTynnDeckId, TYNN_APPROVAL_DECK_PREFIX } from '../core/tynn-approvals.js';
import { toolchainSecurityAlerts } from '../core/toolchain-alerts.js';
import type { ToolStatus } from '../core/toolchain.js';
import { whyNot } from './persons-file.js';
import { readJson, writeJsonAtomic } from './store.js';

export { ACTIVITY_LOG_METHODS, type ActivityLogMethod };

/**
 * GENIE-HOST'S ACTIVITY HISTORY (Tynn #1139, issue #826): the store, the recorder, and the protocol's answers. The rules
 * (the cap, the age, seen per person) are core/activity-log.ts; this file keeps them on disk and fills the log from what
 * genie-host hears as it happens.
 *
 * ## Kept the way genie-host keeps its other notices
 *
 * One JSON file under Genie's home ({@link ACTIVITY_LOG_FILE}, beside limit-alert-notices.json and security-notices.json;
 * data-root.ts lists it), read once at start and written atomically (store.ts `writeJsonAtomic`: a temp file synced, then
 * renamed over) after every change, the writes coalesced so a burst of events is one or two writes. A row is on disk
 * before the next event is heard, so a host that is killed keeps what it had said. A file that cannot be read is moved
 * aside (`.corrupt-<ms>`, which data-root.ts knows) and the log starts empty: it is never overwritten in place.
 */

/** Where genie-host keeps its activity log: beside its other notices, under Genie's home (data-root.ts). */
export const ACTIVITY_LOG_FILE = 'activity-log.json';

export class ActivityLogStore {
    readonly #file: string;
    readonly #now: () => number;
    readonly #log: (line: string) => void;
    readonly #listeners = new Set<() => void>();
    #state: ActivityLogState;
    #flush: Promise<void> = Promise.resolve();
    #pending = false;

    private constructor(file: string, state: ActivityLogState, now: () => number, log: (line: string) => void) {
        this.#file = file;
        this.#state = state;
        this.#now = now;
        this.#log = log;
    }

    static async open(file: string, options: { now?: () => number; log?: (line: string) => void } = {}): Promise<ActivityLogStore> {
        const now = options.now ?? Date.now;
        const log = options.log ?? ((line: string) => console.warn(`[genie] ${line}`));
        let raw: unknown = null;
        try {
            raw = await readJson<unknown>(file, null);
        } catch (error) {
            const aside = `${file}.corrupt-${now()}`;
            const why = error instanceof Error ? error.message : String(error);
            try {
                await rename(file, aside);
                log(`the activity log could not be read and was moved aside to ${aside}; it starts empty (${why})`);
            } catch (moveError) {
                // It could not be moved: it is left as it is, and this run keeps its log in memory only, never over it.
                log(`the activity log could not be read (${why}) nor moved aside (${moveError instanceof Error ? moveError.message : String(moveError)}); this run will not write it`);
                return new ActivityLogStore(file, activityLogOf(null), now, log).#readOnly();
            }
        }
        const read = activityLogOf(raw);
        const store = new ActivityLogStore(file, logPrune(read, now()), now, log);
        // What aged out while the host was down leaves the file too.
        if (store.#state !== read) store.#persist();
        return store;
    }

    #writes = true;
    #readOnly(): this { this.#writes = false; return this; }

    /** An event kept; `false` when it was already there (its id) or too old to keep. */
    add(cue: NewCue): boolean {
        return this.#apply(logAdd(this.#state, cue, this.#now()));
    }

    /** An event kept that is seen already, by everyone: no window marks it as new, not for a moment. */
    quiet(cue: NewCue): boolean {
        return this.#apply(logOver(logAdd(this.#state, cue, this.#now()), (row) => row.id === cue.id));
    }

    /** `what` seen by `person`, of what `scope` reaches; `false` when nothing new was seen. */
    see(person: string, what: ActivitySee, scope: ActivityScope = null): boolean {
        return this.#apply(logSee(logPrune(this.#state, this.#now()), person, what, scope));
    }

    /**
     * `ids` off `person`'s list (Tynn #1481), of what `scope` reaches. ON DISK FIRST, then said: the person is told it is cleared, so a
     * file that cannot be written clears nothing and says why. What happens during that write is kept: the clear is made again
     * on the log as it is by then, and the write that event asked for has both.
     */
    clear(person: string, ids: readonly string[], scope: ActivityScope = null): Promise<ActivityCleared> {
        if (!this.#writes) return Promise.resolve({ ok: false, reason: 'Nothing was cleared: Genie could not read its activity file when it started, so it saves nothing to it.' });
        const done = this.#flush.then(async (): Promise<ActivityCleared> => {
            const next = logClear(logPrune(this.#state, this.#now()), person, ids, scope);
            if (next.cleared === this.#state.cleared) return { ok: true };
            try {
                await writeJsonAtomic(this.#file, next);
            } catch (error) {
                this.#log(`the activity log could not be written: ${error instanceof Error ? error.message : String(error)}`);
                return { ok: false, reason: `Nothing was cleared: Genie's activity file ${whyNot('written', error)}.` };
            }
            this.#state = logClear(this.#state, person, ids, scope);
            this.#say();
            return { ok: true };
        });
        this.#flush = done.then(() => undefined);
        return done;
    }

    /** The Deck as it is now: the rows of items that left it are seen, by everyone ({@link logDeck}). */
    deck(present: ReadonlySet<string>, gone: (row: NewCue) => boolean): boolean {
        return this.#apply(logDeck(this.#state, present, gone));
    }

    /** The rows of what is over are seen, by everyone ({@link logOver}). */
    over(which: (row: NewCue) => boolean): boolean {
        return this.#apply(logOver(this.#state, which));
    }

    has(id: string): boolean {
        return this.#state.rows.some((r) => r.id === id);
    }

    cuesFor(person: string, scope: ActivityScope = null): SoundCue[] {
        return logCuesFor(logPrune(this.#state, this.#now()), person, scope);
    }

    /** That the log changed: each window reads it again (its own person's seen state). */
    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** The writes asked for so far are on disk. */
    flushed(): Promise<void> {
        return this.#flush;
    }

    #apply(next: ActivityLogState): boolean {
        if (next === this.#state) return false;
        this.#state = next;
        this.#persist();
        this.#say();
        return true;
    }

    #say(): void {
        for (const listener of [...this.#listeners]) {
            try { listener(); } catch (error) { this.#log(`an activity log listener failed: ${error instanceof Error ? error.message : String(error)}`); }
        }
    }

    /** One write in flight and at most one waiting: the waiting one writes the state as it is when its turn comes. */
    #persist(): void {
        if (!this.#writes || this.#pending) return;
        this.#pending = true;
        this.#flush = this.#flush.then(async () => {
            this.#pending = false;
            try {
                await writeJsonAtomic(this.#file, this.#state);
            } catch (error) {
                this.#log(`the activity log could not be written: ${error instanceof Error ? error.message : String(error)}`);
            }
        });
    }
}

/** What the protocol answers read and change, for the caller its context names. */
export interface ActivityLogPort {
    list(context?: CallContext): SoundCue[] | null;
    see(what: ActivitySee, context?: CallContext): boolean;
    clear(ids: readonly string[], context?: CallContext): Promise<ActivityCleared>;
    probe?(input: unknown, context?: CallContext): boolean;
}

/**
 * THE STORE, AS EACH CALLER HAS IT: the owner's windows (here and on another machine) are one person; a share-link guest
 * is its own, and reaches only its workspace's rows. A call with no context is nobody's (RESTRICTED_CALL_CONTEXT: it
 * reaches no workspace). `probe` (the test VMs' door) is taken only from this machine's own window.
 */
export function activityLogPortOf(store: Pick<ActivityLogStore, 'see' | 'clear' | 'cuesFor'>, probe?: (input: unknown) => boolean): ActivityLogPort {
    const who = (context: CallContext | undefined) => { const c = context ?? RESTRICTED_CALL_CONTEXT; return { person: activityPersonOf(c), scope: c.workspaceId }; };
    return {
        list: (context) => { const w = who(context); return store.cuesFor(w.person, w.scope); },
        see: (what, context) => { const w = who(context); return store.see(w.person, what, w.scope); },
        clear: (ids, context) => { const w = who(context); return store.clear(w.person, ids, w.scope); },
        ...(probe ? { probe: (input: unknown, context?: CallContext) => context?.origin === 'local-window' && probe(input) } : {}),
    };
}

export function isActivityLogMethod(method: string): method is ActivityLogMethod {
    return (ACTIVITY_LOG_METHODS as readonly string[]).includes(method);
}

/** One activity-log call, checked. A host with no log answers no history (`null`), nothing seen (`false`), and why nothing was cleared. */
export async function answerActivityLog(port: ActivityLogPort | undefined, method: ActivityLogMethod, args: readonly unknown[], context?: CallContext): Promise<unknown> {
    switch (method) {
        case 'activityLog.list':
            return port ? port.list(context) : null;
        case 'activityLog.see': {
            const what = activitySeeOf(args[0]);
            return what !== null && port ? port.see(what, context) : false;
        }
        case 'activityLog.clear': {
            const ids = activityClearOf(args[0]);
            if (ids === null) return { ok: false, reason: 'Nothing was cleared: no row was named.' } satisfies ActivityCleared;
            return port ? port.clear(ids, context) : ({ ok: false, reason: 'Nothing was cleared: Genie is still starting. Try again in a moment.' } satisfies ActivityCleared);
        }
        case 'activityLog.probe':
            return port?.probe ? port.probe(args[0], context) : false;
    }
}

/** genie-host's own answers for the family, from its start (a getter while the store is still opening: no history yet). */
export function activityLogOwnAnswers(port: ActivityLogPort | (() => ActivityLogPort | null)): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    const now = (): ActivityLogPort | undefined => (typeof port === 'function' ? port() ?? undefined : port);
    return Object.fromEntries(ACTIVITY_LOG_METHODS.map((method) => [method, (args: unknown[], context?: CallContext) => answerActivityLog(now(), method, args, context)]));
}

export interface ActivityRecorderPorts {
    readonly store: Pick<ActivityLogStore, 'add'> & Partial<Pick<ActivityLogStore, 'deck' | 'has' | 'over' | 'quiet'>>;
    /** genie-host's settings now: which sound rows are set to a sound (a row set to None is not cued). */
    readonly settings: () => Readonly<Record<string, unknown>>;
    /** An agent as it is NOW: its name, workspace, its last answer's first line and its plan's step (the event's context). */
    readonly agent: (agentId: string) => CueAgent | undefined;
    readonly now?: () => number;
    readonly id?: () => string;
    /** Run after what the event is about has landed (a microtask: the plan row is pushed after its action is said). */
    readonly later?: (run: () => void) => void;
}

let cueCounter = 0;
const isAlertKind = (kind: unknown): kind is AlertKind => typeof kind === 'string' && ALERT_KINDS.some((k) => k.kind === kind);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/**
 * WHAT A TOOL SIGNAL SAYS, AS AN ACTION (main.ts `onToolSignal` hands the same signals to the windows as `genie:action`):
 * a rate-limit alert, an agent's mail, what genie-host runs, an IssueWatch sound with its alerts, an agent's action. Each
 * read strictly by the reader main uses; anything else (a glow, an account change, a terminal that needs the person) is no
 * event of the history.
 */
export function actionOfToolSignal(raw: unknown): CueAction | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const signal = raw as Record<string, unknown>;
    switch (signal.kind) {
        case 'limit-alert':
            return typeof signal.title === 'string' && typeof signal.body === 'string' ? { agentId: null, kind: 'limit-alert', title: signal.title, body: signal.body } : null;
        case 'mail': {
            const mail = readMailSignal(signal.mail);
            return mail ? { agentId: mail.agentId, kind: mail.kind, ...(mail.kind === 'outsidemail' ? { id: mail.id, from: mail.from, ...(mail.person ? { person: true as const } : {}) } : {}) } : null;
        }
        case 'thing':
            return readThingSignal(signal.thing);
        case 'issuewatch': {
            const read = readIssueWatchSignal(raw);
            return read ? { agentId: null, kind: read.sound, ...(read.workspaceId !== null ? { workspaceId: read.workspaceId } : {}), ...(read.alerts.length > 0 ? { alerts: read.alerts } : {}) } : null;
        }
        case 'action':
            return typeof signal.agentId === 'string' && typeof signal.action === 'string'
                ? { agentId: signal.agentId, kind: signal.action, ...(text(signal.tool) ? { tool: text(signal.tool) } : {}), ...(text(signal.reason) ? { reason: text(signal.reason) } : {}), ...(text(signal.context) ? { context: text(signal.context) } : {}) }
                : null;
        default:
            return null;
    }
}

/**
 * Deck items whose source is on disk or ends with its host, so once this host's Deck is whole, one of an EARLIER run that
 * is not on it has left: questions, mail, the approvals and permission requests whose waiting call is gone, and the compliance files that waited. A request
 * to Tynn is one too, once Tynn's list is read, and what a council asks, once the councils are. Any other (a notice of Genie's own) is judged only after this run had it.
 */
const KNOWN_AFTER_RESTART = ['q_', 'msg_', 'appr_', 'approval:', TYNN_APPROVAL_DECK_PREFIX, COUNCIL_DECK_PREFIX, COMPLIANCE_DECK_PREFIX];

/**
 * GENIE-HOST'S RECORDER: every event of the history, heard where it happens, with its context then. The rules for which
 * events and what they say are the window's (core/sound-cues.ts `cueWanted`, `cueOfAction`, `cueOfAlert`; core/alert-diff.ts
 * for the Deck's and the board's; core/toolchain-alerts.ts), so a row says what its chip said; only where they are heard
 * moved, from each window to the one host.
 *
 * - The Deck and the board: each snapshot of genie-host's registry, against the last (a new question, approval, mail or
 *   ask of Genie's; an agent that turned broken; a newer handoff). The first look after a start records nothing, and a
 *   Deck item's row has the item's id, so a restart never records it twice.
 * - What an agent did and what genie-host runs: the engine's callbacks (`action`, `toolSignal`), every one, whether or not
 *   a window is connected. The agent is read once the event's row has landed (`later`), so a reply's context is that
 *   reply, and a plan update's step is the new one.
 * - The Deck's items as they leave it (Tynn #1188): the event of one that left is seen, so no sidebar row keeps its icon.
 *   A Deck that cannot be read, or whose sources are not all there yet, says nothing about what left.
 * - The toolchain under its security floor: the probe's statuses, one row per alert (its id is the alert's).
 */
export class ActivityRecorder {
    readonly #ports: ActivityRecorderPorts;
    #prev: AlertSnapshot | null = null;
    #handoffs: ReadonlyMap<string, number | null> = new Map();
    #tools: readonly ToolStatus[] | null = null;
    /** The rows this run added; any other is of an earlier run. Never told by the time: a clock can be set back between two runs. */
    readonly #added = new Set<string>();
    /** Every Deck id this run has had on its Deck. */
    readonly #had = new Set<string>();
    /** The agents last seen held on a limit. */
    readonly #held = new Set<string>();
    #readable: ((deckId: string) => boolean) | null = null;

    constructor(ports: ActivityRecorderPorts) {
        this.#ports = ports;
    }

    /** The Deck has all its sources now; `readable`: whether the source of this item is read, so its absence means it left. */
    deckReadable(readable: (deckId: string) => boolean): void {
        this.#readable = readable;
    }

    #deckLeft(items: readonly { readonly id: string }[]): void {
        const readable = this.#readable;
        if (readable === null) return;
        const present = new Set(items.map((i) => firstCouncilDeckId(firstTynnDeckId(i.id))));
        for (const id of present) this.#had.add(id);
        this.#ports.store.deck?.(present, ({ id, deckId }) => deckId !== undefined && readable(deckId)
            && (this.#had.has(deckId) || (!this.#added.has(id) && KNOWN_AFTER_RESTART.some((prefix) => deckId.startsWith(prefix)))));
    }

    /** One row per Deck item, whatever restarts; the next request under a reused id is a row of its own. */
    #deckRow(deckId: string): string {
        const id = `deck:${deckId}`;
        return reusesDeckId(deckId) && this.#ports.store.has?.(id) ? `${id}@${this.#now()}` : id;
    }

    #now(): number { return (this.#ports.now ?? Date.now)(); }
    #id(): string { return this.#ports.id?.() ?? `cue_${Date.now().toString(36)}_${process.pid.toString(36)}_${(cueCounter += 1)}`; }

    /** Kept when its row is set to a sound, or it waits on the person (cueWanted); the rate-limit alert always (it has no row). */
    #keep(cue: NewCue | null): void {
        if (cue === null) return;
        const kind: CueKind = cue.kind;
        if (kind !== 'ratelimit' && !cueWanted(kind, this.#ports.settings() as Readonly<Record<string, boolean | string | undefined>>)) return;
        if (this.#ports.store.add(cue)) this.#added.add(cue.id);
    }

    #alert(alert: Alert, id: string): void {
        this.#keep(cueOfAlert(alert, this.#now(), id));
    }

    snapshot(snapshot: AlertSnapshot): void {
        const finishes = finishAlerts(this.#handoffs, snapshot.agents);
        this.#handoffs = finishes.seen;
        const deck = snapshot.deckItems !== null ? alertsBetween(this.#prev, snapshot) : [];
        if (snapshot.deckItems !== null) this.#deckLeft(snapshot.deckItems);
        this.#mended(snapshot.agents);
        for (const alert of [...deck, ...finishes.alerts]) this.#alert(alert, alert.deckId ? this.#deckRow(alert.deckId) : this.#id());
        if (snapshot.deckItems !== null) this.#prev = snapshot;
    }

    /**
     * "Broken" is over once the agent is not (as a pause is, below). After a restart of genie-host every agent is stopped, which
     * says nothing of what an earlier run's row told: that one waits until the agent runs.
     */
    #mended(agents: AlertSnapshot['agents']): void {
        const state = new Map(agents.map((a) => [a.id, a.state]));
        this.#ports.store.over?.((row) => {
            const now = row.kind === 'broken' && row.agentId !== null ? state.get(row.agentId) : undefined;
            return now !== undefined && now !== 'broken' && (now !== 'stopped' || this.#added.has(row.id));
        });
    }

    /**
     * EACH AGENT'S LIMIT AS IT IS NOW: "Paused by a limit" is over once the agent runs with room, on its account or another
     * (Tynn #1089), so no sidebar row keeps its pause. An agent with no run says nothing. One of this run's rows waits until the
     * agent was seen held: a look from just before the hold is not its end.
     */
    limits(agents: readonly { readonly id: string; readonly limit?: GateView | null | undefined }[]): void {
        for (const { id, limit } of agents) {
            if (!limit) continue;
            if (limit.state !== 'open') { this.#held.add(id); continue; }
            const wasHeld = this.#held.delete(id);
            this.#ports.store.over?.((row) => row.kind === 'limited' && row.agentId === id && (wasHeld || !this.#added.has(row.id)));
        }
    }

    toolchain(tools: readonly ToolStatus[]): void {
        for (const alert of toolchainSecurityAlerts(this.#tools, tools)) this.#alert(alert, `toolchain:${alert.detail}`);
        this.#tools = tools;
    }

    /** One line about an agent that nobody has to look at: in the history, seen by everyone, whatever is set to a sound (Tynn #1442). */
    quiet(agentId: string, detail: string): void {
        const agent = this.#ports.agent(agentId);
        this.#ports.store.quiet?.({ id: this.#id(), kind: 'stopped', workspaceId: agent?.workspaceId ?? null, agentId, who: agent?.name ?? null, detail, at: this.#now() });
    }

    /** An action, recorded with the agent as it is once the event has landed: its context is the event's. */
    action(action: CueAction): void {
        const at = this.#now();
        const later = this.#ports.later ?? queueMicrotask;
        later(() => {
            const agent = action.agentId !== null ? this.#ports.agent(action.agentId) : undefined;
            this.#keep(cueOfAction(action, agent ? [agent] : [], at, this.#id()));
        });
    }

    /** One of the engine's callbacks (session-engine-server.ts): an agent's action, or a tool signal. */
    engineCallback(callback: { readonly name: string } & Record<string, unknown>): void {
        if (callback.name === 'action' && typeof callback.agentId === 'string' && typeof callback.kind === 'string') this.action({ agentId: callback.agentId, kind: callback.kind });
        else if (callback.name === 'toolSignal') { const action = actionOfToolSignal(callback.signal); if (action) this.action(action); }
    }

    /**
     * THE TEST VMS' DOOR (GENIE_PAGE_PROBE only; genie-host wires it only then): an action (as an engine callback says it)
     * or an alert (as the Deck's diff says it), handed to this same recorder so what it keeps is what a real one keeps.
     */
    probe(input: unknown): boolean {
        if (input === null || typeof input !== 'object') return false;
        const r = input as { action?: unknown; alert?: unknown };
        if (r.action !== null && typeof r.action === 'object') {
            const a = r.action as Record<string, unknown>;
            if (typeof a.kind !== 'string' || (a.agentId !== null && typeof a.agentId !== 'string')) return false;
            this.action({
                agentId: a.agentId as string | null, kind: a.kind,
                ...(text(a.workspaceId) ? { workspaceId: text(a.workspaceId) } : {}), ...(text(a.title) ? { title: text(a.title) } : {}),
                ...(text(a.body) ? { body: text(a.body) } : {}), ...(text(a.reason) ? { reason: text(a.reason) } : {}),
                ...(text(a.tool) ? { tool: text(a.tool) } : {}), ...(text(a.context) ? { context: text(a.context) } : {}),
                ...(text(a.id) ? { id: text(a.id) } : {}), ...(text(a.from) ? { from: text(a.from) } : {}),
                ...(Array.isArray(a.alerts) ? { alerts: a.alerts as CueAction['alerts'] } : {}),
            });
            return true;
        }
        if (r.alert !== null && typeof r.alert === 'object') {
            const a = r.alert as Record<string, unknown>;
            if (!isAlertKind(a.kind) || typeof a.workspace !== 'string' || typeof a.agent !== 'string' || typeof a.detail !== 'string') return false;
            const alert: Alert = { kind: a.kind, workspace: a.workspace, agent: a.agent, detail: a.detail, agentId: typeof a.agentId === 'string' ? a.agentId : null, ...(text(a.deckId) ? { deckId: text(a.deckId) } : {}) };
            this.#alert(alert, alert.deckId ? `deck:${alert.deckId}` : this.#id());
            return true;
        }
        return false;
    }
}
