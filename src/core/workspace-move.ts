import type { DeckItem } from './deck.js';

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

import { parseTabs, serializeTabs } from './workspace-tabs.js';

export type MovePhase = 'draining' | 'copying' | 'verifying' | 'fixing' | 'switching' | 'restarting' | 'trashing' | 'rolling-back' | 'done' | 'failed' | 'cancelled';
export type MoveStep = Exclude<MovePhase, 'rolling-back' | 'done' | 'failed' | 'cancelled'>;

/**
 * HOW THE FILES GET THERE (Tynn #1140): `copy` to another disk (copied, checked file by file, the original then trashed), or
 * `rename` on the same disk (one atomic rename after the drain: nothing copied, so nothing to check or trash).
 */
export type MoveMethod = 'copy' | 'rename';

/** The steps a move goes through, in order, as the dialog lists them (a copy's). */
export const MOVE_STEPS: readonly MoveStep[] = ['draining', 'copying', 'verifying', 'fixing', 'switching', 'restarting', 'trashing'];

/** The steps of a move by its method: a rename has no file-by-file check and no trash (`null`: not known yet, a copy's). */
export function moveSteps(method: MoveMethod | null): readonly MoveStep[] {
    return method === 'rename' ? MOVE_STEPS.filter((s) => s !== 'verifying' && s !== 'trashing') : MOVE_STEPS;
}

/**
 * Where a move may still be CANCELLED (Tynn #1140): while it drains, copies or checks. Nothing outside the copy has been
 * written yet, so a cancel is the failure's rollback. Once paths are being fixed, the move runs to its end (or its own
 * rollback): a cancel there would race the switch.
 */
export const CANCELLABLE_PHASES: readonly MovePhase[] = ['draining', 'copying', 'verifying'];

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
    /** How the files get there, once decided (Tynn #1140); `null` before. */
    readonly method: MoveMethod | null;
    /** A Cancel now would be taken (Tynn #1140): its phase is one of CANCELLABLE_PHASES and no rename has begun. */
    readonly cancellable: boolean;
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
          /** The destination is on the workspace's own disk, so the move is a rename (Tynn #1140); `null`: not known. */
          readonly sameDisk: boolean | null;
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
    /** The destination is on the same disk (Tynn #1140): a rename, which needs no room for a copy. */
    readonly sameVolume?: boolean;
    /**
     * The REAL paths (Tynn #1143): the source, and the destination's deepest existing folder, with every link (a symlink, a
     * junction) followed and the part that does not exist yet appended. A destination that only LOOKS outside the workspace
     * but leads into it would make the copy recurse into itself. Absent (or `null`): only the text is compared.
     */
    readonly realSource?: string | null;
    readonly realDestination?: string | null;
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
    const realSource = input.realSource ?? null;
    const realDestination = input.realDestination ?? null;
    if (realSource !== null && realDestination !== null) {
        const realTarget = moveTarget(input.source, realDestination);
        if (isSameOrInside(realTarget, realSource, ci) && isSameOrInside(realSource, realTarget, ci)) {
            return { ok: false, target, reason: `This workspace is already in ${trimEnd(destination)}: through a link, it is ${trimEnd(realDestination)}. Pick another folder or disk.` };
        }
        if (isSameOrInside(realDestination, realSource, ci)) {
            return { ok: false, target, reason: `${trimEnd(destination)} leads through a link to ${trimEnd(realDestination)}, which is inside the workspace itself. Pick a folder outside it.` };
        }
    }
    for (const other of input.otherWorkspaces) {
        if (isSameOrInside(other.path, input.source, ci)) return { ok: false, target, reason: `The workspace ${other.id} (${other.path}) is inside this workspace, and Genie would lose track of it. Move or remove ${other.id} first.` };
        if (isSameOrInside(target, other.path, ci)) return { ok: false, target, reason: `${target} is inside the workspace ${other.id} (${other.path}). Pick another folder.` };
        if (isSameOrInside(other.path, target, ci)) return { ok: false, target, reason: `${target} holds the workspace ${other.id} (${other.path}). Pick another folder.` };
    }
    if (!input.destinationExists) return { ok: false, target, reason: `${trimEnd(destination)} does not exist, or is not a folder.` };
    if (input.targetExists && !input.targetEmpty) return { ok: false, target, reason: `${target} already has files in it. Pick another folder, or empty that one first.` };
    const needBytes = moveNeedBytes(input.sizeBytes ?? 0);
    if (input.sameVolume !== true && input.sizeBytes !== null && input.freeBytes !== null && input.freeBytes < needBytes) {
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
        case 'cancelled': return 'Cancelled';
    }
}

/** A step as the dialog says it for this move's method: a rename's "copying" step is the rename. */
export function moveStepWords(step: MoveStep, method: MoveMethod | null): string {
    if (method === 'rename' && step === 'copying') return 'Moving the folder: it is on the same disk, so it is renamed, not copied';
    return movePhaseWords(step);
}

/** What the hibernation stopped that the switch starts again: kept processes, and the terminals it closed (Tynn #1140). */
export interface RuntimeHeld { readonly processes: readonly string[]; readonly terminals?: readonly HeldTerminal[] | undefined }

/**
 * THE STEP A MOVE IS ABOUT TO TAKE, WRITTEN DOWN BEFORE IT TAKES IT (Tynn #1778), so that a host started after a sudden end
 * knows what the one before it was doing:
 *  - `stopping`, `copying`, `renaming`: the files may not all be in the new folder;
 *  - `fixing`: they are (renamed, or copied and checked), and what names the old folder may not be changed yet;
 *  - `switched`: Genie names the new folder; the workspace is to be woken, and a copied one's old folder to go to the trash;
 *  - `back`: it was putting everything back;
 *  - `cut`: it was found cut off, the workspace runs where it was, and an unfinished copy waits for the person's word.
 */
export type MoveRecordStep = 'stopping' | 'copying' | 'renaming' | 'fixing' | 'switched' | 'back' | 'cut';
const RECORD_STEPS: readonly string[] = ['stopping', 'copying', 'renaming', 'fixing', 'switched', 'back', 'cut'];
export interface MoveRecord {
    readonly workspaceId: string;
    readonly source: string;
    readonly target: string;
    /** The folder the person chose, which `target` is in: what Move again moves to. */
    readonly destination: string;
    readonly method: MoveMethod;
    readonly step: MoveRecordStep;
    /** The agents it stopped; `resume`: cut mid-turn. */
    readonly agents: readonly { readonly id: string; readonly name: string; readonly resume: boolean }[];
    readonly held: RuntimeHeld;
    readonly startedAt: number;
    readonly total: { readonly files: number; readonly bytes: number } | null;
}

/** One record as a file holds it, read strictly; `null` = not one. */
export function moveRecordOf(raw: unknown): MoveRecord | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const text = (v: unknown): v is string => typeof v === 'string' && v !== '';
    if (!text(r.workspaceId) || !text(r.source) || !text(r.target) || !text(r.destination) || (r.method !== 'copy' && r.method !== 'rename') || !text(r.step) || !RECORD_STEPS.includes(r.step)) return null;
    const held = (r.held ?? {}) as { processes?: unknown; terminals?: unknown };
    const total = r.total as { files?: unknown; bytes?: unknown } | null | undefined;
    return {
        workspaceId: r.workspaceId, source: r.source, target: r.target, destination: r.destination, method: r.method, step: r.step as MoveRecordStep,
        agents: (Array.isArray(r.agents) ? r.agents as { id?: unknown; name?: unknown; resume?: unknown }[] : []).flatMap((a) => (text(a?.id) && text(a.name) ? [{ id: a.id, name: a.name, resume: a.resume === true }] : [])),
        held: { processes: Array.isArray(held.processes) ? held.processes.filter(text) : [], terminals: Array.isArray(held.terminals) ? held.terminals as HeldTerminal[] : [] },
        startedAt: typeof r.startedAt === 'number' ? r.startedAt : 0,
        total: typeof total?.files === 'number' && typeof total.bytes === 'number' ? { files: total.files, bytes: total.bytes } : null,
    };
}

/** A move that was cut off with an unfinished copy left; `left`: what that holds, `null` = could not be read. */
export interface CutMove { readonly workspaceId: string; readonly source: string; readonly target: string; readonly left: { readonly files: number; readonly bytes: number; /** There is more: the count was not taken to its end. */ readonly atLeast?: true } | null; readonly at: number; /** What Genie does with the copy now. */ readonly doing?: 'comparing' | 'removing'; /** What was pressed for it. */ readonly pressed?: 'again' | 'remove'; /** Why the last press did not remove it. */ readonly refused?: string }
export type CutMoveAnswer = 'again' | 'remove' | 'leave';
export const cutMoveAnswerOf = (option: string): CutMoveAnswer | null => (option === 'again' || option === 'remove' || option === 'leave' ? option : null);
export const CUT_MOVE_DECK_PREFIX = 'genie:workspace-move:';

/** The notice about it: where the workspace is, what is left and how much, and what can be done with it. */
export function cutMoveItem(cut: CutMove, name: string): DeckItem {
    const size = cut.left === null ? '' : `: ${cut.left.atLeast ? 'at least ' : ''}${cut.left.files.toLocaleString('en-US')} ${cut.left.files === 1 ? 'file' : 'files'}, ${bytesWords(cut.left.bytes)}`;
    const copy = `the unfinished copy at ${cut.target}${size}.`;
    const detail = cut.doing === 'comparing' ? `Genie is looking whether ${cut.source} has everything that is in ${copy}`
        : cut.doing === 'removing' ? `${cut.source} has everything. Genie is removing ${copy}`
            : `${cut.refused === undefined ? '' : `${cut.refused} `}Genie stopped before every file was copied. ${name} runs from ${cut.source}, as before. An unfinished copy is at ${cut.target}${size}. Move again removes it and starts from the beginning. Genie removes it only when ${cut.source} has everything that is in it.`;
    const options = [{ id: 'again', label: 'Move again', tone: 'neutral' as const }, { id: 'remove', label: 'Remove the unfinished copy', tone: 'neutral' as const }, { id: 'leave', label: 'Leave it there', tone: 'neutral' as const }];
    const pressed = cut.pressed ?? 'remove';
    return {
        id: `${CUT_MOVE_DECK_PREFIX}${cut.workspaceId}`, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: cut.workspaceId,
        title: `Workspace move cut off: ${name}`, blocking: false, priority: 'normal', at: cut.at,
        answer: { kind: 'inline', options: cut.doing === undefined ? options : options.filter((o) => o.id === pressed) },
        // A large copy takes minutes: the button that was pressed says what Genie is at, in every window.
        ...(cut.doing === undefined ? {} : { press: { option: pressed, words: cut.doing === 'comparing' ? 'Comparing it with the original' : 'Removing the copy' } }),
        forwardedFrom: null,
        detail,
    };
}

export const cutOffWords = (at: string): string => `Genie stopped in the middle of this move. The workspace stays at ${at}.`;
export const TAKEN_UP_NOTE = 'Genie stopped in the middle of this move and finished it when it started again.';
export const cutOffLostWords = (source: string, target: string): string => `Genie stopped in the middle of this move, and finds the workspace neither at ${source} nor at ${target}. If one is on a disk that is not connected, connect it and start Genie again.`;

/** The words a cancelled move ends with. */
export const cancelledWords = (at: string): string => `Cancelled. Nothing was moved: the workspace stays at ${at}.`;

/**
 * CLAUDE CODE'S FOLDER TRUST (Tynn #1140): the `projects` entries of its global config (.claude.json) that a move carries —
 * the workspace's own and each inside it (a repo, a worktree an agent ran in) — each under its rebased path, written in the
 * separators Claude wrote the original key in. An entry already at the new path is never overwritten. Pure: the host reads
 * and writes the file (main/workspace-move-fixups.ts carryClaudeTrust).
 */
export function carryClaudeProjects(projects: Readonly<Record<string, unknown>>, from: string, to: string, caseInsensitive = false): { key: string; from: string }[] {
    const out: { key: string; from: string }[] = [];
    const taken = new Set(Object.keys(projects).map((k) => key(k, caseInsensitive)));
    for (const k of Object.keys(projects)) {
        const rebased = rebasePath(k, from, to, caseInsensitive);
        if (rebased === null) continue;
        const written = k.includes('/') && !k.includes('\\') ? rebased.replace(/\\/g, '/') : rebased;
        const id = key(written, caseInsensitive);
        if (taken.has(id)) continue;
        taken.add(id);
        out.push({ key: written, from: k });
    }
    return out;
}

/** How a terminal was opened, as the terminal host keeps it (never its environment). */
export interface TerminalSpec {
    readonly cwd: string;
    readonly command?: string;
    readonly personal?: boolean;
    /** Counted against the workspace's terminal limit; `false` is Genie's own (a Take Over, a sign-in). */
    readonly limited: boolean;
}

/** A terminal the move's hibernation closed: its id, the folder its shell last reported (or `null`), how it was opened (`null`: taken back after a host restart). */
export interface HeldTerminal {
    readonly id: string;
    readonly cwd: string | null;
    readonly spec: TerminalSpec | null;
}

export interface TerminalReopen { readonly from: string; readonly cwd: string; readonly personal: boolean; readonly limited: boolean }

/**
 * Windows (`caseInsensitive`): a Git Bash shell reports its folder the MSYS way — fancy-term-host's bash hook sends `$PWD`,
 * which Git for Windows writes `/c/Work/orbit` — read here as the drive path it names (`C:\\Work\\orbit`). Elsewhere `/c`
 * is a folder like any other.
 */
function msysToDrive(path: string, windows: boolean): string {
    if (!windows) return path;
    const m = /^\/([A-Za-z])(?:\/(.*))?$/.exec(path);
    if (!m) return path;
    return `${m[1]!.toUpperCase()}:\\${(m[2] ?? '').split('/').filter(Boolean).join('\\')}`;
}

/**
 * WHAT REOPENS, AND WHERE (Tynn #1140; the owner: everything keeps working after a move). Each terminal reopens in the folder
 * its shell was in (last reported, else where it was opened, else the workspace), carried from `from` to `to`; a folder
 * outside the workspace stays as it was. A person's shell reopens as a person's; an agent's terminal that ran a command
 * reopens as a shell there, its command NOT run again (a build or a script is not repeated behind anyone's back); Genie's own
 * terminals (a Take Over of an agent, a sign-in) are not reopened — the agent itself starts again. `from === to`: a move that
 * rolled back, so each reopens where it was.
 */
export function reopenTerminalsPlan(held: readonly HeldTerminal[], from: string, to: string, caseInsensitive = false): { reopen: TerminalReopen[]; notes: string[] } {
    const reopen: TerminalReopen[] = [];
    const notes: string[] = [];
    let system = 0;
    for (const t of held) {
        if (t.spec && !t.spec.limited) { system += 1; continue; }
        const where = msysToDrive(t.cwd ?? t.spec?.cwd ?? from, caseInsensitive);
        const cwd = rebasePath(where, from, to, caseInsensitive) ?? where;
        if (t.spec?.command) notes.push(`The terminal that ran \`${t.spec.command}\` reopened as a shell in ${cwd}; its command was not run again.`);
        reopen.push({ from: t.id, cwd, personal: t.spec ? t.spec.personal === true : true, limited: true });
    }
    if (system > 0) notes.push(`${system === 1 ? 'A Take Over or sign-in terminal was' : `${system} Take Over or sign-in terminals were`} not reopened; open it again from its agent if you need it.`);
    return { reopen, notes };
}

/** The designed tabs with each terminal cell that showed an old terminal showing its reopened one; `null` when nothing changes (or the tabs cannot be read). */
export function retargetTerminalTabs(raw: string, ids: ReadonlyMap<string, string>): string | null {
    const state = parseTabs(raw);
    let changed = false;
    const tabs = state.tabs.map((t) => ({
        ...t,
        cells: t.cells.map((c) => {
            if (!c || c.kind !== 'terminal' || c.ref === null) return c;
            const next = ids.get(c.ref);
            if (next === undefined) return c;
            changed = true;
            return { kind: c.kind, ref: next };
        }),
    }));
    return changed ? serializeTabs({ tabs }) : null;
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
