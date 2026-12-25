import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { formsToWrite, putForm, readForms, type FormWords } from '../core/form-drafts.js';

/**
 * WHAT IS TYPED IN GENIE'S FORMS AND NOT SAVED, ON DISK (Tynn #1287): Genie closed, updated or killed, it is there when Genie opens
 * again. Kept as the questions' drafts are (question-draft-store.ts), and for the same reasons: in the window's own folder, never
 * the data root; the owner's alone (0600); written a moment after the typing pauses and at once when Genie goes; and a file that
 * cannot be read is set aside, never written over.
 */
export const FORM_DRAFTS_DELAY_MS = 300;
const FORMAT = 1;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FormDraftStore {
    readonly #file: string;
    readonly #log: (line: string) => void;
    readonly #delayMs: number;
    #forms = new Map<string, Map<string, FormWords>>();
    #timer: ReturnType<typeof setTimeout> | null = null;
    #dirty = false;

    private constructor(home: string, options: { log?: (line: string) => void; delayMs?: number }) {
        this.#file = join(home, 'form-drafts.json');
        this.#log = options.log ?? ((line) => console.error(line));
        this.#delayMs = options.delayMs ?? FORM_DRAFTS_DELAY_MS;
    }

    static open(home: string, options: { log?: (line: string) => void; delayMs?: number } = {}): FormDraftStore {
        const store = new FormDraftStore(home, options);
        store.#read();
        return store;
    }

    /** Every machine's forms, by the form's name. */
    all(): Record<string, Record<string, FormWords>> { return formsToWrite(this.#forms); }

    /** One form's words as they are now; `null` lets them go. */
    save(host: string, key: string, words: FormWords | null): void {
        putForm(this.#forms, host, key, words);
        this.#dirty = true;
        this.#timer ??= setTimeout(() => { this.#timer = null; this.flush(); }, this.#delayMs);
    }

    /** Write now what is not written yet. */
    flush(): void {
        if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
        if (!this.#dirty) return;
        try {
            const part = `${this.#file}.${process.pid}.tmp`;
            writeFileSync(part, JSON.stringify({ format: FORMAT, forms: this.all() }), { mode: 0o600 });
            renameOverSync(part, this.#file);
            this.#dirty = false;
        } catch (error) {
            // Still unwritten: the next key, or the quit, tries again.
            this.#log(`[genie] what is typed in a form could not be kept: ${why(error)}`);
        }
    }

    #read(): void {
        let text: string;
        try { text = readFileSync(this.#file, 'utf8'); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#log(`[genie] what was typed in forms could not be read: ${why(error)}`);
            return;
        }
        try {
            const raw = JSON.parse(text) as { format?: unknown; forms?: unknown } | null;
            if (raw?.format !== FORMAT || typeof raw.forms !== 'object' || raw.forms === null) throw new Error('not a file this Genie knows');
            this.#forms = readForms(raw.forms);
        } catch (error) {
            const aside = `${this.#file}.unreadable-${Date.now()}`;
            this.#log(`[genie] what was typed in forms could not be read (${why(error)}); the file is kept as ${aside}`);
            try { renameOverSync(this.#file, aside); } catch (failed) { this.#log(`[genie] and it could not be set aside: ${String(failed)}`); }
        }
    }
}
