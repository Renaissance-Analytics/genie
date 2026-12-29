import { supportsAppendLog, Thread, type JsonObject, type SessionStore } from '@particle-academy/prism-harness';
import { threadKeyFor, type AgentId } from './identity.js';
import type { NotSaved, SaveAnswer } from './not-saved.js';
import type { LockHeldWhy } from './thread-lock-guard.js';
import { promptRowOf, readPromptRows, ThreadStore, type HistoryRow } from './thread-store.js';
import { utf8Bytes } from './tool-row-bound.js';

/**
 * A CHAT THAT IS NOT BEING SAVED (Tynn #1251). A row the chat's file cannot take is kept here, in order, and written once it can: tried
 * again every {@link SAVE_AGAIN_MS}, and at once when the person presses the button. It used to be dropped, for weeks, with one line in the
 * work stream to say so. Kept per agent and per store, not per run: a restarted agent goes on behind what still waits.
 *
 * WITHIN A BOUND: {@link KEEP_ROWS} rows or {@link KEEP_BYTES} of them, in this process's memory. Past either the OLDEST go, are counted, and
 * the chat says how many. What waits ends with Genie itself.
 */
export const KEEP_ROWS = 20_000;
export const KEEP_BYTES = 32 * 1024 * 1024;
export const SAVE_AGAIN_MS = 15_000;
/** One write of kept rows: as a session's own batches are bounded. */
const BATCH_ROWS = 256;
const BATCH_BYTES = 2 * 1024 * 1024;
const MESSAGE_CHARS = 160;

export interface LateRow { readonly message: JsonObject; readonly at: string }

const HELD: Readonly<Record<LockHeldWhy, { readonly why: string; readonly label: string }>> = {
    alive: { why: 'another program on this computer is using its file.', label: 'Save it now' },
    shared: { why: 'its file is in a shared or synced folder, and another computer may be writing to it. If Genie is open there, close it first.', label: 'Save it here' },
    unknown: { why: 'Genie cannot tell which program is using its file. If another Genie uses it, close that one first.', label: 'Save it here' },
};

function reasonOf(error: unknown, held: LockHeldWhy | null): { readonly why: string; readonly label: string } {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'session_locked') return HELD[held ?? 'unknown'];
    const label = 'Try again';
    if (code === 'ENOSPC' || code === 'EDQUOT') return { why: 'the disk is full.', label };
    if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS' || code === 'EBUSY') return { why: 'this computer does not let Genie write to its file.', label };
    const said = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim();
    return { why: `Genie could not write to its file (${said.length > MESSAGE_CHARS ? `${said.slice(0, MESSAGE_CHARS)}…` : said}).`, label };
}

/**
 * Append rows with the time each was SAID, as ONE write under the chat's lock: all of them, or none (core/thread-store.ts `appendLog`).
 * The shape is `Thread.record`'s own, which only knows the time of the write.
 */
export async function recordLate(store: SessionStore, key: string, rows: readonly LateRow[], waitSeconds?: number): Promise<void> {
    if (!supportsAppendLog(store) || ((await store.logLength(key)) === null && (await store.get(key)) !== null)) {
        await new Thread(store, key).record(rows.map((row) => row.message));
        return;
    }
    await store.withLock(key, async () => {
        const length = (await store.logLength(key)) ?? 0;
        await store.appendLog(key, rows.map((row, index) => ({ position: length + index + 1, message: row.message, run_id: null, recorded_at: row.at })));
    }, undefined, waitSeconds);
}

export interface UnsavedOptions { readonly keepRows?: number; readonly keepBytes?: number; readonly againMs?: number }

export class UnsavedRows {
    readonly #store: SessionStore;
    readonly #agentId: AgentId;
    readonly #key: string;
    #o: Required<UnsavedOptions> = { keepRows: KEEP_ROWS, keepBytes: KEEP_BYTES, againMs: SAVE_AGAIN_MS };
    #rows: Array<LateRow & { readonly bytes: number }> = [];
    #bytes = 0;
    /** How many of the first rows are being written now: never dropped for the bound. */
    #writing = 0;
    #lost = 0;
    #written = 0;
    #state: NotSaved | null = null;
    #flushing: Promise<boolean> | null = null;
    #timer: ReturnType<typeof setTimeout> | null = null;
    #listener: ((state: NotSaved | null, lost: number) => void) | null = null;

    constructor(store: SessionStore, agentId: AgentId) { this.#store = store; this.#agentId = agentId; this.#key = threadKeyFor(agentId); }

    /** A test makes them small. */
    bound(options: UnsavedOptions): void { this.#o = { ...this.#o, ...options }; }
    /** Rows wait: whatever comes next goes behind them. */
    get waiting(): boolean { return this.#rows.length > 0; }
    /** Rows not in the chat's file: the waiting ones, and the ones gone past the bound. */
    get unsaved(): number { return this.#rows.length + this.#lost; }
    get state(): NotSaved | null { return this.#state; }
    /** What waits, in order. */
    get rows(): readonly LateRow[] { return this.#rows; }
    /** How many of these the chat's file has taken: it changed while the file was read, so that read may have missed some. */
    get written(): number { return this.#written; }
    /** Who says it, one at a time: the agent's newest run. `null` = it is saved again, `lost` rows short. */
    listen(listener: (state: NotSaved | null, lost: number) => void): void { this.#listener = listener; }

    /** Keep rows; `error`: why they could not be written, when that is new. */
    async add(rows: readonly LateRow[], error?: unknown): Promise<void> {
        for (const row of rows) {
            const bytes = utf8Bytes(JSON.stringify(row.message) ?? '');
            this.#rows.push({ ...row, bytes });
            this.#bytes += bytes;
        }
        while (this.#rows.length > this.#writing + 1 && (this.#rows.length > this.#o.keepRows || this.#bytes > this.#o.keepBytes)) {
            const [gone] = this.#rows.splice(this.#writing, 1);
            this.#bytes -= gone!.bytes;
            this.#lost += 1;
        }
        if (error !== undefined) await this.#failed(error);
        else if (this.#state !== null && this.#state.lost !== this.#lost) this.#say({ ...this.#state, lost: this.#lost });
        this.#again();
    }

    /** Write what waits, in order. `true` = nothing waits any more. */
    flush(): Promise<boolean> {
        this.#flushing ??= this.#write().finally(() => { this.#flushing = null; });
        return this.#flushing;
    }

    async #write(): Promise<boolean> {
        try {
            while (this.#rows.length > 0) {
                let end = 0, bytes = 0;
                while (end < this.#rows.length && (end === 0 || (end < BATCH_ROWS && bytes < BATCH_BYTES))) { bytes += this.#rows[end]!.bytes; end += 1; }
                this.#writing = end;
                // A second is enough to meet the ordinary holder: what fails is tried again.
                await recordLate(this.#store, this.#key, this.#rows.slice(0, end), 1);
                this.#rows.splice(0, end);
                this.#written += end;
                this.#bytes -= bytes;
                this.#writing = 0;
            }
        } catch (error) {
            this.#writing = 0;
            await this.#failed(error);
            this.#again();
            return false;
        }
        const lost = this.#lost;
        this.#lost = 0;
        if (this.#timer !== null) { clearTimeout(this.#timer); this.#timer = null; }
        if (this.#state !== null) { this.#state = null; this.#tell(lost); }
        return true;
    }

    async #failed(error: unknown): Promise<void> {
        const locked = (error as { code?: unknown } | null)?.code === 'session_locked';
        const held = locked && this.#store instanceof ThreadStore ? await this.#store.lockHeldWhy(this.#key).catch(() => null) : null;
        const { why, label } = reasonOf(error, held);
        this.#say({ words: `This chat is not being saved: ${why}`, label, since: this.#state?.since ?? Date.now(), lost: this.#lost });
    }

    #say(next: NotSaved): void {
        const was = this.#state;
        this.#state = next;
        if (was === null || was.words !== next.words || was.lost !== next.lost) this.#tell(next.lost);
    }

    #tell(lost: number): void { try { this.#listener?.(this.#state, lost); } catch { /* a listener costs no row */ } }

    #again(): void {
        if (this.#timer !== null || this.#rows.length === 0) return;
        this.#timer = setTimeout(() => { this.#timer = null; void this.flush(); }, this.#o.againMs);
        this.#timer.unref?.();
    }
}

const kept = new WeakMap<SessionStore, Map<AgentId, UnsavedRows>>();

/** What waits for this agent's chat in this store. */
export function unsavedRowsOf(store: SessionStore, agentId: AgentId): UnsavedRows {
    let agents = kept.get(store);
    if (!agents) kept.set(store, agents = new Map());
    let rows = agents.get(agentId);
    if (!rows) agents.set(agentId, rows = new UnsavedRows(store, agentId));
    return rows;
}

/**
 * An agent's prompts as its chat's file has them, and behind them those that still wait to be written there (Tynn #1480): a message sent
 * while the file could not be written is owed to the next run like any other. The waiting ones are always the newest: whatever comes
 * after them waits behind them. One that is being written just then may stand in both, which says the same twice.
 */
export async function readOwedRows(store: SessionStore, agentId: AgentId): Promise<{ rows: HistoryRow[] }> {
    const late = unsavedRowsOf(store, agentId);
    for (;;) {
        const written = late.written;
        const { rows } = await readPromptRows(store, agentId);
        if (late.written === written) return { rows: [...rows, ...late.rows.flatMap((row) => promptRowOf(row.message, row.at) ?? [])] };
    }
}

/** Every chat in this store that is not being saved. */
export function chatsNotSaved(store: SessionStore): Array<{ readonly agentId: AgentId; readonly state: NotSaved }> {
    return [...(kept.get(store) ?? [])].flatMap(([agentId, rows]) => (rows.state === null ? [] : [{ agentId, state: rows.state }]));
}

/**
 * THE BUTTON: save it now. A lock whose owner only looks alive is looked at closer (`startedAt`: when that process began, `null` = not
 * known): a process younger than the lock is not its owner. One this computer cannot judge is taken on the person's word, which is
 * what the words beside the button ask for. A process that may be the owner keeps it, and the answer says so.
 */
export async function saveChatNow(store: SessionStore, agentId: AgentId, startedAt: (pid: number) => Promise<number | null>): Promise<SaveAnswer> {
    const rows = unsavedRowsOf(store, agentId);
    if (store instanceof ThreadStore) {
        const freed = await store.freeLock(threadKeyFor(agentId), startedAt);
        if (!freed.ok) return freed;
    }
    return (await rows.flush()) ? { ok: true } : { ok: false, reason: rows.state?.words ?? 'This chat could not be saved. Try again.' };
}
