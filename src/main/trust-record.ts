import { readdir, stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { readHeld, setAside } from '../core/atomic-rename.js';
import { parseTrustBook } from '../core/envelope-sites.js';

/** The record is there and can neither be read nor be set aside: it must not be written over. */
export class RecordStays extends Error {}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * THE RECORD OF WHAT THE PERSON TRUSTED HERE, READ (Tynn #1847). Trust lasts, so nothing that happens to the file for a moment ends it:
 *
 * - held by another program: read again for about three seconds, as a write waits (atomic-rename.ts), then {@link RecordStays};
 * - damaged, or not one this Genie knows: set aside whole, for a person to look at, and thrown; one that cannot be is {@link RecordStays}.
 *
 * `null`: there is none yet, and none was set aside either. An earlier one that was set aside is thrown too.
 */
export async function readTrustRecord(file: string): Promise<unknown> {
    let text: string;
    try { text = await readHeld(file); } catch (error) {
        if (codeOf(error) !== 'ENOENT') throw new RecordStays(`${file} could not be read and stays as it is: ${why(error)}`);
        const beside = await readdir(dirname(file)).catch((failed: unknown) => { if (codeOf(failed) === 'ENOENT') return []; throw new RecordStays(`whether there was a ${file} could not be read: ${why(failed)}`); });
        const aside = beside.find((name) => [`${basename(file)}.unreadable`, `${basename(file)}.corrupt-`].some((first) => name.startsWith(first)));
        if (aside !== undefined) throw new Error(`there is none, and an earlier one is kept as ${aside}`);
        return null;
    }
    try {
        const raw: unknown = JSON.parse(text);
        if (parseTrustBook(raw) === null) throw new Error('it is not a record this Genie knows');
        return raw;
    } catch (error) {
        const first = `${file}.unreadable`;
        // An earlier one is there, or may be: it keeps its place.
        const aside = await stat(first).then(() => false, (failed: unknown) => codeOf(failed) === 'ENOENT') ? first : `${file}.corrupt-${Date.now()}`;
        try { await setAside(file, aside); } catch (failed) { throw new RecordStays(`${file} could not be read (${why(error)}) nor be set aside, and stays as it is: ${why(failed)}`); }
        throw new Error(`${why(error)}; it is kept as ${aside}`);
    }
}
