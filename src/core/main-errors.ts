import type { DeckItem } from './deck.js';
import { filesWords, listOf, namesOf } from './unsaved-shelf.js';
import type { UpdateFailedRecord } from './update-failed.js';

/**
 * THE MAIN PROCESS'S POLICY FOR AN ERROR NOBODY CAUGHT (the owner, 2026-10-15): log it, record it as a recoverable
 * problem the person can see, and keep running — never a blocking dialog, never an exit.
 *
 * ## Why a listener at all
 *
 * Electron opens its own "A JavaScript error occurred in the main process" dialog for an uncaught exception ONLY when
 * the process has no `uncaughtException` listener. On Linux that dialog is `gtk_dialog_run` on the main thread: a
 * modal loop that blocks everything else the main process does. Measured on 2026-10-15 — an uncaught EPIPE from the
 * terminal host's pty raised it, and Genie froze behind it: the window, the DevTools endpoint, every agent and every
 * site unresponsive, with the dialog itself often hidden behind other windows. One listener is what removes that
 * dialog; this module is what the listener does instead of nothing.
 *
 * An `unhandledRejection` listener is installed beside it for the same reason: with none, Node's default
 * (`--unhandled-rejections=throw`) turns a rejected promise nobody awaited into an uncaught exception — the same dialog.
 *
 * ## What "recoverable" means here, and where the person sees it
 *
 * Each distinct error is a Deck item from Genie itself (`source: 'genie'`, the same surface as the Trust ask): the
 * Deck is where Genie says "something needs you", its count is the rail's one badge, and an item there is answered in
 * place — here with Dismiss. It is not an agent's warning row: an agent's recoverable provider problem (session.ts,
 * #261) belongs to that agent's stream; an error in the main process belongs to no agent.
 *
 * ## Repeats, and the bound
 *
 * A repeat — the same kind, message and top stack frame — is ONE item with a count, never N items: an EPIPE storm
 * from one dead pipe is one problem. The log line is written in full (with the stack) the first time, and again with
 * the count each time the count reaches a power of two. That bound matters beyond tidiness: when stderr is itself the
 * dead pipe, every log write can raise the next EPIPE, and a handler that logged every repeat would feed itself
 * forever. With powers of two it stops after one more line.
 *
 * At most `MAX_MAIN_ERRORS` distinct errors are kept; a new one past that replaces the one seen LEAST recently, and
 * the number replaced is itself a Deck item — nothing leaves the Deck without the person being told.
 *
 * ## How it reaches the window
 *
 * genie-host serves the window's page, and its Deck does not know this book. So the window's process says the book's items to
 * it on that window's own connection (main/window-errors.ts, main/window-tunnel.ts), and it puts them before its own items in
 * that window's Deck alone (Tynn #1361): another window, a phone or another machine never has them.
 *
 * ## Errors before the window exists
 *
 * The book exists from main.ts's first statement, so an error raised while Genie is still starting — before the
 * registry, before the window — is recorded and logged at once, and is on the Deck the moment the window first reads
 * it. It is never a native dialog. A `boot()` that REJECTS is a different thing — Genie did not start — and stays
 * main.ts's own `boot().catch`.
 */

/**
 * `stop-unverified`: an agent's stop could not be verified — a process of its run is still running, or the machine could
 * not be read (hosting plan 1.1/1.3). Not a crash: a Deck item, because "Stop" must never quietly mean "probably".
 */
export type MainErrorKind = 'uncaught-exception' | 'unhandled-rejection' | 'stop-unverified' | 'containment-unready' | 'agent-host' | 'update-failed' | 'host-copy' | 'edits-lost' | 'edits-left-over';

export const MAIN_ERROR_DECK_PREFIX = 'genie:main-error:';
/** The Deck item that says how many distinct errors were replaced to keep the list bounded. */
export const MAIN_ERROR_OVERFLOW_ID = `${MAIN_ERROR_DECK_PREFIX}overflow`;
export const MAX_MAIN_ERRORS = 20;

export interface MainError {
    /** The Deck item's id: the prefix and a hash of the identity below. */
    readonly id: string;
    readonly kind: MainErrorKind;
    readonly message: string;
    /** The first `at …` line of the stack, or `''` when there is none (a rejection with a string reason). */
    readonly topFrame: string;
    readonly stack: string | null;
    readonly count: number;
    /** Epoch ms. */
    readonly firstAt: number;
    readonly lastAt: number;
    /** `host-copy` only: Try again made the copy. The item then says so and offers Dismiss alone. */
    readonly settled?: boolean;
    /** `update-failed` only: the record it was made from, which Dismiss clears. */
    readonly update?: UpdateFailedRecord;
    /** `edits-lost` and `edits-left-over` only: every file. */
    readonly files?: readonly string[];
}

export interface Recorded {
    readonly error: MainError;
    /** True the first time this error is seen (and the first time after a Dismiss). */
    readonly first: boolean;
    /** Whether this occurrence is written to the log: the first, then each power-of-two count. */
    readonly log: boolean;
}

const KIND_LABEL: Record<MainErrorKind, string> = {
    'uncaught-exception': 'uncaught exception',
    'unhandled-rejection': 'unhandled promise rejection',
    'stop-unverified': 'unverified stop',
    'containment-unready': 'uncontained start',
    'agent-host': 'agent host problem',
    'update-failed': 'update not installed',
    'host-copy': 'host copy not made',
    'edits-lost': 'unsaved edits lost',
    'edits-left-over': 'unsaved edits left over',
};

/** The most of a message and of a stack that is kept: they are compared, logged and held for as long as Genie runs. */
export const MAX_MESSAGE = 4_000;
export const MAX_STACK = 16_000;
const UNREADABLE = 'a value that cannot be read';
/** The most of an object's fields that are read for its message. */
const MAX_FIELDS = 200;

/** Both ends: a stack begins with its message and ends with its frames. */
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max / 2)}…${text.slice(-max / 2)}`);

/**
 * Whatever was thrown — an Error, a string, an object, `undefined` — as a message, its stack and the stack's top frame. It never
 * throws, whatever reading the value does, and keeps no more than the caps above (Tynn #1362): it runs inside the handler of an
 * uncaught exception.
 */
export function describeThrown(thrown: unknown): { message: string; stack: string | null; topFrame: string } {
    try { return described(thrown); } catch { return { message: UNREADABLE, stack: null, topFrame: '' }; }
}

function described(thrown: unknown): { message: string; stack: string | null; topFrame: string } {
    if (thrown instanceof Error) {
        const code = (thrown as { code?: unknown }).code;
        const head = cut(String(thrown.message || thrown.name || 'Error'), MAX_MESSAGE);
        const message = typeof code === 'string' && !head.includes(code) ? `${head} (${code})` : head;
        const whole: unknown = thrown.stack;
        const stack = typeof whole === 'string' ? cut(whole, MAX_STACK) : null;
        const topFrame = stack?.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('at ')) ?? '';
        return { message, stack, topFrame };
    }
    if (typeof thrown === 'string') return { message: cut(thrown, MAX_MESSAGE), stack: null, topFrame: '' };
    let text: string, fields = 0;
    try { text = JSON.stringify(thrown, (_key, value: unknown) => { if (++fields > MAX_FIELDS) throw new Error('too large to read'); return typeof value === 'string' ? cut(value, MAX_MESSAGE) : value; }) ?? String(thrown); } catch { text = String(thrown); }
    return { message: cut(text, MAX_MESSAGE), stack: null, topFrame: '' };
}

/**
 * The identity of an error: kind, message, top frame. Two with the same identity are one problem seen twice.
 *
 * Hashed in plain TypeScript (cyrb53), not node:crypto: deck-resolve.ts imports this module for the id prefix, and the
 * renderer imports deck-resolve.ts — a Node builtin here would break the renderer's bundle.
 */
export function mainErrorId(kind: MainErrorKind, message: string, topFrame: string): string {
    const text = JSON.stringify([kind, message, topFrame]);
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 2654435761);
        h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return MAIN_ERROR_DECK_PREFIX + (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

const isPowerOfTwo = (n: number): boolean => n > 0 && (n & (n - 1)) === 0;

/** The log line for one recorded occurrence: the full stack the first time, the count after. */
export function mainErrorLogLine(recorded: Recorded, where = 'the main process'): string {
    const e = recorded.error;
    const head = `[genie] ${KIND_LABEL[e.kind]} in ${where}, recorded on the Deck; Genie keeps running`;
    if (recorded.first) return `${head}: ${e.stack ?? e.message}`;
    return `${head}: ${e.message}${e.topFrame ? ` ${e.topFrame}` : ''} — seen ${e.count} times`;
}

/** The Deck's title; internal failures keep their technical details in the log (#636). */
export function mainErrorTitle(e: MainError): string {
    // Its first line is the title; the lines after it are read when the row is opened (core/deck.ts deckBody).
    if (e.kind === 'uncaught-exception' || e.kind === 'unhandled-rejection') return 'Genie recovered from an internal error.';
    if (e.kind === 'host-copy') return (e.settled ? [HOST_COPY_WORDS.madeTitle, ...HOST_COPY_WORDS.madeText] : [HOST_COPY_WORDS.title, ...HOST_COPY_WORDS.text]).join('\n');
    if (e.kind === 'update-failed') return [e.update?.to ? `Genie’s update to ${e.update.to} was not installed.` : 'Genie’s update was not installed.', e.update?.from ? `Genie still runs ${e.update.from}.` : 'Genie still runs the version it had.'].join('\n');
    if (e.kind === 'edits-lost') return `Your edits in ${e.message} were not saved when Genie closed, and are lost.`;
    if (e.kind === 'edits-left-over') return `Unsaved edits in ${e.message} are still kept. Their workspace has not been in Genie for 30 days.\nGenie removes nothing by itself. To use them, add the workspace again. They are in Settings, under Storage.`;
    const times = e.count === 1 ? '' : ` — ${e.count} times`;
    // prism-acp 0.21's supervisor could not be built or verified: its drivers refuse to start rather than run uncontained.
    if (e.kind === 'containment-unready') return `Agents cannot start contained: ${e.message.replace(/\.$/, '')}${times}. Until this is fixed an agent will not start, so none is left running uncontained. Each step is in ~/.genie/runtime/lifecycle.log.`;
    // The agent host (the host split, phase 1) could not start, or was lost and started again: said as it is.
    if (e.kind === 'agent-host') return `${e.message.replace(/[.]$/, '')}${times}. Each step is in ~/.genie/runtime/lifecycle.log.`;
    if (e.kind === 'stop-unverified') return `A stop could not be verified: ${e.message.replace(/\.$/, '')}${times}. Each step is in ~/.genie/runtime/lifecycle.log.`;
    return `Genie kept running after an ${KIND_LABEL[e.kind]}: ${e.message}${e.topFrame ? ` (${e.topFrame})` : ''}${times}. The stack is in Genie’s log.`;
}

/** Opens the log of the update that failed, not the lifecycle log. */
export const OPEN_UPDATE_LOG_OPTION = 'open-update-log';
/** Opens the launcher's Updates window, where the update can be asked again. */
export const OPEN_UPDATES_OPTION = 'open-updates';
const DISMISS = [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' as const }];
/** The window that was pressed in opens Settings > Storage, which lists them and can remove them. The notice itself removes nothing. */
export const SHOW_LEFT_OVER_OPTION = 'show-left-over';
const SHOW_LEFT_OVER = { id: SHOW_LEFT_OVER_OPTION, label: 'Show these edits', tone: 'neutral' as const };
const OPEN_LOG = { id: 'open-log', label: 'Open the log', tone: 'neutral' as const };
const OPEN_UPDATE_LOG = { id: OPEN_UPDATE_LOG_OPTION, label: 'Open the log', tone: 'neutral' as const };
const OPEN_UPDATES = { id: OPEN_UPDATES_OPTION, label: 'Updates', tone: 'neutral' as const };
const REPORT = { id: 'report', label: 'Report', tone: 'neutral' as const };
const RETRY = { id: 'retry', label: 'Try again', tone: 'neutral' as const };

/**
 * THE HOST'S COPY COULD NOT BE MADE, IN WORDS (Tynn #693; the owner, beta.61: "I have no idea what to do here"). The
 * title is what happened and what it means; under it, what works, why, and what Try again does. The error itself is the
 * item's `detail`, never its title. What is true (main/host-runtime.ts): Genie starts and runs as usual from the install,
 * and an installer ends a process that holds a file of the install, so the next update stops what the host runs.
 */
export const HOST_COPY_WORDS = {
    title: 'Genie could not copy its background host, so its next update will stop running agents, terminals and sites.',
    text: [
        'Everything works now. Genie runs your agents, terminals and sites in a background host, and keeps that host on its own copy of the program so that an update can install without ending it. This time the copy could not be made, so the host runs from the installed program.',
        'Try again makes the copy now. The host uses it the next time it starts.',
    ],
    madeTitle: 'Genie’s copy of its background host is made.',
    madeText: ['The host uses it the next time it starts. Until then, an update still stops running agents, terminals and sites.'],
    still: 'Genie still could not make the copy. The error is in this item.',
    gone: 'This item is no longer on the Deck. Nothing was done.',
} as const;

/** The kinds whose words point at the lifecycle log: each has Open the log beside Dismiss. */
const POINTS_AT_LIFECYCLE_LOG: readonly MainErrorKind[] = ['agent-host', 'containment-unready', 'stop-unverified'];

export class MainErrorBook {
    readonly #now: () => number;
    readonly #max: number;
    #errors: MainError[] = [];
    #replaced = 0;
    #replacedAt = 0;
    readonly #listeners = new Set<() => void>();

    readonly #same: (message: string) => string;

    /** `same`: the part of a message two errors share when they are the same fault. Absent = all of it. */
    constructor(options: { now?: () => number; max?: number; same?: (message: string) => string } = {}) {
        this.#now = options.now ?? Date.now;
        this.#max = options.max ?? MAX_MAIN_ERRORS;
        this.#same = options.same ?? ((message) => message);
    }

    record(kind: MainErrorKind, thrown: unknown): Recorded {
        const recorded = this.#keep(kind, thrown);
        this.#changed();
        return recorded;
    }

    #keep(kind: MainErrorKind, thrown: unknown): Recorded {
        const { message, stack, topFrame } = describeThrown(thrown);
        // The host's copy is ONE item however it fails (Tynn #693): its error is its detail, so the latest replaces the last. So is a failed update.
        const id = kind === 'host-copy' || kind === 'update-failed' ? mainErrorId(kind, '', '') : mainErrorId(kind, this.#same(message), topFrame);
        const at = this.#now();
        const known = this.#errors.find((e) => e.id === id);
        let recorded: Recorded;
        if (known) {
            const next: MainError = { ...known, message, stack, topFrame, settled: false, count: known.count + 1, lastAt: at };
            this.#errors = this.#errors.map((e) => (e.id === id ? next : e));
            recorded = { error: next, first: false, log: isPowerOfTwo(next.count) };
        } else {
            const fresh: MainError = { id, kind, message, topFrame, stack, count: 1, firstAt: at, lastAt: at };
            if (this.#errors.length >= this.#max) {
                // Bounded: the one seen least recently makes room, and the Deck says how many did.
                const stalest = this.#errors.reduce((a, b) => (b.lastAt < a.lastAt ? b : a));
                this.#errors = this.#errors.filter((e) => e !== stalest);
                this.#replaced++;
                this.#replacedAt = at;
            }
            this.#errors = [...this.#errors, fresh];
            recorded = { error: fresh, first: true, log: true };
        }
        return recorded;
    }

    /**
     * An update that was not installed (Tynn #1361): one item, the latest failure's. Told again on every connection, so the same one
     * changes nothing; `null` = none any more.
     */
    updateFailed(record: UpdateFailedRecord | null): void {
        const known = this.#errors.find((e) => e.kind === 'update-failed');
        if (record === null) { if (known) this.dismiss(known.id); return; }
        if (known?.update?.at === record.at) return;
        const { error } = this.#keep('update-failed', record.reason);
        this.#errors = this.#errors.map((e) => (e.id === error.id ? { ...e, firstAt: record.at, count: 1, update: record } : e));
        this.#changed();
    }

    /** Edits that were lost when Genie closed (Tynn #1360): their files by name, until the person closes it. */
    editsLost({ paths, at }: { readonly paths: readonly string[]; readonly at: number }): void {
        const { error } = this.#keep('edits-lost', namesOf(paths));
        this.#errors = this.#errors.map((e) => (e.id === error.id ? { ...e, firstAt: at, count: 1, files: paths } : e));
        this.#changed();
    }

    /** Unsaved edits of a workspace that has been gone for 30 days (Tynn #1360): one item, with the files the person was not told of yet; none is no item. */
    editsLeftOver(paths: readonly string[]): void {
        const known = this.#errors.find((e) => e.kind === 'edits-left-over')?.files ?? [];
        if (known.length === paths.length && known.every((path, i) => path === paths[i])) return;
        this.#errors = this.#errors.filter((e) => e.kind !== 'edits-left-over');
        if (paths.length > 0) {
            const { error } = this.#keep('edits-left-over', filesWords(paths));
            this.#errors = this.#errors.map((e) => (e.id === error.id ? { ...e, files: paths } : e));
        }
        this.#changed();
    }

    list(): readonly MainError[] {
        return this.#errors;
    }

    /** Try again made the host's copy: the item says so (Tynn #693). False when there is no such item. */
    settle(id: string): boolean {
        const known = this.#errors.find((e) => e.id === id && e.kind === 'host-copy');
        if (!known) return false;
        this.#errors = this.#errors.map((e) => (e === known ? { ...known, settled: true, lastAt: this.#now() } : e));
        this.#changed();
        return true;
    }

    /** How many distinct errors were replaced to keep the list bounded, since the person last dismissed that count. */
    get replaced(): number {
        return this.#replaced;
    }

    /** The person's Dismiss: the item leaves the Deck. The same error again is a new item, counted from one. */
    dismiss(id: string): boolean {
        if (id === MAIN_ERROR_OVERFLOW_ID) {
            if (this.#replaced === 0) return false;
            this.#replaced = 0;
            this.#changed();
            return true;
        }
        const before = this.#errors.length;
        this.#errors = this.#errors.filter((e) => e.id !== id);
        if (this.#errors.length === before) return false;
        this.#changed();
        return true;
    }

    deckItems(): DeckItem[] {
        const items: DeckItem[] = this.#errors.map((e): DeckItem => ({
            id: e.id,
            source: 'genie',
            // Tynn #1068: an error Genie kept running through only tells (its log has the rest); the rest wait on the person —
            // a copy to retry, a stop it could not verify, containment not ready, an agent host down, an update that failed.
            notice: e.kind === 'uncaught-exception' || e.kind === 'unhandled-rejection' || (e.kind === 'host-copy' && e.settled) ? 'info' : 'action',
            agentId: null,
            agentName: null,
            workspaceId: null,
            title: mainErrorTitle(e),
            blocking: false,
            // Not blocking — nothing has stopped — but above a to-do: part of Genie may be in a state it did not expect.
            priority: 'high',
            at: e.firstAt,
            // Actions that do something (Tynn #693): the copy made now, the log opened; then Dismiss.
            answer: { kind: 'inline', options: e.kind === 'uncaught-exception' || e.kind === 'unhandled-rejection' ? [OPEN_LOG, REPORT, ...DISMISS] : e.kind === 'host-copy' && !e.settled ? [RETRY, OPEN_LOG, ...DISMISS] : e.kind === 'update-failed' && e.update ? [OPEN_UPDATE_LOG, ...(e.update.launcher ? [OPEN_UPDATES] : []), ...DISMISS] : POINTS_AT_LIFECYCLE_LOG.includes(e.kind) ? [OPEN_LOG, ...DISMISS] : e.kind === 'edits-left-over' ? [SHOW_LEFT_OVER, ...DISMISS] : DISMISS },
            forwardedFrom: null,
            ...(e.kind === 'host-copy' && !e.settled ? { detail: e.message, detailAs: 'output' as const } : e.kind === 'update-failed' ? { detail: e.message } : e.files && namesOf(e.files) !== e.files.join(', ') ? { detail: listOf(e.files), detailAs: 'files' as const } : {}),
            ...(e.kind === 'uncaught-exception' || e.kind === 'unhandled-rejection' ? { detail: `Genie kept running, but an operation may not have finished.${e.count > 1 ? ` This happened ${e.count} times.` : ''} Open the log for technical details. If this affected your work, choose Report to describe what happened.` } : {}),
        }));
        if (this.#replaced > 0) {
            items.push({
                id: MAIN_ERROR_OVERFLOW_ID,
                source: 'genie',
                notice: 'info',
                agentId: null,
                agentName: null,
                workspaceId: null,
                title: `${this.#replaced} more ${this.#replaced === 1 ? 'error was' : 'errors were'} recorded in the main process and replaced here to keep this list to ${this.#max}; each is in Genie’s log.`,
                blocking: false,
                priority: 'high',
                at: this.#replacedAt,
                answer: { kind: 'inline', options: DISMISS },
                forwardedFrom: null,
            });
        }
        return items;
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #changed(): void {
        // A listener that throws must not throw out of an uncaughtException handler: that would end the process.
        for (const l of this.#listeners) {
            try { l(); } catch { /* the Deck refreshes on the next change; the error itself is already recorded and logged */ }
        }
    }
}

/**
 * THE PERSON'S DISMISS. A failed update is kept on the machine until then (Tynn #1361), so its record is cleared first: when that
 * fails, `clearUpdate` throws why, and the item stays. `clearLost`: the same for the edits that were lost. `leftOverTold`: the
 * person has read about those that are left over; they stay.
 */
export async function dismissMainError(book: MainErrorBook, id: string, clearUpdate: (record: UpdateFailedRecord) => Promise<void>, clearLost: () => void = () => {}, leftOverTold: () => void = () => {}): Promise<boolean> {
    const known = book.list().find((e) => e.id === id), record = known?.update;
    if (known?.kind === 'edits-lost') clearLost();
    if (known?.kind === 'edits-left-over') { book.dismiss(id); leftOverTold(); return true; }
    if (!record) return book.dismiss(id);
    await clearUpdate(record);
    // A later failure may have come meanwhile: that one has not been read.
    return book.list().find((e) => e.id === id)?.update === record ? book.dismiss(id) : true;
}

/**
 * TRY AGAIN, ON THE HOST-COPY ITEM (Tynn #693). `make` makes the copy and answers its error, or `null` when it is made.
 * Made: the item says so. Not made, or `make` threw: the new error is the item's detail and the answer is the failure in
 * words. Never silent, and never throws.
 */
export async function retryHostCopy(book: MainErrorBook, id: string, make: () => Promise<string | null>): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!book.list().some((e) => e.id === id && e.kind === 'host-copy')) return { ok: false, reason: HOST_COPY_WORDS.gone };
    let error: string | null;
    try { error = await make(); } catch (thrown) { error = describeThrown(thrown).message; }
    if (error === null) {
        book.settle(id);
        return { ok: true };
    }
    book.record('host-copy', new Error(error));
    return { ok: false, reason: HOST_COPY_WORDS.still };
}

/** What the policy needs of `process`: to listen. A stand-in in tests, `process` in main.ts. */
export interface ErrorEventSource {
    on(event: 'uncaughtException', listener: (error: unknown, origin?: string) => void): unknown;
    on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}

const installed = new WeakSet<object>();

/**
 * INSTALL THE POLICY on `target` (main.ts: `process`, as its first statement). Exactly one listener for each event, so
 * a second call is a no-op rather than a second log line per error. The handler never throws: a throw from inside an
 * `uncaughtException` listener ends the process, which is the one outcome this policy exists to prevent.
 */
export function installMainErrorPolicy(target: ErrorEventSource, book: MainErrorBook, log: (line: string) => void = (line) => console.error(line), where = 'the main process'): void {
    if (installed.has(target)) return;
    installed.add(target);
    const handle = (kind: MainErrorKind, thrown: unknown) => {
        let line: string;
        try {
            const recorded = book.record(kind, thrown);
            if (!recorded.log) return;
            line = mainErrorLogLine(recorded, where);
        } catch {
            // Recording failed (it should not): the log is the last place left to say it.
            let text: string;
            try { text = String(thrown); } catch { text = 'a value that cannot be printed'; }
            line = `[genie] ${KIND_LABEL[kind]} in ${where} (not recorded on the Deck): ${text}`;
        }
        // The log may itself be the dead pipe (a synchronous EPIPE on stderr): the error is on the Deck either way.
        try { log(line); } catch { /* nothing left to write to */ }
    };
    target.on('uncaughtException', (error) => handle('uncaught-exception', error));
    target.on('unhandledRejection', (reason) => handle('unhandled-rejection', reason));
}
