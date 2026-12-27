import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { writeJsonAtomic } from './store.js';

/**
 * WHAT AGENTS ASKED THE PERSON FOR, KEPT IN ONE FILE UNTIL IT IS ANSWERED (Tynn #1394). Nothing that waits is written over:
 *  - no file is an empty list;
 *  - one that cannot be read right now is read again later, and until then nothing is written;
 *  - a damaged one is set aside under its name and when, and what of it can still be told apart goes on.
 */
export class AskedList<T> {
    #all: T[] = [];
    #loaded = false;

    /** `what`: said in the log, "the … could not be read". */
    constructor(private readonly file: string, private readonly what: string, private readonly whole: (entry: T | null | undefined) => boolean, private readonly log: (line: string) => void, private readonly now: () => number = Date.now) {
        this.load();
    }

    get all(): readonly T[] { return this.#all; }

    /** Reads the file unless that is done; false while it cannot be read or a damaged one cannot be set aside. */
    load(): boolean {
        if (this.#loaded) return true;
        try {
            let text: string | null = null;
            try { text = readFileSync(this.file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
            if (text !== null) this.#all = this.#entries(text);
        } catch (error) { this.log(`${this.what} cannot be read right now: ${error instanceof Error ? error.message : String(error)}`); return false; }
        return (this.#loaded = true);
    }

    #entries(text: string): T[] {
        let kept: unknown = null;
        try { kept = JSON.parse(text); } catch { /* damaged */ }
        const good = Array.isArray(kept) ? (kept as T[]).filter((entry) => this.whole(entry)) : [];
        if (Array.isArray(kept) && good.length === kept.length) return good;
        const aside = `${this.file}.corrupt-${this.now()}`;
        renameSync(this.file, aside);
        if (good.length) writeFileSync(this.file, JSON.stringify(good));
        this.log(`${this.what} were damaged: ${good.length} could be read, and the file is kept as ${aside}`);
        return good;
    }

    async add(entry: T): Promise<void> {
        this.#all.push(entry);
        try { await this.save(); } catch (error) { this.#all = this.#all.filter((e) => e !== entry); throw error; }
    }
    async remove(entry: T): Promise<void> { this.#all = this.#all.filter((e) => e !== entry); await this.save(); }
    async save(): Promise<void> {
        if (!this.#loaded) throw new Error(`${this.what} cannot be read right now, so nothing is written over them`);
        await writeJsonAtomic(this.file, this.#all);
    }
}
