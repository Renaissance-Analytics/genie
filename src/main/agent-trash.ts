import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Trashed } from './agent-files.js';
import { TRASH_ID, TRASH_PAYLOAD, TRASH_RECORD, trashFolder } from './trash-entry.js';
import { readTrashRecord, renameRetrying, WorkspaceStorage } from './workspace-storage-host.js';

/**
 * A DELETED AGENT'S FILES GO TO THE WORKSPACE'S .trash (Tynn #1275), in the format of the Storage tab (main/trash-entry.ts), so that
 * tab puts them back too. Each is moved, never copied: a file in use on Windows keeps its folder where it is, and then nothing is
 * deleted at all.
 */
const there = async (path: string): Promise<boolean> => { try { await lstat(path); return true; } catch { return false; } };
const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const why = (error: unknown): string => {
    const code = (error as NodeJS.ErrnoException | null)?.code ?? '';
    return IN_USE.has(code) ? `a file in it is in use (${code})` : error instanceof Error ? error.message : String(error);
};

/** `rels`: workspace-relative, `/`-separated. What is not there is nothing to move. All of them, or none. */
export async function moveToTrash(root: string, rels: readonly string[], now: () => number = Date.now): Promise<Trashed> {
    const moved: { entry: string; from: string }[] = [];
    const undo = async (): Promise<void> => {
        for (const { entry, from } of moved.splice(0).reverse()) {
            await renameRetrying(join(entry, TRASH_PAYLOAD), from);
            await rm(entry, { recursive: true, force: true });
        }
    };
    let at = '';
    try {
        const rootReal = await realpath(root);
        for (const rel of rels) {
            at = rel;
            const from = join(rootReal, ...rel.split('/'));
            if (!(await there(from))) continue;
            const trash = await trashFolder(rootReal, true);
            if (!trash.ok) { await undo(); return trash; }
            const movedAt = now(), entry = join(trash.dir!, `genie-${movedAt}-${randomBytes(3).toString('hex')}`);
            await mkdir(entry);
            // Its record first: a folder in .trash that says nothing of where it was could not be put back.
            await writeFile(join(entry, TRASH_RECORD), JSON.stringify({ version: 1, movedAt, origin: { kind: 'path', category: 'agents', rel } }), 'utf8');
            try { await renameRetrying(from, join(entry, TRASH_PAYLOAD)); } catch (error) { await rm(entry, { recursive: true, force: true }).catch(() => {}); throw error; }
            moved.push({ entry, from });
        }
        return { ok: true, undo };
    } catch (error) {
        const reason = `${at} could not be moved to .trash: ${why(error)}.`;
        try { await undo(); } catch (undone) { return { ok: false, reason: `${reason} What was moved before it is still in .trash: ${why(undone)}.` }; }
        return { ok: false, reason };
    }
}

/**
 * Put back what a Delete moved, the newest of each, and never over something that is there: those files stay as they are, and
 * the ones in .trash stay too. Answers why not, or null.
 */
export async function putBackFromTrash(root: string, rels: readonly string[]): Promise<string | null> {
    const storage = new WorkspaceStorage(), failed: string[] = [];
    let entries: { id: string; rel: string; movedAt: number }[] = [];
    try {
        const rootReal = await realpath(root), trash = await trashFolder(rootReal, false);
        if (!trash.ok || trash.dir === null) return null;
        const dir = trash.dir;
        entries = (await Promise.all((await readdir(dir)).filter((id) => TRASH_ID.test(id)).map(async (id) => {
            const record = await readTrashRecord(join(dir, id));
            return record?.origin.kind === 'path' ? [{ id, rel: record.origin.rel, movedAt: record.movedAt }] : [];
        }))).flat().sort((a, b) => b.movedAt - a.movedAt);
        for (const rel of rels) {
            const newest = entries.find((e) => e.rel === rel);
            if (!newest || await there(join(rootReal, ...rel.split('/')))) continue;
            const back = await storage.restore(rootReal, newest.id);
            if (!back.ok) failed.push(`${rel} is still in .trash: ${back.reason}`);
        }
    } catch (error) { failed.push(`.trash could not be read: ${why(error)}`); }
    return failed.length === 0 ? null : failed.join(' ');
}
