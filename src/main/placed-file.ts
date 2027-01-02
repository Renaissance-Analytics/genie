import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { AGENT_SETTINGS_WORDS, namesStartedPlace } from '../core/agent-settings-place.js';
import { namesGitFolder } from '../core/git-folder.js';
import { listRepos } from '../core/repo-registry.js';
import { CommandFiles, GIT_FILE_WORDS, LINKS_WORDS, STARTED_WORDS, UNPLACED_WORDS } from './command-files.js';
import { genieRoot, legacyProviderHomes, userHome } from './paths.js';
import { foldersAbove, holdsNothing, partsOf, realPlace, under } from './real-place.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * A FILE GENIE PUTS INTO A WORKSPACE WITH NOBODY TO ASK (Tynn #832, #1145): whether its place is one that something is started or
 * configured from. An agent's own write is looked up the same way and then asked about (command-files.ts); here it is refused.
 *
 * Looked up for every folder a session or git could be in: each from the file's own up to the workspace's root, and the workspace's
 * repos as its project.json lists them; and for every account of this Genie. Not looked up: a repo or worktree the workspace does
 * not list and the file is not in, and what a script that is named starts in turn.
 */
export interface AgentHomes {
    /** The accounts' own folders, the main one's too. */
    readonly claude: readonly string[];
    readonly codex: readonly string[];
}
export const mainHomes = (): AgentHomes => { const { claude, codex } = legacyProviderHomes(); return { claude: [claude], codex: [codex] }; };

/** The same for command-files.ts, asked for at each look. */
export const accountFolders = (homes?: () => AgentHomes) => (homes ? { configDirs: () => homes().claude, codexDirs: () => homes().codex } : {});

/** Why not, and what to do instead. */
export interface PlaceRefusal { readonly why: string; readonly instead: string }

export const ANOTHER_FOLDER = 'Choose another folder of the workspace.';
const INSTEAD: Readonly<Record<string, string>> = {
    [LINKS_WORDS]: 'Put the file there yourself, or remove a link in those folders that leads to a very large folder.',
    [UNPLACED_WORDS]: 'Try again in a moment, or put the file there yourself.',
};

/** A repo's or a bare repo's git folder (HEAD, objects, refs), or a worktree's (HEAD, commondir), by what is in it. */
function isGitDir(dir: string): boolean {
    const has = (name: string) => existsSync(join(dir, name));
    return has('HEAD') && ((has('objects') && has('refs')) || has('commondir'));
}

/** What is done with the file, as a refusal says it. */
export interface PlacedWords { readonly does: string; readonly nothing: string; readonly end: string }
const MOVES: PlacedWords = { does: 'moves no file there', nothing: 'nothing was moved', end: 'Nothing was moved' };
export const SAVES: PlacedWords = { does: 'saves no attachment there', nothing: 'choose a place in the workspace. Nothing was written', end: 'Nothing was written' };
export const NOTES: PlacedWords = { does: 'saves no note there', nothing: 'put a folder of the workspace there. Nothing was written', end: 'Nothing was written' };

/** `folder` (absolute, inside `root` as written) may take a file, as it is on the disk now; throws, in words, when it may not. */
export function openFolder(root: string, folder: string, given: string, words: PlacedWords = MOVES): void {
    confinePathSync(root, folder, words.nothing, { allowRoot: true });
    // The nearest folder that is there, by its real name: links followed, letter case and short names as the disk has them.
    let there = folder;
    while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
    const realRoot = realpathSync.native(root);
    let real = realpathSync.native(there);
    if (namesStartedPlace(relative(realRoot, real))) throw new Error(`${given}: ${AGENT_SETTINGS_WORDS}, so Genie ${words.does}. ${ANOTHER_FOLDER} ${words.end}`);
    let git = namesGitFolder(relative(realRoot, real));
    for (; !git && relative(realRoot, real) !== '' && dirname(real) !== real; real = dirname(real)) git = isGitDir(real);
    if (git) throw new Error(`${given} is inside Git’s own folder; Genie ${words.does}. ${ANOTHER_FOLDER} ${words.end}`);
}

export class PlacedFiles {
    readonly #root: string;
    readonly #files: CommandFiles;

    private constructor(root: string, homes: AgentHomes, cwds: readonly string[]) {
        this.#root = root;
        // A folder or file of theirs that is closed to Genie is closed to what the same person starts, so it names nothing.
        this.#files = new CommandFiles({ cwd: root, cwds, home: userHome(), root: genieRoot(), configDir: legacyProviderHomes().claude, ...accountFolders(() => homes), since: Date.now(), later: true, gone: holdsNothing });
    }

    /** For files put into those folders of the workspace in `root`. */
    static async into(root: string, folders: readonly string[], homes: AgentHomes): Promise<PlacedFiles> {
        const up = (from: string, top: string): string[] => foldersAbove(from).filter((f) => under(partsOf(f), partsOf(top)) !== null);
        const listed = await readFile(join(root, 'project.json'), 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')) as unknown).catch((e: unknown) => { if (holdsNothing(e)) return null; throw e; });
        const repos = typeof listed === 'object' && listed !== null ? listRepos(listed as Record<string, unknown>).map((r) => resolve(root, r.path)) : [];
        return new PlacedFiles(root, homes, [...new Set([...folders.flatMap((f) => up(f, root)), ...(await Promise.all(folders.map(async (f) => up(await realPlace(f), await realPlace(root))))).flat(), ...repos])]);
    }

    /** Why no file is put there; null when it may be. */
    async refusal(dest: string): Promise<PlaceRefusal | null> {
        const why = await this.#why(dest).catch(() => UNPLACED_WORDS);
        return why === null ? null : { why, instead: INSTEAD[why] ?? ANOTHER_FOLDER };
    }

    async #why(dest: string): Promise<string | null> {
        const written = resolve(dest), real = await realPlace(written);
        for (const path of [relative(this.#root, written), relative(await realPlace(this.#root), real)]) {
            if (namesGitFolder(path)) return GIT_FILE_WORDS;
            if (namesStartedPlace(path)) return STARTED_WORDS;
        }
        return this.#files.why(written);
    }
}
