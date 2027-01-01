import { answerOf, type CloseAnswer, type ClosePorts, type CloseQuestionWords } from '../core/close-question.js';
import type { AskedOfWindow, SavedInWindow } from '../core/unsaved-files.js';
import type { GoneWithout, LostEdit, UnsavedShelf } from '../core/unsaved-shelf.js';

/**
 * WHAT THE QUESTION BEFORE GENIE CLOSES ASKS OF THE WINDOWS (Tynn #1360): to hand over what is typed in them, and to save a file. Each
 * has its time: a window that hangs has given no answer, which is never taken for "nothing unsaved".
 */
export interface AskedWindow {
    readonly id: number;
    send(channel: string, ...args: unknown[]): void;
}

export class AskWindows {
    readonly #windows: () => readonly AskedWindow[];
    readonly #out = new Map<number, { readonly window: number; readonly answer: (value: unknown) => void }>();
    #asked = 0;

    constructor(windows: () => readonly AskedWindow[]) { this.#windows = windows; }

    ids(): readonly number[] { return this.#windows().map((w) => w.id); }

    /** What the window answers, or `undefined` when it does not in time, or is gone. */
    ask(window: number, what: AskedOfWindow, ms: number): Promise<unknown> {
        const to = this.#windows().find((w) => w.id === window);
        if (!to) return Promise.resolve(undefined);
        const id = (this.#asked += 1);
        return new Promise((resolve) => {
            const answer = (value: unknown) => { clearTimeout(limit); this.#out.delete(id); resolve(value); };
            const limit = setTimeout(() => { answer(undefined); }, ms);
            this.#out.set(id, { window, answer });
            try { to.send('genie:unsaved-files-asked', id, what); } catch { answer(undefined); }
        });
    }

    /** Only the window that was asked answers. */
    answered(window: number, id: unknown, value: unknown): void {
        const out = typeof id === 'number' ? this.#out.get(id) : undefined;
        if (out?.window === window) out.answer(value);
    }
}

const NO_ANSWER = 'its window did not answer.';

function savedIn(value: unknown): SavedInWindow | null {
    if (value === 'saved' || value === 'not-here') return value;
    const why = (typeof value === 'object' && value !== null ? value : {}) as { why?: unknown };
    return typeof why.why === 'string' ? { why: why.why } : null;
}

/** `panel` is named by its window (unsaved-files-ipc.ts). */
export const windowOf = (edit: LostEdit): number | null => (edit.panel === null ? null : Number(edit.panel.split(':')[0]));

/**
 * One edit into its file: by the panel it is in, else by any window that shows its machine. `null` once it is saved, or why not.
 */
export async function saveThrough(windows: AskWindows, shelf: Pick<UnsavedShelf, 'saved'>, edit: LostEdit, ms: number): Promise<string | null> {
    const until = Date.now() + ms, own = windowOf(edit);
    const file = edit.edit === null ? null : { path: edit.edit.path, text: edit.edit.text, read: edit.edit.read, ...(edit.edit.editor === undefined ? {} : { editor: edit.edit.editor }) };
    let silent = false;
    for (const window of own === null ? windows.ids() : [own]) {
        const saved = savedIn(await windows.ask(window, { what: 'save', at: { machine: edit.machine, workspaceId: edit.workspaceId }, path: edit.path, file }, Math.max(0, until - Date.now())));
        if (saved === null) { silent = true; continue; }
        if (saved === 'not-here') continue;
        if (saved !== 'saved') return saved.why;
        if (edit.edit !== null && own === null) shelf.saved(edit.edit);
        return null;
    }
    return silent ? NO_ANSWER : edit.machine === '' ? 'no window has it open any more.' : 'its computer is not connected.';
}

/** In no page of Genie's, so that it is there also when a window hangs. `front`: it goes by itself, so it has to be seen (question-in-front.ts), over one of the windows `holding` the edits, and no key meant for something else may answer it (close-question-window.ts). */
export interface MessageBox {
    (options: { type: 'question'; title: string; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; noLink: boolean; signal: AbortSignal; closesIn?: number }, front: boolean, holding: readonly number[]): Promise<{ readonly response: number }>;
}

/** Enter and Esc keep Genie open where that is a choice. Where it is not, Enter is no answer, and Esc and the X are no answer (`null`), never the button that gives the edits up. */
export async function askInDialog(show: MessageBox, words: CloseQuestionWords, signal: AbortSignal, holding: readonly number[]): Promise<CloseAnswer | null> {
    const cancel = 2, stays = words.buttons.length > cancel;
    const { response } = await show({ type: 'question', title: words.title, message: words.message, detail: words.detail, buttons: [...words.buttons], defaultId: stays ? cancel : 0, cancelId: cancel, noLink: true, signal, ...(words.closesIn === undefined ? {} : { closesIn: words.closesIn }) }, !stays, holding);
    return stays || response === 0 || response === 1 ? answerOf(response) : null;
}

export function closePorts(input: {
    readonly windows: AskWindows;
    readonly shelf: Pick<UnsavedShelf, 'flush' | 'lost' | 'saved'>;
    readonly show: MessageBox;
    readonly notSaved: (words: string) => void;
    readonly goneWithout: (files: readonly GoneWithout[]) => void;
    readonly givenUp?: () => void;
    readonly log: (line: string) => void;
}): ClosePorts {
    const { windows, shelf } = input;
    return {
        windows: () => windows.ids(),
        handOver: (window, ms) => windows.ask(window, { what: 'hand-over' }, ms),
        lost: () => { shelf.flush(); return shelf.lost(); },
        ask: (words, gone, lost) => askInDialog(input.show, words, gone, [...new Set(lost.map(windowOf).filter((w) => w !== null))]),
        save: (edit, ms) => saveThrough(windows, shelf, edit, ms),
        notSaved: input.notSaved,
        goneWithout: input.goneWithout,
        ...(input.givenUp ? { givenUp: input.givenUp } : {}),
        log: input.log,
    };
}
