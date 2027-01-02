import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { AGENT_SETTINGS_WORDS, CLAUDE_FILES, CLAUDE_PLUGIN } from '../core/agent-settings-place.js';
import { DATA_ROOT_RULES, isGeniesOwn } from './data-root.js';
import { GitFiles, wordsOf } from './git-files.js';
import { LinkedPlaces } from './linked-places.js';
import { legacyProviderHomes, osTempFolder } from './paths.js';
import { absent, foldersAbove, partsOf, realPlace, statOf, under, type Gone } from './real-place.js';
import { frontmatter, installedPlugins, managedFolder, type SkillPlaces } from './skill-steps.js';
import { startedBelow, StartedFiles } from './started-files.js';

/**
 * THE FILES CLAUDE CODE RUNS SOMETHING FROM BY ITSELF (Tynn #1192): its settings, its agents, its plugins and modules, the lists of MCP
 * and language servers, a script one of those names, and what Genie passed at the launch. And THE FILES GENIE KEEPS FOR ITSELF
 * (data-root.ts lists them), those git runs something from (git-files.ts), and those Codex and Cursor do (started-files.ts, Tynn #1835). A write to one follows the agent's tool setting; any other write goes through at once. What such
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
export const STARTED_WORDS = `${AGENT_SETTINGS_WORDS[0]!.toUpperCase()}${AGENT_SETTINGS_WORDS.slice(1)}.`;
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
    /** Further folders a session could be in (main/placed-file.ts). */
    readonly cwds?: readonly string[];
    /** The accounts' Claude folders, besides `configDir`, and their Codex folders, the main account's when absent: asked for at each look. */
    readonly configDirs?: () => readonly string[];
    readonly codexDirs?: () => readonly string[];
    /** Which errors mean that there is nothing in a folder or file of theirs; `absent` unless given. */
    readonly gone?: Gone;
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
    return CLAUDE_FILES.includes(parts.at(-1) ?? '')
        || parts.some((p, i) => p === CLAUDE_PLUGIN || (p === '.claude' && isBelow(parts.slice(i + 1), skills)));
}

const exists = async (path: string, gone?: Gone): Promise<boolean> => (await statOf(path, gone)) !== null;

/** Whether it is in a folder of `skills` that is a plugin. */
export const isSkillPlugin = async (folder: string, gone?: Gone): Promise<boolean> => (await Promise.all([join(folder, CLAUDE_PLUGIN), join(folder, 'hooks', 'hooks.json')].map((p) => exists(p, gone)))).some(Boolean);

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
    readonly #cwds: readonly string[];
    readonly #gone: Gone;
    readonly #projects: readonly string[];
    readonly #git: GitFiles;
    readonly #links: LinkedPlaces;
    readonly #started: StartedFiles;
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
        this.#cwds = [...new Set([places.cwd, ...places.cwds ?? []])];
        this.#gone = places.gone ?? absent;
        this.#git = new GitFiles(places.cwd, places.home, process.env, { cwds: this.#cwds, gone: this.#gone });
        this.#links = new LinkedPlaces(places.mostFolders, this.#gone);
        this.#started = new StartedFiles({ cwd: places.cwd, cwds: this.#cwds, home: places.home, codexDirs: places.codexDirs ?? (() => [legacyProviderHomes(process.env, places.home).codex]) });
        this.#projects = [...new Set(this.#cwds.flatMap(foldersAbove))];
    }

    get #configDirs(): readonly string[] { return [...new Set([this.#places.configDir, ...this.#places.configDirs?.() ?? []])]; }

    get #folders(): readonly string[] { return [...new Set([...this.#projects.map((p) => join(p, '.claude')), join(this.#places.home, '.claude'), ...this.#configDirs])]; }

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
            const started = await this.#started.has(written, real);
            return started === true ? STARTED_WORDS : runs === null || started === null ? LINKS_WORDS : null;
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
        const { home, pluginDirs = [] } = this.#places, placeOf = (path: string): Promise<string> => realPlace(path, this.#gone);
        await this.#read();
        const skills = this.later || this.#skills, seen = [written, real].map((p) => partsOf(p));
        if (seen.some((p) => isNamed(p, skills) || this.#scripts.some((s) => s.length === p.length && under(p, s) !== null))) return true;
        if (await inSkillPlugin(written) || await inSkillPlugin(real)) return true;
        const inside = (place: string, what: (below: readonly string[]) => boolean = () => true): boolean => { const folder = partsOf(place); return seen.some((p) => { const below = under(p, folder); return below !== null && what(below); }); };
        for (const temp of [resolve(osTempFolder()), await realPlace(osTempFolder())]) if (inside(temp, ([first = '']) => LAUNCH_FOLDER.test(first))) return true;
        for (const folder of this.#folders) if (inside(folder, (b) => isBelow(b, skills)) || inside(await placeOf(folder), (b) => isBelow(b, skills))) return true;
        // One of them that is itself a link: where it leads.
        const names = [...SETTINGS, SCHEDULE, ...FOLDERS, ...(skills ? SKILL_FOLDERS : [])], managed = managedFolder(this.#places);
        const installed = await Promise.all(this.#configDirs.map((configDir) => installedPlugins({ configDir }).catch((e: unknown) => { if (this.#gone(e)) return []; throw e; })));
        const plugins = [...pluginDirs, ...installed.flat().map(([, folder]) => folder)];
        const whole = [...this.#folders.flatMap((f) => names.map((n) => join(f, n))), ...this.#projects.map((p) => join(p, '.mcp.json')), join(home, '.claude.json'), ...this.#configDirs.map((c) => join(c, '.claude.json')),
            ...plugins, ...(managed ? [managed] : [])];
        if (whole.some((place) => inside(place)) || (await Promise.all(whole.map(placeOf))).some((place) => inside(place))) return true;
        // The links inside them: where each leads.
        const { among, seenAll } = await this.#skillPlugins();
        const linked = await this.#links.of([...this.#folders.flatMap((f) => [...FOLDERS, ...(skills ? SKILL_FOLDERS : [])].map((n) => join(f, n))), ...plugins, ...among]);
        if ([...linked.places, ...await Promise.all(among.map(placeOf))].some((place) => inside(place))) return true;
        return linked.all && seenAll ? false : null;
    }

    /** The folders in `skills` that are a plugin, and whether each could be looked at. */
    async #skillPlugins(): Promise<{ among: string[]; seenAll: boolean }> {
        let seenAll = true;
        const missed = (): void => { seenAll = false; };
        const entries = (await Promise.all(this.#folders.map(async (f) => (await readdir(join(f, 'skills')).catch((e: unknown): string[] => { if (!this.#gone(e)) missed(); return []; })).map((n) => join(f, 'skills', n))))).flat();
        // A link that leads round in a circle is none.
        const plugin = await Promise.all(entries.map((e) => isSkillPlugin(e, this.#gone).catch((error: unknown) => { if ((error as { code?: unknown } | null)?.code !== 'ELOOP') missed(); return false; })));
        return { among: entries.filter((_, i) => plugin[i]), seenAll };
    }

    async #read(): Promise<void> {
        const { home } = this.#places, gone = this.#gone;
        const agents = (await Promise.all(this.#folders.map(async (f) => (await readdir(join(f, 'agents')).catch((e: unknown) => { if (gone(e)) return []; throw e; })).map((n) => join(f, 'agents', n))))).flat();
        // Each with the folders a session that reads it can be in: a project's is read in that folder and below it, an account's in every one.
        const lists = new Map<string, readonly string[]>();
        for (const p of this.#projects) for (const file of [...SETTINGS.map((n) => join(p, '.claude', n)), join(p, '.mcp.json')]) lists.set(file, startedBelow(p, this.#cwds));
        for (const file of [join(home, '.claude'), ...this.#configDirs].flatMap((f) => SETTINGS.map((n) => join(f, n)))) lists.set(file, this.#cwds);
        for (const folder of [home, ...this.#configDirs]) lists.set(join(folder, '.claude.json'), this.#cwds);
        const plans = this.#folders.map((f) => join(f, SCHEDULE));
        const times = await Promise.all([...lists.keys(), ...agents, ...plans].map(async (p) => { const s = await statOf(p, gone); return s === null ? '' : `${p}|${s.mtimeMs}|${s.size}`; }));
        const now = times.join('\n');
        if (now === this.#seen) return;
        const texts = async (paths: readonly string[]): Promise<string[]> => Promise.all(paths.map(async (p) => ((await statOf(p, gone))?.isFile() ? readFile(p, 'utf8').catch((e: unknown) => { if (gone(e)) return ''; throw e; }) : '')));
        const from = [...lists.values()], words = (await texts([...lists.keys()])).flatMap((text, i) => { const said = [...new Set(commandWords(text))]; return from[i]!.flatMap((cwd) => said.map((w) => w.replace(/\$\{?CLAUDE_PROJECT_DIR\}?|%CLAUDE_PROJECT_DIR%/g, () => cwd).replace(/^(?:~|\$\{?HOME\}?|%USERPROFILE%)(?=[\\/])/, () => home)).filter((w) => w !== '' && !w.startsWith('-') && !w.includes('\0')).map((w) => resolve(cwd, w))); });
        const files = [...new Set(words)];
        this.#scripts = [...files, ...await Promise.all(files.map((f) => realPlace(f, gone).catch(() => f)))].map((f) => partsOf(f));
        this.#skills = (await Promise.all(plans.map((p) => exists(p, gone)))).some(Boolean) || (await texts(agents)).some((t) => /^[ \t]*["']?skills["']?[ \t]*:/m.test(frontmatter(t)));
        this.#seen = now;
    }
}
