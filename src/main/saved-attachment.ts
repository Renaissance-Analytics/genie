import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, realpathSync, unlinkSync, writeFile } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { openFolder, PlacedFiles, SAVES, type AgentHomes, type PlacedWords } from './placed-file.js';
import { partsOf, realPlace } from './real-place.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * A RECEIVED FILE, WRITTEN WHERE "MOVE A FILE" MAY PUT ONE (Tynn #1835): placed-file.ts's rule, asked before a folder is made and again
 * once it is there. The place is looked at once more right before the file is opened, with nothing in between, and what was opened is
 * what is written: a file that arrived is not replaced, and one that became a link is not written through. What was opened is emptied
 * only once it is known to be the file at that place.
 */
export interface PlacedSave {
    readonly root: string;
    /** The path as it was given, and where that is (confineWrite). */
    readonly given: string;
    readonly target: string;
    readonly bytes: Buffer;
    readonly overwrite: boolean;
    readonly homes: AgentHomes;
    /** What is saved, as a refusal says it: an attachment unless given. */
    readonly words?: PlacedWords;
    /** No link below the workspace's own folder is followed, also none that stays in the workspace. */
    readonly noLinks?: boolean;
}

const writeTo = promisify(writeFile) as (file: number, bytes: Buffer) => Promise<void>;

/** What is there by that name: a link that leads nowhere too. */
const there = (path: string) => lstatSync(path, { throwIfNoEntry: false });
/** The open file is the one at that place, and no link is on the way to it. */
const isThere = (file: number, real: string): boolean => realpathSync.native(real) === real && sameFile(file, real);
const sameFile = (file: number, path: string): boolean => fstatSync(file, { bigint: true }).ino === lstatSync(path, { bigint: true }).ino;
export const alreadyThere = (given: string): Error => new Error(`${given} exists; pass overwrite to replace it`);

export async function savePlaced({ root, given, target, bytes, overwrite, homes, words = SAVES, noLinks = false }: PlacedSave): Promise<void> {
    const folder = dirname(target);
    /** The folders may take a file: the one it is in, and the one a link by its name leads to. */
    const open = (real: string): void => {
        const own = realpathSync.native(root);
        if (noLinks && partsOf(real).join('/') !== partsOf(join(own, relative(root, target))).join('/')) throw new Error(`${given}: a link leads from there to another place, so Genie ${words.does}. Put a folder or a file there instead of the link. ${words.end}`);
        openFolder(root, folder, given, words);
        openFolder(own, dirname(real), given, words);
    };
    /** Whether it may go there, as it is now; where that really is. */
    const look = async (): Promise<string> => {
        const real = await realPlace(target);
        open(real);
        const no = await (await PlacedFiles.into(root, [folder, dirname(real)], homes)).refusal(target);
        if (no !== null) throw new Error(`${given}: ${no.why} Genie ${words.does}. ${no.instead} ${words.end}`);
        return real;
    };
    const changed = (): Error => new Error(`${given} changed while Genie looked at it. Try again. Nothing was written`);
    await look();
    await mkdir(folder, { recursive: true });
    const real = await look();
    // From here to the open nothing waits.
    confinePathSync(root, given, words.nothing);
    open(real);
    const found = there(target);
    if (found && !overwrite) throw alreadyThere(given);
    if ((found ? realpathSync.native(target) : join(realpathSync.native(folder), basename(target))) !== real) throw changed();
    const noFile = (): Error => new Error(`${given} is no file: a folder, a pipe or a device has that name. Choose another name. Nothing was written`);
    // Before it is opened: a pipe nobody reads from holds the one that opens it, and here that is the whole host.
    if (found && !lstatSync(real).isFile()) throw noFile();
    let file: number;
    try {
        // Not O_TRUNC: Windows refuses it for a file that is there (EINVAL), and this empties nothing before it is looked at.
        file = openSync(real, constants.O_WRONLY | (constants.O_NONBLOCK ?? 0) | (found ? constants.O_NOFOLLOW ?? 0 : constants.O_CREAT | constants.O_EXCL));
    } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        throw code === 'EEXIST' ? alreadyThere(given) : code === 'ELOOP' || code === 'ENXIO' ? changed() : error;
    }
    try {
        if (!isThere(file, real) || !fstatSync(file).isFile()) {
            if (!found && sameFile(file, real)) unlinkSync(real);
            throw changed();
        }
        if (found) ftruncateSync(file);
    } catch (error) { closeSync(file); throw error; }
    try { await writeTo(file, bytes); } catch (error) {
        // Half a file is none.
        if (!found) await unlink(real).catch(() => {});
        throw error;
    } finally { closeSync(file); }
}
