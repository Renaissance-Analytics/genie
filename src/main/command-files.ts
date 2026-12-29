import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DATA_ROOT_RULES, isGeniesOwn } from './data-root.js';
import { GitFiles, wordsOf } from './git-files.js';
import { LinkedPlaces } from './linked-places.js';
import { osTempFolder } from './paths.js';
import { absent, foldersAbove, partsOf, realPlace, statOf, under } from './real-place.js';
import { frontmatter, installedPlugins, managedFolder, type SkillPlaces } from './skill-steps.js';

/**
 * THE FILES CLAUDE CODE RUNS SOMETHING FROM BY ITSELF (Tynn #1192): its settings, its agents, its plugins and modules, the lists of MCP
 * and language servers, a script one of those names, and what Genie passed at the launch. And THE FILES GENIE KEEPS FOR ITSELF
 * (data-root.ts lists them), and those git runs something from (git-files.ts). A write to one follows the agent's tool setting; any other write goes through at once. What such
 * a script loads in turn is project code, and is none of them.
 *
 * A skill's file is asked about when the skill is used (skill-steps.ts), so not here, unless something uses the skill
 * without a question: a plan for later, or an agent that starts with it.
 *
 * A path is looked at as it is written and as it really is (links, `..`, short names), without its letters' case. Links
 * inside those folders are followed (linked-places.ts).
 */
export const COMMAND_FILE_WORDS = 'Claude Code runs what this file says by itself, without asking.';
export const OWN_FILE_WORDS = 'Genie keeps this file for itself: its settings, its records or its sign-ins.';
export const GIT_FILE_WORDS = 'Git runs what this file says, and Genie starts git by itself.';
export const LINKS_WORDS = 'Genie could not follow every link in the folders of agents, plugins and modules, so it cannot tell whether one of them leads to this file.';
export const UNPLACED_WORDS = 'Genie cannot tell which file this is.';

export interface CommandFilePlaces extends SkillPlaces {
    /** The person's home folder. */
    readonly home: string;
    /** The data root this Genie uses. */
    readonly root: string;
    /** How many folders are looked through for links; linked-places.ts's own number when absent. */
    readonly mostFolders?: number;
    /** This conversation had a run under "all tools": a skill's file is one of the files from the start. */
    readonly later?: boolean;
}

const FOLDERS = ['agents', 'plugins', 'dev-mods'];
export const SETTINGS = ['settings.json', 'settings.local.json'];
const SCHEDULE = 'scheduled_tasks.json';
const SKILL_FOLDERS = ['skills', 'commands'];
/** A folder prism-acp makes in the temp folder: the program that asks, and the settings of the launch. */
const LAUNCH_FOLDER = /^prism-acp-[a-z]+-[a-z0-9]{6}$/;

/** Whether what is below a Claude folder is one of the files. */
const isBelow = ([first = '', ...more]: readonly string[], skills: boolean): boolean =>
    (more.length === 0 && (SETTINGS.includes(first) || first === SCHEDULE)) || (more.length > 0 && (FOLDERS.includes(first) || (skills && SKILL_FOLDERS.includes(first)) || (first === 'skills' && more.length > 2 && more[1] === 'hooks')));

/** By its names alone, wherever it is. */
function isNamed(parts: readonly string[], skills: boolean): boolean {
    return ['.mcp.json', '.lsp.json', '.claude.json'].includes(parts.at(-1) ?? '')
        || parts.some((p, i) => p === '.claude-plugin' || (p === '.claude' && isBelow(parts.slice(i + 1), skills)));
}

const exists = async (path: string): Promise<boolean> => (await statOf(path)) !== null;

/** Whether it is in a folder of `skills` that is a plugin. */
export const isSkillPlugin = async (folder: string): Promise<boolean> => (await Promise.all([join(folder, '.claude-plugin'), join(folder, 'hooks', 'hooks.json')].map(exists))).some(Boolean);

async function inSkillPlugin(path: string): Promise<boolean> {
    for (let at = dirname(path); dirname(at) !== at; at = dirname(at)) if (basename(dirname(at)).toLowerCase() === 'skills' && await isSkillPlugin(at)) return true;
    return false;
}

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (v: unknown): Fields => (typeof v === 'object' && v !== null ? v as Fields : {});

/** What a settings file can name beside its hooks: a command line, or an entry with one. */
const PROGRAMS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'statusLine', 'subagentStatusLine', 'fileSuggestion'];

/** The words of each command in a settings file, or in a list of MCP servers. */
export function commandWords(text: string): string[] {
    let file: Fields;
    try { file = fieldsOf(JSON.parse(text.replace(/^\uFEFF/, ''))); } catch { return []; }
    const servers = [file, ...Object.values(fieldsOf(file['projects']))].flatMap((of) => Object.values(fieldsOf(fieldsOf(of)['mcpServers'])));
    const hooks = Object.values(fieldsOf(file['hooks'])).flatMap((of) => (Array.isArray(of) ? of : [])).flatMap((m: unknown) => { const list = fieldsOf(m)['hooks']; return Array.isArray(list) ? list as unknown[] : []; });
    const programs = PROGRAMS.map((key) => file[key]).map((of) => (typeof of === 'string' ? { command: of } : of));
    return [...servers, ...hooks, ...programs].map(fieldsOf).flatMap(({ command, args }) => [
        ...(typeof command === 'string' ? [command, ...wordsOf(command)] : []),
        ...(Array.isArray(args) ? args.filter((a): a is string => typeof a === 'string') : []),
    ]);
}

/** What the settings of a session name, read again only when one of them changed. */
export class CommandFiles {
    readonly #places: CommandFilePlaces;
    readonly #projects: readonly string[];
    readonly #folders: readonly string[];
    readonly #git: GitFiles;
    readonly #links: LinkedPlaces;
    #seen = '';
    #scripts: readonly (readonly string[])[] = [];
    #skills = false;
    /** Where Genie's own files are: the root, and a part of it that is a link, each with its path in the root. */
    #own: Promise<readonly { readonly at: string; readonly place: readonly string[] }[]> | undefined;
    /** A skill was to be run later, by its name, in this session. */
    later: boolean;

    constructor(places: CommandFilePlaces) {
        this.#places = places;
        this.later = places.later === true;
        this.#git = new GitFiles(places.cwd, places.home);
        this.#links = new LinkedPlaces(places.mostFolders);
        this.#projects = foldersAbove(places.cwd);
        this.#folders = [...new Set([...this.#projects.map((p) => join(p, '.claude')), join(places.home, '.claude'), places.configDir])];
    }

    /** Whether a write to that file follows the agent's setting. */
    async has(path: string): Promise<boolean> { return await this.why(path) !== null; }

    /** Why a write to that file follows the agent's setting, for the question; null when it does not. One Genie cannot place does. */
    async why(path: string): Promise<string | null> {
        try {
            const { cwd, home } = this.#places;
            const full = path.replace(/^~(?=[\\/])/, () => home), written = isAbsolute(full) ? resolve(full) : resolve(cwd, full), real = await realPlace(written);
            const runs = await this.#runs(written, real);
            if (runs === true) return COMMAND_FILE_WORDS;
            if (await this.#isOwn(written, real)) return OWN_FILE_WORDS;
            if (await this.#git.has(written, real)) return GIT_FILE_WORDS;
            return runs === null ? LINKS_WORDS : null;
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

    /** `null`: not as far as Genie could look. */
    async #runs(written: string, real: string): Promise<boolean | null> {
        const { home, configDir, pluginDirs = [] } = this.#places;
        await this.#read();
        const skills = this.later || this.#skills, seen = [written, real].map((p) => partsOf(p));
        if (seen.some((p) => isNamed(p, skills) || this.#scripts.some((s) => s.length === p.length && under(p, s) !== null))) return true;
        if (await inSkillPlugin(written) || await inSkillPlugin(real)) return true;
        const inside = (place: string, what: (below: readonly string[]) => boolean = () => true): boolean => { const folder = partsOf(place); return seen.some((p) => { const below = under(p, folder); return below !== null && what(below); }); };
        for (const temp of [resolve(osTempFolder()), await realPlace(osTempFolder())]) if (inside(temp, ([first = '']) => LAUNCH_FOLDER.test(first))) return true;
        for (const folder of this.#folders) if (inside(folder, (b) => isBelow(b, skills)) || inside(await realPlace(folder), (b) => isBelow(b, skills))) return true;
        // One of them that is itself a link: where it leads.
        const names = [...SETTINGS, SCHEDULE, ...FOLDERS, ...(skills ? SKILL_FOLDERS : [])], managed = managedFolder(this.#places);
        const plugins = [...pluginDirs, ...(await installedPlugins(this.#places)).map(([, folder]) => folder)];
        const whole = [...this.#folders.flatMap((f) => names.map((n) => join(f, n))), ...this.#projects.map((p) => join(p, '.mcp.json')), join(home, '.claude.json'), join(configDir, '.claude.json'),
            ...plugins, ...(managed ? [managed] : [])];
        if (whole.some((place) => inside(place)) || (await Promise.all(whole.map(realPlace))).some((place) => inside(place))) return true;
        // The links inside them: where each leads.
        const { among, seenAll } = await this.#skillPlugins();
        const linked = await this.#links.of([...this.#folders.flatMap((f) => [...FOLDERS, ...(skills ? SKILL_FOLDERS : [])].map((n) => join(f, n))), ...plugins, ...among]);
        if ([...linked.places, ...await Promise.all(among.map(realPlace))].some((place) => inside(place))) return true;
        return linked.all && seenAll ? false : null;
    }

    /** The folders in `skills` that are a plugin, and whether each could be looked at. */
    async #skillPlugins(): Promise<{ among: string[]; seenAll: boolean }> {
        let seenAll = true;
        const missed = (): void => { seenAll = false; };
        const entries = (await Promise.all(this.#folders.map(async (f) => (await readdir(join(f, 'skills')).catch((e: unknown): string[] => { if (!absent(e)) missed(); return []; })).map((n) => join(f, 'skills', n))))).flat();
        // A link that leads round in a circle is none.
        const plugin = await Promise.all(entries.map((e) => isSkillPlugin(e).catch((error: unknown) => { if ((error as { code?: unknown } | null)?.code !== 'ELOOP') missed(); return false; })));
        return { among: entries.filter((_, i) => plugin[i]), seenAll };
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
