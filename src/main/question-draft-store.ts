import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { readQuestionDraft } from '../core/kept-question-draft.js';
import { draftWritten, type QuestionDraft, type QuestionDrafts } from '../core/question-drafts.js';

/**
 * WHAT THE PERSON HAS WRITTEN IN A QUESTION AND NOT SENT, ON DISK (Tynn #1250): Genie closed, updated or killed, it is there when
 * Genie opens again. The question window's drafts and the Dashboard's, each surface its own; a question from another
 * machine too, because the words are this device's, whoever asked.
 *
 * In the window's own folder (Electron's userData), never the data root: a machine that only connects to others has no
 * data root, and these are not a workstation's state. The owner's alone (0600), as they are typed in the clear.
 *
 * - `question-drafts.json`: the words, and each image by its reference.
 * - `question-drafts/<sha-256>`: an image's bytes, written once; gone when no draft names it.
 *
 * Written a moment after the typing pauses, and at once when Genie goes (`flush`). The writes are synchronous: a few
 * kilobytes, and nothing asynchronous finishes in a process that is exiting. A file that cannot be read is set aside,
 * never written over.
 */
export const QUESTION_DRAFTS_DELAY_MS = 300;
const FORMAT = 1;
const REF = /^[0-9a-f]{64}$/;
type Stored = Record<string, Record<string, QuestionDraft>>;

export class QuestionDraftStore {
    readonly #file: string;
    readonly #dir: string;
    readonly #log: (line: string) => void;
    readonly #delayMs: number;
    readonly #refs = new WeakMap<Uint8Array, string>();
    #drafts: Stored = {};
    #timer: ReturnType<typeof setTimeout> | null = null;
    #dirty = false;

    private constructor(home: string, options: { log?: (line: string) => void; delayMs?: number }) {
        this.#file = join(home, 'question-drafts.json');
        this.#dir = join(home, 'question-drafts');
        this.#log = options.log ?? ((line) => console.error(line));
        this.#delayMs = options.delayMs ?? QUESTION_DRAFTS_DELAY_MS;
    }

    static open(home: string, options: { log?: (line: string) => void; delayMs?: number } = {}): QuestionDraftStore {
        const store = new QuestionDraftStore(home, options);
        store.#read();
        return store;
    }

    /** One surface's drafts, by question. */
    of(surface: string): QuestionDrafts { return this.#drafts[surface] ?? {}; }

    /** Every surface whose name begins with `prefix`, by the rest of its name. */
    under(prefix: string): Record<string, QuestionDrafts> {
        return Object.fromEntries(Object.entries(this.#drafts).filter(([name]) => name.startsWith(prefix)).map(([name, drafts]) => [name.slice(prefix.length), drafts]));
    }

    /** Keep one draft; `null`, or one with nothing written in it, lets it go. One that says nothing of its images keeps those it had. */
    save(surface: string, id: string, draft: QuestionDraft | null): void {
        const before = this.#drafts[surface]?.[id];
        const next = draft && draft.images === undefined && before?.images ? { ...draft, images: before.images } : draft;
        if (!next || !draftWritten(next)) {
            if (!before) return;
            const rest = { ...this.#drafts[surface] };
            delete rest[id];
            this.#drafts = { ...this.#drafts, [surface]: rest };
        } else {
            this.#drafts = { ...this.#drafts, [surface]: { ...this.#drafts[surface], [id]: next } };
        }
        this.#dirty = true;
        this.#timer ??= setTimeout(() => { this.#timer = null; this.flush(); }, this.#delayMs);
    }

    /** Write now what is not written yet. */
    flush(): void {
        if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
        if (!this.#dirty) return;
        try {
            const named = new Set<string>();
            const drafts = Object.fromEntries(Object.entries(this.#drafts).filter(([, of]) => Object.keys(of).length > 0).map(([surface, of]) => [surface, Object.fromEntries(Object.entries(of).map(([id, draft]) => {
                const { images, ...words } = draft;
                const kept = (images ?? []).map((image) => { const ref = this.#keepImage(image.bytes); named.add(ref); return { question: image.question, name: image.name, ref }; });
                return [id, { ...words, ...(kept.length > 0 ? { images: kept } : {}) }];
            }))]));
            const part = `${this.#file}.${process.pid}.tmp`;
            writeFileSync(part, JSON.stringify({ format: FORMAT, drafts }), { mode: 0o600 });
            renameOverSync(part, this.#file);
            this.#dirty = false;
            // Only once no file on disk names them any more.
            for (const name of this.#files()) if (!named.has(name)) rmSync(join(this.#dir, name), { force: true });
        } catch (error) {
            // Still unwritten: the next key, or the quit, tries again.
            this.#log(`[genie] what is written in a question could not be kept: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    #files(): string[] { try { return readdirSync(this.#dir).filter((name) => REF.test(name)); } catch { return []; } }

    #keepImage(bytes: Uint8Array): string {
        const known = this.#refs.get(bytes);
        if (known !== undefined) return known;
        const ref = createHash('sha256').update(bytes).digest('hex');
        mkdirSync(this.#dir, { recursive: true });
        const part = join(this.#dir, `${ref}.${process.pid}.tmp`);
        writeFileSync(part, bytes, { mode: 0o600 });
        renameOverSync(part, join(this.#dir, ref));
        this.#refs.set(bytes, ref);
        return ref;
    }

    #image(raw: unknown): unknown {
        const { ref, ...of } = (typeof raw === 'object' && raw !== null ? raw : {}) as { ref?: unknown };
        if (typeof ref !== 'string' || !REF.test(ref)) return null;
        try {
            const bytes = new Uint8Array(readFileSync(join(this.#dir, ref)));
            this.#refs.set(bytes, ref);
            return { ...of, bytes };
        } catch { return null; } // Its words are still good.
    }

    #read(): void {
        let text: string;
        try { text = readFileSync(this.#file, 'utf8'); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#log(`[genie] what was written in questions could not be read: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        try {
            const raw = JSON.parse(text) as { format?: unknown; drafts?: unknown } | null;
            if (raw?.format !== FORMAT || typeof raw.drafts !== 'object' || raw.drafts === null) throw new Error('not a file this Genie knows');
            for (const [surface, of] of Object.entries(raw.drafts as Record<string, unknown>)) {
                if (typeof of !== 'object' || of === null) continue;
                const drafts: Record<string, QuestionDraft> = {};
                for (const [id, one] of Object.entries(of as Record<string, unknown>)) {
                    const images = (one as { images?: unknown } | null)?.images;
                    const draft = readQuestionDraft(id, Array.isArray(images) ? { ...(one as object), images: images.map((i) => this.#image(i)) } : one);
                    if (draft) drafts[id] = draft;
                }
                this.#drafts[surface] = drafts;
            }
        } catch (error) {
            const aside = `${this.#file}.unreadable-${Date.now()}`;
            this.#log(`[genie] what was written in questions could not be read (${error instanceof Error ? error.message : String(error)}); the file is kept as ${aside}`);
            try { renameOverSync(this.#file, aside); } catch (failed) { this.#log(`[genie] and it could not be set aside: ${String(failed)}`); }
        }
    }
}
