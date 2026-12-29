import { readFileSync, renameSync } from 'node:fs';
import { updateFailedOf, updateIsIn, type UpdateFailedSource } from '../core/update-failed.js';
import { clearUpdateFailed, updateFailedPath } from './updates-host.js';

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * THE UPDATER'S OWN RECORD (`<home>/runtime/update-failed.json`, Tynn #1361) as a source of failed updates. It is read each
 * time it is asked for: the updater writes it while this host is gone, or, for an update of the window alone, while it runs.
 * One that cannot be read is put aside beside it and logged; one whose update is in by now is cleared.
 */
export function updateFailedFile(home: string, running: string, log: (line: string) => void): UpdateFailedSource {
    const file = updateFailedPath(home);
    return {
        read: () => {
            let text: string;
            try { text = readFileSync(file, 'utf8'); } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`updater: ${file} could not be read: ${words(error)}`);
                return null;
            }
            let value: unknown = null, why = 'it is no record of a failed update';
            try { value = JSON.parse(text); } catch (error) { why = words(error); }
            const record = updateFailedOf(value);
            if (record === null) {
                const aside = `${file}.unreadable`;
                try { renameSync(file, aside); log(`updater: ${file} could not be read (${why}); it is kept as ${aside}`); }
                catch (error) { log(`updater: ${file} could not be read (${why}), nor put aside: ${words(error)}`); }
                return null;
            }
            if (!updateIsIn(record, running)) return record;
            try { clearUpdateFailed(home); } catch (error) { log(`updater: the record of an update that is in by now could not be cleared: ${words(error)}`); }
            return null;
        },
        clear: () => { clearUpdateFailed(home); },
    };
}
