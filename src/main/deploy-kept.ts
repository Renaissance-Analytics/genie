import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';

/**
 * A LIST OF GENIE'S OWN IN A FILE (Tynn #874), for the places a workspace deploys to and the plans that wait.
 *
 * Only a file that is not there is an empty list. One that is held or damaged is not known, and is never written over: it is looked at again
 * the next time. Once read, the list in memory is the one that holds, for nobody but this Genie writes the file. What another Genie wrote
 * there and this one does not know stays in it.
 */
export interface KeptList<T> { /** Null: it is there and cannot be read. */ get(): readonly T[] | null; /** Throws when it was never read. */ set(list: readonly T[]): void }

export const notRead = (what: string, file: string): string => `Genie could not read ${what}, so it changed nothing. Try again. If it stays so, this file is damaged: ${file}`;

export function keptList<T>(file: string, field: string, is: (row: unknown) => row is T): KeptList<T> {
    let known: { readonly list: readonly T[]; readonly others: readonly unknown[] } | null = null;
    const read = (): typeof known => {
        let text: string;
        try { text = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { list: [], others: [] }; return null; }
        try {
            const rows = (JSON.parse(text) as Record<string, unknown>)[field];
            return Array.isArray(rows) ? { list: rows.filter(is), others: rows.filter((row) => !is(row)) } : null;
        } catch { return null; }
    };
    return {
        get: () => (known ??= read())?.list ?? null,
        set: (list) => {
            known ??= read();
            if (known === null) throw new Error('what is in the file could not be read, so it was left as it is');
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(`${file}.tmp`, JSON.stringify({ [field]: [...list, ...known.others] }, null, 2), { mode: 0o600 });
            renameOverSync(`${file}.tmp`, file);
            known = { ...known, list };
        },
    };
}
