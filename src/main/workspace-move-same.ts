import { lstat, open, readdir, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { linkInCopy, pool } from './workspace-move-copy.js';

/**
 * WHETHER THE ORIGINAL AND ITS COPY ARE THE SAME (Tynn #1778), asked before a move that was cut off is finished. The copy had been checked, but
 * Genie was off since: the person may have worked in the original, and a power cut may have left zeros in files the check had read from
 * memory. So every byte of every file is read again, the large ones too. Links are compared as links and never followed; nothing is
 * written. What the move had already written anew in the copy (git's files that name the folder) is the same when only that name differs.
 *
 * `since`: Genie runs from the copy already, and the original is to go to the trash. Then the copy may have gone on: a file that was
 * written there after `since`, and not in the original, is as it should be, and so is what only the copy has.
 */
export type Same = { readonly ok: true } | { readonly ok: false; readonly reason: string };
export interface SameOptions { readonly since: number | null; readonly signal?: AbortSignal; readonly caseInsensitive?: boolean; readonly onProgress?: (done: { readonly files: number; readonly bytes: number }) => void }
const CHUNK = 1024 * 1024;
/** A path as files hold it: as the system writes it, with forward slashes, and escaped as JSON does; in the bytes of the file, one sign each. */
const spelled = (path: string): string[] => [JSON.stringify(path).slice(1, -1), path, path.replaceAll(String.fromCharCode(92), '/')].map((p) => Buffer.from(p, 'utf8').toString('latin1'));

interface Entry { readonly kind: 'file' | 'dir' | 'link'; readonly size: number }
async function entriesOf(root: string): Promise<Map<string, Entry>> {
    const out = new Map<string, Entry>(), dirs = [''];
    for (let dir = dirs.shift(); dir !== undefined; dir = dirs.shift()) {
        for (const e of await readdir(join(root, dir), { withFileTypes: true })) {
            const rel = dir === '' ? e.name : `${dir}/${e.name}`;
            if (e.isSymbolicLink()) out.set(rel, { kind: 'link', size: 0 });
            else if (e.isDirectory()) { out.set(rel, { kind: 'dir', size: 0 }); dirs.push(rel); }
            else if (e.isFile()) out.set(rel, { kind: 'file', size: (await lstat(join(root, rel))).size });
        }
    }
    return out;
}

/** A disk may give less than was asked for before the end: read until the piece is full, or there is no more. */
async function piece(fh: Awaited<ReturnType<typeof open>>, into: Buffer, at: number): Promise<Buffer> {
    let got = 0;
    for (let n = 1; n > 0 && got < into.length; got += n) n = (await fh.read(into, got, into.length - got, at + got)).bytesRead;
    return into.subarray(0, got);
}
async function sameBytes(a: string, b: string, signal: AbortSignal | undefined): Promise<boolean> {
    const one = await open(a, 'r');
    try {
        const two = await open(b, 'r');
        try {
            const left = Buffer.alloc(CHUNK), right = Buffer.alloc(CHUNK);
            for (let at = 0; ; at += CHUNK) {
                signal?.throwIfAborted();
                const [x, y] = await Promise.all([piece(one, left, at), piece(two, right, at)]);
                if (!x.equals(y)) return false;
                if (x.length < CHUNK) return true;
            }
        } finally { await two.close(); }
    } finally { await one.close(); }
}

export async function sameTree(original: string, copy: string, { since, signal, caseInsensitive = process.platform === 'win32', onProgress }: SameOptions): Promise<Same> {
    try {
        const [had, has] = await Promise.all([entriesOf(original), entriesOf(copy)]);
        const names = spelled(copy).map((p, i) => [p, spelled(original)[i]!] as const), plain = async (path: string): Promise<string> => names.reduce((text, [to, from]) => text.replaceAll(to, from), (await readFile(path)).toString('latin1'));
        const other = new Set<string>();
        let files = 0, bytes = 0;
        await pool([...had], 8, async ([rel, was]) => {
            signal?.throwIfAborted();
            const now = has.get(rel), [a, b] = [join(original, rel), join(copy, rel)];
            if (now?.kind !== was.kind) { other.add(rel); return; }
            if (was.kind === 'dir') return;
            if (was.kind === 'link') { if (!await linkInCopy(a, b, original, copy, caseInsensitive)) other.add(rel); return; }
            let same = was.size === now.size && await sameBytes(a, b, signal);
            if (!same && was.size < 2 * CHUNK && now.size < 2 * CHUNK) same = await plain(a) === await plain(b);
            if (!same && since !== null) { const [x, y] = await Promise.all([lstat(a), lstat(b)]); same = y.mtimeMs > since && Math.max(x.mtimeMs, x.ctimeMs) <= since; }
            if (!same) other.add(rel);
            files += 1; bytes += was.size;
            onProgress?.({ files, bytes });
        });
        if (since === null) for (const rel of has.keys()) if (!had.has(rel)) other.add(rel);
        // A folder is named when nothing in it is.
        const around = new Set<string>();
        for (const rel of other) for (let at = rel.lastIndexOf('/'); at > 0; at = rel.lastIndexOf('/', at - 1)) around.add(rel.slice(0, at));
        const all = [...other].filter((rel) => !around.has(rel)).sort();
        if (all.length === 0) return { ok: true };
        const named = all.slice(0, 3).map((rel) => `"${rel}"`).join(', ');
        return { ok: false, reason: `${all.length === 1 ? '1 file is' : `${all.length.toLocaleString('en-US')} files are`} not the same in both (${named}${all.length > 3 ? ` and ${(all.length - 3).toLocaleString('en-US')} more` : ''}).` };
    } catch (error) {
        return { ok: false, reason: `The old folder and its copy could not be compared: ${error instanceof Error ? error.message : String(error)}.` };
    }
}
