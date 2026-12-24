import { randomUUID } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { access, chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { renameOver } from '../core/atomic-rename.js';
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
    /** `why` reads after the file's name. */
    constructor(readonly file: string, readonly why: string) { super(`${basename(file)} ${why}. Genie left it as it is.`); }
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

/** Its bytes; null: there is none. Thrown (LeftAlone) when it cannot be read. */
export async function bytesOf(path: string): Promise<Buffer | null> {
    for (let attempt = 0; ; attempt += 1) {
        try { return await readFile(path); } catch (error) {
            const code = codeOf(error);
            if (code === 'ENOENT') return null;
            if (process.platform === 'win32' && HELD.has(code) && attempt < HELD_DELAYS_MS.length && !(await stat(path).then((s) => s.isDirectory(), () => false))) {
                await new Promise<void>((done) => { setTimeout(done, HELD_DELAYS_MS[attempt]!); });
                continue;
            }
            throw new LeftAlone(path, code === 'EISDIR' || await stat(path).then((s) => s.isDirectory(), () => false) ? 'is not a file' : `could not be read (${code})`);
        }
    }
}

/** Its text with the mark at its start, if it has one. */
function textOf(path: string, bytes: Buffer): string {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new LeftAlone(path, 'is not UTF-8 text'); }
    if (text.includes(String.fromCharCode(0))) throw new LeftAlone(path, 'is not UTF-8 text');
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
    try { bytes = readFileSync(path); } catch (error) { if (isGone(error)) return null; throw new LeftAlone(path, `could not be read (${codeOf(error)})`); }
    return textOf(path, bytes);
}

/** Where it really is: a link inside the workspace is followed, so it stays a link; one that leads out is not. */
async function realTarget(root: string, path: string): Promise<string> {
    let inside: string;
    try { inside = confinePathSync(root, relative(root, path), 'it was not touched'); } catch { throw new LeftAlone(path, 'leads out of the workspace'); }
    try { return await realpath(inside); } catch (error) {
        if (!isGone(error)) throw new LeftAlone(path, `could not be read (${codeOf(error)})`);
        return join(await realpath(dirname(inside)).catch(() => dirname(inside)), basename(inside));
    }
}

const turns = new Map<string, Promise<unknown>>();
/** One at a time for each `key`, in order. A failure stops nothing that follows. */
export function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const id = process.platform === 'linux' ? key : key.toLowerCase();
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
    } else await mkdir(dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
        await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' });
        if (mode !== null) await chmod(temp, mode);
        // Asked before each try: on Windows a held file is waited for, and it may be the person saving it.
        await renameOver(temp, target, { rename: async (from, to) => { if (!(await still())) throw new ChangedMeanwhile(target); await rename(from, to); } });
    } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error instanceof LeftAlone ? error : new LeftAlone(target, `could not be written (${codeOf(error)})`);
    }
}

/** Writes `text` in place of what was `seen`, if that is still what is there; else ChangedMeanwhile. `root`: the workspace. */
export async function replacePersonsFile(root: string, path: string, seen: Seen, text: string): Promise<void> {
    const target = await realTarget(root, path);
    await inTurn(target, () => replaceWhole(target, seen, text));
}

/** `change` is given its text ('' when there is no file) and returns what it is to be, or null for "leave it". Whether it was written. */
export async function changePersonsFile(root: string, path: string, change: (before: string) => string | null): Promise<boolean> {
    const target = await realTarget(root, path);
    return inTurn(target, async () => {
        for (let attempt = 1; ; attempt += 1) {
            const seen = await readPersonsFile(target);
            const next = change(seen.text ?? '');
            if (next === null || next === seen.text) return false;
            try { await replaceWhole(target, seen, next); return true; } catch (error) {
                if (!(error instanceof ChangedMeanwhile) || attempt >= CHANGE_TRIES) throw error;
            }
        }
    });
}
