import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rmdir, stat, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bytesWords, CANCELLABLE_PHASES, cancelledWords, cutOffWords, isSameOrInside, moveNeedBytes, moveTarget, planMove, TAKEN_UP_NOTE, type CutMove, type CutMoveAnswer, type MoveMethod, type MovePreview, type MoveRecord, type MoveRecordStep, type MoveSize, type MoveStatus, type MoveTold, type RuntimeHeld } from '../core/workspace-move.js';
import { sizeOf } from './dir-size.js';
import { TRASH_PAYLOAD, TRASH_RECORD, trashFolder } from './trash-entry.js';
import { copyTree, removeTreeNoFollow, scanTree, verifyTree, type CopyTreeOptions, type TreeManifest } from './workspace-move-copy.js';
import { undoAll, type Undo } from './workspace-move-fixups.js';
import { sameTree, type Same } from './workspace-move-same.js';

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
 * THE WAY BACK. Any failure before the switch rolls back: the fixes are undone, the partial copy is removed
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
 * ends. A host that finds one at its start (`takeUp`) looks where the files are:
 *  - Genie names the new folder already: the move only goes forward from there (`#forward`, every fix can be made twice);
 *  - every file is in the new folder: a copy is compared with the original again, every byte, and only then switched to;
 *  - otherwise the workspace wakes where it was, and a copy that is left is told, with its size, and goes to the trash only on
 *    the person's word (`cut`, `answerCut`);
 *  - a folder it needs cannot be seen (its disk is not connected), or Genie is in safe mode: nothing is done and nothing is
 *    forgotten, and the notice says so.
 * How it ended is told until it is read (`told`), and so is what did not start again after any move.
 *
 * NO WAY BACK AFTER THE SWITCH. Once Genie names the new folder, agents may have worked there, so nothing removes it or renames
 * it back: what fails from then on is said and left standing. The steps after the switch are one function, `#forward`, which
 * has no way back to take.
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
    /** Whether the original and its copy are the same (workspace-move-same.ts). Absent: not known, so a move that was cut off is not finished. */
    same?(original: string, copy: string, options: { readonly since: number | null; readonly signal?: AbortSignal; readonly onProgress?: (done: { readonly files: number; readonly bytes: number }) => void }): Promise<Same>;
    /** What stands at a path. `gone`: the folder it was in is there, and it is not. `unseen`: nobody can tell. */
    see?(path: string): Promise<Seen>;
    /** What tells the disk a folder is on from another one; `null` = the folder is not there. */
    mark?(folder: string): Promise<string | null>;
    /** Move the original into a trash entry beside it; resolves to where it is now. */
    trash(original: string, record: { workspaceId: string; to: string }): Promise<string>;
}

export type Seen = 'files' | 'empty' | 'gone' | 'unseen';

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
    readonly records?: {
        list(): readonly MoveRecord[]; put(record: MoveRecord): void; drop(workspaceId: string): void;
        /** How a move ended, until the person has read it. */
        told?(): readonly MoveTold[]; tell?(told: MoveTold): void; read?(workspaceId: string): void;
    };
    /** Genie is in safe mode: nothing goes on by itself. */
    readonly safeMode?: () => boolean;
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

/** A running move: its words, its record and what it stopped. */
class Run {
    status: MoveStatus;
    method: MoveMethod;
    held: RuntimeHeld;
    /** The agents it stopped. */
    agents: MoveRecord['agents'];
    quietAt: number | undefined;
    marks: MoveRecord['marks'];
    readonly source: string;
    readonly target: string;
    /** What the person is told beside the end of it: something did not start again, or is left to do. */
    readonly troubles: string[] = [];
    readonly #notes: string[] = [];

    constructor(private readonly p: WorkspaceMovePorts, readonly workspaceId: string, readonly of: Pick<MoveRecord, 'source' | 'target' | 'destination' | 'method' | 'total'>, readonly control: MoveControl, readonly cutOff: MoveRecord | null, private readonly emit: (status: MoveStatus) => void) {
        this.source = of.source; this.target = of.target; this.method = of.method;
        this.held = cutOff?.held ?? { processes: [] }; this.agents = cutOff?.agents ?? []; this.quietAt = cutOff?.quietAt; this.marks = cutOff?.marks;
        this.status = { workspaceId, phase: 'draining', source: of.source, target: of.target, total: of.total, copied: { files: 0, bytes: 0 }, error: null, trashedTo: null, notes: [], startedAt: this.now(), endedAt: null, method: of.method, cancellable: true };
        control.refresh = () => this.set({});
    }
    now(): number { return (this.p.now ?? Date.now)(); }
    log(line: string): void { try { this.p.log?.(`workspace move ${this.workspaceId}: ${line}`); } catch { /* a log never stops a move */ } }
    note(...words: readonly string[]): void { this.#notes.push(...words); }
    trouble(words: string): void { this.#notes.push(words); this.troubles.push(words); }
    get notes(): readonly string[] { return this.#notes; }
    set(patch: Partial<MoveStatus>): void {
        const status = { ...this.status, ...patch, notes: [...this.#notes] };
        this.status = { ...status, cancellable: this.control.cancellable && !this.control.cancelled && CANCELLABLE_PHASES.includes(status.phase) };
        this.emit(this.status);
    }
    /** The step about to be taken, on disk before it is. One that cannot be written stops the move, never its way back. */
    next(step: MoveRecordStep, more: Partial<MoveRecord> = {}): void {
        this.p.records?.put({
            workspaceId: this.workspaceId, source: this.source, target: this.target, destination: this.of.destination, method: this.method, step, held: this.held, startedAt: this.cutOff?.startedAt ?? this.status.startedAt, total: this.status.total,
            agents: this.agents, ...(this.quietAt === undefined ? {} : { quietAt: this.quietAt }), ...(this.marks ? { marks: this.marks } : {}), ...more,
        });
    }
    /** Its `next`, where a refusal puts back what there is. */
    wrote(step: MoveRecordStep): string | null { try { this.next(step); return null; } catch (error) { return `Genie could not write down its next step (${reasonOf(error)})`; } }
}

export class WorkspaceMoves {
    readonly #ports: WorkspaceMovePorts;
    readonly #status = new Map<string, MoveStatus>();
    readonly #running = new Map<string, Promise<MoveStatus>>();
    readonly #busy = new Set<string>();
    readonly #control = new Map<string, MoveControl>();
    readonly #listeners = new Set<(status: MoveStatus) => void>();
    readonly #cut = new Map<string, CutMove>();
    readonly #told = new Map<string, MoveTold>();
    readonly #cutListeners = new Set<() => void>();
    readonly #runningListeners = new Set<() => void>();
    #looking = false;
    /** An unfinished copy being removed: nothing else may begin there, but it is no move. */
    readonly #removing = new Set<string>();

    constructor(ports: WorkspaceMovePorts) { this.#ports = ports; }

    onChange(listener: (status: MoveStatus) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** Whether a move runs now, and of which workspaces: what a Quit or an update says and waits for. */
    running(): readonly string[] { return [...this.#busy].filter((id) => !this.#removing.has(id)); }
    /** Whether one of them can still be cancelled. */
    cancellable(): boolean { return this.running().some((id) => { const c = this.#control.get(id); return c?.cancellable === true && !c.cancelled && CANCELLABLE_PHASES.includes(this.#status.get(id)?.phase ?? 'draining'); }); }
    onRunning(listener: () => void): () => void { this.#runningListeners.add(listener); return () => { this.#runningListeners.delete(listener); }; }
    #take(workspaceId: string): void { this.#busy.add(workspaceId); this.#runningChanged(); }
    #free(workspaceId: string): void { this.#busy.delete(workspaceId); this.#runningChanged(); }
    #runningChanged(): void { for (const l of this.#runningListeners) { try { l(); } catch { /* an observer never owns the move */ } } }

    /** The moves that were cut off and wait for the person, or for a disk. */
    cut(): readonly CutMove[] { return [...this.#cut.values()]; }
    /** How moves ended, until the person has read it. */
    told(): readonly MoveTold[] { return [...this.#told.values()]; }
    /** Either of them changed. */
    onCut(listener: () => void): () => void { this.#cutListeners.add(listener); return () => { this.#cutListeners.delete(listener); }; }
    #cutIs(workspaceId: string, cut: CutMove | null): void {
        if (cut) this.#cut.set(workspaceId, cut); else if (!this.#cut.delete(workspaceId)) return;
        this.#noticesChanged();
    }
    #noticesChanged(): void { for (const l of this.#cutListeners) { try { l(); } catch { /* an observer never owns the move */ } } }
    /** On disk, so that it is there after another start too; where that fails it is told all the same. */
    #tell(told: MoveTold): void {
        this.#told.set(told.workspaceId, told);
        try { this.#ports.records?.tell?.(told); } catch (error) { this.#ports.log?.(`workspace move ${told.workspaceId}: how it ended could not be kept: ${reasonOf(error)}`); }
        this.#noticesChanged();
    }
    dismissTold(workspaceId: string): boolean {
        if (!this.#told.delete(workspaceId)) return false;
        try { this.#ports.records?.read?.(workspaceId); } catch (error) { this.#ports.log?.(`workspace move ${workspaceId}: that it was read could not be kept: ${reasonOf(error)}`); }
        this.#noticesChanged();
        return true;
    }
    /** What cannot be taken away now is looked at again by the next host, which finds nothing to do. */
    #drop(workspaceId: string): void { try { this.#ports.records?.drop(workspaceId); } catch (error) { this.#ports.log?.(`workspace move ${workspaceId}: its record could not be taken away: ${reasonOf(error)}`); } }

    /**
     * WHAT A HOST BEFORE THIS ONE WAS MOVING WHEN IT ENDED (Tynn #1778), once, when this host has started: each is taken up
     * where it stood, or told. In safe mode nothing goes on by itself, so each is offered. Resolves when all of them have ended.
     */
    async takeUp(): Promise<void> {
        for (const told of this.#ports.records?.told?.() ?? []) this.#told.set(told.workspaceId, told);
        if (this.#told.size > 0) this.#noticesChanged();
        await Promise.all((this.#ports.records?.list() ?? []).map((record) => this.#look(record, this.#ports.safeMode?.() === true)));
    }

    /** Those that wait for a disk, asked from time to time: one that is there again goes on. */
    async lookAgain(): Promise<void> {
        if (this.#looking || this.#ports.safeMode?.() === true || (this.#ports.refusal?.() ?? null) !== null) return;
        this.#looking = true;
        try {
            await Promise.all((this.#ports.records?.list() ?? []).map(async (record) => {
                const cut = this.#cut.get(record.workspaceId);
                if (cut?.what !== 'missing' || cut.pressed !== undefined) return;
                const seen = await Promise.all((cut.missing ?? []).map((path) => this.#see(record, path)));
                if (seen.some((s) => s === 'files') && this.#cut.get(record.workspaceId) === cut) await this.#look(record, false);
            }));
        } finally { this.#looking = false; }
    }

    /** One record: nobody's any more, asked about already, offered (`hold`), or taken up. Never throws. */
    async #look(record: MoveRecord, hold: boolean): Promise<void> {
        const { workspaceId } = record;
        if (this.#busy.has(workspaceId)) return;
        // Taken out of Genie, or pointed at some other folder by hand since: that is the person's word on it.
        const ws = this.#ports.registry.workspace(workspaceId);
        if (!ws || (ws.path !== record.source && ws.path !== record.target)) { this.#drop(workspaceId); this.#cutIs(workspaceId, null); return; }
        if (record.step === 'cut') { await this.#ask(record); return; }
        if (hold) { this.#cutIs(workspaceId, { ...this.#cutOf(record), what: 'waits' }); return; }
        const control: MoveControl = { asked: [], abort: new AbortController(), cancellable: false, cancelled: false, refresh: () => {} };
        const before = this.#cut.get(workspaceId);
        this.#take(workspaceId);
        this.#control.set(workspaceId, control);
        // What it asked before is answered by now, by a press or by the disk that is back, unless it asks anew.
        const run = this.#takeUpOne(record, control).then(() => { if (before !== undefined && this.#cut.get(workspaceId) === before) this.#cutIs(workspaceId, null); }, (error: unknown) => {
            // Its record is there still: it can be asked for again, now or at the next start.
            this.#ports.log?.(`workspace move ${workspaceId}: could not be taken up: ${reasonOf(error)}`);
            this.#cutIs(workspaceId, { ...this.#cutOf(record), what: 'waits', refused: `Genie could not go on with this move: ${reasonOf(error)}.` });
        }).finally(() => { this.#free(workspaceId); this.#running.delete(workspaceId); this.#control.delete(workspaceId); });
        this.#running.set(workspaceId, run.then(() => this.#status.get(workspaceId)!));
        await run;
    }

    #cutOf({ workspaceId, source, target, startedAt, why, notes }: MoveRecord): Omit<CutMove, 'what'> { return { workspaceId, source, target, at: startedAt, left: null, why, notes }; }

    /** What stands at one of its two folders. A disk that is not there is not the same as a folder that is gone. */
    async #see(record: MoveRecord, path: string): Promise<Seen> {
        const { disk } = this.#ports;
        if (!disk.see) return !(await disk.exists(path).catch(() => false)) ? 'gone' : await disk.isEmptyDir(path).catch(() => false) ? 'empty' : 'files';
        const seen = await disk.see(path).catch(() => 'unseen' as const);
        if (seen === 'files' || seen === 'unseen') return seen;
        // On Linux the folder a disk is mounted on stays when the disk is gone: then another disk answers there.
        const was = path === record.source ? record.marks?.source : record.marks?.destination;
        const now = was ? await disk.mark?.(path === record.source ? splitLast(path).parent : record.destination).catch(() => null) : null;
        return was && !sameDisk(was, now ?? null) ? 'unseen' : seen;
    }

    /** The notice of a copy that is left: there at once, with its size when it is counted. That is no move, and nobody waits for it. */
    async #ask(record: MoveRecord): Promise<void> {
        const { workspaceId, target } = record, seen = await this.#see(record, target);
        if (seen === 'unseen') { this.#cutIs(workspaceId, { ...this.#cutOf(record), what: 'missing', missing: [target], runs: true }); return; }
        if (seen !== 'files') { this.#drop(workspaceId); this.#cutIs(workspaceId, null); return; }
        const cut: CutMove = { ...this.#cutOf(record), what: 'copy-left' };
        this.#cutIs(workspaceId, cut);
        const size = await this.#ports.disk.size(target).catch(() => null), now = this.#cut.get(workspaceId);
        // Pressed meanwhile, or answered: what stands there then is left as it is.
        if (size && now === cut) this.#cutIs(workspaceId, { ...cut, left: { files: size.files, bytes: size.bytes, ...(size.truncated ? { atLeast: true as const } : {}) } });
    }

    async #takeUpOne(record: MoveRecord, control: MoveControl): Promise<void> {
        const p = this.#ports, { workspaceId, source, target, method, step } = record;
        const ws = p.registry.workspace(workspaceId)!;
        const [old, fresh] = await Promise.all([this.#see(record, source), this.#see(record, target)]);
        const run = this.#newRun(workspaceId, record, control, record);
        run.log(`cut off at "${step}", taken up again: from ${source} (${old}) to ${target} (${fresh})`);
        const missing = (...paths: readonly string[]): void => { run.log(`waits: ${paths.join(' and ')} cannot be seen`); this.#cutIs(workspaceId, { ...this.#cutOf(record), what: 'missing', missing: paths }); };
        // Genie names the new folder: forward from there, whatever the record says.
        if (ws.path === target) {
            if (fresh !== 'files') { missing(target); return; }
            await this.#forward(run, { old, again: true });
            return;
        }
        // A rename moves all files at once: where they are not in the old folder, they are in the new one.
        if (method === 'rename' && old !== 'files') {
            if (fresh !== 'files') { missing(source, target); return; }
            await this.#finish(run, old);
            return;
        }
        // Files in the old folder after a rename began: put there since, or the workspace itself. Only the step tells.
        if (method === 'rename' && step !== 'stopping') {
            const renamed = step === 'fixing' || step === 'switched';
            if (fresh === 'files') {
                if (renamed && ws.asleep) { await this.#finish(run, old); return; }
                run.log('waits: both folders hold files');
                this.#cutIs(workspaceId, { ...this.#cutOf(record), what: 'both' });
                return;
            }
            if (renamed) { missing(target); return; }
        }
        if (method === 'copy' && (step === 'fixing' || step === 'switched') && fresh === 'files') {
            if (old === 'unseen' || old === 'empty') { missing(source); return; }
            // Every file had been copied and checked. The original is gone by the person's own hand: then this is all there is.
            if (old === 'files') {
                if (!ws.asleep) { await this.#settle(run, fresh, 'It was woken in its old folder before the move was finished.'); return; }
                control.cancellable = true;
                run.set({ phase: 'verifying' });
                const same: Same = await p.disk.same?.(source, target, { since: null, signal: control.abort.signal, onProgress: (copied) => { run.set({ copied }); } }) ?? { ok: false, reason: 'Genie could not compare the two folders.' };
                control.cancellable = false;
                if (!same.ok) { await this.#settle(run, fresh, control.cancelled ? 'You cancelled this move.' : same.reason); return; }
            }
            await this.#finish(run, old);
            return;
        }
        if (old !== 'files') { missing(source); return; }
        await this.#settle(run, fresh);
    }

    /** Every file is in the new folder, and Genie still names the old one. */
    async #finish(run: Run, old: Seen): Promise<void> {
        const rename = run.method === 'rename';
        let manifest: TreeManifest;
        try { manifest = await this.#ports.disk.scan!(run.target); } catch (error) {
            const why = `The new folder could not be read (${reasonOf(error)})`;
            if (rename) await this.#rollback(run, null, why, [], 'rename-back'); else await this.#settle(run, 'files', `${why}.`);
            return;
        }
        run.set({ total: { files: manifest.files, bytes: manifest.bytes }, copied: { files: manifest.files, bytes: manifest.bytes } });
        await this.#fixAndSwitch(run, manifest, async (why, undo) => {
            if (rename) return this.#rollback(run, manifest, why, undo, 'rename-back');
            // The copy is whole: it is not removed, the person is asked.
            for (const failed of await undoAll(undo)) run.trouble(`Could not undo: ${failed}`);
            return this.#settle(run, 'files', `${why}.`);
        }, { old, again: false });
    }

    /** It runs where it was. `why`: a copy that was whole was not used. */
    async #settle(run: Run, fresh: Seen, why?: string): Promise<MoveStatus> {
        const p = this.#ports, { workspaceId, source, target, method } = run;
        // What was already made to name the new folder names the old one again: a worktree outside the workspace would go on in the copy.
        if (['fixing', 'switched', 'back'].includes(run.cutOff?.step ?? '') && p.disk.scan) {
            try { run.note(...(await p.fixups.apply({ workspaceId, source: target, target: source, manifest: await p.disk.scan(source), method })).notes); } catch (error) { run.trouble(`Some paths may still name ${target}: ${reasonOf(error)}.`); }
        }
        await this.#resume(run, source);
        await this.#startAgain(run);
        // Before the first file was copied, what is in that folder is somebody else's.
        const left = method === 'copy' && run.cutOff?.step !== 'stopping' && (fresh === 'files' || fresh === 'unseen');
        if (!left) return this.#end(run, 'failed', cutOffWords(source));
        // Written only now: cut once more before this, the next host wakes it and starts its agents again.
        const more = { ...(why === undefined ? {} : { why }), ...(run.troubles.length > 0 ? { notes: [...run.troubles] } : {}) };
        try { run.next('cut', more); } catch (error) { run.log(`that it was cut off could not be written down: ${reasonOf(error)}`); }
        run.log(cutOffWords(source));
        run.set({ phase: 'failed', error: why === undefined ? cutOffWords(source) : `${why} The workspace stays at ${source}.`, endedAt: run.now() });
        void this.#ask({ ...run.cutOff!, step: 'cut', ...more }).catch((error: unknown) => { run.log(`its notice: ${reasonOf(error)}`); });
        return run.status;
    }

    /** The end of a move. The person is told when nobody followed it, or something is left to do. */
    #end(run: Run, phase: 'done' | 'failed' | 'cancelled', error: string | null, trashedTo: string | null = null): MoveStatus {
        const { workspaceId } = run, cutOff = run.cutOff !== null, path = this.#ports.registry.workspace(workspaceId)?.path ?? run.source;
        if (error !== null) run.log(phase === 'cancelled' ? 'cancelled' : `failed: ${error}`);
        if (cutOff || run.troubles.length > 0) this.#tell({ workspaceId, at: run.now(), what: path === run.target ? 'moved' : 'stayed', path, cutOff, trashedTo, notes: [...(!cutOff && error !== null && phase === 'failed' ? [error] : []), ...run.troubles] });
        this.#drop(workspaceId);
        run.set({ phase, error, trashedTo, endedAt: run.now() });
        return run.status;
    }

    /** The agents a move stopped, started again; what did not start, in words. After a cut, one that runs already was brought back by this host. */
    async #startAgain(run: Run): Promise<void> {
        for (const agent of run.agents) {
            if (run.cutOff && this.#ports.agents.list(run.workspaceId).some((a) => a.id === agent.id && a.running)) continue;
            let step: Step;
            try { step = await this.#ports.agents.start(agent.id, agent.resume); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
            if (!step.ok) run.trouble(`${agent.name} did not start again: ${step.reason}. Start it from its lane.`);
        }
    }

    /** Woken in `at`, with what the hibernation stopped. */
    async #resume(run: Run, at: string): Promise<void> {
        const p = this.#ports, { workspaceId } = run;
        // Cut after it was woken: this host has started what is in it.
        if (run.cutOff && p.registry.workspace(workspaceId)?.asleep !== true) return;
        try { run.note(...(await p.runtime.resume(workspaceId, run.held, { from: run.source, to: at }))); } catch (error) { run.trouble(`The workspace could not be woken: ${reasonOf(error)}. Wake it from its Settings.`); }
    }

    /** The person's word about a move that was cut off. */
    async answerCut(workspaceId: string, answer: CutMoveAnswer): Promise<{ ok: true } | { ok: false; reason: string }> {
        const p = this.#ports, cut = this.#cut.get(workspaceId);
        if (!cut) return { ok: false, reason: 'This move no longer waits for an answer.' };
        if (this.#busy.has(workspaceId)) return { ok: false, reason: this.#removing.has(workspaceId) ? 'Genie is already at work on this copy.' : ALREADY };
        const record = p.records?.list().find((r) => r.workspaceId === workspaceId);
        const { refused: _before, ...rest } = cut;
        if (answer === 'leave' || record === undefined) { this.#drop(workspaceId); this.#cutIs(workspaceId, null); return { ok: true }; }
        if (answer === 'go' || answer === 'look') {
            const waits = p.refusal?.() ?? null;
            if (waits !== null) return { ok: false, reason: waits };
            this.#cutIs(workspaceId, { ...rest, pressed: answer });
            // Comparing a large copy takes minutes: the notice says that Genie is at it.
            void this.#look(record, false);
            return { ok: true };
        }
        if (cut.what !== 'copy-left') return { ok: false, reason: 'There is no unfinished copy to put away.' };
        const not = (reason: string): { ok: false; reason: string } => { this.#cutIs(workspaceId, { ...rest, refused: reason }); return { ok: false, reason }; };
        // Never a folder a workspace runs from, in it or around it.
        const ci = p.caseInsensitive === true, user = p.registry.list().find((w) => isSameOrInside(w.path, cut.target, ci) || isSameOrInside(cut.target, w.path, ci));
        if (user) return not(`A workspace runs from ${user.path} now, so it was not removed.`);
        this.#removing.add(workspaceId);
        this.#take(workspaceId);
        let size: MoveSize | null = cut.left, at: string;
        try {
            if (answer === 'again') {
                // May a move begin at all? Asked before the copy is touched, which is out of the way by then.
                const plan = await this.#plan(workspaceId, record.destination, true), waits = p.refusal?.() ?? (plan.ok ? plan.problem : plan.reason);
                if (waits !== null) return not(`${waits}${size ? ` The unfinished copy takes ${bytesWords(size.bytes)} of that disk, also in the trash.` : ''}`);
            }
            this.#cutIs(workspaceId, { ...rest, pressed: answer });
            at = await p.disk.trash(cut.target, { workspaceId, to: cut.source });
            size = this.#cut.get(workspaceId)?.left ?? size;
        } catch (error) { return not(`The unfinished copy at ${cut.target} could not be put in the trash: ${reasonOf(error)}.`); } finally { this.#free(workspaceId); this.#removing.delete(workspaceId); }
        // The question goes before the answer is told: nobody can press it again in between.
        this.#cut.delete(workspaceId);
        this.#tell({ workspaceId, at: (p.now ?? Date.now)(), what: 'removed', path: at, cutOff: false, size, notes: [] });
        this.#drop(workspaceId);
        return answer === 'again' ? this.start(workspaceId, record.destination) : { ok: true };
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
        if (!cut) return null;
        return cut.what === 'copy-left' ? `An earlier move of this workspace was cut off and left an unfinished copy at ${cut.target}. Its notice asks what to do with it; answer that first.` : 'An earlier move of this workspace is not finished. Its notice says what it waits for; answer that first.';
    }

    /** The preview without the one-move-at-a-time check: `start` holds that itself, before it plans. `cleared`: what stands where it lands is put away first. */
    async #plan(workspaceId: string, destination: string, cleared = false): Promise<MovePreview> {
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
        const targetEmpty = targetExists && !cleared ? await p.disk.isEmptyDir(target).catch(() => false) : true;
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

    #newRun(workspaceId: string, of: Pick<MoveRecord, 'source' | 'target' | 'destination' | 'method' | 'total'>, control: MoveControl, cutOff: MoveRecord | null): Run {
        return new Run(this.#ports, workspaceId, of, control, cutOff, (status) => {
            this.#status.set(workspaceId, status);
            for (const l of this.#listeners) { try { l(status); } catch { /* an observer never owns the move */ } }
        });
    }

    async #move(workspaceId: string, source: string, target: string, sizeBytes: number | null, files: number | null, sameDisk: boolean, destination: string, control: MoveControl): Promise<MoveStatus> {
        const p = this.#ports;
        const run = this.#newRun(workspaceId, { source, target, destination, method: sameDisk && p.disk.rename && p.disk.scan ? 'rename' : 'copy', total: sizeBytes !== null && files !== null ? { files, bytes: sizeBytes } : null }, control, null);
        run.set({ phase: 'draining' });
        run.log(`from ${source} to ${target}${run.method === 'rename' ? ' (the same disk: a rename)' : ''}`);

        // 1. Drain: a safe point, then stop; an agent that will not stop refuses the move here.
        const running = p.agents.list(workspaceId).filter((a) => a.running);
        run.agents = running.map((a) => ({ id: a.id, name: a.name, resume: a.inTurn }));
        if (p.records && p.disk.mark) {
            const mark = (folder: string): Promise<string | null> => p.disk.mark!(folder).catch(() => null);
            const [from, into] = await Promise.all([mark(splitLast(source).parent), mark(destination)]);
            run.marks = { source: from, destination: into };
        }
        try { run.next('stopping'); } catch (error) { return this.#end(run, 'failed', `Genie could not write down that it moves this workspace (${reasonOf(error)}), so it was not moved. It stays at ${source}.`); }
        let interrupted: ReadonlySet<string> = new Set();
        if (running.length > 0) {
            try { interrupted = new Set((await p.agents.waitForSafe(running.map((a) => a.id), control.abort.signal)).interrupted); } catch { /* the stop still comes */ }
        }
        run.agents = running.map((a) => ({ id: a.id, name: a.name, resume: interrupted.has(a.id) }));
        let refusal: string | null = null;
        for (const [i, agent] of running.entries()) {
            let step: Step;
            control.asked.push(agent.id);
            try { step = await p.agents.stop(agent.id); } catch (error) { step = { ok: false, reason: reasonOf(error) }; }
            if (!step.ok) { refusal = `${agent.name} did not stop (${step.reason})`; run.agents = run.agents.slice(0, i); break; }
        }
        if (refusal !== null) {
            await this.#startAgain(run);
            return this.#end(run, 'failed', `${refusal}, so the workspace was not moved. It stays at ${source}.`);
        }
        if (control.cancelled) {
            await this.#startAgain(run);
            return this.#end(run, 'cancelled', cancelledWords(source));
        }
        try {
            run.held = await p.runtime.stop(workspaceId);
        } catch (error) {
            await this.#resume(run, source);
            await this.#startAgain(run);
            return this.#end(run, 'failed', `Its terminals, processes, sites and services could not all be stopped (${reasonOf(error)}), so the workspace was not moved. It stays at ${source}.`);
        }
        run.quietAt = run.now();

        let manifest: TreeManifest | null = null;
        const rollback = (why: string, undo: readonly Undo[], cleanup: 'remove' | 'rename-back' | 'none', asCancel = false): Promise<MoveStatus> => this.#rollback(run, manifest, why, undo, cleanup, asCancel);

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
        let unwritten: string | null = null;
        if (await targetHasFiles()) return rollback(`${target} has files in it now`, [], 'none');
        if (control.cancelled) return rollback('Cancelled', [], 'none', true);
        if ((unwritten = run.wrote(run.method === 'rename' ? 'renaming' : 'copying')) !== null) return rollback(unwritten, [], 'none');
        let spaceChecked = false;
        run.set({ phase: 'copying' });
        if (run.method === 'rename') {
            // Atomic: once it begins there is nothing to cancel.
            control.cancellable = false;
            run.set({});
            try {
                await p.disk.rename!(source, target);
                run.log(`renamed ${source} to ${target}`);
            } catch (error) {
                run.log(`the rename was refused (${codeOf(error) || reasonOf(error)}); copying instead`);
                const noRoom = await noRoomForCopy(`The same-disk rename was refused (${reasonOf(error)})`);
                if (noRoom !== null) return rollback(noRoom, [], 'none');
                spaceChecked = true;
                run.note(`The same-disk rename was refused (${reasonOf(error)}), so the workspace was copied instead.`);
                run.method = 'copy';
                control.cancellable = true;
                run.set({ method: 'copy' });
                if (await targetHasFiles()) return rollback(`${target} has files in it now`, [], 'none');
                if ((unwritten = run.wrote('copying')) !== null) return rollback(unwritten, [], 'none');
            }
        }
        const counted = ({ files: n, bytes }: TreeManifest) => ({ total: { files: n, bytes }, copied: { files: n, bytes } });
        if (run.method === 'rename') {
            if ((unwritten = run.wrote('fixing')) !== null) return rollback(unwritten, [], 'rename-back');
            try {
                manifest = await p.disk.scan!(target);
            } catch (error) {
                return rollback(`The moved folder could not be read (${reasonOf(error)})`, [], 'rename-back');
            }
            run.set(counted(manifest));
        } else {
            if (!spaceChecked) {
                const noRoom = await noRoomForCopy('This disk cannot rename the folder');
                if (noRoom !== null) return rollback(noRoom, [], 'none');
            }
            try {
                manifest = await p.disk.copy(source, target, (progress) => { run.set({ copied: { files: progress.files, bytes: progress.bytes } }); }, control.abort.signal);
            } catch (error) {
                if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
                return rollback(`The copy failed: ${reasonOf(error)}`, [], 'remove');
            }
            if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
            run.log(`copied files=${manifest.files} bytes=${manifest.bytes} links=${manifest.links}`);
            run.set({ phase: 'verifying', ...counted(manifest) });
            if (manifest.skipped.length > 0) run.note(`Not copied (not a file, folder or link): ${manifest.skipped.slice(0, 5).join(', ')}${manifest.skipped.length > 5 ? ` and ${manifest.skipped.length - 5} more` : ''}.`);
            const verified = await p.disk.verify(manifest, target).catch((error: unknown) => ({ ok: false as const, reason: reasonOf(error) }));
            if (control.cancelled) return rollback('Cancelled', [], 'remove', true);
            if (!verified.ok) return rollback(`The copy did not match the original: ${verified.reason}`, [], 'remove');
            if ((unwritten = run.wrote('fixing')) !== null) return rollback(unwritten, [], 'remove');
            run.log('checked');
        }
        const cleanup = run.method === 'rename' ? 'rename-back' as const : 'remove' as const;
        return this.#fixAndSwitch(run, manifest, (why, undo) => rollback(why, undo, cleanup), { old: run.method === 'rename' ? 'gone' : 'files', again: false });
    }

    /**
     * The way back, until Genie names the new folder. `remove`: the partial copy goes (never following a link). `rename-back`: the
     * moved folder is the only copy, so it is renamed back after the fixes are undone, never removed; if that fails, the workspace
     * stays where its files are and Genie runs it from there. `none`: nothing of the move is on disk.
     */
    async #rollback(run: Run, manifest: TreeManifest | null, why: string, undo: readonly Undo[], cleanup: 'remove' | 'rename-back' | 'none', asCancel = false): Promise<MoveStatus> {
        const p = this.#ports, { workspaceId, source, target } = run;
        run.set({ phase: 'rolling-back' });
        // Before the first file, nothing of the move is there to put back.
        if (cleanup !== 'none') try { run.next('back'); } catch (error) { run.log(`its way back could not be written down: ${reasonOf(error)}`); }
        for (const failed of await undoAll(undo)) run.trouble(`Could not undo: ${failed}`);
        let at = source;
        let backFailed: string | null = null;
        if (cleanup === 'remove') {
            try { await p.disk.remove(target); } catch (error) { run.trouble(`The partial copy at ${target} could not be removed (${reasonOf(error)}); delete it yourself.`); }
        } else if (cleanup === 'rename-back') {
            try {
                await p.disk.rename!(target, source);
                run.log(`renamed back to ${source}`);
            } catch (error) {
                backFailed = reasonOf(error);
                at = target;
                // Its files are at the target: point what names the old folder at the new one again, and run it from there.
                if (manifest) {
                    try { run.note(...(await p.fixups.apply({ workspaceId, source, target, manifest, method: run.method })).notes); } catch (again) { run.trouble(`Some paths still name ${source}: ${reasonOf(again)}.`); }
                }
                try {
                    if (!(await p.registry.setWorkspacePath(workspaceId, target))) throw new Error('the registry refused');
                    await p.runtime.rebase(workspaceId, source, target);
                } catch (again) {
                    run.trouble(`Genie could not point the workspace at ${target} (${reasonOf(again)}); use Locate folder in its Settings.`);
                }
            }
        }
        await this.#resume(run, at);
        await this.#startAgain(run);
        if (backFailed !== null) return this.#end(run, 'failed', `${why}. The folder could not be renamed back (${backFailed}), so the workspace is at ${target} now, and Genie runs it from there.`);
        return asCancel ? this.#end(run, 'cancelled', cancelledWords(source)) : this.#end(run, 'failed', `${why}. The workspace stays at ${source}.`);
    }

    /** 3. Fix what names the old folder, and 4. switch. `back`: what a failure does; there is none once Genie names the new folder. */
    async #fixAndSwitch(run: Run, manifest: TreeManifest, back: (why: string, undo: readonly Undo[]) => Promise<MoveStatus>, on: { readonly old: Seen; readonly again: boolean }): Promise<MoveStatus> {
        const p = this.#ports, { workspaceId, source, target } = run;
        // From here on the move is not cancelled.
        run.control.cancellable = false;
        run.set({ phase: 'fixing' });
        let undo: readonly Undo[];
        try {
            const fixed = await p.fixups.apply({ workspaceId, source, target, manifest, method: run.method });
            undo = fixed.undo;
            run.note(...fixed.notes);
        } catch (error) {
            return back(`Fixing paths failed: ${reasonOf(error)}`, (error as { undo?: readonly Undo[] } | null)?.undo ?? []);
        }
        run.set({ phase: 'switching' });
        let switched = false, said = '';
        try { switched = await p.registry.setWorkspacePath(workspaceId, target); } catch (error) { said = ` (${reasonOf(error)})`; }
        // What the registry says now counts, not what the call said.
        if (!switched && p.registry.workspace(workspaceId)?.path !== target) return back(`Genie could not switch to the new folder${said}`, undo);
        return this.#forward(run, on);
    }

    /**
     * GENIE NAMES THE NEW FOLDER: from here there is only forward. What fails is said and left standing. `again`: a host before this one
     * had switched already, so its fixes are made once more, and the workspace may have gone on in the new folder since.
     */
    async #forward(run: Run, { old, again }: { readonly old: Seen; readonly again: boolean }): Promise<MoveStatus> {
        const p = this.#ports, { workspaceId, source, target, method } = run;
        run.log('switched');
        // Not written: the next host sees in the registry that Genie names the new folder.
        try { run.next('switched'); } catch (error) { run.log(`the switch could not be written down: ${reasonOf(error)}`); }
        if (again) {
            run.set({ phase: 'fixing' });
            try { run.note(...(await p.fixups.apply({ workspaceId, source, target, manifest: await p.disk.scan!(target), method })).notes); } catch (error) { run.trouble(`Some paths may still name ${source}: ${reasonOf(error)}.`); }
        }
        try { await p.runtime.rebase(workspaceId, source, target); } catch (error) { run.trouble(`Genie's own records of its processes may still name ${source}: ${reasonOf(error)}.`); }
        run.set({ phase: 'restarting' });
        await this.#resume(run, target);
        await this.#startAgain(run);

        // 5. Only now, the original to the trash (a rename left nothing behind; what was written there since is not Genie's to put away).
        let trashedTo: string | null = null;
        if (method === 'rename' && old === 'files') run.trouble(`There are files at ${source} again: something wrote them after the folder was moved. Look at them, and delete them yourself when you do not need them.`);
        if (method === 'copy' && (old === 'files' || old === 'unseen')) {
            run.set({ phase: 'trashing' });
            const same: Same = old === 'unseen' ? { ok: false, reason: 'Genie cannot see it now.' }
                : !again ? { ok: true }
                    : await p.disk.same?.(source, target, { since: run.quietAt ?? run.cutOff!.startedAt }) ?? { ok: false, reason: 'Genie could not compare it with the new one.' };
            if (!same.ok) run.trouble(`The old folder is still at ${source}: ${same.reason} Look at it, and delete it yourself when you no longer need it.`);
            else try {
                trashedTo = await p.disk.trash(source, { workspaceId, to: target });
            } catch (error) {
                run.trouble(`The old folder is still at ${source}: moving it to the trash failed (${reasonOf(error)}). Delete it yourself once you are happy with the move.`);
            }
        }
        if (run.cutOff) run.note(TAKEN_UP_NOTE);
        run.log(`done${method === 'rename' ? ' (renamed)' : ''}${trashedTo ? `; the original is in ${trashedTo}` : ''}`);
        return this.#end(run, 'done', null, trashedTo);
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

/** What stands at a path (WorkspaceMoveDisk.see). */
async function seePath(path: string): Promise<Seen> {
    try {
        const s = await lstat(path);
        return s.isDirectory() && !s.isSymbolicLink() && (await readdir(path)).length === 0 ? 'empty' : 'files';
    } catch (error) { if (code(error) !== 'ENOENT') return 'unseen'; }
    try { await readdir(splitLast(path).parent); return 'gone'; } catch { return 'unseen'; }
}

/** The number of the folder on its disk, and the disk's kind and size. A disk without lasting numbers keeps its size, one whose size changes keeps its numbers. */
async function markOf(folder: string): Promise<string | null> {
    try { const [s, fs] = await Promise.all([stat(folder, { bigint: true }), statfs(folder, { bigint: true })]); return `${s.ino}:${fs.type}:${fs.blocks * fs.bsize}`; } catch { return null; }
}
export function sameDisk(was: string, now: string | null): boolean {
    if (now === null) return false;
    const [a, b] = [was.split(':'), now.split(':')];
    return a[0] === b[0] || (a[1] === b[1] && a[2] === b[2]);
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
        same: (original, copy, how) => sameTree(original, copy, { ...how, caseInsensitive: ci }),
        see: seePath,
        mark: markOf,
        trash: (original, record) => trashOriginal(original, record),
    };
}

/** A path is the workspace's or inside it (the host's own records' rule). */
export const insideWorkspace = (path: string, root: string, caseInsensitive = process.platform === 'win32'): boolean => isSameOrInside(path, root, caseInsensitive);
