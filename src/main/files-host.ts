import type { GitFileState, GitTreeState } from './git-ports.js';
import { createHash, randomUUID } from 'node:crypto';
import { cursorParts, makeCursor, type FilesStateSince } from '../core/files-state-cursor.js';
import { access, copyFile, open as openFile, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { uploadName, uploadSizeRefusal } from '../core/mobile-wire.js';
import { basename, dirname, join } from 'node:path';
import { copyName } from '../core/file-ops.js';
import { bytesOf, couldNotBe, LeftAlone } from './persons-file.js';
import { makeFolders } from './workspace-folder.js';
import {
    FILE_SIZE_CAP,
    activityFrom,
    attributionFrom,
    buildTree,
    byName,
    changedGroups,
    confine,
    openRefusal,
    countsAsDiskChange,
    unreportedChanges,
    type Activity,
    type ChangedGroup,
    type Entry,
    type FileAttribution,
    type FileEvent,
    type TreeNode,
} from '../core/files-panel.js';

/**
 * THE FILES HOST (§4.3) — the main-process half of the one file panel per workspace. Lists a
 * workspace's tree (never `.git` or `node_modules`), opens a file by its CONFINED relative path and
 * refuses in words (outside the root, over the size cap, unreadable) rather than hand back a blank,
 * and derives attribution from the agents' own tool events through ports. A watcher records what
 * changed on disk; anything no agent reported is `unreported`, and the host never names an author it
 * was not told. Pure logic lives in `core/files-panel.ts`; this file owns the filesystem and the ports.
 */

/** Only what is not there may be written without looking (Tynn #1308). Another try is offered where it can end differently. */
const notSaved = (error: unknown): { ok: false; reason: string } => ({ ok: false, reason: `${error instanceof Error ? error.message : String(error)} Nothing was saved${error instanceof LeftAlone && error.stays ? '.' : '; you can try again.'}` });
/** Not said to be as it was: it is written in place, and a full disk may have cut it short. */
const notWritten = (full: string, error: unknown): { ok: false; reason: string } => ({ ok: false, reason: `${basename(full)} ${couldNotBe('written', full, error)}. You can try again.` });

export interface FilesHostPorts {
    readonly workspace: (id: string) => { id: string; path: string; asleep?: boolean } | null;
    readonly agentsOf: (workspaceId: string) => ReadonlyArray<{ id: string; name: string }>;
    readonly eventsOf: (agentId: string) => readonly FileEvent[];
    readonly sizeCap?: number;
    /** How many entries a listing may hold; absent = TREE_BUDGET (genie#921). Injected so a test proves the cap without 5,000 files. */
    readonly treeBudget?: number;
    /** A file's git state (`git-ports.ts` `gitFileStatus`); absent = opened files carry none. */
    readonly gitStatus?: (root: string, rel: string) => Promise<GitFileState | null>;
    /** A file's last committed text (`git-ports.ts` `gitShowHead`); absent = no `Show diff` baseline. */
    readonly gitShowHead?: (root: string, rel: string) => Promise<string | null>;
    /** Every changed file's git state under the workspace (`git-ports.ts` `gitTreeStatus`); absent = the tree shows none. */
    readonly gitTree?: (root: string) => Promise<Record<string, GitTreeState>>;
    /** Move a host path to the OS trash (Electron's `shell.trashItem`); absent = Delete is refused and nothing is erased. */
    readonly trash?: (absolutePath: string) => Promise<void>;
}

/** What a tree file operation answers (Tynn #844): the path it landed at, or why not. */
export type FileOpResult = { ok: true; path: string } | { ok: false; reason: string };

/** `git` — the file's state in its repository (`git-ports.ts`), present only when the host has a git port. */
export type OpenResult = { ok: true; path: string; text: string; sha: string; git?: GitFileState | null } | { ok: false; path: string; error: string };

/** A write that landed answers the new sha; a refused one carries the conflict (what is on disk NOW) so nothing is discarded. */
export type WriteResult = { ok: true; sha: string } | { ok: false; reason: string; conflict?: { path: string; onDisk: string; sha: string } };

const shaOf = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

/** A plugin editor's read (beta.33 item 14): the file's exact BYTES, base64, and their sha — or why not. */
export type BytesResult = { ok: true; path: string; base64: string; sha: string } | { ok: false; path: string; error: string };
/** A plugin editor's save: the new sha, or why not — a file that changed since it was read is a conflict, never overwritten. */
export type BytesWriteResult = { ok: true; sha: string } | { ok: false; reason: string; conflict?: { path: string; sha: string } };

export interface FilesState {
    readonly files: readonly FileAttribution[];
    readonly activity: readonly Activity[];
    readonly unreported: readonly string[];
    readonly changed: readonly ChangedGroup[] | null;
    /**
     * Every change the watcher saw on disk this session, newest first, with WHEN Genie saw it — whoever made it. An
     * observed agent's Activity tab lists the ones since its window opened, saying they are not attributed.
     */
    readonly diskChanges: readonly { path: string; at: number }[];
}

/**
 * WHAT THE BROWSER NEVER WALKS OR WATCHES (genie#921; Genie 1's main/workspace/ignore.ts SKIP_NAMES + REGENERABLE_NAMES,
 * v0.7.0-beta.342): version control and editor metadata, and dependency and build output a toolchain regenerates. An
 * agent's build writes thousands of files in these; walking or watching them is what bogged the machine down.
 */
export const IGNORED_NAMES: ReadonlySet<string> = new Set([
    '.git', '.DS_Store', 'Thumbs.db', 'node_modules', '.idea', '.vscode',
    'vendor', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.turbo', '.cache', '__pycache__', '.venv', 'venv', 'coverage',
]);
/** How many entries one listing may hold (Genie 1's DEFAULT_MAX_ENTRIES). */
export const TREE_BUDGET = 5000;
/** How deep a listing goes below the workspace (Genie 1's DEFAULT_MAX_DEPTH). */
export const TREE_MAX_DEPTH = 6;
const SKIP = IGNORED_NAMES;
const OUTSIDE = 'that path is outside the workspace; Genie opens nothing there';
const CHANGES_OUTSIDE = 'that path is outside the workspace; Genie changes nothing there';
const taken = (full: string): Promise<boolean> => access(full).then(() => true, () => false);
/** Without the name: who asked for it says that. */
const thereAlready = async (full: string): Promise<string> => `a ${await stat(full).then((s) => s.isDirectory(), () => false) ? 'folder' : 'file'} of that name is there already`;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FilesHost {
    readonly #ports: FilesHostPorts;
    readonly #cap: number;
    readonly #changedOnDisk = new Map<string, Map<string, number>>();
    /*
     * THE CURSOR (Tynn #522): every recorded batch and every path that leaves the disk list gets the next number, so a
     * read with a cursor is sent only what is newer than it. The epoch names this host: a cursor from another (a window
     * restarted, a host replaced) is answered with the whole list.
     */
    readonly #epoch = randomUUID().replace(/-/g, '').slice(0, 12);
    #seq = 0;
    readonly #seenAt = new Map<string, Map<string, number>>();
    readonly #goneAt = new Map<string, Map<string, number>>();
    /** Files YOU wrote through the panel, per workspace — yours in Changed, never `?`. */
    readonly #mine = new Map<string, Set<string>>();
    readonly #listeners = new Set<(workspaceId: string, paths: readonly string[]) => void>();
    /** Changes seen since the panel was last told, per workspace, and the timer that tells it (genie#921). */
    readonly #pending = new Map<string, { paths: Set<string>; timer: ReturnType<typeof setTimeout> }>();

    constructor(ports: FilesHostPorts) {
        this.#ports = ports;
        this.#cap = ports.sizeCap ?? FILE_SIZE_CAP;
    }

    #workspace(id: string): ReturnType<FilesHostPorts['workspace']> {
        const workspace = this.#ports.workspace(id);
        return workspace?.asleep === true ? null : workspace;
    }

    async tree(workspaceId: string): Promise<TreeNode[] | null> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return null;
        /*
         * BREADTH-FIRST, within a budget and a depth (genie#921; Genie 1's walkBreadthFirst). Every direct child of a
         * folder is listed before any folder's contents, so a huge early folder (a checkout under repos/) cannot starve
         * the root's other entries; the root always lists all of its own. Symlinks are leaves, never followed. Before
         * this, the WHOLE workspace was walked on every call — and the panel called it on every change on disk.
         */
        const entries: Entry[] = [];
        let budget = this.#ports.treeBudget ?? TREE_BUDGET;
        const queue: Array<{ rel: string; depth: number }> = [{ rel: '', depth: 0 }];
        while (queue.length > 0) {
            if (!this.#workspace(workspaceId)) return null;
            const { rel, depth } = queue.shift()!;
            if (depth > TREE_MAX_DEPTH || (budget <= 0 && rel !== '')) continue;
            let dirents;
            try { dirents = await readdir(rel ? join(ws.path, rel) : ws.path, { withFileTypes: true }); } catch { continue; }
            for (const d of dirents) {
                if (SKIP.has(d.name)) continue;
                if (budget <= 0 && rel !== '') break;
                const path = rel ? `${rel}/${d.name}` : d.name;
                if (d.isDirectory()) { entries.push({ path, kind: 'dir' }); budget -= 1; queue.push({ rel: path, depth: depth + 1 }); }
                else if (d.isFile() || d.isSymbolicLink()) { entries.push({ path, kind: 'file' }); budget -= 1; }
            }
        }
        return buildTree(entries);
    }

    /**
     * ONE FOLDER'S DIRECT CHILDREN, when the panel opens it (the owner, 2026-10-19: "I can't load files below the 3rd
     * layer"). No depth limit and no budget: a folder ten levels down is one more call. Folders carry no children —
     * opening one is what lists it (core/files-tree-lazy.ts). The same never-walked names as `tree`; symlinks are
     * leaves. `null` for an unknown workspace or a folder outside it; an unreadable folder lists as empty.
     */
    async children(workspaceId: string, dir: string): Promise<TreeNode[] | null> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return null;
        const rel = dir === '' ? '' : confine(ws.path, dir);
        if (rel === null) return null;
        let dirents;
        try { dirents = await readdir(rel ? join(ws.path, ...rel.split('/')) : ws.path, { withFileTypes: true }); } catch { return []; }
        const nodes: TreeNode[] = [];
        for (const d of dirents) {
            if (SKIP.has(d.name)) continue;
            const id = rel ? `${rel}/${d.name}` : d.name;
            if (d.isDirectory()) nodes.push({ id, label: d.name, type: 'folder' });
            else if (d.isFile() || d.isSymbolicLink()) {
                const dot = d.name.lastIndexOf('.');
                nodes.push({ id, label: d.name, type: 'file', ...(dot > 0 ? { ext: d.name.slice(dot + 1) } : {}) });
            }
        }
        return nodes.sort(byName);
    }

    /** The host path of a file or folder in the workspace, confined to it (Tynn #841's menu acts on it); `null` outside. */
    absolute(workspaceId: string, path: string): string | null {
        const ws = this.#workspace(workspaceId);
        if (!ws) return null;
        const rel = confine(ws.path, path);
        if (rel === null) return null;
        return rel === '' ? ws.path : join(ws.path, ...rel.split('/'));
    }

    async open(workspaceId: string, path: string): Promise<OpenResult> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, path, error: 'no such workspace' };
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return { ok: false, path, error: OUTSIDE };
        const full = join(ws.path, ...rel.split('/'));
        try {
            const info = await stat(full);
            const refusal = openRefusal(info.size, this.#cap);
            if (refusal) return { ok: false, path: rel, error: refusal };
            if (!this.#workspace(workspaceId)) return { ok: false, path: rel, error: 'workspace is hibernated' };
            const text = await readFile(full, 'utf8');
            if (!this.#workspace(workspaceId)) return { ok: false, path: rel, error: 'workspace is hibernated' };
            if (!this.#ports.gitStatus) return { ok: true, path: rel, text, sha: shaOf(text) };
            // The file opens whatever git does: its state is only a decoration here, and the tree says if git is not answering.
            return { ok: true, path: rel, text, sha: shaOf(text), git: await this.#ports.gitStatus(ws.path, rel).catch(() => null) };
        } catch (error) {
            return { ok: false, path: rel, error: error instanceof Error ? error.message : String(error) };
        }
    }

    /** Git's state of every changed file, for the tree's colours (beta.33 item 15). `{}` with no git port or no repository. */
    async gitStatus(workspaceId: string): Promise<Record<string, GitTreeState>> {
        const ws = this.#workspace(workspaceId);
        if (!ws || !this.#ports.gitTree) return {};
        return this.#ports.gitTree(ws.path);
    }

    /** The file as of the last commit — the baseline for a change nobody reported. `null` outside the workspace or uncommitted. */
    async lastCommitted(workspaceId: string, path: string): Promise<string | null> {
        const ws = this.#workspace(workspaceId);
        if (!ws || !this.#ports.gitShowHead) return null;
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return null;
        return this.#ports.gitShowHead(ws.path, rel).catch(() => null);
    }

    /** Write only against what was read (§4.3): a changed file is a CONFLICT answered with the disk's text, never an overwrite. */
    async write(workspaceId: string, path: string, text: string, expectedSha: string | null): Promise<WriteResult> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, reason: 'no such workspace' };
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return { ok: false, reason: 'that path is outside the workspace; Genie writes nothing there' };
        const full = join(ws.path, ...rel.split('/'));
        let onDisk: string | null;
        try {
            const bytes = await bytesOf(full);
            onDisk = bytes === null ? null : bytes.toString('utf8');
            // Opened as text, each letter that is none is shown as a question mark, and would be saved as one.
            if (bytes !== null && !Buffer.from(onDisk!, 'utf8').equals(bytes)) throw new LeftAlone(full, 'is not UTF-8 text', true);
        } catch (error) { return notSaved(error); }
        if (onDisk !== null && expectedSha !== null && shaOf(onDisk) !== expectedSha) {
            return { ok: false, reason: `${rel} changed on disk since you opened it; nothing was discarded — keep yours, take theirs, or merge`, conflict: { path: rel, onDisk, sha: shaOf(onDisk) } };
        }
        if (onDisk !== null && expectedSha === null) {
            return { ok: false, reason: `${rel} already exists; open it first so the write is against what is there`, conflict: { path: rel, onDisk, sha: shaOf(onDisk) } };
        }
        try { await makeFolders(ws.path, dirname(full)); await writeFile(full, text, 'utf8'); } catch (error) { return notWritten(full, error); }
        const mine = this.#mine.get(workspaceId) ?? new Set<string>();
        mine.add(rel);
        this.#mine.set(workspaceId, mine);
        // Your own write is not an unreported change.
        this.#forget(workspaceId, rel);
        return { ok: true, sha: shaOf(text) };
    }

    /**
     * A PLUGIN EDITOR'S BYTES (beta.33 item 14; Genie 1 editor-bridge.ts). `open` decodes UTF-8, which mangles an .xlsx,
     * .pptx or .docx. Same rules as the text path: confined, under the cap, refusals in words.
     */
    async readBytes(workspaceId: string, path: string): Promise<BytesResult> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, path, error: 'no such workspace' };
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return { ok: false, path, error: OUTSIDE };
        const full = join(ws.path, ...rel.split('/'));
        try {
            const info = await stat(full);
            const refusal = openRefusal(info.size, this.#cap);
            if (refusal) return { ok: false, path: rel, error: refusal };
            if (!this.#workspace(workspaceId)) return { ok: false, path: rel, error: 'workspace is hibernated' };
            const bytes = await readFile(full);
            if (!this.#workspace(workspaceId)) return { ok: false, path: rel, error: 'workspace is hibernated' };
            return { ok: true, path: rel, base64: bytes.toString('base64'), sha: shaOf(bytes) };
        } catch (error) {
            return { ok: false, path: rel, error: messageOf(error) };
        }
    }

    /** Save a plugin editor's bytes against the sha that was read — the same no-overwrite rule as `write`. */
    async writeBytes(workspaceId: string, path: string, base64: string, expectedSha: string | null): Promise<BytesWriteResult> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, reason: 'no such workspace' };
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return { ok: false, reason: 'that path is outside the workspace; Genie writes nothing there' };
        const full = join(ws.path, ...rel.split('/'));
        let onDisk: Buffer | null;
        try { onDisk = await bytesOf(full); } catch (error) { return notSaved(error); }
        if (onDisk !== null && (expectedSha === null || shaOf(onDisk) !== expectedSha)) {
            return { ok: false, reason: `${rel} changed on disk since you opened it; nothing was overwritten — reload it, or keep yours`, conflict: { path: rel, sha: shaOf(onDisk) } };
        }
        const bytes = Buffer.from(base64, 'base64');
        try { await makeFolders(ws.path, dirname(full)); await writeFile(full, bytes); } catch (error) { return notWritten(full, error); }
        const mine = this.#mine.get(workspaceId) ?? new Set<string>();
        mine.add(rel);
        this.#mine.set(workspaceId, mine);
        this.#forget(workspaceId, rel);
        return { ok: true, sha: shaOf(bytes) };
    }

    /*
     * TREE FILE OPERATIONS (Tynn #844; Genie 1's createFile / createFolder / renamePath / duplicatePath). Every path is
     * confined to the workspace and the workspace itself is never a target; nothing overwrites — a taken name is refused
     * in words; Delete hands the host path to the trash port and never erases.
     */
    #target(workspaceId: string, path: string): { ok: true; root: string; rel: string; full: string } | { ok: false; reason: string } {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, reason: 'no such workspace' };
        const rel = confine(ws.path, path);
        if (rel === null || rel === '') return { ok: false, reason: CHANGES_OUTSIDE };
        return { ok: true, root: ws.path, rel, full: join(ws.path, ...rel.split('/')) };
    }

    /**
     * AN UPLOAD FROM THE PHONE (genie#1346) into a folder of the workspace. The folder is confined lexically AND by its
     * real path (a symlinked folder pointing out is refused), it must already exist, the name is its last segment only
     * (core/mobile-wire.ts `uploadName`: no executables, no control characters), the size is capped, and NOTHING is
     * overwritten — a taken name lands as `<name>-copy…`, written with `wx` so a file that appeared meanwhile is not
     * truncated either.
     */
    async upload(workspaceId: string, dir: string, rawName: string, bytes: Uint8Array): Promise<FileOpResult> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return { ok: false, reason: 'no such workspace' };
        const named = uploadName(rawName);
        if (!named.ok) return named;
        const tooBig = uploadSizeRefusal(named.name, bytes.byteLength);
        if (tooBig) return { ok: false, reason: tooBig };
        const rel = dir === '' ? '' : confine(ws.path, dir);
        if (rel === null) return { ok: false, reason: CHANGES_OUTSIDE };
        const folder = rel === '' ? ws.path : join(ws.path, ...rel.split('/'));
        try {
            const [realRoot, realFolder] = await Promise.all([realpath(ws.path), realpath(folder)]);
            if (confine(realRoot, realFolder) === null) return { ok: false, reason: CHANGES_OUTSIDE };
            if (!(await stat(realFolder)).isDirectory()) return { ok: false, reason: `${rel} is not a folder` };
        } catch {
            return { ok: false, reason: `${rel || 'the workspace folder'} does not exist` };
        }
        for (let n = 0; n < 100; n++) {
            const name = n === 0 ? named.name : copyName(named.name, n);
            const full = join(folder, name);
            try {
                const handle = await openFile(full, 'wx');
                try { await handle.writeFile(bytes); } finally { await handle.close(); }
                const landed = rel === '' ? name : `${rel}/${name}`;
                const mine = this.#mine.get(workspaceId) ?? new Set<string>();
                mine.add(landed);
                this.#mine.set(workspaceId, mine);
                return { ok: true, path: landed };
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
                return { ok: false, reason: messageOf(error) };
            }
        }
        return { ok: false, reason: `${named.name}: too many files by that name already` };
    }

    async create(workspaceId: string, path: string, kind: 'file' | 'folder'): Promise<FileOpResult> {
        const t = this.#target(workspaceId, path);
        if (!t.ok) return t;
        if (await taken(t.full)) return { ok: false, reason: await thereAlready(t.full) };
        try {
            if (kind === 'folder') await makeFolders(t.root, t.full);
            else {
                await makeFolders(t.root, dirname(t.full));
                // `wx`: create, or fail if something got there first — never a truncate.
                await (await openFile(t.full, 'wx')).close();
            }
            return { ok: true, path: t.rel };
        } catch (error) {
            return { ok: false, reason: (error as NodeJS.ErrnoException).code === 'EEXIST' ? await thereAlready(t.full) : messageOf(error) };
        }
    }

    async rename(workspaceId: string, from: string, to: string): Promise<FileOpResult> {
        const a = this.#target(workspaceId, from);
        if (!a.ok) return a;
        const b = this.#target(workspaceId, to);
        if (!b.ok) return b;
        if (await taken(b.full)) return { ok: false, reason: `${b.rel} already exists` };
        try {
            await makeFolders(b.root, dirname(b.full));
            await rename(a.full, b.full);
            return { ok: true, path: b.rel };
        } catch (error) {
            return { ok: false, reason: messageOf(error) };
        }
    }

    async duplicate(workspaceId: string, path: string): Promise<FileOpResult> {
        const t = this.#target(workspaceId, path);
        if (!t.ok) return t;
        try {
            if (!(await stat(t.full)).isFile()) return { ok: false, reason: 'only a file can be duplicated' };
            const slash = t.rel.lastIndexOf('/');
            const dir = slash === -1 ? '' : t.rel.slice(0, slash);
            const name = t.rel.slice(slash + 1);
            for (let n = 1; n <= 1000; n++) {
                const rel = dir ? `${dir}/${copyName(name, n)}` : copyName(name, n);
                const full = join(t.root, ...rel.split('/'));
                if (await taken(full)) continue;
                await copyFile(t.full, full, 1 /* COPYFILE_EXCL: never over a file that appeared meanwhile */);
                return { ok: true, path: rel };
            }
            return { ok: false, reason: `${t.rel} has too many copies already` };
        } catch (error) {
            return { ok: false, reason: messageOf(error) };
        }
    }

    async trash(workspaceId: string, path: string): Promise<FileOpResult> {
        const t = this.#target(workspaceId, path);
        if (!t.ok) return t;
        if (!this.#ports.trash) return { ok: false, reason: 'this Genie cannot move files to the trash' };
        try {
            await this.#ports.trash(t.full);
            return { ok: true, path: t.rel };
        } catch (error) {
            return { ok: false, reason: messageOf(error) };
        }
    }

    /**
     * Who is touching what, and what changed on disk. With no cursor argument, the whole state (a caller that knows no
     * cursors). With one (`null` on a first read), the answer is relative to it: only the disk changes since (Tynn #522).
     */
    state(workspaceId: string): Promise<FilesState | null>;
    state(workspaceId: string, cursor: string | null): Promise<FilesStateSince | null>;
    async state(workspaceId: string, cursor?: string | null): Promise<FilesState | FilesStateSince | null> {
        return cursor === undefined ? this.#wholeState(workspaceId) : this.#stateSince(workspaceId, cursor);
    }

    async #stateSince(workspaceId: string, cursor: string | null): Promise<FilesStateSince | null> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return null;
        const events = this.#ports.agentsOf(workspaceId).flatMap((a) => this.#ports.eventsOf(a.id));
        const attribution = attributionFrom(events, ws.path);
        const mine = [...(this.#mine.get(workspaceId) ?? [])];
        const parts = cursorParts(cursor);
        const since = parts && parts.epoch === this.#epoch && parts.seq <= this.#seq ? parts.seq : null;
        const disk: Array<{ path: string; at: number }> = [];
        const seen = this.#seenAt.get(workspaceId);
        for (const [path, at] of this.#changedOnDisk.get(workspaceId) ?? []) if (since === null || (seen?.get(path) ?? 0) > since) disk.push({ path, at });
        const gone: string[] = [];
        if (since !== null) for (const [path, seq] of this.#goneAt.get(workspaceId) ?? []) if (seq > since) gone.push(path);
        return {
            cursor: makeCursor(this.#epoch, this.#seq),
            since: since === null ? null : cursor,
            files: [...attribution.values()],
            activity: activityFrom(events, ws.path),
            // The `?` group is the unreported list, which the reader rebuilds from the disk list it keeps.
            changed: changedGroups(attribution, { mine, unreported: [] }),
            disk,
            gone,
        };
    }

    /** A path the person wrote leaves the disk list: theirs, not a change nobody reported. Told to cursor readers as gone. */
    #forget(workspaceId: string, rel: string): void {
        if (!this.#changedOnDisk.get(workspaceId)?.delete(rel)) return;
        this.#seenAt.get(workspaceId)?.delete(rel);
        const gone = this.#goneAt.get(workspaceId) ?? new Map<string, number>();
        gone.set(rel, ++this.#seq);
        this.#goneAt.set(workspaceId, gone);
    }

    async #wholeState(workspaceId: string): Promise<FilesState | null> {
        const ws = this.#workspace(workspaceId);
        if (!ws) return null;
        const events = this.#ports.agentsOf(workspaceId).flatMap((a) => this.#ports.eventsOf(a.id));
        const attribution = attributionFrom(events, ws.path);
        const mine = [...(this.#mine.get(workspaceId) ?? [])];
        const disk = this.#changedOnDisk.get(workspaceId) ?? new Map<string, number>();
        const minePaths = new Set(mine);
        const unreported = unreportedChanges(attribution, [...disk.keys()].filter((p) => !minePaths.has(p)), ws.path);
        return {
            files: [...attribution.values()],
            activity: activityFrom(events, ws.path),
            unreported,
            changed: changedGroups(attribution, { mine, unreported }),
            diskChanges: [...disk].map(([path, at]) => ({ path, at })).sort((a, b) => b.at - a.at),
        };
    }

    /**
     * WHAT CHANGED ON DISK, as the watcher saw it (the host split, P2.2): one batch, each path with when Genie saw it.
     * The watcher is not here any more — it is `files-watch-hub.ts`, in genie-host — so the batch is TOLD to this host,
     * which keeps it for `state()` (unreported changes, the Activity tab's disk changes) and tells its listeners.
     */
    recordDiskChanges(workspaceId: string, changes: ReadonlyArray<{ readonly path: string; readonly at: number }>): void {
        if (changes.length === 0) return;
        const set = this.#changedOnDisk.get(workspaceId) ?? new Map<string, number>();
        const seen = this.#seenAt.get(workspaceId) ?? new Map<string, number>();
        const gone = this.#goneAt.get(workspaceId);
        const seq = ++this.#seq;
        for (const c of changes) { set.set(c.path, c.at); seen.set(c.path, seq); gone?.delete(c.path); }
        this.#changedOnDisk.set(workspaceId, set);
        this.#seenAt.set(workspaceId, seen);
        const paths = changes.map((c) => c.path);
        for (const l of this.#listeners) l(workspaceId, paths);
    }

    /** Told once per batch of changes in a workspace, with the paths that changed (relative, forward-slashed). */
    onChange(listener: (workspaceId: string, paths: readonly string[]) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    async close(): Promise<void> {
        this.#listeners.clear();
    }
}
