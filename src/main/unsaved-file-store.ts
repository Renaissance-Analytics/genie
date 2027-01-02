import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readHeldSync, renameOver, renameOverSync, setAsideSync } from '../core/atomic-rename.js';
import { UnsavedShelf, readUnsavedEdit, type ShelfOptions, type UnsavedEdit } from '../core/unsaved-shelf.js';

/**
 * WHAT IS TYPED IN FILES AND NOT SAVED, ON DISK (Tynn #1360): Genie closed, updated or killed, it is there when Genie opens again.
 * Kept as the questions' drafts are (question-draft-store.ts), and for the same reasons: in the window's own folder, never the data
 * root or the workspace; and the owner's alone (0600).
 *
 * `unsaved-files/<id>.json`, one per edit, so a key typed in one file writes only that one. While the windows go on it is written
 * without holding them up, and at once when a window or Genie goes. A damaged file is set aside, and one that another
 * program has is there at the next start: neither is written over, or costs any of the others.
 */
const FORMAT = 1;
const NAME = /^([0-9a-f-]{36})[.]json$/;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function openUnsavedFiles(home: string, options: Partial<ShelfOptions> & { readonly log?: (line: string) => void } = {}): UnsavedShelf {
    const dir = join(home, 'unsaved-files');
    const log = options.log ?? ((line: string) => console.error(line));
    const fileOf = (id: string): string => join(dir, `${id}.json`);
    let parts = 0;
    const disk = {
        write(edit: UnsavedEdit): boolean {
            const part = `${fileOf(edit.id)}.${process.pid}.tmp`;
            try {
                mkdirSync(dir, { recursive: true, mode: 0o700 });
                writeFileSync(part, JSON.stringify({ format: FORMAT, ...edit }), { mode: 0o600 });
                renameOverSync(part, fileOf(edit.id));
                return true;
            } catch (error) {
                log(`[genie] what is typed in a file could not be kept: ${why(error)}`);
                try { rmSync(part, { force: true }); } catch { /* The disk that refused it. */ }
                return false;
            }
        },
        async writeSoon(edit: UnsavedEdit, wanted: () => boolean): Promise<boolean> {
            const part = `${fileOf(edit.id)}.${process.pid}-${(parts += 1)}.tmp`;
            try {
                await mkdir(dir, { recursive: true, mode: 0o700 });
                await writeFile(part, JSON.stringify({ format: FORMAT, ...edit }), { mode: 0o600 });
                // Asked and renamed in one go, each try: between the two nothing newer can take its place.
                await renameOver(part, fileOf(edit.id), { rename: async (from, to) => {
                    if (!wanted()) throw new Error('not wanted any more');
                    renameOverSync(from, to, { platform: 'linux', remove: () => {} });
                } });
                return true;
            } catch (error) {
                if (wanted()) log(`[genie] what is typed in a file could not be kept: ${why(error)}`);
                await rm(part, { force: true }).catch(() => undefined);
                return false;
            }
        },
        remove(id: string): void {
            try { rmSync(fileOf(id), { force: true }); }
            catch (error) { log(`[genie] an edit that is saved or discarded could not be removed, and comes back once: ${why(error)}`); }
        },
    };
    return new UnsavedShelf(readAll(dir, log), disk, { newId: randomUUID, ...options });
}

function readAll(dir: string, log: (line: string) => void): UnsavedEdit[] {
    let names: string[];
    try { names = readdirSync(dir); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[genie] what was typed in files could not be read: ${why(error)}`);
        return [];
    }
    // Many files held by one program are not waited for one by one.
    let waits = true;
    return names.flatMap((name) => {
        const file = join(dir, name);
        // Genie was killed while it wrote this one: the edit's own file has what was there before.
        if (name.endsWith('.tmp')) { try { rmSync(file, { force: true }); } catch { /* It is only in the way. */ } return []; }
        const id = NAME.exec(name)?.[1];
        if (id === undefined) return [];
        let text: string;
        try { text = readHeldSync(file, waits ? undefined : []); }
        catch (error) {
            waits = false;
            log(`[genie] what was typed in a file could not be read: ${why(error)}; ${file} stays as it is and is read at the next start`);
            return [];
        }
        try {
            const raw = JSON.parse(text) as { format?: unknown } | null;
            const edit = raw?.format === FORMAT ? readUnsavedEdit(id, raw) : null;
            if (edit === null) throw new Error('not a file this Genie knows');
            return [edit];
        } catch (error) {
            const aside = `${file}.unreadable-${Date.now()}`;
            log(`[genie] what was typed in a file could not be read (${why(error)}); it is kept as ${aside}`);
            try { setAsideSync(file, aside); } catch (failed) { log(`[genie] and it could not be set aside: ${why(failed)}`); }
            return [];
        }
    });
}
