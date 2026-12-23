import type { Stats } from 'node:fs';
import { readdir, readFile, readlink, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DATA_ROOT_RULES, isGeniesOwn } from './data-root.js';
import { absent, frontmatter, installedPlugins, managedFolder, projectsAbove, type SkillPlaces } from './skill-steps.js';

/**
 * THE FILES CLAUDE CODE RUNS SOMETHING FROM BY ITSELF (Tynn #1192): its settings, its agents, its plugins, the lists of MCP
 * servers, a script one of those names, and what Genie passed at the launch. And THE FILES GENIE KEEPS FOR ITSELF
 * (data-root.ts lists them). A write to one follows the agent's tool setting; any other write goes through at once. What such
 * a script loads in turn is project code, and is none of them.
 *
 * A skill's file is asked about when the skill is used (skill-steps.ts), so not here, unless something uses the skill
 * without a question: a plan for later, or an agent that starts with it.
 *
 * A path is looked at as it is written and as it really is (links, `..`, short names), without its letters' case.
 */
export const COMMAND_FILE_WORDS = 'Claude Code runs what this file says by itself, without asking.';
export const OWN_FILE_WORDS = 'Genie keeps this file for itself: its settings, its records or its sign-ins.';
export const UNPLACED_WORDS = 'Genie cannot tell which file this is.';

export interface CommandFilePlaces extends SkillPlaces {
    /** The person's home folder. */
    readonly home: string;
    /** The data root this Genie uses. */
    readonly root: string;
}

const FOLDERS = ['agents', 'plugins'];
const SETTINGS = ['settings.json', 'settings.local.json'];
const SCHEDULE = 'scheduled_tasks.json';
const SKILL_FOLDERS = ['skills', 'commands'];
/** A folder prism-acp makes in the temp folder: the program that asks, and the settings of the launch. */
const LAUNCH_FOLDER = /^prism-acp-[a-z]+-[a-z0-9]{6}$/;

/** The path's parts, to compare: Windows also reads `name.`, `name ` and `name::$DATA` as `name`. */
export function partsOf(path: string, platform: string = process.platform): string[] {
    const parts = (platform === 'win32' ? path.replace(/^[\\/]{2}\?[\\/]/, '') : path).split(platform === 'win32' ? /[\\/]+/ : /\/+/).filter((p) => p !== '');
    return parts.map((p, i) => (platform !== 'win32' || (i === 0 && /^[a-z]:$/i.test(p)) ? p : p.replace(/:.*$/, '').replace(/[. ]+$/, '')).toLowerCase());
}

/** Where a write to that path ends up, although the file, its folder or what a link names need not exist yet. */
export async function realPlace(path: string): Promise<string> {
    let at = path;
    const rest: string[] = [];
    for (let i = 0; i < 100; i++) {
        try { return join(await realpath(at), ...rest); } catch (e) { if (!absent(e)) throw e; }
        const link = await readlink(at).catch(() => null);
        if (link !== null) { at = resolve(await realpath(dirname(at)), link); continue; }
        if (dirname(at) === at) return join(at, ...rest);
        rest.unshift(basename(at));
        at = dirname(at);
    }
    throw new Error('the path goes on without end');
}

/** Whether what is below a Claude folder is one of the files. */
const isBelow = ([first = '', ...more]: readonly string[], skills: boolean): boolean =>
    (more.length === 0 && (SETTINGS.includes(first) || first === SCHEDULE)) || (more.length > 0 && (FOLDERS.includes(first) || (skills && SKILL_FOLDERS.includes(first))));

/** By its names alone, wherever it is. */
function isNamed(parts: readonly string[], skills: boolean): boolean {
    return ['.mcp.json', '.claude.json', '.lsp.json'].includes(parts.at(-1) ?? '')
        || parts.some((p, i) => p === '.claude-plugin' || (p === '.claude' && isBelow(parts.slice(i + 1), skills)));
}

const under = (parts: readonly string[], folder: readonly string[]): readonly string[] | null => (folder.length > 0 && folder.every((p, i) => parts[i] === p) ? parts.slice(folder.length) : null);

const statOf = (path: string): Promise<Stats | null> => stat(path).catch((e: unknown) => { if (absent(e)) return null; throw e; });
const exists = async (path: string): Promise<boolean> => (await statOf(path)) !== null;

/** A folder in `skills` with a plugin's manifest is a plugin. */
async function inSkillPlugin(path: string): Promise<boolean> {
    for (let at = dirname(path); dirname(at) !== at; at = dirname(at)) if (basename(dirname(at)).toLowerCase() === 'skills' && await exists(join(at, '.claude-plugin'))) return true;
    return false;
}

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (v: unknown): Fields => (typeof v === 'object' && v !== null ? v as Fields : {});

/** A command line's words, without their quotes: `"$DIR"/a.sh` is one, and `--x=a.sh` is also `a.sh`. */
const wordsOf = (line: string): string[] => [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"';&|()<>])+/g)].map(([w]) => w.replace(/["']/g, '')).flatMap((w) => [w, w.slice(w.indexOf('=') + 1)]);

/** The words of each command in a settings file's hooks, or in a list of MCP servers. */
export function commandWords(text: string): string[] {
    let file: Fields;
    try { file = fieldsOf(JSON.parse(text.replace(/^\uFEFF/, ''))); } catch { return []; }
    const servers = [file, ...Object.values(fieldsOf(file['projects']))].flatMap((of) => Object.values(fieldsOf(fieldsOf(of)['mcpServers'])));
    const hooks = Object.values(fieldsOf(file['hooks'])).flatMap((of) => (Array.isArray(of) ? of : [])).flatMap((m: unknown) => { const list = fieldsOf(m)['hooks']; return Array.isArray(list) ? list as unknown[] : []; });
    return [...servers, ...hooks].map(fieldsOf).flatMap(({ command, args }) => [
        ...(typeof command === 'string' ? [command, ...wordsOf(command)] : []),
        ...(Array.isArray(args) ? args.filter((a): a is string => typeof a === 'string') : []),
    ]);
}

/** What the settings of a session name, read again only when one of them changed. */
export class CommandFiles {
    readonly #places: CommandFilePlaces;
    readonly #projects: readonly string[];
    readonly #folders: readonly string[];
    #seen = '';
    #scripts: readonly (readonly string[])[] = [];
    #skills = false;
    /** Where Genie's own files are: the root, and a part of it that is a link, each with its path in the root. */
    #own: Promise<readonly { readonly at: string; readonly place: readonly string[] }[]> | undefined;
    /** A skill was to be run later, by its name, in this session. */
    later = false;

    constructor(places: CommandFilePlaces) {
        this.#places = places;
        this.#projects = projectsAbove(places.cwd);
        this.#folders = [...new Set([...this.#projects.map((p) => join(p, '.claude')), join(places.home, '.claude'), places.configDir])];
    }

    /** Whether a write to that file follows the agent's setting. */
    async has(path: string): Promise<boolean> { return await this.why(path) !== null; }

    /** Why a write to that file follows the agent's setting, for the question; null when it does not. One Genie cannot place does. */
    async why(path: string): Promise<string | null> {
        try {
            const { cwd, home } = this.#places;
            const full = path.replace(/^~(?=[\\/])/, () => home), written = isAbsolute(full) ? resolve(full) : resolve(cwd, full), real = await realPlace(written);
            if (await this.#runs(written, real)) return COMMAND_FILE_WORDS;
            return await this.#isOwn(written, real) ? OWN_FILE_WORDS : null;
        } catch { return UNPLACED_WORDS; }
    }

    async #isOwn(written: string, real: string): Promise<boolean> {
        const places = await (this.#own ??= this.#ownPlaces());
        return [written, real].map((p) => partsOf(p)).some((p) => places.some(({ at, place }) => { const below = under(p, place); return below !== null && isGeniesOwn(`${at}${below.join('/')}`); }));
    }

    async #ownPlaces(): Promise<{ at: string; place: readonly string[] }[]> {
        const { root } = this.#places, real = partsOf(await realPlace(root));
        const parts = await Promise.all(DATA_ROOT_RULES.map(async ({ path }) => ({ at: path, place: partsOf(await realPlace(join(root, ...path.split('/'))).catch(() => root)) })));
        return [{ at: '', place: partsOf(resolve(root)) }, { at: '', place: real }, ...parts.filter(({ place }) => under(place, real) === null)];
    }

    async #runs(written: string, real: string): Promise<boolean> {
        const { home, configDir, pluginDirs = [] } = this.#places;
        await this.#read();
        const skills = this.later || this.#skills, seen = [written, real].map((p) => partsOf(p));
        if (seen.some((p) => isNamed(p, skills) || this.#scripts.some((s) => s.length === p.length && under(p, s) !== null))) return true;
        if (await inSkillPlugin(written) || await inSkillPlugin(real)) return true;
        const inside = (place: string, what: (below: readonly string[]) => boolean = () => true): boolean => { const folder = partsOf(place); return seen.some((p) => { const below = under(p, folder); return below !== null && what(below); }); };
        for (const temp of [resolve(tmpdir()), await realPlace(tmpdir())]) if (inside(temp, ([first = '']) => LAUNCH_FOLDER.test(first))) return true;
        for (const folder of this.#folders) if (inside(folder, (b) => isBelow(b, skills)) || inside(await realPlace(folder), (b) => isBelow(b, skills))) return true;
        // One of them that is itself a link: where it leads.
        const names = [...SETTINGS, SCHEDULE, ...FOLDERS, ...(skills ? SKILL_FOLDERS : [])], managed = managedFolder(this.#places);
        const whole = [...this.#folders.flatMap((f) => names.map((n) => join(f, n))), ...this.#projects.map((p) => join(p, '.mcp.json')), join(home, '.claude.json'), join(configDir, '.claude.json'),
            ...pluginDirs, ...(await installedPlugins(this.#places)).map(([, folder]) => folder), ...(managed ? [managed] : [])];
        return whole.some((place) => inside(place)) || (await Promise.all(whole.map(realPlace))).some((place) => inside(place));
    }

    async #read(): Promise<void> {
        const { cwd, home, configDir } = this.#places;
        const agents = (await Promise.all(this.#folders.map(async (f) => (await readdir(join(f, 'agents')).catch((e: unknown) => { if (absent(e)) return []; throw e; })).map((n) => join(f, 'agents', n))))).flat();
        const lists = [...this.#folders.flatMap((f) => SETTINGS.map((n) => join(f, n))), ...this.#projects.map((p) => join(p, '.mcp.json')), join(home, '.claude.json'), join(configDir, '.claude.json')];
        const plans = this.#folders.map((f) => join(f, SCHEDULE));
        const times = await Promise.all([...lists, ...agents, ...plans].map(async (p) => { const s = await statOf(p); return s === null ? '' : `${p}|${s.mtimeMs}|${s.size}`; }));
        const now = times.join('\n');
        if (now === this.#seen) return;
        const texts = async (paths: readonly string[]): Promise<string[]> => Promise.all(paths.map(async (p) => ((await statOf(p))?.isFile() ? readFile(p, 'utf8') : '')));
        const words = [...new Set((await texts(lists)).flatMap(commandWords))].map((w) => w.replace(/\$\{?CLAUDE_PROJECT_DIR\}?|%CLAUDE_PROJECT_DIR%/g, () => cwd).replace(/^(?:~|\$\{?HOME\}?|%USERPROFILE%)(?=[\\/])/, () => home));
        const files = words.filter((w) => w !== '' && !w.startsWith('-') && !w.includes('\0')).map((w) => resolve(cwd, w));
        this.#scripts = [...files, ...await Promise.all(files.map((f) => realPlace(f).catch(() => f)))].map((f) => partsOf(f));
        this.#skills = (await Promise.all(plans.map(exists))).some(Boolean) || (await texts(agents)).some((t) => /^[ \t]*["']?skills["']?[ \t]*:/m.test(frontmatter(t)));
        this.#seen = now;
    }
}
