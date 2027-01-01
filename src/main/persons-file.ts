import { randomUUID } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { access, chmod, lstat, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, normalize, relative } from 'node:path';
import { renameOver } from '../core/atomic-rename.js';
import { TRY_AGAIN, type FileHelp } from '../core/file-help.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * A FILE OF THE PERSON'S THAT GENIE ADDS TO OR REWRITES (Tynn #1307): `.gitignore`, AGENTS.md, CLAUDE.md, RULES.md. What they wrote
 * in it is never lost to Genie:
 *
 * - Only a file that is not there is empty. One that cannot be read, is not UTF-8 text or is no file is LEFT ALONE, and that is thrown
 *   with why.
 * - It is written whole or not at all: beside it, then moved over it. So nobody, git and Genie's other jobs included, ever reads half.
 * - It is read again right before that. Somebody changed it meanwhile = nothing is written, and the change is made again on what
 *   they wrote (`changePersonsFile`, a few times, then it is left alone).
 * - One change at a time for a file, by its real path, IN THIS PROCESS. Whoever else writes it (the person's editor, git, a second
 *   Genie) shares no turn with it; what is left open to them is the instant between that last read and the move.
 */
export class LeftAlone extends Error {
    /** Where, and what to do about it: on the Agent files card (Tynn #1779). */
    readonly help: FileHelp;
    /** `why` reads after the file's name. `stays`: it is the file itself, so the same again ends the same. */
    constructor(readonly file: string, readonly why: string, readonly stays = false) {
        super(`${basename(file)} ${why}. Genie left it as it is.`);
        this.help = { path: normalize(file), todo: toDo(why) };
    }
}
/** Somebody else changed it since it was read. */
export class ChangedMeanwhile extends LeftAlone {
    constructor(file: string) { super(file, 'kept changing while Genie looked at it'); }
}

/** Genie was to make it, and there is one. */
export class AlreadyThere extends LeftAlone {
    constructor(file: string) { super(file, 'is there already'); }
}

/** It was left alone: the refusal the person reads (Tynn #1308), in `words` around why. Anything else is thrown on. */
export function leftAsItIs(error: unknown, words: (why: string) => string = (why) => why): { ok: false; reason: string } {
    if (error instanceof LeftAlone) return { ok: false, reason: words(error.message) };
    throw error;
}

/** How often a change is made again on what somebody else just wrote. */
export const CHANGE_TRIES = 5;
/** A file another program holds for a moment, on Windows (atomic-rename.ts): tried again this much later each time. */
const HELD_DELAYS_MS: readonly number[] = [40, 120, 300];
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'an error';
const isGone = (error: unknown): boolean => codeOf(error) === 'ENOENT';

/** WHY IT COULD NOT BE READ OR WRITTEN, IN THE PERSON'S WORDS (Tynn #1308), after the file's name. The code is for the log only (`couldNotBe`). */
export function whyNot(done: 'read' | 'written', error: unknown, platform: NodeJS.Platform = process.platform): string {
    const code = codeOf(error);
    // Windows answers these when a file is moved over one that another program holds.
    const held = platform === 'win32' && (code === 'EPERM' || code === 'EACCES') && (error as NodeJS.ErrnoException).syscall === 'rename';
    const why = held || code === 'EBUSY' || code === 'ETXTBSY' ? 'another program is using it'
        : code === 'EPERM' || code === 'EACCES' ? `Genie is not allowed to ${done === 'read' ? 'read' : 'write'} it`
        : code === 'ENOSPC' || code === 'EDQUOT' ? 'the disk is full'
        : code === 'EROFS' ? 'the disk is read-only'
        : null;
    return `could not be ${done}${why === null ? '' : ` because ${why}`}`;
}

/** What a person does about each reason, by how it ends; the first that fits. */
const TO_DO: ReadonlyArray<readonly [end: string, todo: string]> = [
    ['another program is using it', 'Close the program that uses it'],
    ['is not allowed to read it', 'Let your account read it'],
    ['is not allowed to write it', 'Let your account write there'],
    ['the disk is full', 'Make room on that disk'],
    ['the disk is read-only', 'Make that disk writable'],
    ['is read-only', 'Make it writable'],
    ['is a file where a folder has to be', 'Rename or move that file'],
    ['is a link that leads to no folder', 'Put a folder there instead of that link'],
    ['a folder has its name', 'Rename or move that folder'],
    ['is not a file', 'Rename or move what has its name'],
    ['is not UTF-8 text', 'Save it as UTF-8 text'],
    ['is not valid JSON', 'Correct what is in it'],
    ['leads out of the workspace', 'Put a file of this workspace there'],
    ['while Genie looked at it', 'Wait until nothing else changes it'],
];
/** What to do, from why (`whyNot`, LeftAlone). */
export function toDo(why: string): string {
    const known = TO_DO.find(([end]) => why.endsWith(end));
    return known ? `${known[1]}, then press Sync now.` : TRY_AGAIN;
}

/** What stands where the file, or a folder above it, has to be (Tynn #1779); null: nothing seen there. `path` is the thing in the way. */
async function inTheWay(path: string, code: string): Promise<{ path: string; why: string } | null> {
    if (code === 'EISDIR') return { path, why: 'a folder has its name' };
    if (code !== 'EEXIST' && code !== 'ENOTDIR') return null;
    for (let at = dirname(path); at !== dirname(at); at = dirname(at)) {
        const is = await lstat(at).catch(() => null);
        if (is === null) continue;
        if (is.isFile()) return { path: at, why: `“${basename(at)}” is a file where a folder has to be` };
        if (is.isSymbolicLink() && !(await stat(at).then((s) => s.isDirectory(), () => false))) return { path: at, why: `“${basename(at)}” is a link that leads to no folder` };
        return null;
    }
    return null;
}

/** What the log said last of a file that could not be read or written: said again once that has changed, not at every try. */
const logged = new Map<string, { readonly line: string; /** Said by `saidInWords` of a write: only a write that went well ends it, a read does not. */ readonly untilWritten: boolean }>();
const wentWell = (done: 'read' | 'written', path: string): void => { if (done === 'written' || logged.get(path)?.untilWritten !== true) logged.delete(path); };
/** `whyNot`, with the code in the log. */
export function couldNotBe(done: 'read' | 'written', path: string, error: unknown, untilWritten = false): string {
    const line = `[persons-file] ${path} could not be ${done}: ${codeOf(error)}`;
    if (logged.get(path)?.line !== line) { logged.set(path, { line, untilWritten }); console.error(line); }
    return whyNot(done, error);
}

/** A file of Genie's own, read or written as `run` does it: an error of the system's is thrown as its name and why, the code in the log. */
export async function saidInWords<T>(done: 'read' | 'written', path: string, run: () => Promise<T>, words = (why: string): Error => new Error(`${basename(path)} ${why}.`)): Promise<T> {
    try { const got = await run(); wentWell(done, path); return got; } catch (error) {
        if (typeof (error as NodeJS.ErrnoException | null)?.code !== 'string') throw error;
        const plain = couldNotBe(done, path, error, done === 'written');
        const blocked = await inTheWay(path, codeOf(error));
        const why = blocked === null ? plain : `could not be ${done} because ${blocked.why}`;
        throw Object.assign(words(why), { help: { path: normalize(blocked?.path ?? path), todo: toDo(why) } satisfies FileHelp });
    }
}

const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false);

/** Its bytes. One that another program holds for a moment, on Windows, is tried again a few times; what is thrown is the last try's. */
export async function readWhenLetGo(path: string, { read = readFile as (path: string) => Promise<Buffer>, platform = process.platform }: { readonly read?: (path: string) => Promise<Buffer>; readonly platform?: NodeJS.Platform } = {}): Promise<Buffer> {
    for (let attempt = 0; ; attempt += 1) {
        try { return await read(path); } catch (error) {
            if (platform !== 'win32' || !HELD.has(codeOf(error)) || attempt >= HELD_DELAYS_MS.length || await isFolder(path)) throw error;
            await new Promise<void>((done) => { setTimeout(done, HELD_DELAYS_MS[attempt]!); });
        }
    }
}

/** Its bytes; null: there is none. Thrown (LeftAlone) when it cannot be read. */
export async function bytesOf(path: string): Promise<Buffer | null> {
    try { const bytes = await readWhenLetGo(path); wentWell('read', path); return bytes; } catch (error) {
        const code = codeOf(error);
        if (code === 'ENOENT') return null;
        if (code === 'EISDIR' || await isFolder(path)) throw new LeftAlone(path, 'is not a file', true);
        throw new LeftAlone(path, couldNotBe('read', path, error));
    }
}

/** Its text with the mark at its start, if it has one. */
function textOf(path: string, bytes: Buffer): string {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new LeftAlone(path, 'is not UTF-8 text', true); }
    if (text.includes(String.fromCharCode(0))) throw new LeftAlone(path, 'is not UTF-8 text', true);
    return text;
}

/** A file as it was read, for `replacePersonsFile` to know it by; null: there was none. */
export interface Seen { readonly bytes: Buffer | null; readonly text: string | null }

export async function readPersonsFile(path: string): Promise<Seen> {
    const bytes = await bytesOf(path);
    return { bytes, text: bytes === null ? null : textOf(path, bytes) };
}

/** Its text, for a caller that cannot wait: one that is held is not tried again. */
export function readPersonsFileSync(path: string): string | null {
    let bytes: Buffer;
    try { bytes = readFileSync(path); wentWell('read', path); } catch (error) {
        if (isGone(error)) return null;
        throw new LeftAlone(path, codeOf(error) === 'EISDIR' ? 'is not a file' : couldNotBe('read', path, error));
    }
    return textOf(path, bytes);
}

/** Where it really is: a link inside the workspace is followed, so it stays a link; one that leads out is not. */
async function realTarget(root: string, path: string): Promise<string> {
    let inside: string;
    try { inside = confinePathSync(root, relative(root, path), 'it was not touched'); } catch { throw new LeftAlone(path, 'leads out of the workspace'); }
    try { return await realpath(inside); } catch (error) {
        if (!isGone(error)) throw new LeftAlone(path, couldNotBe('read', path, error));
        return join(await realpath(dirname(inside)).catch(() => dirname(inside)), basename(inside));
    }
}

const turns = new Map<string, Promise<unknown>>();
/** Whose turn it is, by its real path. */
const turnOf = (path: string): string => (process.platform === 'linux' ? path : path.toLowerCase());
/** One at a time for each `key`, in order. A failure stops nothing that follows. */
export function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const id = turnOf(key);
    const next = (turns.get(id) ?? Promise.resolve()).then(run, run);
    const kept = next.catch(() => undefined).finally(() => { if (turns.get(id) === kept) turns.delete(id); });
    turns.set(id, kept);
    return next;
}

/** `target` is a real path, and this is its turn. */
async function replaceWhole(target: string, seen: Seen, text: string): Promise<void> {
    const still = async (): Promise<boolean> => {
        const now = await bytesOf(target);
        return now === null || seen.bytes === null ? now === seen.bytes : now.equals(seen.bytes);
    };
    if (!(await still())) throw new ChangedMeanwhile(target);
    let mode: number | null = null;
    if (seen.bytes !== null) {
        const is = await stat(target);
        if (!is.isFile()) throw new LeftAlone(target, 'is not a file');
        // Moving a file over it would not ask: read-only is the person's word.
        await access(target, constants.W_OK).catch(() => { throw new LeftAlone(target, 'is read-only'); });
        mode = is.mode & 0o7777;
    }
    const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
        // No folder is made for it: the workspace's own, gone meanwhile, would be made again, empty (Tynn #1490).
        await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' });
        if (mode !== null) await chmod(temp, mode);
        // Asked before each try: on Windows a held file is waited for, and it may be the person saving it.
        await renameOver(temp, target, { rename: async (from, to) => { if (!(await still())) throw new ChangedMeanwhile(target); await rename(from, to); } });
    } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error instanceof LeftAlone ? error : new LeftAlone(target, couldNotBe('written', target, error));
    }
}

/** Writes `text` in place of what was `seen`, if that is still what is there; else ChangedMeanwhile. `root`: the workspace. */
export async function replacePersonsFile(root: string, path: string, seen: Seen, text: string): Promise<void> {
    const target = await realTarget(root, path);
    await inTurn(target, () => replaceWhole(target, seen, text));
}

/**
 * `change` is given its text ('' when there is no file; `there` says which) and returns what it is to be, or null for "leave it". Whether
 * it was written. `target`: its real path, whose turn this is.
 */
export async function changePersonsFile(root: string, path: string, change: (before: string, there: boolean, target: string) => string | null | Promise<string | null>): Promise<boolean> {
    return changeAt(await realTarget(root, path), change);
}

/**
 * Keeps a copy of a workspace's project.json at `path`, beside it. A link there is never followed, wherever it leads: what it leads to is
 * another file of the person's, and the copy would be written over it. `original`: project.json's real path, whose turn the caller may
 * have; the copy is never asked for in that same turn, which would wait for itself.
 */
export async function keepCopy(path: string, text: string, original: string): Promise<void> {
    const target = join(await realpath(dirname(path)), basename(path));
    const there = await lstat(target).catch((error: unknown) => { if (isGone(error)) return null; throw new LeftAlone(path, couldNotBe('read', path, error)); });
    if (there?.isSymbolicLink()) throw new LeftAlone(path, 'is a link, so no copy of project.json can be kept there');
    if (turnOf(target) === turnOf(original)) throw new LeftAlone(path, 'is where project.json itself is kept, so no copy of it can be kept there');
    await changeAt(target, () => text);
}

/** `target` is a real path. */
function changeAt(target: string, change: (before: string, there: boolean, target: string) => string | null | Promise<string | null>): Promise<boolean> {
    return inTurn(target, async () => {
        for (let attempt = 1; ; attempt += 1) {
            const seen = await readPersonsFile(target);
            const next = await change(seen.text ?? '', seen.text !== null, target);
            if (next === null || next === seen.text) return false;
            try { await replaceWhole(target, seen, next); return true; } catch (error) {
                if (!(error instanceof ChangedMeanwhile) || attempt >= CHANGE_TRIES) throw error;
            }
        }
    });
}
