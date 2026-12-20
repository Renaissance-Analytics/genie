import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rename, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isSameOrInside, moveTarget, planMove, type MovePreview, type MoveStatus } from '../core/workspace-move.js';
import { sizeOf } from './dir-size.js';
import { TRASH_PAYLOAD, TRASH_RECORD, trashFolder } from './trash-entry.js';
import { copyTree, removeTreeNoFollow, verifyTree, type CopyTreeOptions, type TreeManifest } from './workspace-move-copy.js';
import { undoAll, type Undo } from './workspace-move-fixups.js';

/**
 * MOVE WORKSPACE, ON THE HOST (Tynn #1133; the owner, 2026-12-18: "a "Move Workspace" option in the workspace settings for
 * moving an entire workspace, including untracked files, into a new folder/disk. This is for local operations, not
 * x-station"). genie-host runs it (the window is a dumb terminal over it); every port is injected.
 *
 * THE ORDER, and why:
 *  1. DRAIN. The running agents are asked to finish their turn at a safe point — the host update's drain
 *     (core/agent-shutdown-drain.ts), as a CLI update uses it — then stopped. An agent that will not stop refuses the move
 *     before anything is copied, and the ones already stopped start again. Then the workspace hibernates (its terminals,
 *     processes, sites and services stop, and nothing can start in it while its files are copied); what was running is
 *     remembered.
 *  2. COPY everything, untracked and ignored files included, never following a link; then VERIFY the copy against what was
 *     copied (main/workspace-move-copy.ts says how).
 *  3. FIX what names the old folder (main/workspace-move-fixups.ts: git worktrees and submodules, Claude Code's sessions).
 *  4. SWITCH: the registry's record is pointed at the new folder (its id, agents, conversations and settings unchanged), the
 *     host's own records follow (a kept process's folder), the workspace wakes (its sites load from the new folder, its
 *     services start), what ran starts again, and each agent starts on its conversation — the ones the drain cut mid-turn
 *     are told to carry on.
 *  5. Only now is the ORIGINAL moved to a trash entry beside it (the shared .trash format, trash-entry.ts): a rename on its
 *     own disk, so nothing is deleted and nothing is copied twice. A trash that fails is said; the move still stands.
 *
 * THE WAY BACK. Any failure before the switch has taken hold rolls back: the fixes are undone, the partial copy is removed
 * WITHOUT following a link (removeTreeNoFollow), the registry keeps the old folder, the workspace wakes, and its agents
 * start again where they were. The original is never written to: the copy reads it, and only the trash touches it, last.
 *
 * One move at a time per workspace. Local only: nothing here reaches another station.
 */

export interface MoveAgent { readonly id: string; readonly name: string; readonly running: boolean; readonly inTurn: boolean }
type Step = { readonly ok: true } | { readonly ok: false; readonly reason: string };
/** What the hibernation stopped that the switch starts again. */
export interface RuntimeHeld { readonly processes: readonly string[] }

export interface WorkspaceMoveDisk {
    size(path: string): Promise<{ bytes: number; files: number; truncated: boolean } | null>;
    free(path: string): Promise<number | null>;
    exists(path: string): Promise<boolean>;
    isEmptyDir(path: string): Promise<boolean>;
    copy(source: string, target: string, progress: (p: { files: number; bytes: number }) => void): Promise<TreeManifest>;
    verify(manifest: TreeManifest, target: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    remove(path: string): Promise<void>;
    /** Move the original into a trash entry beside it; resolves to where it is now. */
    trash(original: string, record: { workspaceId: string; to: string }): Promise<string>;
}

export interface WorkspaceMovePorts {
    readonly registry: {
        workspace(id: string): { readonly id: string; readonly path: string; readonly asleep: boolean } | null;
        list(): readonly { readonly id: string; readonly path: string }[];
        setWorkspacePath(id: string, path: string): Promise<boolean>;
    };
    readonly agents: {
        list(workspaceId: string): readonly MoveAgent[];
        /** The host update's drain, for these agents: resolves at their safe points (or the bound), with who was still mid-turn. */
        waitForSafe(ids: readonly string[]): Promise<{ readonly interrupted: readonly string[] }>;
        stop(id: string): Promise<Step>;
        /** Start on its own conversation, in the folder the registry names now; `resume`: it was cut mid-turn and is told to carry on. */
        start(id: string, resume: boolean): Promise<Step>;
    };
    readonly runtime: {
        /** Hibernate: terminals, processes, sites, services stop, nothing may start; what ran. */
        stop(workspaceId: string): Promise<RuntimeHeld>;
        /** Wake, and start again what ran; anything that did not start, in words. */
        resume(workspaceId: string, held: RuntimeHeld): Promise<readonly string[]>;
        /** The host's own records that name the folder (a kept process's), carried. */
        rebase(workspaceId: string, from: string, to: string): Promise<void>;
    };
    readonly disk: WorkspaceMoveDisk;
    readonly fixups: { apply(input: { source: string; target: string; manifest: TreeManifest }): Promise<{ notes: readonly string[]; undo: readonly Undo[] }> };
    readonly caseInsensitive?: boolean;
    readonly log?: (line: string) => void;
    readonly now?: () => number;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isAbsolutePath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
const ALREADY = 'A move of this workspace is already running.';

export class WorkspaceMoves {
    readonly #ports: WorkspaceMovePorts;
    readonly #status = new Map<string, MoveStatus>();
    readonly #running = new Map<string, Promise<MoveStatus>>();
    readonly #busy = new Set<string>();
    readonly #listeners = new Set<(status: MoveStatus) => void>();

    constructor(ports: WorkspaceMovePorts) { this.#ports = ports; }

    onChange(listener: (status: MoveStatus) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** The last move's status for this workspace (running, done or failed); `null` when none since the host started. */
    status(workspaceId: string): MoveStatus | null { return this.#status.get(workspaceId) ?? null; }

    /** What the dialog shows before Move: size, free space, where it lands, and the problem in words (`null` = it may go). */
    async preview(workspaceId: string, destination: string): Promise<MovePreview> {
        const plan = await this.#plan(workspaceId, destination);
        return plan.ok && plan.problem === null && this.#busy.has(workspaceId) ? { ...plan, problem: ALREADY } : plan;
    }

    /** The preview without the one-move-at-a-time check: `start` holds that itself, before it plans. */
    async #plan(workspaceId: string, destination: string): Promise<MovePreview> {
        const p = this.#ports;
        const ws = p.registry.workspace(workspaceId);
        if (!ws) return { ok: false, reason: `no workspace "${workspaceId}"` };
        const dest = typeof destination === 'string' ? destination.trim() : '';
        const absolute = isAbsolutePath(dest);
        const target = absolute ? moveTarget(ws.path, dest) : '';
        const [size, free, destinationExists, targetExists] = await Promise.all([
            p.disk.size(ws.path).catch(() => null),
            absolute ? p.disk.free(dest).catch(() => null) : Promise.resolve(null),
            absolute ? p.disk.exists(dest).catch(() => false) : Promise.resolve(false),
            absolute ? p.disk.exists(target).catch(() => false) : Promise.resolve(false),
        ]);
        const targetEmpty = targetExists ? await p.disk.isEmptyDir(target).catch(() => false) : true;
        const plan = planMove({
            workspaceId, source: ws.path, destination: dest, asleep: ws.asleep,
            otherWorkspaces: p.registry.list().filter((w) => w.id !== workspaceId),
            destinationExists, targetExists, targetEmpty,
            sizeBytes: size?.bytes ?? null, freeBytes: free, caseInsensitive: p.caseInsensitive === true,
        });
        const problem = plan.ok ? null : plan.reason;
        return { ok: true, source: ws.path, target: plan.target ?? target, sizeBytes: size?.bytes ?? null, files: size?.files ?? null, truncated: size?.truncated === true, freeBytes: free, problem };
    }

    /** Check the plan again and start the move; answers once it has started (its status says the rest). */
    async start(workspaceId: string, destination: string): Promise<{ ok: true } | { ok: false; reason: string }> {
        if (this.#busy.has(workspaceId)) return { ok: false, reason: ALREADY };
        this.#busy.add(workspaceId);
        let preview: MovePreview;
        try { preview = await this.#plan(workspaceId, destination); } catch (error) { this.#busy.delete(workspaceId); return { ok: false, reason: reasonOf(error) }; }
        if (!preview.ok || preview.problem !== null) {
            this.#busy.delete(workspaceId);
            return { ok: false, reason: preview.ok ? preview.problem! : preview.reason };
        }
        const run = this.#move(workspaceId, preview.source, preview.target, preview.sizeBytes, preview.files)
            .finally(() => { this.#busy.delete(workspaceId); this.#running.delete(workspaceId); });
        this.#running.set(workspaceId, run);
        return { ok: true };
    }

    /** The running move's end, or the last status. */
    async settled(workspaceId: string): Promise<MoveStatus | null> {
        return (await this.#running.get(workspaceId)) ?? this.status(workspaceId);
    }

    /** Start and wait for the end (tests; a refusal is a failed status that touched nothing). */
    async run(workspaceId: string, destination: string): Promise<MoveStatus> {
        const started = await this.start(workspaceId, destination);
        if (!started.ok) {
            const ws = this.#ports.registry.workspace(workspaceId);
            const now = (this.#ports.now ?? Date.now)();
            return { workspaceId, phase: 'failed', source: ws?.path ?? '', target: '', total: null, copied: { files: 0, bytes: 0 }, error: started.reason, trashedTo: null, notes: [], startedAt: now, endedAt: now };
        }
        return (await this.settled(workspaceId))!;
    }

    async #move(workspaceId: string, source: string, target: string, sizeBytes: number | null, files: number | null): Promise<MoveStatus> {
        const p = this.#ports;
        const now = p.now ?? Date.now;
        const log = (line: string) => { try { p.log?.(`workspace move ${workspaceId}: ${line}`); } catch { /* a log never stops a move */ } };
        const notes: string[] = [];
        let status: MoveStatus = { workspaceId, phase: 'draining', source, target, total: sizeBytes !== null && files !== null ? { files, bytes: sizeBytes } : null, copied: { files: 0, bytes: 0 }, error: null, trashedTo: null, notes, startedAt: now(), endedAt: null };
        const set = (patch: Partial<MoveStatus>) => {
            status = { ...status, ...patch, notes: [...notes] };
            this.#status.set(workspaceId, status);
            for (const l of this.#listeners) { try { l(status); } catch { /* an observer never owns the move */ } }
        };
        const fail = (error: string): MoveStatus => { log(`failed: ${error}`); set({ phase: 'failed', error, endedAt: now() }); return status; };
        set({ phase: 'draining' });
        log(`from ${source} to ${target}`);

        // 1. Drain: a safe point, then stop; an agent that will not stop refuses the move here.
        const running = p.agents.list(workspaceId).filter((a) => a.running);
        let interrupted: ReadonlySet<string> = new Set();
        if (running.length > 0) {
            try { interrupted = new Set((await p.agents.waitForSafe(running.map((a) => a.id))).interrupted); } catch { /* the stop still comes */ }
        }
        const stopped: MoveAgent[] = [];
        let refusal: string | null = null;
        for (const agent of running) {
            let step: Step;
            try { step = await p.agents.stop(agent.id); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
            if (!step.ok) { refusal = `${agent.name} did not stop (${step.reason})`; break; }
            stopped.push(agent);
        }
        const startAgents = async (): Promise<void> => {
            for (const agent of stopped) {
                let step: Step;
                try { step = await p.agents.start(agent.id, interrupted.has(agent.id)); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
                if (!step.ok) notes.push(`${agent.name} did not start again: ${step.reason}. Start it from its lane.`);
            }
        };
        if (refusal !== null) {
            await startAgents();
            return fail(`${refusal}, so the workspace was not moved. It stays at ${source}.`);
        }
        let held: RuntimeHeld = { processes: [] };
        const resume = async (): Promise<void> => {
            try { notes.push(...(await p.runtime.resume(workspaceId, held))); } catch (error) { notes.push(`The workspace could not be woken: ${reasonOf(error)}. Wake it from its Settings.`); }
        };
        try {
            held = await p.runtime.stop(workspaceId);
        } catch (error) {
            await resume();
            await startAgents();
            return fail(`Its terminals, processes, sites and services could not all be stopped (${reasonOf(error)}), so the workspace was not moved. It stays at ${source}.`);
        }

        const rollback = async (why: string, undo: readonly Undo[], removeCopy: boolean): Promise<MoveStatus> => {
            set({ phase: 'rolling-back' });
            for (const failed of await undoAll(undo)) notes.push(`Could not undo: ${failed}`);
            if (removeCopy) {
                try { await p.disk.remove(target); } catch (error) { notes.push(`The partial copy at ${target} could not be removed (${reasonOf(error)}); delete it yourself.`); }
            }
            await resume();
            await startAgents();
            return fail(`${why}. The workspace stays at ${source}.`);
        };

        // 2. Copy, then verify. A target that filled since the preview is never written into, nor removed.
        if ((await p.disk.exists(target).catch(() => false)) && !(await p.disk.isEmptyDir(target).catch(() => false))) {
            return rollback(`${target} has files in it now`, [], false);
        }
        set({ phase: 'copying' });
        let manifest: TreeManifest;
        try {
            manifest = await p.disk.copy(source, target, (progress) => { set({ copied: { files: progress.files, bytes: progress.bytes } }); });
        } catch (error) {
            return rollback(`The copy failed: ${reasonOf(error)}`, [], true);
        }
        log(`copied files=${manifest.files} bytes=${manifest.bytes} links=${manifest.links}`);
        set({ phase: 'verifying', total: { files: manifest.files, bytes: manifest.bytes }, copied: { files: manifest.files, bytes: manifest.bytes } });
        if (manifest.skipped.length > 0) notes.push(`Not copied (not a file, folder or link): ${manifest.skipped.slice(0, 5).join(', ')}${manifest.skipped.length > 5 ? ` and ${manifest.skipped.length - 5} more` : ''}.`);
        const verified = await p.disk.verify(manifest, target).catch((error: unknown) => ({ ok: false as const, reason: reasonOf(error) }));
        if (!verified.ok) return rollback(`The copy did not match the original: ${verified.reason}`, [], true);

        // 3. Fix what names the old folder.
        set({ phase: 'fixing' });
        let undo: readonly Undo[] = [];
        try {
            const fixed = await p.fixups.apply({ source, target, manifest });
            undo = fixed.undo;
            notes.push(...fixed.notes);
        } catch (error) {
            const partial = (error as { undo?: readonly Undo[] } | null)?.undo ?? [];
            return rollback(`Fixing paths failed: ${reasonOf(error)}`, partial, true);
        }

        // 4. Switch.
        set({ phase: 'switching' });
        let switched = false;
        try { switched = await p.registry.setWorkspacePath(workspaceId, target); } catch (error) { notes.push(reasonOf(error)); }
        if (!switched) return rollback('Genie could not switch to the new folder', undo, true);
        try {
            await p.runtime.rebase(workspaceId, source, target);
        } catch (error) {
            try { await p.registry.setWorkspacePath(workspaceId, source); } catch { /* said below */ }
            return rollback(`Genie could not carry its own records to the new folder (${reasonOf(error)})`, undo, true);
        }
        log('switched');
        set({ phase: 'restarting' });
        await resume();
        await startAgents();

        // 5. Only now, the original to the trash.
        set({ phase: 'trashing' });
        let trashedTo: string | null = null;
        try {
            trashedTo = await p.disk.trash(source, { workspaceId, to: target });
        } catch (error) {
            notes.push(`The old folder is still at ${source}: moving it to the trash failed (${reasonOf(error)}). Delete it yourself once you are happy with the move.`);
        }
        log(`done${trashedTo ? `; the original is in ${trashedTo}` : ''}`);
        set({ phase: 'done', trashedTo, endedAt: now() });
        return status;
    }
}

const code = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The original into a trash entry BESIDE it (`<parent>/.trash/genie-<ms>-<hex6>/item`, its origin in genie-trash.json):
 * a rename on its own disk. Not the OS's recycle bin, which on Windows refuses (or deletes outright) a folder too big for it,
 * and that is exactly what a moved workspace is. Windows refuses a rename while a file inside is open: it is tried again
 * for a few seconds, then refused in words, and the entry it made is taken back.
 */
export async function trashOriginal(original: string, record: { workspaceId: string; to: string }): Promise<string> {
    const folder = await trashFolder(dirname(original), true);
    if (!folder.ok) throw new Error(folder.reason);
    const entry = join(folder.dir!, `genie-${Date.now()}-${randomBytes(3).toString('hex')}`);
    await mkdir(entry);
    const payload = join(entry, TRASH_PAYLOAD);
    try {
        await writeFile(join(entry, TRASH_RECORD), JSON.stringify({ version: 1, movedAt: Date.now(), origin: { kind: 'moved-workspace', from: original, to: record.to, workspaceId: record.workspaceId } }), 'utf8');
        for (let attempt = 0; ; attempt += 1) {
            try { await rename(original, payload); break; } catch (error) {
                if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(code(error))) throw error;
                await sleep(500);
            }
        }
    } catch (error) {
        await removeTreeNoFollow(entry).catch(() => {});
        throw error;
    }
    return payload;
}

/** The real disk, for genie-host. */
export function nodeMoveDisk(options: Pick<CopyTreeOptions, 'beforeFile' | 'caseInsensitive'> = {}): WorkspaceMoveDisk {
    const ci = options.caseInsensitive ?? process.platform === 'win32';
    return {
        size: async (path) => { try { const s = await sizeOf(path); return { bytes: s.bytes, files: s.files, truncated: s.truncated }; } catch { return null; } },
        free: async (path) => { try { const s = await statfs(path); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
        exists: async (path) => { try { await lstat(path); return true; } catch { return false; } },
        isEmptyDir: async (path) => { try { const s = await lstat(path); return s.isDirectory() && !s.isSymbolicLink() && (await readdir(path)).length === 0; } catch { return false; } },
        copy: (source, target, progress) => copyTree(source, target, { caseInsensitive: ci, onProgress: progress, ...(options.beforeFile ? { beforeFile: options.beforeFile } : {}) }),
        verify: (manifest, target) => verifyTree(manifest, target, { caseInsensitive: ci }),
        remove: (path) => removeTreeNoFollow(path),
        trash: (original, record) => trashOriginal(original, record),
    };
}

/** A path is the workspace's or inside it (the host's own records' rule). */
export const insideWorkspace = (path: string, root: string, caseInsensitive = process.platform === 'win32'): boolean => isSameOrInside(path, root, caseInsensitive);
