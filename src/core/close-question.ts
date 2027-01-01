import { namesOf, type GoneWithout, type LostEdit } from './unsaved-shelf.js';

/**
 * THE QUESTION BEFORE GENIE CLOSES (Tynn #1360). What is typed in files and not saved is on disk and comes back, so most of the time
 * nothing is asked. This is for what goes when Genie goes: a file that may hold secrets, one the disk refused, a document whose
 * editor cannot give it, and what a window that does not answer still had.
 *
 * WHEN NOBODY ANSWERS. A close the person asked for in Genie waits as long as it takes: Genie stays open, and nothing else waits for it.
 * Where something does wait (an update that is ready, the launcher's tray), there is a limit, and Genie then closes without
 * those edits, which the log names and the next start says. Esc and the X are no answer there either. When the computer shuts down or the person signs out nothing is asked, and an open question goes.
 */
export type CloseAnswer = 'save' | 'close' | 'cancel';

export interface CloseTimes {
    /** For a window to hand over what is typed in it. One that takes longer has not answered. */
    readonly handOverMs: number;
    /** For the person, or `null` for as long as it takes. With a limit there is no Cancel: what waits goes on by itself. */
    readonly answerMs: number | null;
    readonly saveMs: number;
}
export const WHEN_THE_PERSON_CLOSES: CloseTimes = { handOverMs: 3_000, answerMs: null, saveMs: 20_000 };
/** The launcher ends a window that is still there after 15 seconds (native/launcher/src/control.rs CLIENTS_CLOSE). */
export const WHEN_THE_LAUNCHER_CLOSES: CloseTimes = { handOverMs: 1_500, answerMs: 8_000, saveMs: 3_500 };
/** The launcher takes a window as staying after 20 seconds (WINDOWS_LEAVE), and the updater gives the install up after 30. */
export const WHEN_AN_UPDATE_CLOSES: CloseTimes = { handOverMs: 1_500, answerMs: 12_000, saveMs: 4_000 };

/** For the question to appear, with a minimised window under it first, before its limit runs: the seconds it says are seconds it can be read. */
export const APPEARS_MS = 1_000;

/** A question that is there for less cannot be read and answered: none is put up any more. */
const SHORTEST_MS = 3_000;

/** A page hands over what is typed within a second or so; after this it has not. */
const LATE_MS = 5_000;

export interface CloseQuestionWords { readonly title: string; readonly message: string; readonly detail: string; readonly buttons: readonly string[]; /** In how many seconds Genie closes without an answer. */ readonly closesIn?: number }

const ANSWERS: readonly CloseAnswer[] = ['save', 'close', 'cancel'];
/** The button that was pressed; anything else keeps Genie open. */
export const answerOf = (button: number): CloseAnswer => ANSWERS[button] ?? 'cancel';

export function closeQuestion(lost: readonly LostEdit[], answerMs: number | null): CloseQuestionWords {
    const silent = lost.filter((l) => l.why === 'late').map((l) => l.path);
    return {
        title: 'Unsaved changes',
        message: `${namesOf(lost.map((l) => l.path))} ${lost.length === 1 ? 'is' : 'are'} not saved. If you close without saving, your edits are lost.`,
        detail: silent.length > 0 ? `No answer from the window with ${namesOf(silent)}. Saving may not work.` : '',
        buttons: ['Save', 'Close without saving', ...(answerMs === null ? ['Cancel'] : [])],
        ...(answerMs === null ? {} : { closesIn: Math.floor(answerMs / 1000) }),
    };
}

export interface NotSaved { readonly path: string; readonly why: string }
export function notSavedWords(failed: readonly NotSaved[]): string {
    return `${failed.map((f) => `${f.path} was not saved: ${f.why}`).join('\n')}\nGenie stays open.`;
}

export interface ClosePorts {
    /** The windows that can have edits. None: nothing is asked. */
    windows(): readonly number[];
    /** Asks a window for what is typed in it. Settles by itself when the window does not answer. */
    handOver(window: number, ms: number): Promise<unknown>;
    /** Whatever can be written is written, and this is the rest. */
    lost(): readonly LostEdit[];
    /** `gone`: the question is not wanted any more. `lost`: what it is about. `null`: it was put away without an answer. */
    ask(words: CloseQuestionWords, gone: AbortSignal, lost: readonly LostEdit[]): Promise<CloseAnswer | null>;
    /** `null` once it is in its file, or why not. Settles within `ms`. */
    save(edit: LostEdit, ms: number): Promise<string | null>;
    notSaved(words: string): void;
    /** Edits in these files go with Genie, should it end now, and nobody chose that: said at the next start. All of them each time; none once they are saved, given up, or Genie stays. */
    goneWithout(files: readonly GoneWithout[]): void;
    /** What the person gave up is another now. */
    givenUp?(): void;
    log(line: string): void;
}

const keyOf = (l: LostEdit): string => JSON.stringify([l.machine, l.workspaceId, l.path, l.at]);
type Which = (edit: LostEdit) => boolean;
const ALL: Which = () => true;

export class CloseQuestion {
    readonly #ports: ClosePorts;
    /** The question that is out. */
    #out: AbortController | null = null;
    /** Given up by the person on the way to this end of Genie: a later step of the same end does not ask again. */
    #givenUp: ReadonlySet<string> = new Set();
    #updating = false;

    constructor(ports: ClosePorts) { this.#ports = ports; }

    /** Whether there may be something to ask about: known at once, for a close that cannot wait to find out. */
    needed(which: Which = ALL): boolean { return this.#lost(which).length > 0; }

    /**
     * True once Genie, or that window, may go. False: it stays, or a later close that has a limit asks in its place.
     *
     * With a limit there is ONE END for all of it, however often something else was typed meanwhile: whoever waits ends the window then.
     * So the names are written down before anything is waited for, and a further question gets what is left of the time.
     */
    async mayClose(times: CloseTimes, which: Which = ALL): Promise<boolean> {
        const hurried = times.answerMs !== null;
        if (this.#out !== null) {
            // The person has that question in front of them.
            if (!hurried) return false;
            this.#out.abort();
        }
        const out = new AbortController();
        this.#out = out;
        const given = new Set(hurried ? this.#givenUp : []);
        const end = times.answerMs === null ? Infinity : Date.now() + times.handOverMs + APPEARS_MS + times.answerMs + times.saveMs;
        const left = (): number => Math.max(0, end - Date.now());
        const unsaved = (): readonly LostEdit[] => this.#lost(which).filter((l) => !given.has(keyOf(l)));
        /** Save was tried for these and did not work, or nobody answered: there is no further question. */
        const refused = new Set<string>();
        let asks = true;
        try {
            for (;;) {
                if (hurried) this.#ports.goneWithout(unsaved());
                await Promise.all(this.#ports.windows().map((window) => this.#ports.handOver(window, Math.min(times.handOverMs, left()))));
                if (out.signal.aborted) return false;
                const lost = unsaved();
                if (hurried) this.#ports.goneWithout(lost);
                if (lost.length === 0) {
                    // One window that goes is not the end of Genie: what comes after it asks for itself.
                    if (which === ALL) this.#gives(given);
                    return true;
                }
                const answerMs = times.answerMs === null ? null : Math.min(times.answerMs, left() - APPEARS_MS - times.saveMs);
                if (answerMs !== null && (!asks || answerMs < SHORTEST_MS)) {
                    const silent = lost.map((l) => l.path).filter((path) => !refused.has(path));
                    if (silent.length > 0) this.#ports.log(`closing without an answer: ${namesOf(silent)} not saved`);
                    return true;
                }
                const answer = await this.#answer(lost, answerMs, out.signal);
                if (out.signal.aborted || answer === 'cancel') return false;
                // Once more round: what was typed while the question was there goes too.
                if (answer === null) { asks = false; continue; }
                if (answer === 'close') { for (const l of lost) given.add(keyOf(l)); continue; }
                const saved = await Promise.all(lost.map((l) => this.#save(l, Math.min(times.saveMs, left())))), failed = saved.filter((f) => f !== null);
                // That edit is in its file, whenever its window says so to the shelf. What is typed after it is another.
                lost.forEach((l, i) => { if (saved[i] === null) given.add(keyOf(l)); });
                if (out.signal.aborted) return false;
                if (hurried) { for (const f of failed) { asks = false; refused.add(f.path); this.#ports.log(`closing: ${f.path} was not saved: ${f.why}`); } continue; }
                if (failed.length > 0) { this.#ports.notSaved(notSavedWords(failed)); return false; }
            }
        } finally { if (this.#out === out) this.#out = null; }
    }

    /** Genie did not go after all: what was given up counts again. */
    stays(): void { this.#gives(new Set()); this.#ports.goneWithout([]); }

    /** Of what the shelf says goes with Genie: how many the person has not given up, for a question asked elsewhere. What a page is about to hand over is none. */
    inMemory(lost: readonly LostEdit[], now: number): { readonly files: number; readonly later: boolean } {
        const left = this.#ports.windows().length === 0 ? [] : lost.filter((l) => !this.#givenUp.has(keyOf(l)));
        const files = left.filter((l) => l.why !== 'late' || now - l.at >= LATE_MS).length;
        return { files, later: files < left.length };
    }
    #gives(up: ReadonlySet<string>): void { this.#givenUp = up; this.#ports.givenUp?.(); }

    /** How the update stands, each time it says so: one that is over with Genie still here did not close it. */
    updating(on: boolean): void {
        if (this.#updating && !on) this.stays();
        this.#updating = on;
    }

    /** The computer shuts down: nothing waits for an answer, and the next start says what went. */
    force(): void { this.#ports.goneWithout(this.#lost(ALL).filter((l) => !this.#givenUp.has(keyOf(l)))); this.#out?.abort(); }

    #lost(which: Which): readonly LostEdit[] { return this.#ports.windows().length === 0 ? [] : this.#ports.lost().filter(which); }

    async #save(edit: LostEdit, ms: number): Promise<NotSaved | null> {
        let why: string | null;
        try { why = await this.#ports.save(edit, ms); } catch (error) { why = error instanceof Error ? error.message : String(error); }
        return why === null ? null : { path: edit.path, why };
    }

    /** `null`: nobody answered in time, or the question was put away. */
    async #answer(lost: readonly LostEdit[], answerMs: number | null, gone: AbortSignal): Promise<CloseAnswer | null> {
        const shown = new AbortController();
        let limit: ReturnType<typeof setTimeout> | undefined;
        let end = () => {};
        const over = new Promise<null>((resolve) => {
            // Said before the question is taken away, which answers it too.
            end = () => { resolve(null); shown.abort(); };
            gone.addEventListener('abort', end, { once: true });
        });
        try {
            const asked = this.#ports.ask(closeQuestion(lost, answerMs), shown.signal, lost);
            // Only now: bringing up the window under it takes a while.
            if (answerMs !== null) limit = setTimeout(end, APPEARS_MS + answerMs);
            return await Promise.race([over, asked]);
        } finally { clearTimeout(limit); }
    }
}
