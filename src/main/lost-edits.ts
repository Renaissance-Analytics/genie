import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';

interface Lost { readonly paths: readonly string[]; readonly at: number }

/**
 * EDITS THAT WERE LOST WHEN GENIE CLOSED (Tynn #1360): the names of their files, never their text, written before Genie goes. The next
 * start says them, and each one after it, until the person closes that line.
 */
export class LostEdits {
    /** From before this start. */
    #before: Lost | null;
    /** What this Genie goes without, should it go now. */
    #going: readonly string[] = [];

    constructor(private readonly file: string, private readonly now: () => number = Date.now) { this.#before = this.#read(); }

    before(): Lost | null { return this.#before; }

    /** All of it, each time. None: Genie stays. */
    goneWithout(paths: readonly string[]): void {
        if (paths.length === 0 && this.#going.length === 0) return;
        this.#going = paths;
        this.#write();
    }

    /** The person closed the line. */
    dismiss(): void {
        this.#before = null;
        this.#write();
    }

    #write(): void {
        const paths = [...new Set([...(this.#before?.paths ?? []), ...this.#going])], temp = `${this.file}.${process.pid}.tmp`;
        try {
            if (paths.length === 0) { rmSync(this.file, { force: true }); return; }
            writeFileSync(temp, JSON.stringify({ paths, at: this.#going.length > 0 ? this.now() : this.#before?.at }), { mode: 0o600 });
            renameOverSync(temp, this.file);
        } catch (error) { console.error(`[genie] which edits were lost could not be written down: ${error instanceof Error ? error.message : String(error)}`); }
    }

    #read(): Lost | null {
        try {
            const { paths, at } = JSON.parse(readFileSync(this.file, 'utf8')) as { paths?: unknown; at?: unknown };
            if (Array.isArray(paths) && paths.length > 0 && paths.every((p): p is string => typeof p === 'string') && typeof at === 'number') return { paths, at };
        } catch { /* Nothing was lost. */ }
        return null;
    }
}
