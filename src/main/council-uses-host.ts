import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isManifest, readFolder, type Reading } from '../core/council-uses.js';
import { listRepos } from '../core/repo-registry.js';

/**
 * THE MANIFESTS AND LOCKFILES OF A WORKSPACE (Tynn #1442), read and never run: all of its repositories, each time a vote starts, so
 * nobody keeps a list. Installed packages are not looked into, no link is followed, and nothing outside the workspace is read,
 * whatever its project.json names. What a limit or a fault kept Genie from seeing is said (`unread`), and its member is asked.
 */
export const LIMITS = { bytes: 40_000_000, files: 2_000, folders: 20_000, depth: 12 };
/** What a package manager put there. */
const INSTALLED = new Set(['node_modules', 'bower_components', 'site-packages', '__pycache__', 'venv']);
/** The same, or what a program made, where it is beside a manifest; `packages/build` is a package like the others there. */
const MADE = new Set(['vendor', 'dist', 'build']);
const NOT_READ = 'could not be read', NOT_INSIDE = 'is not a folder inside the workspace';
const REPOS = 'repos';

/** What was read of each folder, and of which files: used again while none of them has changed. */
export type Kept = Map<string, { readonly of: string; readonly reading: Reading }>;

export async function readUses(folder: string, limits: Partial<typeof LIMITS> = {}, kept: Kept = new Map()): Promise<Reading> {
    const { bytes, files, folders, depth } = { ...LIMITS, ...limits };
    const all: { makes: Reading['makes'][number][]; uses: Reading['uses'][number][]; unread: Reading['unread'][number][] } = { makes: [], uses: [], unread: [] };
    const unread = (file: string, why: string): void => { all.unread.push({ file, why }); };
    let root: string;
    try { root = await realpath(folder); } catch { return { ...all, unread: [{ file: 'its folder', why: 'is not there' }] }; }
    let looked = 0, taken = 0, stopped = false;
    const stop = (why: string): void => { if (!stopped) { stopped = true; unread('its workspace', why); } };
    const done = new Set<string>();

    /** A folder and what is under it, down to `left` levels. Whether anything is in it at all. */
    const walk = async (start: string, down: number): Promise<boolean> => {
        const waits: { at: string; left: number }[] = [{ at: start, left: down }];
        let any = false;
        for (let next = waits.shift(); next && !stopped; next = waits.shift()) {
            const { at, left } = next;
            if (done.has(at)) { any = true; continue; }
            done.add(at);
            if ((looked += 1) > folders) { stop(`has more than ${folders} folders`); break; }
            let entries;
            try { entries = await readdir(join(root, at), { withFileTypes: true }); } catch { unread(at || 'its folder', NOT_READ); continue; }
            if (at === start) any = entries.some((e) => e.name !== '.git');
            const found = new Map<string, string>(), project = entries.some((e) => isManifest(e.name, at));
            for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
                const place = at === '' ? e.name : `${at}/${e.name}`;
                // No link is followed: it can lead out of the workspace, or round in a circle.
                if (e.isDirectory()) {
                    if (INSTALLED.has(e.name) || (project && MADE.has(e.name)) || e.name.startsWith('.')) continue;
                    if (left > 0) waits.push({ at: place, left: left - 1 });
                    else if (down > 0 || depth === 0) stop(`has folders more than ${depth} deep`);
                    continue;
                }
                // (Of a workspace that holds repositories, what else lies in its top folder is not looked into, link or not.)
                if (e.isSymbolicLink() && down > 0 && !isManifest(e.name, at) && !INSTALLED.has(e.name) && !(project && MADE.has(e.name)) && !e.name.startsWith('.')) {
                    const to = await leadsTo(root, place);
                    // One that leads nowhere may be anything, but among the repositories it was one.
                    if (to === 'outside' || (to === 'nowhere' && at === REPOS)) unread(place, NOT_INSIDE);
                    continue;
                }
                if (!isManifest(e.name, at)) continue;
                if (!e.isFile()) { unread(place, 'is a link, which Genie does not follow'); continue; }
                if ((taken += 1) > files) { stop(`has more than ${files} manifests and lockfiles`); break; }
                try {
                    const is = await lstat(join(root, place));
                    if (is.size > bytes) unread(place, `is larger than ${bytes} bytes`); else found.set(e.name, `${e.name} ${is.size} ${is.mtimeMs} ${is.ctimeMs}`);
                } catch { unread(place, NOT_READ); }
            }
            const key = join(root, at), of = [...found.values()].join('/');
            let r = kept.get(key)?.of === of ? kept.get(key)!.reading : null;
            if (r === null) {
                const sources = new Map<string, string>();
                let all = true;
                for (const name of found.keys()) try { sources.set(name, await readFile(join(key, name), 'utf8')); } catch { all = false; unread(at === '' ? name : `${at}/${name}`, NOT_READ); }
                r = readFolder(at, sources);
                if (all && found.size) kept.set(key, { of, reading: r });
            }
            all.makes.push(...r.makes); all.uses.push(...r.uses); all.unread.push(...r.unread);
        }
        return any;
    };

    /** The repositories nobody registered. A link among them is read where it leads, when that is in the workspace. */
    const walkBeside = async (): Promise<void> => {
        const to = await leadsTo(root, REPOS);
        if (to === 'nowhere' && !(await lstat(join(root, REPOS)).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT'))) return;
        if (typeof to === 'string') { unread(REPOS, NOT_INSIDE); return; }
        let entries;
        try { entries = await readdir(join(root, to.at), { withFileTypes: true }); } catch { unread(REPOS, NOT_READ); return; }
        for (const e of entries) {
            const place = `${REPOS}/${e.name}`;
            if (e.isDirectory()) await walk(`${to.at}/${e.name}`, depth);
            else if (e.isSymbolicLink()) {
                const inside = await leadsTo(root, `${to.at}/${e.name}`);
                if (typeof inside === 'object') await walk(inside.at, depth); else if (inside !== 'file') unread(place, NOT_INSIDE);
            }
        }
    };

    let manifest: Record<string, unknown> | null = null;
    try { manifest = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as Record<string, unknown>; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unread('project.json', 'cannot be read, so Genie does not know its repositories'); }
    const repos = manifest && typeof manifest === 'object' ? listRepos(manifest).map((r) => r.path.replace(/[\x5c]/g, '/').replace(/^[.][/]|[/]$/g, '')) : [];
    const own = repos.filter((p) => p !== '.' && p !== '');
    for (const path of own) {
        const inside = await placeIn(root, path);
        if (inside === null) { unread(path, NOT_INSIDE); continue; }
        if (!(await walk(inside, depth))) unread(path, 'is not checked out');
    }
    // A workspace that holds repositories has work of its own in its top folder only; the rest is scratch, or a repository nobody registered.
    if (own.length && own.length === repos.length) {
        await walk('', 0);
        await walkBeside();
    } else await walk('', depth);
    return all;
}

/** `path` as the workspace names it, when it is a folder of its own inside it: no link on the way, and not above. */
async function placeIn(root: string, path: string): Promise<string | null> {
    if (isAbsolute(path) || path.split('/').includes('..')) return null;
    const to = await leadsTo(root, path);
    return typeof to === 'string' ? null : to.at;
}

/** Where a place of the workspace leads once every link is gone: a folder in it (`at`), one that is not (the workspace itself is not one in it), a file, or nowhere Genie can see. */
async function leadsTo(root: string, path: string): Promise<{ readonly at: string } | 'outside' | 'file' | 'nowhere'> {
    try {
        const real = await realpath(join(root, path)), at = relative(root, real);
        if (!(await lstat(real)).isDirectory()) return 'file';
        return at === '' || at.startsWith('..') || isAbsolute(at) ? 'outside' : { at: at.split(sep).join('/') };
    } catch { return 'nowhere'; }
}

/** What each of these agents' workspaces makes and uses: `folderOf` is where an agent works, or null. One workspace is read once, however many of them are in it. */
export function councilUses(folderOf: (agent: string) => string | null, readOne: (folder: string) => Promise<Reading> = (folder) => readUses(folder)): (agents: readonly string[]) => Promise<ReadonlyMap<string, Reading>> {
    return async (agents) => {
        const read = new Map<string, Reading>(), out = new Map<string, Reading>();
        for (const agent of agents) {
            const folder = folderOf(agent);
            if (folder === null) { out.set(agent, { makes: [], uses: [], unread: [{ file: 'its workspace', why: 'is not on this computer' }] }); continue; }
            if (!read.has(folder)) read.set(folder, await readOne(folder).catch((): Reading => ({ makes: [], uses: [], unread: [{ file: 'its workspace', why: NOT_READ }] })));
            out.set(agent, read.get(folder)!);
        }
        return out;
    };
}
