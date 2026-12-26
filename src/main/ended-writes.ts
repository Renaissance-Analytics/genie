import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AttachKind } from '../core/attach-report.js';
import { systemProcessTree } from '../core/process-tree.js';
import { pidAlive } from './engine-launch.js';
import { stagedCopyOf, writesEnded } from './private-credentials.js';

/** A Genie process as a file of its own names it, and when that file was written (null: it does not say). */
export interface WriterRecord { readonly pid: number; readonly at: number | null }
export interface EndedWritesPorts {
    readonly home: string;
    readonly attached: AttachKind;
    /** The host before this one, by its record and by the note of its stop. */
    readonly hosts: readonly (WriterRecord | null)[];
    readonly window: WriterRecord | null;
    readonly lives?: (record: WriterRecord) => Promise<boolean>;
    readonly log?: (line: string) => void;
}

/**
 * WHOSE SAVES ARE OVER (Tynn #1338), said once, by the host that has just bound this user's endpoint and before it opens a private file: the staged copies that lie in this root now. This is why
 * nobody writes one of them any more:
 *  - a host writes only while it holds the endpoint, and this one holds it. The two that could live on without it are looked for: one whose stop failed at its very end, and one whose socket file
 *    was taken away. While one lives, nothing is over;
 *  - this host has written nothing yet, and what it writes from now on is not among these names;
 *  - a window writes only to take an older Genie's sealed key out of a file, so for as long as its copy lies there the file still holds that. The copies of such a file are not over while a window
 *    lives. The names are listed first: a window that begins after that is not among them, and one before it has written down its pid;
 *  - the launcher and the updater write none of these files.
 * What is not said to be over is left alone and stops its file's saves on Windows, as before (private-credentials.ts).
 */
export async function noteEndedWrites(ports: EndedWritesPorts): Promise<{ readonly ended: number; readonly left: number }> {
    const files = new Map<string, string[]>();
    for (const folder of await readdir(ports.home, { withFileTypes: true }).catch(() => [])) {
        if (!folder.isDirectory()) continue;
        const dir = join(ports.home, folder.name);
        for (const name of await readdir(dir).catch(() => [] as string[])) {
            const of = stagedCopyOf(name);
            if (of !== null) files.set(join(dir, of), [...(files.get(join(dir, of)) ?? []), join(dir, name)]);
        }
    }
    const all = [...files.values()].flat().length;
    if (all === 0) return { ended: 0, left: 0 };
    const lives = async (record: WriterRecord | null): Promise<boolean> => record !== null && (ports.lives ?? writerLives)(record);
    const say = (ended: number, why: string) => { ports.log?.(`saves a Genie before this one did not finish: ${ended} to clear${ended < all ? `, ${all - ended} left alone (${why})` : ''}`); return { ended, left: all - ended }; };
    if (ports.attached === 'another-machine') return say(0, 'this folder was another machine’s until now');
    for (const host of ports.hosts) if (await lives(host)) return say(0, `the host before this one still runs, pid ${host!.pid}`);
    const window = await lives(ports.window);
    let ended = 0;
    for (const [file, copies] of files) {
        if (window && await holdsSealed(file)) continue;
        writesEnded(copies);
        ended += copies.length;
    }
    return say(ended, 'a window may be writing them');
}

/** Does it still hold a key an older Genie sealed? One that is not there does not, one that cannot be read may. */
async function holdsSealed(file: string): Promise<boolean> {
    try { return !(await lstat(file)).isFile() || (await readFile(file, 'utf8')).includes('"tokenEnc"'); }
    catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

/**
 * Is it still that Genie? Its pid answers, and that process began before its record was written: a pid the OS has given to another since began after it. What cannot be read counts as alive. The
 * two seconds are `ps`, which says a start in whole ones.
 */
export async function writerLives(record: WriterRecord, alive: (pid: number) => boolean = pidAlive, read: () => Promise<readonly { readonly pid: number; readonly started: number }[] | null> = async () => (await systemProcessTree.read?.()) ?? null): Promise<boolean> {
    if (!alive(record.pid)) return false;
    if (record.at === null) return true;
    const now = (await read().catch(() => null))?.find((p) => p.pid === record.pid);
    return now === undefined || now.started <= record.at + 2_000;
}
