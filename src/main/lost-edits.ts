import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';
import type { GoneWithout } from '../core/unsaved-shelf.js';

interface Lost extends GoneWithout { readonly at: number }

/**
 * EDITS THAT WERE LOST WHEN GENIE CLOSED (Tynn #1360): the names of their files, never their text, written before Genie goes. The next
 * start says them, and each one after it, until the person closes that line.
 *
 * `keptAt`: from when the shelf's newest edit of a file is. One that was still handed over after its name was written here is not lost.
 */
export class LostEdits {
    /** From before this start. */
    #before: readonly Lost[];
    /** What this Genie goes without, should it go now. */
    #going: readonly Lost[] = [];

    constructor(private readonly file: string, private readonly now: () => number = Date.now, keptAt: (file: GoneWithout) => number | null = () => null) {
        const written = this.#read();
        this.#before = written.filter((lost) => (keptAt(lost) ?? -1) < lost.at);
        // For good: once it is saved, the shelf has it no longer.
        if (this.#before.length < written.length) this.#write();
    }

    before(): { readonly paths: readonly string[]; readonly at: number } | null {
        return this.#before.length === 0 ? null : { paths: [...new Set(this.#before.map((l) => l.path))], at: Math.max(...this.#before.map((l) => l.at)) };
    }

    /** All of it, each time. None: Genie stays. */
    goneWithout(files: readonly GoneWithout[]): void {
        if (files.length === 0 && this.#going.length === 0) return;
        const at = this.now();
        this.#going = files.map(({ machine, workspaceId, path }) => ({ machine, workspaceId, path, at }));
        this.#write();
    }

    /** The person closed the line. */
    dismiss(): void {
        this.#before = [];
        this.#write();
    }

    #write(): void {
        const files = [...new Map([...this.#before, ...this.#going].map((l) => [JSON.stringify([l.machine, l.workspaceId, l.path]), l])).values()], temp = `${this.file}.${process.pid}.tmp`;
        try {
            if (files.length === 0) { rmSync(this.file, { force: true }); return; }
            writeFileSync(temp, JSON.stringify({ files }), { mode: 0o600 });
            renameOverSync(temp, this.file);
        } catch (error) { console.error(`[genie] which edits were lost could not be written down: ${error instanceof Error ? error.message : String(error)}`); }
    }

    #read(): Lost[] {
        let files: unknown;
        try { ({ files } = JSON.parse(readFileSync(this.file, 'utf8')) as { files?: unknown }); } catch { /* Nothing was lost. */ }
        return (Array.isArray(files) ? files : []).filter((l): l is Lost => typeof l === 'object' && l !== null && ['machine', 'workspaceId', 'path'].every((k) => typeof l[k] === 'string') && typeof l.at === 'number');
    }
}
