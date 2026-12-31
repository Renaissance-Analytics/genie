import { heldRows, rowsPatch, type AgentPushPayload, type HeldRows } from '../core/agent-push-wire.js';
import { mailOf, mailOnce } from '../core/mail-once.js';
import { Coalescer } from '../core/coalesce.js';
import { measureAgentRead } from '../core/agent-read-timing.js';
import { asAgentId, type AgentId } from '../core/identity.js';
import type { InboxApi } from './agent-stores-api.js';

/** Mail arrival and receipt changes refresh the participants' watched chats, without an estate-wide push or poll. */
export function wireInboxChatUpdates(inbox: Pick<InboxApi, 'onMessagesChanged'>, changed: (agentId: AgentId) => void): () => void {
    return inbox.onMessagesChanged(messages => {
        const participants = new Set(messages.flatMap(message => [message.from, message.to]));
        for (const participant of participants) {
            const agentId = asAgentId(participant);
            if (agentId) changed(agentId);
        }
    });
}

export interface AgentPushPorts<D extends { readonly rows: readonly R[] }, R> {
    /** The agent's detail now; `null` = no such agent. */
    detailFor(agentId: string): D | null;
    /**
     * To the window, on the agent's own channel. `held` = it is large and lies there until the window has read it (`read`, also when it is
     * given up or too old); `no-room` = too much lies there already; `failed` = it could not be sent.
     */
    send(agentId: string, payload: AgentPushPayload<Omit<D, 'rows'>, R>, read: () => void): 'sent' | 'held' | 'no-room' | 'failed' | void;
    /** Whether the window takes only what changed of an agent's mail (core/mail-once.ts). */
    mailOnce?(): boolean;
    /** Whether one more large push can be taken now; asked before a refused one is built again. */
    room?(): boolean;
    /** It could not be built. */
    failed?(error: unknown): void;
    schedule(ms: number, fn: () => void): () => void;
    now(): number;
}

/** What the window has of an agent: the rows of the push it applied last, and the mail. */
type Held<R> = HeldRows<R> & { readonly mail: ReturnType<typeof mailOf> };

/** At most this often per agent: twenty a second still reads as live text, and costs a fraction of a core. */
export const AGENT_PUSH_INTERVAL_MS = 50;
/** One that could not be built or sent is tried again after so long, the last of these from then on. */
export const AGENT_PUSH_AGAIN_MS: readonly number[] = [1_000, 5_000, 30_000];

/**
 * WHAT MAIN PUSHES TO THE WINDOW WHEN AN AGENT CHANGES (the owner, 2026-10-20: "severe UI lag like 3 seconds to show any
 * text at all and a whole minute plus to render an FTQ").
 *
 * It used to build the agent's whole detail — its ledger of thousands of rows included — and send it, on EVERY event of
 * EVERY agent, whether or not the window was showing that agent. Now:
 *
 *  - **only what the window watches** — the preload says which agents it shows (`watch`); nothing is built or sent for
 *    the others. A new watcher is sent the whole ledger at once;
 *  - **coalesced** — at most one push per agent per `AGENT_PUSH_INTERVAL_MS`, the first at once and the last carrying the
 *    latest state (core/coalesce.ts);
 *  - **only the rows that changed** — a patch against the window's last push (core/agent-push-wire.ts), which the
 *    preload applies before the renderer sees a whole detail as it always has;
 *  - **its mail once** (Tynn #1718): whole with the first push, then only what changed of it (core/mail-once.ts);
 *  - **a large one is followed by the next only when the window has read it** (Tynn #1629): each took a place of the window's few, so one
 *    busy agent took them all from a window that reads slowly. What changes meanwhile is one push after it;
 *  - **one the window has no room for waits** (Tynn #1629): nothing is built for it until a place is free (`roomFreed`). Then the
 *    one that waits longest goes first, as it stands at that moment, one for each turn of the loop;
 *  - **one that failed is tried again by itself**, later each time, and the others go on.
 */
export class AgentPush<D extends { readonly rows: readonly R[] }, R> {
    readonly #ports: AgentPushPorts<D, R>;
    readonly #watched = new Set<string>();
    /** What the window holds per agent: the push it applied last. */
    readonly #held = new Map<string, Held<R>>();
    /** Whose large push lies unread, and whether it changed since. */
    readonly #unread = new Map<string, boolean>();
    /** Wait for a place, in the order they came. */
    #waiting: string[] = [];
    #next: (() => void) | null = null;
    /** Whose turn it is: taken from those that wait and not sent yet. The next one's turn comes after that. */
    #turn: string | null = null;
    /** Failed the last time: how often in a row, and what ends the wait for the next try. */
    readonly #failed = new Map<string, { times: number; cancel: () => void }>();
    #stopped = false;
    #seq = 0;
    readonly #coalescer: Coalescer<string>;

    constructor(ports: AgentPushPorts<D, R>) {
        this.#ports = ports;
        this.#coalescer = new Coalescer<string>({ intervalMs: AGENT_PUSH_INTERVAL_MS, flush: (id) => this.#push(id), schedule: ports.schedule, now: ports.now });
    }

    /** The window shows this agent (`true`) or no longer does (`false`). Watching starts with the whole ledger. */
    watch(agentId: string, on: boolean): void {
        // Either way the window holds nothing for it now: a patch would have nothing to apply to.
        this.#held.delete(agentId);
        this.#coalescer.forget(agentId);
        this.#failed.get(agentId)?.cancel();
        if (!on) {
            this.#failed.delete(agentId);
            this.#watched.delete(agentId);
            if (this.#unread.has(agentId)) this.#unread.set(agentId, false);
            this.#waiting = this.#waiting.filter((id) => id !== agentId);
            if (this.#turn === agentId) { this.#turn = null; this.roomFreed(); }
            return;
        }
        this.#watched.add(agentId);
        // One that waits keeps its turn, and is sent whole then.
        if (!this.#waiting.includes(agentId)) this.#coalescer.request(agentId);
    }

    /** How many wait for a place. */
    get waiting(): number { return this.#waiting.length + (this.#turn === null ? 0 : 1); }

    /** A place is free in the window. */
    roomFreed(): void {
        if (this.#stopped || this.#waiting.length === 0 || this.#next !== null || this.#turn !== null) return;
        this.#next = this.#ports.schedule(0, () => {
            this.#next = null;
            if (this.#waiting.length === 0 || this.#ports.room?.() === false) return;
            this.#turn = this.#waiting.shift()!;
            this.#coalescer.request(this.#turn);
        });
    }

    /** Its large push was read, or went unread. Whoever waits for a place already has it first. */
    #read(agentId: string): void {
        const changed = this.#unread.get(agentId) === true;
        this.#unread.delete(agentId);
        if (this.#stopped || !changed || !this.#watched.has(agentId)) return;
        if (this.#waiting.length === 0) this.#coalescer.request(agentId);
        else if (!this.#waiting.includes(agentId)) this.#waiting.push(agentId);
    }

    /** The agent changed. */
    changed(agentId: string): void {
        if (this.#watched.has(agentId) && !this.#waiting.includes(agentId) && !this.#failed.has(agentId)) this.#coalescer.request(agentId);
    }

    /** Stop: nothing waiting is sent (a quit). */
    stop(): void {
        this.#stopped = true;
        for (const { cancel } of this.#failed.values()) cancel();
        this.#failed.clear();
        this.#next?.();
        this.#next = null;
        this.#waiting = [];
        this.#turn = null;
        this.#coalescer.stop();
    }

    #push(agentId: string): void {
        if (this.#stopped || !this.#watched.has(agentId)) return;
        const turn = this.#turn === agentId;
        if (turn) this.#turn = null;
        const waits = this.#take(agentId, turn);
        if (turn && !waits) this.roomFreed();
    }

    /** Build and send it; `true` = it waits for a place: one whose turn it was as the first again, any other as the last. */
    #take(agentId: string, turn: boolean): boolean {
        if (this.#unread.has(agentId)) { this.#unread.set(agentId, true); return false; }
        const before = this.#held.get(agentId) ?? null;
        let how: ReturnType<AgentPushPorts<D, R>['send']>;
        try { how = this.#send(agentId, before); } catch (error) { how = 'failed'; this.#ports.failed?.(error); }
        if (how === 'failed') { this.#again(agentId); return false; }
        this.#failed.delete(agentId);
        if (how === 'held') this.#unread.set(agentId, false);
        if (how !== 'no-room') return false;
        // The window has nothing of this one: the next goes on from what it has.
        if (before === null) this.#held.delete(agentId); else this.#held.set(agentId, before);
        if (turn) this.#waiting.unshift(agentId); else if (!this.#waiting.includes(agentId)) this.#waiting.push(agentId);
        return true;
    }

    /** Whatever the window has of it, it begins anew, by itself and never at once. */
    #again(agentId: string): void {
        this.#held.delete(agentId);
        if (this.#stopped) return;
        const times = (this.#failed.get(agentId)?.times ?? 0) + 1;
        this.#failed.set(agentId, { times, cancel: this.#ports.schedule(AGENT_PUSH_AGAIN_MS[Math.min(times, AGENT_PUSH_AGAIN_MS.length) - 1]!, () => this.#coalescer.request(agentId)) });
    }

    #send(agentId: string, before: Held<R> | null): ReturnType<AgentPushPorts<D, R>['send']> {
        const payload = measureAgentRead(agentId, 'producer', () => {
            const detail = this.#ports.detailFor(agentId);
            const rows = detail?.rows ?? [];
            const seq = ++this.#seq;
            const patch = rowsPatch(before, rows);
            let rest: Omit<D, 'rows'> | null = null;
            if (detail !== null) {
                const { rows: _rows, ...others } = detail;
                rest = others;
            }
            this.#held.set(agentId, { ...heldRows(seq, rows), mail: mailOf(rest) });
            // On a push that starts the window over it is whole, as the rows are.
            if (rest !== null && before !== null && 'comms' in rest && this.#ports.mailOnce?.() === true) rest = { ...rest, comms: mailOnce(before.mail, mailOf(rest)) };
            return { seq, detail: rest, rows: patch };
        });
        return measureAgentRead(agentId, 'send', () => this.#ports.send(agentId, payload, () => this.#read(agentId)));
    }
}
