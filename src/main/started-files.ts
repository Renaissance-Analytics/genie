import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'smol-toml';
import { ALSO_STARTED, namesAlsoStarted } from '../core/agent-settings-place.js';
import { codexConfigFiles, codexManagedFile } from './codex-server-names.js';
import { wordsOf } from './git-files.js';
import { LinkedPlaces } from './linked-places.js';
import { foldersAbove, holdsNothing, partsOf, realPlace, statOf, under } from './real-place.js';

/**
 * THE PLACES THAT ARE NOT CLAUDE CODE'S (Tynn #1145, #1835): what Codex starts something from or follows, and the others of
 * core/agent-settings-place.ts's list. Part of what command-files.ts answers, for an agent's own write and for a file Genie puts there.
 */
export interface StartedPlaces {
    readonly cwd: string;
    /** The folders a session could be in, `cwd` among them. */
    readonly cwds: readonly string[];
    readonly home: string;
    /** The accounts' own Codex folders, as they are now. */
    readonly codexDirs: () => readonly string[];
}

/** Those of the folders that are `folder` or below it. */
export const startedBelow = (folder: string, cwds: readonly string[]): string[] => cwds.filter((cwd) => foldersAbove(cwd).includes(folder));

/** What Codex reads in an account's folder. */
const CODEX_HOME = ['config.toml', 'hooks.json', 'hooks', 'plugins', 'skills', 'rules', 'prompts'];
const CODEX_CONFIGS = ['config.toml', 'hooks.json'];

/** What is there to be read, by a person or a model: a file's name in it starts nothing. */
const PROSE = new Set(['developer_instructions', 'instructions', 'compact_prompt', 'description', 'statusMessage']);

/** Every text in a value but its prose, and each folder it says a program is started in. */
function textsIn(value: unknown, key = ''): { said: string[]; cwds: string[] } {
    if (PROSE.has(key) && typeof value === 'string') return { said: [], cwds: [] };
    if (typeof value === 'string') return key === 'cwd' ? { said: [], cwds: [value] } : { said: [value], cwds: [] };
    const all = typeof value === 'object' && value !== null ? Object.entries(value).map(([k, v]) => textsIn(v, k)) : [];
    return { said: all.flatMap((a) => a.said), cwds: all.flatMap((a) => a.cwds) };
}

export class StartedFiles {
    readonly #places: StartedPlaces;
    /** What is closed to Genie is closed to what the same person starts, so it names nothing. */
    readonly #links = new LinkedPlaces(undefined, holdsNothing);

    constructor(places: StartedPlaces) { this.#places = places; }

    /** By its name, by where each of those places is, through links, and by what Codex's own settings name. `null`: not as far as Genie could look. */
    async has(written: string, real: string): Promise<boolean | null> {
        const seen = [written, real].map((p) => partsOf(p)), { cwd, home } = this.#places;
        // The person's own folder too, where the account's is another: Codex started by hand reads it.
        const codexDirs = [...new Set([...this.#places.codexDirs(), join(home, '.codex')])];
        const placeOf = (path: string): Promise<string> => realPlace(path, holdsNothing), both = async (paths: readonly string[]): Promise<string[][]> => (await Promise.all(paths.flatMap((p) => [p, placeOf(p).catch(() => p)]))).map((p) => partsOf(p));
        const folders = [...new Set(this.#places.cwds.flatMap(foldersAbove))];
        // An account's folder that is above the workspace, as a person's own is: what Codex reads in it, and not its records and worktrees.
        const homes = await both(codexDirs), within = [...await both([cwd]), ...homes].sort((a, b) => b.length - a.length);
        // A name counts below the folder a session is in; elsewhere on the disk it is the whole path's, but for an account's own folder.
        if (seen.some((p) => namesAlsoStarted(within.map((f) => under(p, f)).find((below) => below !== null) ?? p))) return true;
        const places = [...folders.flatMap((f) => ALSO_STARTED.map((name) => join(f, name))).filter((p) => !homes.some((h) => h.join('/') === partsOf(p).join('/'))), ...codexDirs.flatMap((h) => CODEX_HOME.map((name) => join(h, name)))];
        const { places: linked, all } = await this.#links.of(places);
        const inside = [...places, ...await Promise.all(places.map((p) => placeOf(p).catch(() => p))), ...linked].map((p) => partsOf(p));
        if (seen.some((p) => inside.some((place) => under(p, place) !== null))) return true;
        // Each with the folders a session that reads it can be in, as in command-files.ts.
        const configs = new Map<string, readonly string[]>(folders.flatMap((f) => CODEX_CONFIGS.map((name) => [join(f, '.codex', name), startedBelow(f, this.#places.cwds)] as const)));
        for (const file of codexDirs.flatMap((h) => [...CODEX_CONFIGS.map((name) => join(h, name)), ...codexConfigFiles(cwd, h), codexManagedFile(h)])) configs.set(file, this.#places.cwds);
        const named = (await Promise.all([...configs].map(([file, cwds]) => this.#names(file, cwds)))).flat();
        const files = [...named, ...await Promise.all(named.map((f) => placeOf(f).catch(() => f)))].map((f) => partsOf(f));
        if (seen.some((p) => files.some((f) => f.length === p.length && under(p, f) !== null))) return true;
        return all ? false : null;
    }

    /** The files one of Codex's settings files names, from each folder it could mean. */
    async #names(file: string, started: readonly string[]): Promise<string[]> {
        const { home } = this.#places;
        if (!(await statOf(file, holdsNothing))?.isFile()) return [];
        const text = (await readFile(file, 'utf8').catch((e: unknown) => { if (holdsNothing(e)) return ''; throw e; })).replace(/^\uFEFF/, '');
        let read: unknown;
        // One that cannot be read starts nothing.
        try { read = file.endsWith('.json') ? JSON.parse(text) : parse(text); } catch { return []; }
        const { said, cwds } = textsIn(read);
        const at = (w: string): string => w.replace(/^(?:~|\$\{?HOME\}?|%USERPROFILE%)(?=[\\/])/, () => home);
        const words = [...new Set(said.flatMap((s) => [s, ...wordsOf(s)]))].filter((w) => w !== '' && !w.startsWith('-') && !w.includes('\0')).map(at);
        const bases = [...started, dirname(file)], from = [...bases, ...cwds.flatMap((c) => bases.map((b) => resolve(b, at(c))))];
        return [...new Set(from.flatMap((base) => words.map((w) => resolve(base, w))))];
    }
}
