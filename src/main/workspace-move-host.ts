import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rmdir, stat, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bytesWords, CANCELLABLE_PHASES, cancelledWords, cutOffLostWords, cutOffWords, isSameOrInside, moveNeedBytes, moveTarget, planMove, TAKEN_UP_NOTE, type CutMove, type CutMoveAnswer, type MoveMethod, type MovePreview, type MoveRecord, type MoveRecordStep, type MoveStatus, type RuntimeHeld } from '../core/workspace-move.js';
import { sizeOf } from './dir-size.js';
import { TRASH_PAYLOAD, TRASH_RECORD, trashFolder } from './trash-entry.js';
import { copyTree, removeTreeNoFollow, scanTree, verifyTree, type CopyTreeOptions, type TreeManifest } from './workspace-move-copy.js';
import { undoAll, type Undo } from './workspace-move-fixups.js';
import { originalHolds } from './workspace-move-original.js';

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
 *
 * THE FOLLOW-UPS (Tynn #1140, issue #827):
 *  - SAME DISK: when the destination is on the workspace's own volume (volumeCheck: the real paths' devices), step 2 is ONE
 *    RENAME after the drain — atomic, nothing copied, so nothing to verify and nothing to trash; the links a rename leaves
 *    wrong are fixed with the rest (workspace-move-fixups.ts relinkInside). Its way back RENAMES BACK, after the fixes are
 *    undone; it never removes the moved folder, which is the only copy. A rename back that fails leaves the workspace where
 *    its files are, and Genie runs it from there. A rename the disk refuses (EXDEV across a bind mount, a held file) falls
 *    back to the copy. Another disk copies, as before.
 *  - TERMINALS: what the hibernation closes is held (RuntimeHeld.terminals), and `resume` reopens it, told both paths.
 *  - CANCEL: while it drains, copies or checks (core CANCELLABLE_PHASES). A cancel stops the copy (its AbortSignal) and rolls
 *    back exactly as a failure does, ending `cancelled`. A rename, once begun, and anything from fixing paths on, refuses it.
 *
 * THE SAFETY GAPS (Tynn #1143, issue #830):
 *  - LINKS: the plan compares the REAL paths too (disk.real: the destination's deepest existing folder and the source, links
 *    followed), so a destination that is, or passes through, a link into the workspace is refused before anything stops.
 *  - SPACE: a same-disk move skips the plan's free-space check (a rename needs none). Whenever such a move copies after all (the
 *    disk refused the rename, or has no rename), the space is checked again first, and a copy that would not fit fails in words
 *    with nothing written.
 *  - CANCEL DURING THE DRAIN ends the wait for safe points at once (its AbortSignal), not after the drain's 120 s bound.
 *
 * CUT OFF (Tynn #1778). Each step is written down before it is taken (core MoveRecord, `records`), and dropped when the move
 * ends. A host that finds one at its start (`takeUp`) looks where the files are. All of them in the new folder: the move goes
 * on from there (every fix can be made twice). Not all: the workspace wakes where it was, and an unfinished copy is told, with
 * its size, and never removed without the person's word (`cut`, `answerCut`).
 */

export interface MoveAgent { readonly id: string; readonly name: string; readonly running: boolean; readonly inTurn: boolean }
type Step = { readonly ok: true } | { readonly ok: false; readonly reason: string };
export type { RuntimeHeld };

export interface WorkspaceMoveDisk {
    size(path: string): Promise<{ bytes: number; files: number; truncated: boolean } | null>;
    free(path: string): Promise<number | null>;
    exists(path: string): Promise<boolean>;
    isEmptyDir(path: string): Promise<boolean>;
    /** The path with every link followed (realThroughLinks); `null` when it cannot be read. Absent: only the text is compared (Tynn #1143). */
    real?(path: string): Promise<string | null>;
    /** The destination is on the source's own disk, so the move may be a rename (Tynn #1140). Absent: always a copy. */
    sameVolume?(source: string, destination: string): Promise<boolean>;
    /** Rename the workspace's folder to the target on the same disk; rejects (with its `code`) when the disk refuses. */
    rename?(source: string, target: string): Promise<void>;
    /** What a renamed tree holds, read in place (workspace-move-copy.ts scanTree). */
    scan?(target: string): Promise<TreeManifest>;
    copy(source: string, target: string, progress: (p: { files: number; bytes: number }) => void, signal?: AbortSignal): Promise<TreeManifest>;
    verify(manifest: TreeManifest, target: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    remove(path: string): Promise<void>;
    /** Whether the original has everything that is in an unfinished copy of it (workspace-move-original.ts). Absent: not known, so nothing is removed. */
    holds?(original: string, copy: string, since: number): Promise<{ ok: true } | { ok: false; reason: string }>;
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
        /**
         * The host update's drain, for these agents: resolves at their safe points (or the bound), with who was still mid-turn.
         * `signal` aborts on a Cancel (Tynn #1143): the drain ends at once, still naming who was mid-turn.
         */
        waitForSafe(ids: readonly string[], signal?: AbortSignal): Promise<{ readonly interrupted: readonly string[] }>;
        stop(id: string): Promise<Step>;
        /** Of each agent `stop` was asked for, once, when the move has ended: it was started again, or is not going to be (Tynn #1542). */
        over?(id: string): void;
        /** Start on its own conversation, in the folder the registry names now; `resume`: it was cut mid-turn and is told to carry on. */
        start(id: string, resume: boolean): Promise<Step>;
    };
    readonly runtime: {
        /** Hibernate: terminals, processes, sites, services stop, nothing may start; what ran. */
        stop(workspaceId: string): Promise<RuntimeHeld>;
        /**
         * Wake, and start again what ran — its terminals reopened in the folder carried from `where.from` to `where.to` (equal
         * after a rollback); anything that did not start, in words.
         */
        resume(workspaceId: string, held: RuntimeHeld, where: { readonly from: string; readonly to: string }): Promise<readonly string[]>;
        /** The host's own records that name the folder (a kept process's), carried. */
        rebase(workspaceId: string, from: string, to: string): Promise<void>;
    };
    readonly disk: WorkspaceMoveDisk;
    readonly fixups: { apply(input: { workspaceId: string; source: string; target: string; manifest: TreeManifest; method: MoveMethod }): Promise<{ notes: readonly string[]; undo: readonly Undo[] }> };
    /** The moves that have not ended, kept on disk; written before this returns. Absent: a move cut off is not known afterwards. */
    readonly records?: { list(): readonly MoveRecord[]; put(record: MoveRecord): void; drop(workspaceId: string): void };
    /** Why no move may begin now (an update is about to stop this host), or `null`. */
    readonly refusal?: () => string | null;
    readonly caseInsensitive?: boolean;
    readonly log?: (line: string) => void;
    readonly now?: () => number;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isAbsolutePath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
const ALREADY = 'A move of this workspace is already running.';
const NOT_RUNNING = 'No move of this workspace is running.';
const TOO_LATE = 'This move can no longer be cancelled: it is fixing paths or switching folders, or renaming the folder. Let it finish.';
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';

/** A running move's Cancel (Tynn #1140). */
/** `asked`: the agents it wanted to stop. */
interface MoveControl { readonly asked: string[]; readonly abort: AbortController; cancellable: boolean; cancelled: boolean; refresh: () => void }

export class WorkspaceMoves {
    readonly #ports: WorkspaceMovePorts;
    readonly #status = new Map<string, MoveStatus>();
    readonly #running = new Map<string, Promise<MoveStatus>>();
    readonly #busy = new Set<string>();
    readonly #control = new Map<string, MoveControl>();
    readonly #listeners = new Set<(status: MoveStatus) => void>();
    readonly #cut = new Map<string, CutMove>();
    readonly #cutListeners = new Set<() => void>();
    readonly #runningListeners = new Set<() => void>();
    /** An unfinished copy being removed: nothing else may begin there, but it is no move. */
    readonly #removing = new Set<string>();

    constructor(ports: WorkspaceMovePorts) { this.#ports = ports; }

    onChange(listener: (status: MoveStatus) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** Whether a move runs now, and of which workspaces: what a Quit or an update says and waits for. */
    running(): readonly string[] { return [...this.#busy].filter((id) => !this.#removing.has(id)); }
    onRunning(listener: () => void): () => void { this.#runningListeners.add(listener); return () => { this.#runningListeners.delete(listener); }; }
    #take(workspaceId: string): void { this.#busy.add(workspaceId); this.#runningChanged(); }
    #free(workspaceId: string): void { this.#busy.delete(workspaceId); this.#runningChanged(); }
    #runningChanged(): void { for (const l of this.#runningListeners) { try { l(); } catch { /* an observer never owns the move */ } } }

    /** The moves that were cut off and left an unfinished copy, which wait for the person's word. */
    cut(): readonly CutMove[] { return [...this.#cut.values()]; }
    onCut(listener: () => void): () => void { this.#cutListeners.add(listener); return () => { this.#cutListeners.delete(listener); }; }
    #cutIs(workspaceId: string, cut: CutMove | null): void {
        if (cut) this.#cut.set(workspaceId, cut); else if (!this.#cut.delete(workspaceId)) return;
        for (const l of this.#cutListeners) { try { l(); } catch { /* an observer never owns the move */ } }
    }

    /**
     * WHAT A HOST BEFORE THIS ONE WAS MOVING WHEN IT ENDED (Tynn #1778), once, when this host has started: each is taken up
     * where it stood, or told. Resolves when all of them have ended.
     */
    async takeUp(): Promise<void> {
        await Promise.all((this.#ports.records?.list() ?? []).map(async (record) => {
            const { workspaceId } = record;
            if (this.#busy.has(workspaceId)) return;
            // Taken out of Genie, or pointed at some other folder by hand since: that is the person's word on it.
            const ws = this.#ports.registry.workspace(workspaceId);
            if (!ws || (ws.path !== record.source && ws.path !== record.target)) { this.#ports.records?.drop(workspaceId); return; }
            this.#take(workspaceId);
            const control: MoveControl = { asked: [], abort: new AbortController(), cancellable: false, cancelled: false, refresh: () => {} };
            const run = this.#takeUpOne(record, control).finally(() => { this.#free(workspaceId); this.#running.delete(workspaceId); });
            this.#running.set(workspaceId, run.then(() => this.#status.get(workspaceId)!));
            await run.catch((error: unknown) => { this.#ports.log?.(`workspace move ${workspaceId}: could not be taken up: ${reasonOf(error)}`); });
        }));
    }

    async #takeUpOne(record: MoveRecord, control: MoveControl): Promise<void> {
        const p = this.#ports;
        const { workspaceId, source, target, method, step } = record;
        const there = (path: string) => p.disk.exists(path).catch(() => false);
        const [old, fresh] = [await there(source), (await there(target)) && !(await p.disk.isEmptyDir(target).catch(() => false))];
        const left = async (): Promise<CutMove> => {
            const size = await p.disk.size(target).catch(() => null);
            return { workspaceId, source, target, left: size && { files: size.files, bytes: size.bytes, ...(size.truncated ? { atLeast: true as const } : {}) }, at: record.startedAt };
        };
        if (step === 'cut') {
            if (fresh && old) this.#cutIs(workspaceId, await left()); else p.records?.drop(workspaceId);
            return;
        }
        const whole = step === 'fixing' || step === 'switched' || (method === 'rename' && !old);
        if (fresh && whole) { await this.#move(workspaceId, source, target, null, null, false, record.destination, control, record); return; }
        const now = p.now ?? Date.now;
        const ended = (error: string, notes: readonly string[] = []): void => {
            p.log?.(`workspace move ${workspaceId}: ${error}`);
            const status: MoveStatus = { workspaceId, phase: 'failed', source, target, total: record.total, copied: { files: 0, bytes: 0 }, error, trashedTo: null, notes, startedAt: record.startedAt, endedAt: now(), method, cancellable: false };
            this.#status.set(workspaceId, status);
            for (const l of this.#listeners) { try { l(status); } catch { /* an observer never owns the move */ } }
        };
        if (!old) { ended(cutOffLostWords(source, target)); return; }
        // It runs where it was. What was already made to name the new folder names the old one again.
        const notes: string[] = [];
        if (step === 'back' && p.disk.scan) {
            try { notes.push(...(await p.fixups.apply({ workspaceId, source: target, target: source, manifest: await p.disk.scan(source), method })).notes); } catch (error) { notes.push(`Some paths may still name ${target}: ${reasonOf(error)}.`); }
        }
        const cut = method === 'copy' && fresh ? await left() : null;
        if (cut) p.records?.put({ ...record, step: 'cut' });
        // Cut before the hibernation: it is awake, and this host has started what is in it.
        if (p.registry.workspace(workspaceId)?.asleep) try { notes.push(...(await p.runtime.resume(workspaceId, record.held, { from: source, to: source }))); } catch (error) { notes.push(`The workspace could not be woken: ${reasonOf(error)}. Wake it from its Settings.`); }
        await this.#startAgain(workspaceId, record.agents, notes, true);
        if (!cut) p.records?.drop(workspaceId);
        ended(cutOffWords(source), notes);
        if (cut) this.#cutIs(workspaceId, cut);
    }

    /** The agents a move stopped, started again; what did not start, in words. `cutOff`: one that runs already was brought back by this host. */
    async #startAgain(workspaceId: string, agents: MoveRecord['agents'], notes: string[], cutOff: boolean): Promise<void> {
        for (const agent of agents) {
            if (cutOff && this.#ports.agents.list(workspaceId).some((a) => a.id === agent.id && a.running)) continue;
            let step: Step;
            try { step = await this.#ports.agents.start(agent.id, agent.resume); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
            if (!step.ok) notes.push(`${agent.name} did not start again: ${step.reason}. Start it from its lane.`);
        }
    }

    /** The person's word about an unfinished copy. It is removed only when the original has everything that is in it. */
    async answerCut(workspaceId: string, answer: CutMoveAnswer): Promise<{ ok: true } | { ok: false; reason: string }> {
        const p = this.#ports;
        const cut = this.#cut.get(workspaceId);
        if (!cut) return { ok: false, reason: 'There is no unfinished copy of this workspace any more.' };
        if (this.#busy.has(workspaceId)) return { ok: false, reason: this.#removing.has(workspaceId) ? 'Genie is already at work on this copy.' : ALREADY };
        const destination = p.records?.list().find((r) => r.workspaceId === workspaceId)?.destination;
        if (answer !== 'leave') {
            // Never a folder a workspace runs from, in it or around it.
            const ci = p.caseInsensitive === true;
            const inUse = (): string | null => {
                const user = p.registry.list().find((w) => isSameOrInside(w.path, cut.target, ci) || isSameOrInside(cut.target, w.path, ci));
                return user ? `A workspace runs from ${user.path} now, so it was not removed.` : null;
            };
            const used = inUse();
            if (used !== null) return { ok: false, reason: used };
            const { refused: _before, ...rest } = cut;
            // The notice says what is being done, and afterwards why it was not: both can take minutes for a large copy.
            const not = (reason: string): { ok: false; reason: string } => { this.#cutIs(workspaceId, { ...rest, refused: reason }); return { ok: false, reason }; };
            this.#removing.add(workspaceId);
            this.#take(workspaceId);
            try {
                this.#cutIs(workspaceId, { ...rest, doing: 'comparing', pressed: answer });
                const whole = await p.disk.holds?.(cut.source, cut.target, cut.at) ?? { ok: false as const, reason: 'Nothing was removed: Genie could not compare it with the original.' };
                if (!whole.ok) return not(whole.reason);
                const since = inUse();
                if (since !== null) return not(since);
                this.#cutIs(workspaceId, { ...rest, doing: 'removing', pressed: answer });
                await p.disk.remove(cut.target);
            } catch (error) { return not(`The unfinished copy at ${cut.target} could not be removed: ${reasonOf(error)}`); } finally { this.#free(workspaceId); this.#removing.delete(workspaceId); }
        }
        p.records?.drop(workspaceId);
        this.#cutIs(workspaceId, null);
        return answer === 'again' && destination !== undefined ? this.start(workspaceId, destination) : { ok: true };
    }

    /** The last move's status for this workspace (running, done or failed); `null` when none since the host started. */
    status(workspaceId: string): MoveStatus | null { return this.#status.get(workspaceId) ?? null; }

    /** What the dialog shows before Move: size, free space, where it lands, and the problem in words (`null` = it may go). */
    async preview(workspaceId: string, destination: string): Promise<MovePreview> {
        const plan = await this.#plan(workspaceId, destination);
        const waits = this.#notNow(workspaceId);
        return plan.ok && plan.problem === null && waits !== null ? { ...plan, problem: waits } : plan;
    }

    #notNow(workspaceId: string): string | null { return this.#busy.has(workspaceId) ? ALREADY : this.#cutFirst(workspaceId) ?? this.#ports.refusal?.() ?? null; }

    /** One record per workspace: a copy an earlier move left is decided on before the next move begins. */
    #cutFirst(workspaceId: string): string | null {
        const cut = this.#cut.get(workspaceId);
        return cut ? `An earlier move of this workspace was cut off and left an unfinished copy at ${cut.target}. Its notice asks what to do with it; answer that first.` : null;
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
        const sameDisk = absolute && destinationExists && p.disk.sameVolume ? await p.disk.sameVolume(ws.path, dest).catch(() => false) : null;
        const real = p.disk.real;
        const [realSource, realDestination] = absolute && real
            ? await Promise.all([real(ws.path).catch(() => null), real(dest).catch(() => null)])
            : [null, null];
        const plan = planMove({
            workspaceId, source: ws.path, destination: dest, asleep: ws.asleep,
            otherWorkspaces: p.registry.list().filter((w) => w.id !== workspaceId),
            destinationExists, targetExists, targetEmpty,
            sizeBytes: size?.bytes ?? null, freeBytes: free, caseInsensitive: p.caseInsensitive === true, sameVolume: sameDisk === true,
            realSource, realDestination,
        });
        const problem = plan.ok ? null : plan.reason;
        return { ok: true, source: ws.path, target: plan.target ?? target, sizeBytes: size?.bytes ?? null, files: size?.files ?? null, truncated: size?.truncated === true, freeBytes: free, problem, sameDisk };
    }

    /** Check the plan again and start the move; answers once it has started (its status says the rest). */
    async start(workspaceId: string, destination: string): Promise<{ ok: true } | { ok: false; reason: string }> {
        const waits = this.#notNow(workspaceId);
        if (waits !== null) return { ok: false, reason: waits };
        this.#take(workspaceId);
        let preview: MovePreview;
        try { preview = await this.#plan(workspaceId, destination); } catch (error) { this.#free(workspaceId); return { ok: false, reason: reasonOf(error) }; }
        if (!preview.ok || preview.problem !== null) {
            this.#free(workspaceId);
            return { ok: false, reason: preview.ok ? preview.problem! : preview.reason };
        }
        const control: MoveControl = { asked: [], abort: new AbortController(), cancellable: true, cancelled: false, refresh: () => {} };
        this.#control.set(workspaceId, control);
        const run = this.#move(workspaceId, preview.source, preview.target, preview.sizeBytes, preview.files, preview.sameDisk === true, destination.trim(), control)
            .finally(() => { for (const id of control.asked) this.#ports.agents.over?.(id); this.#free(workspaceId); this.#running.delete(workspaceId); this.#control.delete(workspaceId); });
        this.#running.set(workspaceId, run);
        return { ok: true };
    }

    /**
     * CANCEL (Tynn #1140): while the move drains, copies or checks, it stops and rolls back exactly as a failure does (the
     * partial copy removed without following a link, the workspace woken where it was, its agents and terminals back) and
     * ends `cancelled`. Answers at once; the status says the rest. Refused in words once it is past that point.
     */
    async cancel(workspaceId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
        const control = this.#control.get(workspaceId);
        if (!control) return { ok: false, reason: NOT_RUNNING };
        if (control.cancelled) return { ok: true };
        const phase = this.#status.get(workspaceId)?.phase ?? 'draining';
        if (!control.cancellable || !CANCELLABLE_PHASES.includes(phase)) return { ok: false, reason: TOO_LATE };
        control.cancelled = true;
        control.abort.abort();
        control.refresh();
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
            return { workspaceId, phase: 'failed', source: ws?.path ?? '', target: '', total: null, copied: { files: 0, bytes: 0 }, error: started.reason, trashedTo: null, notes: [], startedAt: now, endedAt: now, method: null, cancellable: false };
        }
        return (await this.settled(workspaceId))!;
    }

    async #move(workspaceId: string, source: string, target: string, sizeBytes: number | null, files: number | null, sameDisk: boolean, destination: string, control: MoveControl, cutOff: MoveRecord | null = null): Promise<MoveStatus> {
        const p = this.#ports;
        const now = p.now ?? Date.now;
        const log = (line: string) => { try { p.log?.(`workspace move ${workspaceId}: ${line}`); } catch { /* a log never stops a move */ } };
        const notes: string[] = cutOff ? [TAKEN_UP_NOTE] : [];
        let method: MoveMethod = cutOff?.method ?? (sameDisk && p.disk.rename && p.disk.scan ? 'rename' : 'copy');
        let status: MoveStatus = { workspaceId, phase: 'draining', source, target, total: sizeBytes !== null && files !== null ? { files, bytes: sizeBytes } : null, copied: { files: 0, bytes: 0 }, error: null, trashedTo: null, notes, startedAt: now(), endedAt: null, method, cancellable: true };
        const set = (patch: Partial<MoveStatus>) => {
            status = { ...status, ...patch, notes: [...notes] };
            status = { ...status, cancellable: control.cancellable && !control.cancelled && CANCELLABLE_PHASES.includes(status.phase) };
            this.#status.set(workspaceId, status);
            for (const l of this.#listeners) { try { l(status); } catch { /* an observer never owns the move */ } }
        };
        control.refresh = () => set({});
        const over = (): void => { try { p.records?.drop(workspaceId); } catch (error) { log(`its record could not be taken away: ${reasonOf(error)}`); } };
        const fail = (error: string): MoveStatus => { log(`failed: ${error}`); over(); set({ phase: 'failed', error, endedAt: now() }); return status; };
        const cancelled = (): MoveStatus => { log('cancelled'); over(); set({ phase: 'cancelled', error: cancelledWords(source), endedAt: now() }); return status; };
        if (!cutOff) set({ phase: 'draining' });
        log(`${cutOff ? `cut off at "${cutOff.step}", taken up again: ` : ''}from ${source} to ${target}${method === 'rename' ? ' (the same disk: a rename)' : ''}`);

        // 1. Drain: a safe point, then stop; an agent that will not stop refuses the move here.
        const running = cutOff ? [] : p.agents.list(workspaceId).filter((a) => a.running);
        let interrupted: ReadonlySet<string> = new Set();
        const stopped: { readonly id: string; readonly name: string }[] = cutOff ? [...cutOff.agents] : [];
        let drained = cutOff !== null;
        if (cutOff) interrupted = new Set(cutOff.agents.filter((a) => a.resume).map((a) => a.id));
        let held: RuntimeHeld = cutOff?.held ?? { processes: [] };
        /** The step about to be taken, on disk before it is. One that cannot be written stops the move, never its way back. */
        const next = (step: MoveRecordStep): void => p.records?.put({
            workspaceId, source, target, destination, method, step, held, startedAt: status.startedAt, total: status.total,
            agents: (stopped.length > 0 ? stopped : running).map((a) => ({ id: a.id, name: a.name, resume: drained ? interrupted.has(a.id) : running.find((r) => r.id === a.id)?.inTurn === true })),
        });
        if (!cutOff) try { next('stopping'); } catch (error) { return fail(`Genie could not write down that it moves this workspace (${reasonOf(error)}), so it was not moved. It stays at ${source}.`); }
        if (running.length > 0) {
            try { interrupted = new Set((await p.agents.waitForSafe(running.map((a) => a.id), control.abort.signal)).interrupted); } catch { /* the stop still comes */ }
        }
        drained = true;
        let refusal: string | null = null;
        for (const agent of running) {
            let step: Step;
            control.asked.push(agent.id);
            try { step = await p.agents.stop(agent.id); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
            if (!step.ok) { refusal = `${agent.name} did not stop (${step.reason})`; break; }
            stopped.push(agent);
        }
        const startAgents = async (): Promise<void> => {
            await this.#startAgain(workspaceId, stopped.map((a) => ({ id: a.id, name: a.name, resume: interrupted.has(a.id) })), notes, cutOff !== null);
        };
        if (refusal !== null) {
            await startAgents();
            return fail(`${refusal}, so the workspace was not moved. It stays at ${source}.`);
        }
        if (control.cancelled) {
            await startAgents();
            return cancelled();
        }
        const resume = async (at: string): Promise<void> => {
            // Cut after it was woken: this host has started what is in it.
            if (cutOff && p.registry.workspace(workspaceId)?.asleep !== true) return;
            try { notes.push(...(await p.runtime.resume(workspaceId, held, { from: source, to: at }))); } catch (error) { notes.push(`The workspace could not be woken: ${reasonOf(error)}. Wake it from its Settings.`); }
        };
        if (!cutOff) try {
            held = await p.runtime.stop(workspaceId);
        } catch (error) {
            await resume(source);
            await startAgents();
            return fail(`Its terminals, processes, sites and services could not all be stopped (${reasonOf(error)}), so the workspace was not moved. It stays at ${source}.`);
        }

        let manifest: TreeManifest | null = null;
        /**
         * The way back. `remove`: the partial copy goes (never following a link). `rename-back`: the moved folder is the only
         * copy, so it is renamed back after the fixes are undone, never removed; if that fails, the workspace stays where its
         * files are and Genie runs it from there. `none`: nothing of the move is on disk.
         */
        const rollback = async (why: string, undo: readonly Undo[], cleanup: 'remove' | 'rename-back' | 'none', asCancel = false): Promise<MoveStatus> => {
            set({ phase: 'rolling-back' });
            // Before the first file, nothing of the move is there to put back.
            if (cleanup !== 'none') try { next('back'); } catch (error) { log(`its way back could not be written down: ${reasonOf(error)}`); }
            for (const failed of await undoAll(undo)) notes.push(`Could not undo: ${failed}`);
            let at = source;
            let backFailed: string | null = null;
            if (cleanup === 'remove') {
                try { await p.disk.remove(target); } catch (error) { notes.push(`The partial copy at ${target} could not be removed (${reasonOf(error)}); delete it yourself.`); }
            } else if (cleanup === 'rename-back') {
                try {
                    await p.disk.rename!(target, source);
                    log(`renamed back to ${source}`);
                } catch (error) {
                    backFailed = reasonOf(error);
                    at = target;
                    // Its files are at the target: point what names the old folder at the new one again, and run it from there.
                    if (manifest) {
                        try { notes.push(...(await p.fixups.apply({ workspaceId, source, target, manifest, method })).notes); } catch (again) { notes.push(`Some paths still name ${source}: ${reasonOf(again)}.`); }
                    }
                    try {
                        if (!(await p.registry.setWorkspacePath(workspaceId, target))) throw new Error('the registry refused');
                        await p.runtime.rebase(workspaceId, source, target);
                    } catch (again) {
                        notes.push(`Genie could not point the workspace at ${target} (${reasonOf(again)}); use Locate folder in its Settings.`);
                    }
                }
            }
            await resume(at);
            await startAgents();
            if (backFailed !== null) return fail(`${why}. The folder could not be renamed back (${backFailed}), so the workspace is at ${target} now, and Genie runs it from there.`);
            return asCancel ? cancelled() : fail(`${why}. The workspace stays at ${source}.`);
        };

        // 2. The files: a rename on the same disk, else a copy and its verify. A target that filled since the preview is never written into, nor removed.
        const targetHasFiles = async () => (await p.disk.exists(target).catch(() => false)) && !(await p.disk.isEmptyDir(target).catch(() => false));
        /**
         * A same-disk move that copies after all (Tynn #1143): the plan did not check the space (a rename needs none), so it is
         * checked here, before anything is written. `null`: there is room, or the disk would not say (as the plan reads it).
         */
        const noRoomForCopy = async (why: string): Promise<string | null> => {
            if (!sameDisk) return null;
            const free = await p.disk.free(destination).catch(() => null);
            const need = moveNeedBytes(sizeBytes ?? 0);
            if (sizeBytes === null || free === null || free >= need) return null;
            return `${why}, and a copy needs ${bytesWords(need)} where ${destination} has ${bytesWords(free)} free, so nothing was copied`;
        };
        /** Its `next`, where a refusal puts back what there is. */
        const wrote = (step: MoveRecordStep): string | null => { try { next(step); return null; } catch (error) { return `Genie could not write down its next step (${reasonOf(error)})`; } };
        let unwritten: string | null = null;
        if (!cutOff && await targetHasFiles()) return rollback(`${target} has files in it now`, [], 'none');
        if (control.cancelled) return rollback('Cancelled', [], 'none', true);
        if (!cutOff && (unwritten = wrote(method === 'rename' ? 'renaming' : 'copying')) !== null) return rollback(unwritten, [], 'none');
        let spaceChecked = false;
        if (!cutOff) set({ phase: 'copying' });
        if (!cutOff && method === 'rename') {
            // Atomic: once it begins there is nothing to cancel.
            control.cancellable = false;
            set({});
            try {
                await p.disk.rename!(source, target);
                log(`renamed ${source} to ${target}`);
            } catch (error) {
                log(`the rename was refused (${codeOf(error) || reasonOf(error)}); copying instead`);
                const noRoom = await noRoomForCopy(`The same-disk rename was refused (${reasonOf(error)})`);
                if (noRoom !== null) return rollback(noRoom, [], 'none');
                spaceChecked = true;
                notes.push(`The same-disk rename was refused (${reasonOf(error)}), so the workspace was copied instead.`);
                method = 'copy';
                control.cancellable = true;
                set({ method });
                if (await targetHasFiles()) return rollback(`${target} has files in it now`, [], 'none');
                if ((unwritten = wrote('copying')) !== null) return rollback(unwritten, [], 'none');
            }
        }
        if (cutOff) {
            try {
                manifest = await p.disk.scan!(target);
            } catch (error) {
                return rollback(`The new folder could not be read (${reasonOf(error)})`, [], method === 'rename' ? 'rename-back' : 'none');
            }
            set({ total: { files: manifest.files, bytes: manifest.bytes }, copied: { files: manifest.files, bytes: manifest.bytes } });
        } else if (method === 'rename') {
            if ((unwritten = wrote('fixing')) !== null) return rollback(unwritten, [], 'rename-back');
            try {
                manifest = await p.disk.scan!(target);
            } catch (error) {
                return rollback(`The moved folder could not be read (${reasonOf(error)})`, [], 'rename-back');
            }
            set({ total: { files: manifest.files, bytes: manifest.bytes }, copied: { files: manifest.files, bytes: manifest.bytes } });
        } else {
            if (!spaceChecked) {
                const noRoom = await noRoomForCopy('This disk cannot rename the folder');
                if (noRoom !== null) return rollback(noRoom, [], 'none');
            }
            try {
                manifest = await p.disk.copy(source, target, (progress) => { set({ copied: { files: progress.files, bytes: progress.bytes } }); }, control.abort.signal);
            } catch (error) {
                if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
                return rollback(`The copy failed: ${reasonOf(error)}`, [], 'remove');
            }
            if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
            log(`copied files=${manifest.files} bytes=${manifest.bytes} links=${manifest.links}`);
            set({ phase: 'verifying', total: { files: manifest.files, bytes: manifest.bytes }, copied: { files: manifest.files, bytes: manifest.bytes } });
            if (manifest.skipped.length > 0) notes.push(`Not copied (not a file, folder or link): ${manifest.skipped.slice(0, 5).join(', ')}${manifest.skipped.length > 5 ? ` and ${manifest.skipped.length - 5} more` : ''}.`);
            const verified = await p.disk.verify(manifest, target).catch((error: unknown) => ({ ok: false as const, reason: reasonOf(error) }));
            if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
            if (!verified.ok) return rollback(`The copy did not match the original: ${verified.reason}`, [], 'remove');
            if ((unwritten = wrote('fixing')) !== null) return rollback(unwritten, [], 'remove');
        }
        const cleanup = method === 'rename' ? 'rename-back' as const : 'remove' as const;

        // 3. Fix what names the old folder. From here on the move is not cancelled.
        control.cancellable = false;
        set({ phase: 'fixing' });
        let undo: readonly Undo[] = [];
        try {
            const fixed = await p.fixups.apply({ workspaceId, source, target, manifest, method });
            undo = fixed.undo;
            notes.push(...fixed.notes);
        } catch (error) {
            const partial = (error as { undo?: readonly Undo[] } | null)?.undo ?? [];
            return rollback(`Fixing paths failed: ${reasonOf(error)}`, partial, cleanup);
        }

        // 4. Switch.
        set({ phase: 'switching' });
        let switched = false;
        try { switched = await p.registry.setWorkspacePath(workspaceId, target); } catch (error) { notes.push(reasonOf(error)); }
        if (!switched) return rollback('Genie could not switch to the new folder', undo, cleanup);
        try {
            await p.runtime.rebase(workspaceId, source, target);
        } catch (error) {
            try { await p.registry.setWorkspacePath(workspaceId, source); } catch { /* said below */ }
            return rollback(`Genie could not carry its own records to the new folder (${reasonOf(error)})`, undo, cleanup);
        }
        log('switched');
        // Not written: the next host makes the same fixes and the same switch again, which changes nothing.
        try { next('switched'); } catch (error) { log(`the switch could not be written down: ${reasonOf(error)}`); }
        set({ phase: 'restarting' });
        await resume(target);
        await startAgents();

        // 5. Only now, the original to the trash (a rename left nothing behind).
        let trashedTo: string | null = null;
        if (method === 'copy' && (!cutOff || await p.disk.exists(source).catch(() => false))) {
            set({ phase: 'trashing' });
            try {
                trashedTo = await p.disk.trash(source, { workspaceId, to: target });
            } catch (error) {
                notes.push(`The old folder is still at ${source}: moving it to the trash failed (${reasonOf(error)}). Delete it yourself once you are happy with the move.`);
            }
        }
        log(`done${method === 'rename' ? ' (renamed)' : ''}${trashedTo ? `; the original is in ${trashedTo}` : ''}`);
        over();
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

const withoutPrefix = (p: string): string => p.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
const samePath = (a: string, b: string, ci: boolean): boolean => {
    const n = (p: string) => { const s = withoutPrefix(p).replace(/\\/g, '/'); return ci ? s.toLowerCase() : s; };
    return n(a) === n(b);
};
/** A path's folder and its last name, read with either separator (whatever OS reads it). */
const splitLast = (p: string): { parent: string; name: string } => {
    const t = p.replace(/[\\/]+$/, '');
    const at = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
    if (at < 0) return { parent: '.', name: t };
    let parent = t.slice(0, at);
    if (parent === '') parent = t[0] ?? '/';
    else if (/^[A-Za-z]:$/.test(parent)) parent = `${parent}${t[at]}`;
    return { parent, name: t.slice(at + 1) };
};
const driveOf = (p: string): string | null => /^([A-Za-z]):/.exec(withoutPrefix(p))?.[1]?.toLowerCase() ?? null;

/**
 * WHICH DISK (Tynn #1140): the destination is on the source's volume when their REAL paths (a junction, a symlink or a
 * substed drive followed to what it names) have the same device — st_dev on Linux, the volume serial number Windows reports
 * as `dev` — and, on Windows, the same drive letter once real. The workspace's own folder must not be a link: renaming the
 * folder a link names would strand the link, and renaming the link would move only the link, so such a workspace is copied.
 * Anything that cannot be read is not the same disk (a copy is always safe). Answers the real paths, which a rename uses.
 */
export async function volumeCheck(source: string, destination: string, ports: { caseInsensitive: boolean; realpath: (p: string) => Promise<string>; dev: (p: string) => Promise<number | bigint> }): Promise<{ same: boolean; source?: string; destination?: string }> {
    const ci = ports.caseInsensitive;
    try {
        const { parent, name } = splitLast(source);
        const [rs, rParent, rd] = await Promise.all([ports.realpath(source), ports.realpath(parent), ports.realpath(destination)]);
        if (!samePath(rs, `${rParent.replace(/[\\/]+$/, '')}/${name}`, ci)) return { same: false };
        const [a, b] = await Promise.all([ports.dev(rs), ports.dev(rd)]);
        if (a !== b) return { same: false };
        if (ci) {
            const da = driveOf(rs);
            const db = driveOf(rd);
            if (da !== null && db !== null && da !== db) return { same: false };
        }
        return { same: true, source: rs, destination: rd };
    } catch {
        return { same: false };
    }
}

/**
 * A PATH WITH EVERY LINK FOLLOWED (Tynn #1143), for the plan's inside-the-workspace check: the deepest folder of it that
 * exists, real (a symlink, a junction or a substed drive followed to what it names), with the part that does not exist yet
 * appended. `null` when no folder of it can be read (the plan then compares only the text).
 */
export async function realThroughLinks(path: string, realpathOf: (p: string) => Promise<string> = (p) => realpath(p)): Promise<string | null> {
    let at = path;
    const rest: string[] = [];
    for (let depth = 0; depth < 256; depth += 1) {
        try {
            const real = (await realpathOf(at)).replace(/^\\\\\?\\/, '');
            return rest.length === 0 ? real : join(real, ...rest.reverse());
        } catch (error) {
            if (code(error) !== 'ENOENT' && code(error) !== 'ENOTDIR') return null;
            const { parent, name } = splitLast(at);
            if (name === '' || parent === '.' || parent === at) return null;
            rest.push(name);
            at = parent;
        }
    }
    return null;
}

const realVolumePorts = (ci: boolean) => ({ caseInsensitive: ci, realpath: (p: string) => realpath(p), dev: async (p: string) => (await stat(p)).dev });

/**
 * The same-disk rename, on the real paths (so a substed drive or a junction in the destination is never asked to rename across
 * what only looks like two drives). An empty target folder is removed first (a rename onto it fails on Windows). Windows
 * refuses a rename while a file inside is open: tried again for a few seconds, then the refusal is the caller's (it copies).
 */
async function renameFolder(source: string, target: string): Promise<void> {
    const real = await realpath(source);
    const { parent, name } = splitLast(target);
    const into = join(await realpath(parent), name);
    try { const s = await lstat(into); if (s.isDirectory() && !s.isSymbolicLink() && (await readdir(into)).length === 0) await rmdir(into); } catch { /* not there */ }
    for (let attempt = 0; ; attempt += 1) {
        try { await rename(real, into); return; } catch (error) {
            if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(code(error))) throw error;
            await sleep(500);
        }
    }
}

/** The real disk, for genie-host. */
export function nodeMoveDisk(options: Pick<CopyTreeOptions, 'beforeFile' | 'caseInsensitive'> = {}): WorkspaceMoveDisk {
    const ci = options.caseInsensitive ?? process.platform === 'win32';
    return {
        sameVolume: async (source, destination) => (await volumeCheck(source, destination, realVolumePorts(ci))).same,
        real: (path) => realThroughLinks(path),
        rename: (source, target) => renameFolder(source, target),
        scan: (target) => scanTree(target),
        size: async (path) => { try { const s = await sizeOf(path); return { bytes: s.bytes, files: s.files, truncated: s.truncated }; } catch { return null; } },
        free: async (path) => { try { const s = await statfs(path); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
        exists: async (path) => { try { await lstat(path); return true; } catch { return false; } },
        isEmptyDir: async (path) => { try { const s = await lstat(path); return s.isDirectory() && !s.isSymbolicLink() && (await readdir(path)).length === 0; } catch { return false; } },
        copy: (source, target, progress, signal) => copyTree(source, target, { caseInsensitive: ci, onProgress: progress, ...(options.beforeFile ? { beforeFile: options.beforeFile } : {}), ...(signal ? { signal } : {}) }),
        verify: (manifest, target) => verifyTree(manifest, target, { caseInsensitive: ci }),
        remove: (path) => removeTreeNoFollow(path),
        holds: originalHolds,
        trash: (original, record) => trashOriginal(original, record),
    };
}

/** A path is the workspace's or inside it (the host's own records' rule). */
export const insideWorkspace = (path: string, root: string, caseInsensitive = process.platform === 'win32'): boolean => isSameOrInside(path, root, caseInsensitive);
