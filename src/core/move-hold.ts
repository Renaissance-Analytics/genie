import { agentShells } from './agent-shells.js';
import type { LimitWindow } from './headroom.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

/**
 * A SWITCH OF ACCOUNTS DOES NOT CUT WHAT AN AGENT HAS AT WORK (Tynn #1542; the owner: "why is account switching still killing helpers").
 * Helpers and background commands live in the agent's process, which a move ends. So while the account it is on has room
 * ({@link outOfRoom}), they hold the move (core/account-move.ts `holds`), and none of them for good:
 *
 * - a HELPER that worked at the switch: until it is done, or has shown no step for {@link HOLD_MS} (it hangs);
 * - a COMMAND or a watch: {@link HOLD_MS} from the switch at the most. A server and a long wait look the same from here, so time is
 *   the only measure. That goes for the command a helper left running as well, though the helper itself is done;
 * - a helper STARTED OR CONTINUED AFTER the switch: the same, and {@link HOLD_LATE_HELPER_MS} from the switch at the most. A coordinator
 *   that continues its helpers all day keeps them, and moves in the first moment with none at work;
 * - a command started after the switch: until {@link HOLD_MS} after it, or after the last helper from before it was done, whichever is later.
 *
 * Read from this run's own rows and the clock, nothing else.
 */
export const HOLD_MS = 30 * 60_000;
export const HOLD_LATE_HELPER_MS = 3 * 60 * 60_000;

/** This much left in any window of the old account, or less, and the agent moves: its helpers would be refused next. */
export const HOLD_LEFT_PCT = 3;

/** What holds it. `until`: the latest it can, for one that works on; `null` while a helper from before the switch works, which has no such time. */
export interface MoveHold { readonly helpers: number; readonly commands: number; readonly until: number | null }

const FAMILY = /\b(opus|sonnet|haiku|fable)\b/i;
const familyOf = (name: string | null): string | null => (name === null ? null : FAMILY.exec(name)?.[1]?.toLowerCase() ?? null);
/** A window of one model (`7d opus`), and the agent runs on another. Where either cannot be told, it is not left out. */
const ofAnotherModel = (window: string, model: string | null): boolean => {
    const its = familyOf(window), runs = familyOf(model);
    return its !== null && runs !== null && its !== runs;
};

/**
 * Whether the account's last readings leave it no room for that. A window past its reset has its room back. `model`: what the agent runs
 * on, as the provider said; a helper of it on another model, whose own window is spent, meets the refusal, which ends the hold too.
 */
export const outOfRoom = (windows: Iterable<LimitWindow>, nowMs: number, model: string | null = null): boolean =>
    [...windows].some((w) => w.resetsAtMs > nowMs && !ofAnotherModel(w.window, model) && (w.over || w.leftPct <= HOLD_LEFT_PCT));

/** One task: whether it runs, since when, and its last sign of life. */
interface Seen { running: boolean; from: number; step: number; owner: string | null; /** Somebody waits for it: the provider's live set, the background's, never has it. */ waited?: boolean }

const over = (status: string | null): boolean => status === 'completed' || status === 'failed' || status === 'stopped' || status === 'killed';

/** What holds the move at `now`, and when that can next change with no word from the provider. */
export function moveHold(rows: readonly TimedEvent[], switchedAt: number, now: number): { readonly hold: MoveHold | null; readonly next: number | null } {
    const tasks = new Map<string, Seen>();
    /** The call that started a task, and the call each call was made under: whose step it is. */
    const byCall = new Map<string, string>(), parents = new Map<string, string>();
    /** Each end after the switch of one that ran at it. */
    const ends: { id: string; at: number }[] = [];
    const runs = (id: string, at: number): Seen => {
        const s = tasks.get(id) ?? { running: false, from: at, step: at, owner: null };
        if (!s.running) { s.running = true; s.from = at; s.step = at; }
        tasks.set(id, s);
        return s;
    };
    const ended = (id: string, s: Seen, at: number): void => {
        if (!s.running) return;
        s.running = false;
        if (s.from <= switchedAt && at > switchedAt) ends.push({ id, at });
    };
    /** A step of a task is one of each helper it was started by. */
    const stepped = (id: string | null | undefined, at: number): void => {
        for (let one = id, deep = 0; one != null && deep < 8; one = tasks.get(one)?.owner, deep += 1) { const s = tasks.get(one); if (s) s.step = Math.max(s.step, at); }
    };
    const taskOf = (call: string | undefined): string | undefined => {
        for (let one = call, deep = 0; one !== undefined && deep < 8; one = parents.get(one), deep += 1) { const id = byCall.get(one); if (id !== undefined) return id; }
        return undefined;
    };
    for (const { event: e, at: rowAt } of rows) {
        const at = rowAt ?? 0;
        if (e.kind === 'run') { tasks.clear(); ends.length = 0; }
        else if (e.kind === 'tool') {
            if (e.parentToolCallId === undefined) continue;
            parents.set(e.toolCallId, e.parentToolCallId);
            stepped(taskOf(e.parentToolCallId), at);
        } else if (e.kind === 'notice') {
            if (e.task) {
                const t = e.task;
                if (t.event === 'started') {
                    const s = runs(t.taskId, at);
                    if (t.toolUseId !== null) byCall.set(t.toolUseId, t.taskId);
                    s.owner = t.parentTaskId ?? (t.toolUseId === null ? undefined : taskOf(parents.get(t.toolUseId))) ?? s.owner;
                }
                stepped(t.taskId, at);
                const s = tasks.get(t.taskId);
                if (s && t.backgrounded !== undefined) s.waited = !t.backgrounded;
                if (s && t.event !== 'progress' && over(t.status)) ended(t.taskId, s, at);
            }
            if (e.tasks) {
                const live = new Set(e.tasks.map((t) => t.taskId));
                for (const [id, s] of tasks) if (!live.has(id) && s.waited !== true) ended(id, s, at);
                for (const t of e.tasks) { const s = runs(t.taskId, at); s.waited = false; if (t.parentTaskId !== undefined) s.owner = t.parentTaskId; }
            }
        }
    }

    const shells = agentShells(rows);
    const helperIds = new Set([...shells.running, ...shells.ended].filter((s) => s.kind === 'subagent').map((s) => s.key));
    const latest = switchedAt + HOLD_LATE_HELPER_MS;
    const lateUntil = ends.reduce((last, x) => (helperIds.has(x.id) ? Math.max(last, x.at) : last), switchedAt) + HOLD_MS;
    const failed = new Set(rows.flatMap(({ event: e }) => (e.kind === 'tool' && e.status === 'failed' ? [e.toolCallId] : [])));
    // A command waited for in the foreground is a step of whoever waits; a helper in the foreground is at work like any other.
    const live = [...shells.running.filter((s) => !s.ambient && (s.foreground !== true || s.kind === 'subagent')), ...shells.unreported.filter((s) => !failed.has(s.key))]
        .map((s) => { const seen = tasks.get(s.key), from = seen?.from ?? s.startedAt ?? 0, old = from <= switchedAt, isHelper = s.kind === 'subagent';
            const alive = (seen?.step ?? from) + HOLD_MS;
            return { key: s.key, owner: s.owner ?? seen?.owner ?? null, isHelper, old, until: isHelper ? (old ? alive : Math.min(alive, latest)) : old ? switchedAt + HOLD_MS : lateUntil }; })
        .filter((s) => s.until > now);
    if (live.length === 0) return { hold: null, next: null };
    const helpers = live.filter((s) => s.isHelper), at = new Set(helpers.map((s) => s.key));
    return {
        hold: {
            helpers: helpers.length,
            // One of a helper that is at work goes with that helper.
            commands: live.filter((s) => !s.isHelper && !(s.owner !== null && at.has(s.owner))).length,
            until: helpers.some((s) => s.old) ? null : helpers.length > 0 ? latest : Math.max(...live.map((s) => s.until)),
        },
        next: Math.min(...live.map((s) => s.until)),
    };
}

/** {@link moveHold}, kept: read again when a row can have changed it, or its own time has come. */
export class HoldReading {
    #stale = true;
    #for = 0;
    #kept: ReturnType<typeof moveHold> = { hold: null, next: null };

    changed(e: StreamEvent): void {
        if (e.kind === 'run' || e.kind === 'tool' || e.kind === 'finished' || e.kind === 'stopped' || (e.kind === 'notice' && (e.task !== undefined || e.tasks !== undefined))) this.#stale = true;
    }

    at(rows: readonly TimedEvent[], switchedAt: number, now: number): ReturnType<typeof moveHold> {
        if (this.#stale || this.#for !== switchedAt || (this.#kept.next !== null && now >= this.#kept.next)) {
            this.#kept = moveHold(rows, switchedAt, now);
            this.#for = switchedAt;
            this.#stale = false;
        }
        return this.#kept;
    }
}
