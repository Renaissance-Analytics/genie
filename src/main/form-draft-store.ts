import { join } from 'node:path';
import { formsToWrite, putForm, readForms, type FormWords } from '../core/form-drafts.js';
import { KeptWords } from './kept-words.js';

/**
 * WHAT IS TYPED IN GENIE'S FORMS AND NOT SAVED, ON DISK (Tynn #1287): Genie closed, updated or killed, it is there when Genie opens
 * again. Kept as the questions' drafts are (question-draft-store.ts), and for the same reasons: in the window's own folder, never
 * the data root; the owner's alone (0600); written a moment after the typing pauses and at once when Genie goes; and a file that
 * cannot be read is never written over (kept-words.ts).
 */
export const FORM_DRAFTS_DELAY_MS = 300;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FormDraftStore {
    readonly #disk: KeptWords;
    readonly #log: (line: string) => void;
    readonly #delayMs: number;
    #forms = new Map<string, Map<string, FormWords>>();
    #timer: ReturnType<typeof setTimeout> | null = null;
    #dirty = false;

    private constructor(home: string, options: { log?: (line: string) => void; delayMs?: number }) {
        this.#log = options.log ?? ((line) => console.error(line));
        this.#disk = new KeptWords(join(home, 'form-drafts.json'), 'forms', 'what was typed in forms', this.#log);
        this.#delayMs = options.delayMs ?? FORM_DRAFTS_DELAY_MS;
    }

    static open(home: string, options: { log?: (line: string) => void; delayMs?: number } = {}): FormDraftStore {
        const store = new FormDraftStore(home, options);
        store.#forms = readForms(store.#disk.read());
        return store;
    }

    /** Every machine's forms, by the form's name. */
    all(): Record<string, Record<string, FormWords>> { return formsToWrite(this.#forms); }

    /** One form's words as they are now; `null` lets them go. */
    save(host: string, key: string, words: FormWords | null): void {
        putForm(this.#forms, host, key, words);
        this.#disk.changed(host, key);
        this.#dirty = true;
        this.#timer ??= setTimeout(() => { this.#timer = null; this.flush(); }, this.#delayMs);
    }

    /** Write now what is not written yet. */
    flush(): void {
        if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
        if (!this.#dirty) return;
        try {
            const all = this.#disk.again(this.all());
            if (all) this.#forms = readForms(all);
            this.#disk.write(this.all());
            this.#dirty = false;
        } catch (error) {
            // Still unwritten: the next key, or the quit, tries again.
            this.#log(`[genie] what is typed in a form could not be kept: ${why(error)}`);
        }
    }
}
