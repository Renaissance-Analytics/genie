import type { Stats } from 'node:fs';
import { readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

/** Which file a path means, and how two paths are compared (Tynn #1192). */

export const absent = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(String((e as { code?: unknown } | null)?.code));

/** Not there, or closed to the person Genie runs as, or no text its reader takes: a program that person starts gets nothing from it either. */
export const holdsNothing = (e: unknown): boolean => absent(e) || e instanceof SyntaxError || ['EACCES', 'EPERM'].includes(String((e as { code?: unknown } | null)?.code));

/** Which errors mean that there is nothing: {@link absent}'s, unless told otherwise. */
export type Gone = (e: unknown) => boolean;

export const statOf = (path: string, gone: Gone = absent): Promise<Stats | null> => stat(path).catch((e: unknown) => { if (gone(e)) return null; throw e; });

/** The path's parts, to compare: Windows also reads `name.`, `name ` and `name::$DATA` as `name`. */
export function partsOf(path: string, platform: string = process.platform): string[] {
    const parts = (platform === 'win32' ? path.replace(/^[\\/]{2}\?[\\/]/, '') : path).split(platform === 'win32' ? /[\\/]+/ : /\/+/).filter((p) => p !== '');
    return parts.map((p, i) => (platform !== 'win32' || (i === 0 && /^[a-z]:$/i.test(p)) ? p : p.replace(/:.*$/, '').replace(/[. ]+$/, '')).toLowerCase());
}

/** What is left of a path below that folder; null when it is not in it. */
export const under = (parts: readonly string[], folder: readonly string[]): readonly string[] | null => (folder.length > 0 && folder.every((p, i) => parts[i] === p) ? parts.slice(folder.length) : null);

/** Where a write to that path ends up, although the file, its folder or what a link names need not exist yet. */
export async function realPlace(path: string, gone: Gone = absent): Promise<string> {
    let at = path;
    const rest: string[] = [];
    for (let i = 0; i < 100; i++) {
        try { return join(await realpath(at), ...rest); } catch (e) { if (!gone(e)) throw e; }
        const link = await readlink(at).catch(() => null);
        if (link !== null) { at = resolve(await realpath(dirname(at)), link); continue; }
        if (dirname(at) === at) return join(at, ...rest);
        rest.unshift(basename(at));
        at = dirname(at);
    }
    throw new Error('the path goes on without end');
}

/** The folder, and each one above it. */
export function foldersAbove(folder: string): string[] {
    const folders = [folder];
    while (dirname(folders.at(-1)!) !== folders.at(-1)) folders.push(dirname(folders.at(-1)!));
    return folders;
}
