import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { formatLike } from '../core/envelope-sites.js';
import { splitBom } from './agent-config-files.js';
import { AlreadyThere, ChangedMeanwhile, keepCopy, LeftAlone, readPersonsFile, replacePersonsFile, type Seen } from './persons-file.js';

/**
 * A JSON FILE OF THE PERSON'S THAT GENIE CHANGES (Tynn #1308): a workspace's `project.json`. As persons-file.ts, and what is not a JSON
 * object is LEFT ALONE too: read as an empty one, it would be written back with Genie's part and nothing of theirs.
 */
export type JsonObject = Record<string, unknown>;

/** What the file said when an object was read from it, for `writePersonsJson` to know it by. */
const seenAs = new WeakMap<object, Seen>();

/** The object in it, or null: there is no such file. Fixed words for the rest: a parser's own error quotes the file. */
export async function readPersonsJson(path: string): Promise<JsonObject | null> {
    const seen = await readPersonsFile(path);
    if (seen.text === null) return null;
    let value: unknown;
    try { value = JSON.parse(splitBom(seen.text).body); } catch { throw new LeftAlone(path, 'is not valid JSON'); }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new LeftAlone(path, 'is not a JSON object');
    seenAs.set(value, seen);
    return value as JsonObject;
}

/**
 * Writes `value`. `was`: the object `readPersonsJson` gave, or null when there was no file; it is written only while that still holds.
 * With no `was` it is the copy of project.json Genie keeps beside it, and replaces the one before. `root`: the workspace.
 */
export async function writePersonsJson(root: string, path: string, value: unknown, was?: object | null): Promise<void> {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    if (was === undefined) { await keepCopy(path, text, await realpath(join(root, 'project.json')).catch(() => '')); return; }
    if (was === null) {
        try { await replacePersonsFile(root, path, { bytes: null, text: null }, text); } catch (error) { throw error instanceof ChangedMeanwhile ? new AlreadyThere(path) : error; }
        return;
    }
    const seen = seenAs.get(was);
    if (seen === undefined) throw new Error(`${path} was not read before it is written`);
    // In the layout the person gave it (Tynn #1370).
    const { bom, body } = splitBom(seen.text ?? '');
    await replacePersonsFile(root, path, seen, `${bom}${formatLike(body, value)}`);
}
