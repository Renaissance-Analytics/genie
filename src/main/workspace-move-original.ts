import { lstat, open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * WHETHER THE ORIGINAL HAS EVERYTHING THAT IS IN AN UNFINISHED COPY (Tynn #1778), looked at before that copy is removed. Every
 * file and link of the copy must be in the original too, and what the copy holds of a file must be the beginning of the
 * original's: a move that was cut off leaves files that are not written to their end, and a power cut may leave zeros in them.
 * A file the original changed since the move began is the workspace's own newer one. Links are never followed, nothing is
 * written, and a file is read whole, except one over 256 MiB, of which the start, the middle and the end are compared, as
 * after a copy (workspace-move-copy.ts).
 */
const CHUNK = 1024 * 1024, SAMPLE_OVER = 256 * CHUNK;
const zeros = (b: Buffer): boolean => b.every((x) => x === 0);
/** A path as files hold it: as the system writes it, with forward slashes, and escaped as JSON does. */
const spelled = (path: string): string[] => [JSON.stringify(path).slice(1, -1), path, path.replaceAll(String.fromCharCode(92), '/')];

async function heldBy(original: string, copy: string, size: number, roots: { original: string; copy: string }): Promise<boolean> {
    const [a, b] = [await open(original, 'r'), await open(copy, 'r')];
    let same = true, large = false;
    try {
        large = (await a.stat()).size > 2 * CHUNK;
        const places = size > SAMPLE_OVER ? [0, Math.floor(size / 2), size - CHUNK] : Array.from({ length: Math.ceil(size / CHUNK) }, (_, i) => i * CHUNK);
        const one = Buffer.alloc(CHUNK), two = Buffer.alloc(CHUNK);
        for (const at of places) {
            const got = (await b.read(two, 0, CHUNK, at)).bytesRead, had = (await a.read(one, 0, CHUNK, at)).bytesRead;
            const left = two.subarray(0, got);
            if ((had < got || !one.subarray(0, got).equals(left)) && !zeros(left)) { same = false; break; }
        }
    } finally { await a.close(); await b.close(); }
    if (same || large || size > CHUNK) return same;
    // The move writes the new folder's name into some small files (git's pointers): the same file once that is read as the old one.
    const was = await readFile(original, 'utf8');
    let now = await readFile(copy, 'utf8');
    for (const [i, name] of spelled(roots.copy).entries()) now = now.replaceAll(name, spelled(roots.original)[i]!);
    return was === now;
}

const named = (paths: string[]): string => { const all = paths.sort(); return `(${all.slice(0, 3).map((p) => `"${p}"`).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''})`; };

/** `since`: when the move began. */
export async function originalHolds(original: string, copy: string, since: number): Promise<{ ok: true } | { ok: false; reason: string }> {
    const top = await readdir(original).catch(() => null);
    if (top === null) return { ok: false, reason: `Nothing was removed: Genie cannot read ${original} now. If it is on a disk that is not connected, connect it and try again.` };
    const only: string[] = [], other: string[] = [], files: string[] = [], queue = [''];
    try {
        while (queue.length > 0) {
            const dir = queue.shift()!;
            for (const e of await readdir(join(copy, dir), { withFileTypes: true })) {
                const rel = dir === '' ? e.name : `${dir}/${e.name}`;
                if (e.isDirectory() && !e.isSymbolicLink()) queue.push(rel); else files.push(rel);
            }
        }
        const work = async (): Promise<void> => {
            for (let rel = files.pop(); rel !== undefined; rel = files.pop()) {
                const [here, there] = [join(original, rel), join(copy, rel)];
                const [was, is] = [await lstat(here).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }), await lstat(there)];
                if (was === null || was.isDirectory()) { only.push(rel); continue; }
                if (!is.isFile() || is.size === 0 || was.mtimeMs > since) continue;
                if (!was.isFile() || !(await heldBy(here, there, is.size, { original, copy }))) other.push(rel);
            }
        };
        await Promise.all(Array.from({ length: 8 }, work));
    } catch (error) { return { ok: false, reason: `Nothing was removed: the original and the copy could not be compared (${error instanceof Error ? error.message : String(error)}).` }; }
    const count = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
    const lost = [...(only.length > 0 ? [`${count(only.length)} ${only.length === 1 ? 'is' : 'are'} only in the copy ${named(only)}`] : []), ...(other.length > 0 ? [`${count(other.length)} ${other.length === 1 ? 'has' : 'have'} other contents in the copy ${named(other)}`] : [])];
    return lost.length === 0 ? { ok: true } : { ok: false, reason: `Nothing was removed: ${lost.join(', and ')}. Copy what you need to ${original}, then try again.` };
}
