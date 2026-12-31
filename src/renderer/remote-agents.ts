import { WindowReceiver, type WindowCursor, type WindowRows } from '../core/mobile-wire.js';
import { withMail } from '../core/mail-once.js';
import type { OlderAsk, OlderReply } from '../core/older-chat.js';
import { FRAME_TOO_LARGE } from '../core/remote-frame.js';
import type { TimedEvent } from '../core/stream-view.js';
import type { AgentDetail } from './bridge.js';

/**
 * THE AGENTS OF ANOTHER MACHINE, AS A DESKTOP WINDOW READS THEM (Tynn #1260). Each was read whole, in one answer, and each
 * change of it pushed whole: over a connection whose frames hold 384 KB, an ordinary day's chat was refused, and nothing of
 * it came after. Now an agent is a WINDOW on its ledger (core/mobile-wire.ts), as on a phone: the newest rows that fit, then
 * the rows before them a frame at a time, until the window holds what one on that machine does.
 *
 * TWO KINDS OF HOST. One of this release says `agent-window`: it sends patches of what is watched, each within the frame. One
 * from before (beta.69) answers the same `agent.watch`, but does not measure it, and pushes agents only whole: dropped when
 * large. So there fewer rows are asked for until the answer fits, and what the host does still say of the agent (`activity`,
 * the snapshot) is the sign to read what came since: one read at a time, never more than one a second, and every few seconds
 * while a turn runs. A change it does send whole is taken as it is.
 */
type Reply = { ok: true; value: unknown } | { ok: false; reason: string };
type Detail = Omit<AgentDetail, 'rows'>;
interface Push { readonly seq: number; readonly detail: Detail | null; readonly rows: WindowRows<TimedEvent> }
interface View { readonly onChange: (detail: AgentDetail | null) => void; readonly onProblem: ((reason: string | null) => void) | undefined }

export interface RemoteAgentsPorts {
    call(method: 'agent.watch' | 'agent.unwatch', ...args: unknown[]): Promise<Reply>;
    /** Older messages as the host reads them from the agent's log (Tynn #1252). */
    older(agentId: string, ask: OlderAsk): Promise<OlderReply>;
    on(channel: string, listener: (payload: unknown) => void): () => void;
    /** The host sends patches of what is watched (`agent-window`). */
    patches(): boolean;
}

/** How many of the newest rows an older host is asked for, until its answer fits. */
export const FEWER_ROWS: readonly number[] = [200, 100, 50, 25, 10, 4, 1];
/** The rows read back by themselves come to this much at most; before them, only as the person asks. */
export const FILL_MAX_BYTES = 6 * 1024 * 1024;
/** A read nobody then follows is let go. */
const UNUSED_MS = 5_000;
const SOON_MS = 400, APART_MS = 1_000, WHILE_WORKING_MS = 5_000;
/** Rows an older host is asked for again at each read: a reply grows, and a message is put in its place among the last. */
const AGAIN = 8;
/** An answer to "older" that read rows of the running session: the chat asks again, from the ledger as it is by then. */
const LIVE = Number.MAX_SAFE_INTEGER;
const RECORDED = /:h\d+(?:\.\d+)?$/;

const tooLarge = (reason: string): boolean => reason === FRAME_TOO_LARGE;
/** What an older host cannot send even in its smallest piece. */
export const TOO_LARGE_FROM_THERE = 'It is too large for the older Genie on that machine to send. Update Genie there.';

class Watched {
    readonly views = new Set<View>();
    readonly offs: (() => void)[] = [];
    rows: readonly TimedEvent[] = [];
    seq = 0;
    detail: Detail | null = null;
    /** How many rows are before the window; `null` = an older host, which does not say. */
    earlier: number | null = null;
    /** An older host was asked for fewer rows than there may be. */
    cut = false;
    open = false;
    reading: Promise<void> | null = null;
    filling = false;
    filled = 0;
    timer: ReturnType<typeof setTimeout> | null = null;
    /** `timer` is for something the host said, not for the slow look while a turn runs. */
    timerSoon = false;
    readAt = 0;
    /** The host said something of it that is not read yet. */
    stale = false;
    card = '';
    problem: string | null = null;
    asked = 0;
}

export class RemoteAgents {
    readonly #ports: RemoteAgentsPorts;
    readonly #agents = new Map<string, Watched>();

    constructor(ports: RemoteAgentsPorts) { this.#ports = ports; }

    /** The agent as it is now; the read rejects with the host's reason. */
    async detail(agentId: string): Promise<AgentDetail | null> {
        const a = this.#agent(agentId);
        // Watched already by another view, and kept up by patches: nothing to ask.
        if (!(a.open && a.views.size > 0 && this.#ports.patches())) {
            try { await this.#read(agentId, a); }
            finally { if (a.views.size === 0) setTimeout(() => { if (a.views.size === 0) this.#drop(agentId, a); }, UNUSED_MS); }
            this.#said(a, null);
            this.#emit(agentId, a);
        }
        const id = a.detail?.agent.id;
        if (id !== undefined && id !== agentId) {
            // Asked for by its name: what is watched, and heard of, is its id.
            this.#drop(agentId, a);
            return this.detail(id);
        }
        return this.#shown(agentId, a);
    }

    subscribe(agentId: string, onChange: View['onChange'], onProblem?: View['onProblem']): () => void {
        const a = this.#agent(agentId);
        const view: View = { onChange, onProblem };
        a.views.add(view);
        if (a.views.size === 1) {
            if (!this.#ports.patches()) this.#listen(agentId, a);
        }
        if (!a.open) void this.#refresh(agentId, a);
        else { void this.#fill(agentId, a); this.#next(agentId, a); }
        if (a.problem !== null) onProblem?.(a.problem);
        return () => {
            if (!a.views.delete(view) || a.views.size > 0) return;
            this.#drop(agentId, a);
        };
    }

    /** Nobody looks at it any more. */
    #drop(agentId: string, a: Watched): void {
        if (this.#agents.get(agentId) !== a) return;
        this.#agents.delete(agentId);
        for (const off of a.offs.splice(0)) off();
        if (a.timer !== null) clearTimeout(a.timer);
        void this.#ports.call('agent.unwatch', agentId);
    }

    /**
     * MESSAGES FROM BEFORE WHAT THE WINDOW HOLDS. While that is still the ledger (a long run, past what is read back by itself)
     * it takes in more of it; from the first recorded row on, the host reads the agent's log.
     */
    async older(agentId: string, ask: OlderAsk): Promise<OlderReply> {
        const a = this.#agents.get(agentId);
        const live = ask.before === null || (typeof ask.before === 'number' && ask.before > LIVE / 2);
        if (!live || !a || (a.earlier ?? 0) === 0 || RECORDED.test(a.rows[0]?.id ?? '')) return this.#ports.older(agentId, live && ask.before !== null ? { ...ask, before: null } : ask);
        const r = await this.#widen(agentId, a);
        if (!r.ok) return r;
        this.#emit(agentId, a);
        a.asked += 1;
        return { ok: true, rows: [], before: LIVE - a.asked };
    }

    #agent(agentId: string): Watched {
        let a = this.#agents.get(agentId);
        if (a) return a;
        const made = a = new Watched();
        this.#agents.set(agentId, made);
        // Heard from the first read on: a patch that came before a view did is one the next patch is based on.
        made.offs.push(this.#ports.on(`agent:${agentId}`, (p) => { this.#pushed(agentId, made, p); }));
        return made;
    }

    /** One read at a time; whoever asks while one is on its way is answered by it. */
    #read(agentId: string, a: Watched): Promise<void> {
        a.reading ??= this.#open(agentId, a).finally(() => { a.reading = null; a.readAt = Date.now(); this.#next(agentId, a); });
        return a.reading;
    }

    async #open(agentId: string, a: Watched): Promise<void> {
        a.stale = false;
        const held = a.rows, resume = a.detail?.rowsPending === true ? null : this.#ports.patches() ? wholeCursor(held) : olderHostCursor(held);
        let reason = FRAME_TOO_LARGE;
        for (const ask of [...(resume ? [{ resume }] : []), ...FEWER_ROWS.map((tail) => ({ tail }))]) {
            const r = await this.#ports.call('agent.watch', agentId, ask);
            if (r.ok) {
                const push = r.value as Push;
                if (this.#take(a, push, held, 'resume' in ask ? ask.resume.after : undefined)) { a.open = true; if ('tail' in ask && a.rows.length === push.rows.append.length) a.cut = a.earlier === null && a.rows.length >= ask.tail; return; }
                continue;
            }
            reason = r.reason;
            if (!tooLarge(reason)) break;
        }
        throw new Error(tooLarge(reason) ? TOO_LARGE_FROM_THERE : reason);
    }

    /** What an answer or a patch makes of the rows; `false` = it is on rows this window does not hold. */
    #take(a: Watched, push: Push, held: readonly TimedEvent[], after?: string): boolean {
        if (push.detail === null) { a.detail = null; a.rows = []; a.seq = push.seq; a.earlier = 0; return true; }
        const { base, keep, append, prepend } = push.rows, detail = withMail(a.detail?.comms, push.detail);
        if (detail === undefined) return false;
        let rows: readonly TimedEvent[];
        if (base === null) {
            rows = append;
            a.filled = 0;
            // An older host has no window to keep in step with: the rows from before these, held already, stay.
            const at = push.rows.earlier === undefined && append[0] ? held.findIndex((r) => r.id === append[0]!.id) : -1;
            if (at > 0) rows = [...held.slice(0, at), ...append];
        } else {
            const on = base === 'resume' ? held : a.rows;
            if ((base !== 'resume' && base !== a.seq) || keep > on.length) return false;
            // A row was put in among those held: what the host keeps is not what is kept here.
            if (base === 'resume' && on[keep - 1]?.id !== after) return false;
            rows = [...(prepend ?? []), ...(keep === on.length && append.length === 0 ? on : [...on.slice(0, keep), ...append])];
        }
        a.rows = rows;
        a.seq = push.seq;
        a.detail = detail;
        a.earlier = push.rows.earlier ?? (typeof base === 'number' ? a.earlier : null);
        return true;
    }

    #pushed(agentId: string, a: Watched, payload: unknown): void {
        const whole = payload as AgentDetail | null;
        if (whole === null || Array.isArray(whole.rows)) {
            // An older host's: the agent whole, small enough to come.
            const { rows, ...detail } = whole ?? { rows: [] };
            a.rows = rows;
            a.detail = whole === null ? null : detail as Detail;
            a.earlier = null;
            a.cut = false;
            a.open = true;
            a.stale = false;
            a.readAt = Date.now();
        } else if (!this.#take(a, payload as Push, a.rows)) { void this.#refresh(agentId, a); return; }
        this.#said(a, null);
        this.#emit(agentId, a);
        void this.#fill(agentId, a);
        this.#next(agentId, a);
    }

    /** What an older host still says of an agent whose changes it cannot send. */
    #listen(agentId: string, a: Watched): void {
        const heard = (): void => { a.stale = true; this.#next(agentId, a); };
        a.offs.push(this.#ports.on('activity', (p) => { if ((p as { agentId?: unknown } | null)?.agentId === agentId) heard(); }));
        a.offs.push(this.#ports.on('snapshot', (p) => {
            const card = JSON.stringify((p as { agents?: readonly { id: string }[] } | null)?.agents?.find((x) => x.id === agentId)) ?? '';
            if (card === a.card) return;
            a.card = card;
            heard();
        }));
    }

    /** When an older host is asked again: soon after it said something, else every few seconds while a turn runs or its history is still coming. */
    #next(agentId: string, a: Watched): void {
        if (this.#ports.patches() || a.views.size === 0 || a.reading !== null) return;
        const working = a.detail?.session?.turnState === 'working', pending = a.detail?.rowsPending === true;
        const since = Date.now() - a.readAt;
        const wait = a.stale || pending ? Math.max(SOON_MS, APART_MS - since) : working ? Math.max(SOON_MS, WHILE_WORKING_MS - since) : null;
        if (a.timer !== null) {
            // What is said again and again does not put the read off: only a sooner one takes its place.
            if (a.stale && a.timerSoon) return;
            clearTimeout(a.timer);
            a.timer = null;
        }
        if (wait === null) return;
        a.timerSoon = a.stale;
        a.timer = setTimeout(() => {
            a.timer = null;
            // It came whole meanwhile, and nothing was said since.
            if (a.timerSoon && !a.stale) { this.#next(agentId, a); return; }
            void this.#refresh(agentId, a);
        }, wait);
    }

    async #refresh(agentId: string, a: Watched): Promise<void> {
        try {
            await this.#read(agentId, a);
            if (a.views.size === 0) return;
            this.#said(a, null);
            this.#emit(agentId, a);
            void this.#fill(agentId, a);
        } catch (error) {
            if (a.views.size === 0) return;
            this.#said(a, error instanceof Error ? error.message : String(error));
        }
    }

    /** The rows before the window, read back one frame after another while somebody looks. */
    async #fill(agentId: string, a: Watched): Promise<void> {
        if (a.filling || !this.#fills(a)) return;
        a.filling = true;
        try {
            while (this.#fills(a) && (await this.#widen(agentId, a)).ok) this.#emit(agentId, a);
        } finally { a.filling = false; }
        // No more by itself: what is left is said in front of the rows.
        if (a.views.size > 0) this.#emit(agentId, a);
    }

    #fills(a: Watched): boolean {
        return a.views.size > 0 && a.open && (a.earlier ?? 0) > 0 && a.filled < FILL_MAX_BYTES;
    }

    async #widen(agentId: string, a: Watched): Promise<{ ok: true } | { ok: false; reason: string }> {
        const before = a.earlier;
        const r = await this.#ports.call('agent.watch', agentId, { older: true });
        if (!r.ok) { a.filled = FILL_MAX_BYTES; return r; }
        const push = r.value as Push;
        if (!this.#take(a, push, a.rows)) { await this.#read(agentId, a).catch(() => {}); return { ok: false, reason: 'the chat moved on while it was read; try again' }; }
        a.filled += JSON.stringify(push.rows.prepend ?? push.rows.append).length;
        return a.earlier !== null && before !== null && push.rows.base !== null && a.earlier >= before ? { ok: false, reason: 'the history did not go further back' } : { ok: true };
    }

    #said(a: Watched, problem: string | null): void {
        if (a.problem === problem) return;
        a.problem = problem;
        for (const v of [...a.views]) v.onProblem?.(problem);
    }

    #emit(agentId: string, a: Watched): void {
        const shown = this.#shown(agentId, a);
        for (const v of [...a.views]) v.onChange(shown);
    }

    /** The detail as a window draws it: rows that are not here are said in front of those that are. */
    #shown(agentId: string, a: Watched): AgentDetail | null {
        if (a.detail === null) return null;
        const first = a.rows[0];
        const front: TimedEvent[] = (a.earlier ?? 0) > 0 && !a.filling && !this.#fills(a) && a.views.size > 0
            ? [{ id: `${agentId}:before`, at: null, event: { kind: 'earlier', count: a.earlier! } }]
            : a.cut && first?.event.kind !== 'earlier'
                ? [{ id: `${agentId}:before`, at: null, event: { kind: 'notice', level: 'info', message: 'Earlier messages are on the machine this agent runs on. Update Genie there to read them here.', chat: true } }]
                : [];
        return { ...a.detail, rows: front.length > 0 ? [...front, ...a.rows] : a.rows } as AgentDetail;
    }
}

const wholeCursor = (rows: readonly TimedEvent[]): WindowCursor | null => cursorAt(rows, rows.length - 2);

/** An older host sends only what is after the cursor, so it is put before whatever may still change: a call that runs, the last rows. */
function olderHostCursor(rows: readonly TimedEvent[]): WindowCursor | null {
    const running = rows.findIndex((r) => r.event.kind === 'tool' && (r.event.status === 'pending' || r.event.status === 'in_progress'));
    const last = Math.max(0, rows.length - 1 - AGAIN);
    return cursorAt(rows, Math.min(rows.length - 2, last, running < 0 ? last : Math.max(0, running - 1)));
}

function cursorAt(rows: readonly TimedEvent[], after: number): WindowCursor | null {
    return after < 0 ? null : { from: rows[0]!.id, after: rows[after]!.id };
}
