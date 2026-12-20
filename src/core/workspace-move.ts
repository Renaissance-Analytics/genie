/**
 * MOVE WORKSPACE, THE PURE HALF (Tynn #1133; the owner, 2026-12-18, Tynn issue #820: "we need a "Move Workspace" option in
 * the workspace settings for moving an entire workspace, including untracked files, into a new folder/disk. This is for
 * local operations, not x-station").
 *
 * What is decided before anything is touched, and the words a person reads while it runs. Pure, with no node imports: the
 * window draws the dialog from these too. The host's half is main/workspace-move-host.ts (the order and the way back),
 * main/workspace-move-copy.ts (the copy and its verify) and main/workspace-move-fixups.ts (git, Claude Code's sessions).
 *
 * WHERE IT LANDS: the picked folder holds a folder of the workspace's own name (`D:\Projects` + `C:\Work\orbit` →
 * `D:\Projects\orbit`), so picking a disk's root or a projects folder does what a person means, and nothing already in the
 * picked folder is mixed with it. A target that exists must be empty.
 */

export type MovePhase = 'draining' | 'copying' | 'verifying' | 'fixing' | 'switching' | 'restarting' | 'trashing' | 'rolling-back' | 'done' | 'failed';

/** The steps a move goes through, in order, as the dialog lists them. */
export const MOVE_STEPS: readonly Exclude<MovePhase, 'rolling-back' | 'done' | 'failed'>[] = ['draining', 'copying', 'verifying', 'fixing', 'switching', 'restarting', 'trashing'];

export interface MoveStatus {
    readonly workspaceId: string;
    readonly phase: MovePhase;
    /** Where the workspace was when the move began. */
    readonly source: string;
    /** Where it is going. */
    readonly target: string;
    /** What the copy found to copy, once it knows; `null` before. */
    readonly total: { readonly files: number; readonly bytes: number } | null;
    readonly copied: { readonly files: number; readonly bytes: number };
    /** Why it failed, in words that say where the workspace is; `null` unless failed. */
    readonly error: string | null;
    /** Where the original went (its trash entry's `item`); `null` until then, or when the trash failed (a note says so). */
    readonly trashedTo: string | null;
    /** What else a person should know: what was carried, what did not start again, a trash that failed. */
    readonly notes: readonly string[];
    readonly startedAt: number;
    readonly endedAt: number | null;
}

export type MovePreview =
    | {
          readonly ok: true;
          readonly source: string;
          readonly target: string;
          /** The workspace's size (links never followed); `null` when it could not be measured. */
          readonly sizeBytes: number | null;
          readonly files: number | null;
          /** The measure stopped at its bound: the size is at least this. */
          readonly truncated: boolean;
          /** Free space where it lands; `null` when the disk would not say. */
          readonly freeBytes: number | null;
          /** Why Move is refused, in words; `null` = it may go. */
          readonly problem: string | null;
      }
    | { readonly ok: false; readonly reason: string };

export interface MovePlanInput {
    readonly workspaceId: string;
    readonly source: string;
    /** The folder the person picked; the workspace lands inside it, under its own folder name. */
    readonly destination: string;
    readonly asleep: boolean;
    /** Every OTHER registered workspace (a hibernated one included: only its recorded path is compared). */
    readonly otherWorkspaces: readonly { readonly id: string; readonly path: string }[];
    readonly destinationExists: boolean;
    readonly targetExists: boolean;
    readonly targetEmpty: boolean;
    readonly sizeBytes: number | null;
    readonly freeBytes: number | null;
    /** Windows: paths compare without case. */
    readonly caseInsensitive?: boolean;
}

export type MovePlan = { readonly ok: true; readonly target: string; readonly needBytes: number } | { readonly ok: false; readonly target: string | null; readonly reason: string };

const isAbsolutePath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
/** A path with no trailing separator, but a root (`/`, `C:\`) kept whole. */
const trimEnd = (p: string): string => {
    const t = p.replace(/[\\/]+$/, '');
    if (t === '') return p.startsWith('\\') ? '\\' : '/';
    if (/^[A-Za-z]:$/.test(t)) return `${t}${p.includes('/') && !p.includes('\\') ? '/' : '\\'}`;
    return t;
};
/** The separator a path writes with: a backslash when it has one and no forward slash. */
const sepOf = (p: string): '/' | '\\' => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
const key = (p: string, ci: boolean): string => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return ci ? s.toLowerCase() : s;
};
const join2 = (dir: string, name: string): string => {
    const d = trimEnd(dir);
    return /[\\/]$/.test(d) ? `${d}${name}` : `${d}${sepOf(d)}${name}`;
};
const baseName = (p: string): string => trimEnd(p).split(/[\\/]/).filter(Boolean).pop() ?? '';

/** `child` is `parent` or inside it. */
export function isSameOrInside(child: string, parent: string, caseInsensitive = false): boolean {
    const c = key(child, caseInsensitive);
    const p = key(parent, caseInsensitive);
    return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`);
}

/** Where the workspace lands: the picked folder, holding a folder of the workspace's own name, in the picked folder's separators. */
export function moveTarget(source: string, destination: string): string {
    return join2(destination, baseName(source));
}

const MIB = 1024 * 1024;
/** The bytes a copy needs where it lands: its size plus 5% (a filesystem's blocks round every file up), never less than 256 MiB more. */
export function moveNeedBytes(bytes: number): number {
    return Math.ceil(bytes + Math.max(bytes * 0.05, 256 * MIB));
}

/** The plan, or the refusal in words. Nothing is touched to make it: the host measures, this decides. */
export function planMove(input: MovePlanInput): MovePlan {
    const ci = input.caseInsensitive === true;
    if (input.asleep) return { ok: false, target: null, reason: 'This workspace is hibernating. Wake it first, then move it.' };
    const destination = input.destination.trim();
    if (destination === '' || !isAbsolutePath(destination)) return { ok: false, target: null, reason: 'Pick the destination by its full path.' };
    const target = moveTarget(input.source, destination);
    if (isSameOrInside(target, input.source, ci) && isSameOrInside(input.source, target, ci)) return { ok: false, target, reason: `This workspace is already in ${trimEnd(destination)}. Pick another folder or disk.` };
    if (isSameOrInside(destination, input.source, ci)) return { ok: false, target, reason: `${trimEnd(destination)} is inside the workspace itself. Pick a folder outside it.` };
    for (const other of input.otherWorkspaces) {
        if (isSameOrInside(target, other.path, ci)) return { ok: false, target, reason: `${target} is inside the workspace ${other.id} (${other.path}). Pick another folder.` };
        if (isSameOrInside(other.path, target, ci)) return { ok: false, target, reason: `${target} holds the workspace ${other.id} (${other.path}). Pick another folder.` };
    }
    if (!input.destinationExists) return { ok: false, target, reason: `${trimEnd(destination)} does not exist, or is not a folder.` };
    if (input.targetExists && !input.targetEmpty) return { ok: false, target, reason: `${target} already has files in it. Pick another folder, or empty that one first.` };
    const needBytes = moveNeedBytes(input.sizeBytes ?? 0);
    if (input.sizeBytes !== null && input.freeBytes !== null && input.freeBytes < needBytes) {
        return { ok: false, target, reason: `This workspace needs ${bytesWords(needBytes)} and ${trimEnd(destination)} has ${bytesWords(input.freeBytes)} free.` };
    }
    return { ok: true, target, needBytes };
}

/**
 * A path carried by the move: at or inside `from` it is rebased onto `to`, in `to`'s separators; any other path is `null`
 * (left alone). Windows compares without case and reads either slash.
 */
export function rebasePath(path: string, from: string, to: string, caseInsensitive = false): string | null {
    const p = path.replace(/[\\/]+$/, '');
    if (!isSameOrInside(p, from, caseInsensitive)) return null;
    const fromLen = from.replace(/[\\/]+$/, '').length;
    const rest = p.slice(fromLen).replace(/^[\\/]+/, '');
    const base = trimEnd(to);
    if (rest === '') return base;
    const sep = sepOf(base);
    const tail = rest.split(/[\\/]/).join(sep);
    return /[\\/]$/.test(base) ? `${base}${tail}` : `${base}${sep}${tail}`;
}

/**
 * Claude Code's session folder for a working directory (`<config>/projects/<key>/<session>.jsonl`): every character that
 * is not a letter or a digit becomes a dash. `--resume` looks only in the folder of the directory it runs in, so a moved
 * workspace's conversations resume only once their folder is carried to the new path's key.
 */
export function claudeProjectKey(path: string): string {
    return path.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * The git pointers a move breaks: a `.git` file's `gitdir: <path>` (a worktree or a submodule) and a worktree's back-pointer
 * (`.git/worktrees/<name>/gitdir`, a bare path). Rebased when absolute and inside `from`; `null` when nothing changes (a
 * relative pointer, as a submodule's usually is, already moved with the tree). Written in the separators git wrote.
 */
export function rewriteGitPointer(text: string, from: string, to: string, caseInsensitive = false): string | null {
    const m = /^(\s*(?:gitdir:\s*)?)(.*?)(\s*)$/s.exec(text);
    if (!m) return null;
    const [, head = '', value = '', tail = ''] = m;
    if (!isAbsolutePath(value)) return null;
    const rebased = rebasePath(value, from, to, caseInsensitive);
    if (rebased === null) return null;
    const written = value.includes('/') && !value.includes('\\') ? rebased.replace(/\\/g, '/') : rebased;
    return `${head}${written}${tail}`;
}

/** A git config's absolute `worktree = <path>` (an old submodule's `core.worktree`) inside `from`, rebased; every other line kept. `null` = unchanged. */
export function rewriteGitConfigWorktree(text: string, from: string, to: string, caseInsensitive = false): string | null {
    let changed = false;
    const out = text.replace(/^(\s*worktree\s*=\s*)(.+?)(\s*)$/gm, (line, head: string, value: string, tail: string) => {
        if (!isAbsolutePath(value)) return line;
        const rebased = rebasePath(value, from, to, caseInsensitive);
        if (rebased === null) return line;
        changed = true;
        return `${head}${value.includes('/') && !value.includes('\\') ? rebased.replace(/\\/g, '/') : rebased}${tail}`;
    });
    return changed ? out : null;
}

/** A size as a person reads it: `0 B`, `1.5 KB`, `5.0 GB`. */
export function bytesWords(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0))} B`;
    const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
    let v = bytes / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    return `${v.toFixed(1)} ${units[i]}`;
}

/** Each step, as the dialog says it. */
export function movePhaseWords(phase: MovePhase): string {
    switch (phase) {
        case 'draining': return 'Stopping its agents at a safe point, then its terminals, processes, sites and services';
        case 'copying': return 'Copying every file, untracked and ignored ones included';
        case 'verifying': return 'Checking the copy, file by file';
        case 'fixing': return 'Fixing paths: git worktrees and submodules, links, agent conversations';
        case 'switching': return 'Switching Genie to the new folder';
        case 'restarting': return 'Starting its services, processes and agents again';
        case 'trashing': return 'Moving the old folder to the trash';
        case 'rolling-back': return 'Putting everything back where it was';
        case 'done': return 'Moved';
        case 'failed': return 'Not moved';
    }
}

/** What an agent the drain cut mid-turn is told when it starts again in the new folder: carry on, and the paths changed. */
export const resumeAfterMove = (from: string, to: string): string =>
    `Genie stopped you to move this workspace while you were in the middle of a turn, so that turn was cancelled. ` +
    `The workspace is now at ${to} (it was at ${from}); every file came with it, and Genie has resumed this conversation there. ` +
    `Use paths under ${to} from now on. Continue the work you were doing, from where you left off. ` +
    'Check the state of anything you were changing before you carry on — the cancelled step may not have finished.';

/** The same agent, when the move did not happen: it is where it was. */
export const resumeAfterMoveRolledBack = (at: string): string =>
    `Genie stopped you to move this workspace while you were in the middle of a turn, so that turn was cancelled. ` +
    `The move did not happen: the workspace is still at ${at}, and Genie has resumed this conversation there. ` +
    'Continue the work you were doing, from where you left off. ' +
    'Check the state of anything you were changing before you carry on — the cancelled step may not have finished.';
