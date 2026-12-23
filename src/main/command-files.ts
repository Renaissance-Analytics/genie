import { readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { absent, installedPlugins, managedFolder, projectsAbove, type SkillPlaces } from './skill-steps.js';

/**
 * THE FILES CLAUDE CODE TAKES COMMANDS FROM (Tynn #1192): its settings, its agents, its plugins, the lists of MCP servers,
 * and what Genie passed at the launch. A write to one follows the agent's tool setting; any other write goes through at once.
 *
 * A path is looked at as it is written and as it really is (links, `..`, short names), without its letters' case.
 */
export const COMMAND_FILE_WORDS = 'Claude Code takes commands from this file.';

export interface CommandFilePlaces extends SkillPlaces {
    /** The person's home folder. */
    readonly home: string;
}

const FOLDERS = ['agents', 'plugins', 'hooks'];
const FILES = ['settings.json', 'settings.local.json'];
const SCHEDULE = 'scheduled_tasks.json';
/** Once a skill is to be run later by its name, its file is one of these too. */
const SKILL_FOLDERS = ['skills', 'commands'];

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
const isBelow = ([first = '', ...more]: readonly string[], later: boolean): boolean =>
    /^settings(?:\..+)?\.json$/.test(first) || first === SCHEDULE || (more.length > 0 && (FOLDERS.includes(first) || (later && SKILL_FOLDERS.includes(first))));

/** By its names alone, wherever it is. */
function isNamed(parts: readonly string[], later: boolean): boolean {
    return ['.mcp.json', '.claude.json', '.lsp.json'].includes(parts.at(-1) ?? '')
        // `prism-acp-…` is the folder with the program that asks, and the settings of the launch.
        || parts.some((p, i) => p === '.claude-plugin' || p.startsWith('prism-acp-') || (p === '.claude' && isBelow(parts.slice(i + 1), later)));
}

const under = (parts: readonly string[], folder: readonly string[]): readonly string[] | null => (folder.length > 0 && folder.every((p, i) => parts[i] === p) ? parts.slice(folder.length) : null);

/** `later`: a skill was to be run later by its name in this session. */
export async function takesCommands(path: string, places: CommandFilePlaces, later = false): Promise<boolean> {
    try {
        const home = path.replace(/^~(?=[\\/])/, () => places.home);
        const written = isAbsolute(home) ? resolve(home) : resolve(places.cwd, home), real = await realPlace(written);
        const projects = projectsAbove(places.cwd);
        const folders = [...projects.map((p) => join(p, '.claude')), join(places.home, '.claude'), places.configDir];
        const skillsToo = later || (await Promise.all(folders.map((f) => exists(join(f, SCHEDULE))))).some(Boolean);
        const seen = [written, real].map((p) => partsOf(p));
        if (seen.some((p) => isNamed(p, skillsToo))) return true;
        const inside = (place: string, what: (below: readonly string[]) => boolean): boolean => { const folder = partsOf(place); return seen.some((p) => { const below = under(p, folder); return below !== null && what(below); }); };
        // A plugin among the project's or the person's skills.
        for (const p of [written, real]) if (await pluginAbove(p)) return true;
        for (const folder of folders) if (inside(folder, (b) => isBelow(b, skillsToo)) || inside(await realPlace(folder), (b) => isBelow(b, skillsToo))) return true;
        // One of them that is itself a link: where it leads.
        const names = [...FILES, SCHEDULE, ...FOLDERS, ...(skillsToo ? SKILL_FOLDERS : [])];
        const whole = [...folders.flatMap((f) => names.map((n) => join(f, n))), ...projects.map((p) => join(p, '.mcp.json')), join(places.home, '.claude.json')];
        const managed = managedFolder(places);
        whole.push(...(places.pluginDirs ?? []), ...(await installedPlugins(places)).map(([, folder]) => folder), ...(managed ? [managed] : []));
        return (await Promise.all(whole.map(realPlace))).some((place) => inside(place, () => true)) || whole.some((place) => inside(place, () => true));
    } catch {
        // One Genie cannot place is asked about.
        return true;
    }
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, (e: unknown) => { if (absent(e)) return false; throw e; });

/** A folder in `skills` with a plugin's manifest is a plugin. */
async function pluginAbove(path: string): Promise<boolean> {
    for (let at = dirname(path); dirname(at) !== at; at = dirname(at)) if (basename(dirname(at)).toLowerCase() === 'skills' && await exists(join(at, '.claude-plugin'))) return true;
    return false;
}
