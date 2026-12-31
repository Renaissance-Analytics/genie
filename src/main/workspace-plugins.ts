import { realpathSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PluginSeen, PluginWay } from '../core/plugin-words.js';
import { isSkillPlugin, SETTINGS } from './command-files.js';
import { absent, foldersAbove, partsOf, realPlace, statOf, under } from './real-place.js';
import { installedPlugins, worktreeFolders, type SkillPlaces } from './skill-steps.js';

/**
 * THE CLAUDE PLUGINS A PROJECT BRINGS (Tynn #1192). They load under "all tools"; under "ask before shell commands" and "edits only"
 * a session has the person's own. This only looks; what follows is session-host.ts's.
 *
 * The person's own are those their settings switch on, their skills folder holds or their claude.ai account has (Tynn #1541), and that
 * really are outside the workspace.
 */
export type PluginLook = { readonly kind: 'none' } | PluginSeen;
type Places = Pick<SkillPlaces, 'cwd' | 'configDir'> & { readonly home: string };

const NONE: PluginLook = { kind: 'none' };

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (v: unknown): Fields => (typeof v === 'object' && v !== null ? v as Fields : {});
class Unread extends Error { constructor(readonly where: string) { super(`cannot read ${where}`); } }

/** What is there; `gone` when nothing is. */
async function read<T>(where: string, gone: T, act: () => Promise<T>): Promise<T> {
    try { return await act(); } catch (e) {
        if (absent(e)) return gone;
        throw new Unread(where);
    }
}
/** One that cannot be read is what the look saw. */
const seen = async (where: string, act: () => Promise<PluginLook>): Promise<PluginLook> => {
    try { return await act(); } catch (e) { return { kind: 'unread', where: e instanceof Unread ? e.where : where }; }
};

/** One with nothing in it says nothing (Tynn #1541); an administrator's is not read here (admin-policy.ts). */
const fileOf = (path: string): Promise<Fields> => read<Fields>(path, {}, async () => { const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, ''); return text.trim() === '' ? {} : fieldsOf(JSON.parse(text)); });
const entriesOf = (folder: string): Promise<string[]> => read<string[]>(folder, [], async () => (await readdir(folder)).sort());
const realOf = async (path: string): Promise<string> => { try { return await realPlace(path); } catch { throw new Unread(path); } };
const placeOf = async (path: string): Promise<string[]> => partsOf(await realOf(path));
const personsFolders = ({ home, configDir }: Places): string[] => [join(home, '.claude'), configDir];

/** The plugins among a Claude folder's skills: the name and the folder of each. */
async function skillPlugins(folder: string): Promise<{ name: string; where: string }[]> {
    const skills = join(folder, 'skills'), all = (await entriesOf(skills)).map((name) => ({ name, where: join(skills, name) }));
    const are = await Promise.all(all.map(({ where }) => read(where, false, async () => await statOf(where) !== null && isSkillPlugin(where))));
    return all.filter((_, i) => are[i]);
}

/** What the driver knows such a plugin by: the name in its manifest, not its folder's. `null`: there is none to be read. */
async function skillSource(where: string): Promise<string | null> {
    try { const { name } = await fileOf(join(where, '.claude-plugin', 'plugin.json')); return typeof name === 'string' && name.trim() !== '' ? `${name}@skills-dir` : null; } catch { return null; }
}

/** What Claude Code calls each plugin of the person's claude.ai account: `name@synced`. */
const SYNCED = 'synced';
const syncedFolder = (configDir: string): string => join(configDir, 'plugins', SYNCED);
const isFolder = (path: string): Promise<boolean> => read(path, false, async () => (await statOf(path))?.isDirectory() === true);

/**
 * The plugins of the person's claude.ai account (Tynn #1541). Claude Code fetches each into `plugins/synced/<organisation>_<account>/<name>`
 * of the account's folder, and a newer copy beside it as `<name>~g2`; the older one stays.
 */
async function syncedPlugins(configDir: string): Promise<{ name: string; where: string }[]> {
    const top = syncedFolder(configDir), ids = await entriesOf(top);
    const at = (await Promise.all(ids.map(async (id) => (await isFolder(join(top, id)) ? (await entriesOf(join(top, id))).map((name) => join(top, id, name)) : [])))).flat();
    return (await Promise.all(at.map(async (where) => {
        const folder = basename(where);
        if (folder.startsWith('.') || !await isFolder(where)) return [];
        const { name } = await fileOf(join(where, '.claude-plugin', 'plugin.json')).catch((): Fields => ({}));
        return [{ name: `${typeof name === 'string' && /^[^@\s]+$/.test(name) ? name : folder.replace(/~g[0-9]+$/, '')}@${SYNCED}`, where }];
    }))).flat();
}

/** Whether what is at that path is one of them: by its place, whatever it calls itself. */
export function isSynced(configDir: string, path: string): boolean {
    try { return under(partsOf(realpathSync.native(path)), partsOf(realpathSync.native(syncedFolder(configDir)))) !== null; } catch { return false; }
}

const isOn = (settings: Fields): string[] => Object.entries(fieldsOf(settings['enabledPlugins'])).filter(([, value]) => value !== false).map(([id]) => id);
const marketOf = (id: string): string => id.slice(id.lastIndexOf('@') + 1);
/** Whether those settings switch off the mode in which nothing is asked. */
const noBypass = (settings: Fields): boolean => fieldsOf(settings['permissions'])['disableBypassPermissionsMode'] === 'disable';
/** What the person's own settings switch on: those of the account the agent starts with. */
const personsOn = async ({ configDir }: Places): Promise<Set<string>> => new Set(isOn(await fileOf(join(configDir, 'settings.json'))));

/** Where a marketplace on this machine is, by the person's list of them: a function of its name. */
async function marketplaces({ configDir }: Places): Promise<(market: string) => string[]> {
    const known = await fileOf(join(configDir, 'plugins', 'known_marketplaces.json'));
    return (market) => {
        const { installLocation, source } = fieldsOf(known[market]), { path } = fieldsOf(source);
        return [installLocation, path].filter((p): p is string => typeof p === 'string').map((p) => resolve(configDir, p));
    };
}

/**
 * The folders a plugin has in the marketplaces at those places. Claude Code keeps a copy of each plugin and loads the copy, but one from
 * a marketplace that is a folder or a list on this machine it loads from there (measured on 2.1.309, 2.1.310 and 2.1.358; one from a
 * git repository it loads from the copy). A list stands in `.claude-plugin` of the marketplace's folder.
 */
async function inMarketplace(places: readonly string[], plugin: string): Promise<string[]> {
    const found = await Promise.all([...new Set(places)].map(async (at) => {
        const list = at.endsWith('.json') ? at : join(at, '.claude-plugin', 'marketplace.json'), beside = dirname(list), place = basename(beside) === '.claude-plugin' ? dirname(beside) : beside;
        // A list that cannot be read is one Claude Code cannot load a plugin by either.
        const { plugins } = await fileOf(list).catch((): Fields => ({}));
        const { source } = fieldsOf((Array.isArray(plugins) ? plugins : []).find((one) => fieldsOf(one)['name'] === plugin));
        if (typeof source !== 'string') return [];
        const folder = resolve(place, source);
        return under(partsOf(folder), partsOf(resolve(place))) !== null && await statOf(folder).catch(() => null) !== null ? [folder] : [];
    }));
    return found.flat();
}

/** Whether a path really is in the workspace; what is in a Claude folder of the person's is theirs, also when they work in their home folder. */
async function workspaceOf(places: Places): Promise<(path: string) => Promise<boolean>> {
    const [cwd, ...theirs] = await Promise.all([places.cwd, ...personsFolders(places)].map(placeOf));
    return async (path) => { const at = await placeOf(path); return under(at, cwd!) !== null && !theirs.some((t) => under(at, t) !== null); };
}

/** The person's own marketplaces and plugins, for a start that is to have no others. */
export interface PersonsPlugins {
    /** Each with its source as their settings give it; one on this machine by its real path. */
    readonly marketplaces: readonly { readonly name: string; readonly source: Fields }[];
    /** The real folders of their plugins, and what each is: `name@marketplace`, or `name@skills-dir` for one among their skills. */
    readonly allowed: readonly { readonly path: string; readonly source: string }[];
    /** The plugins that are switched on and in neither, by name. */
    readonly leftOut: readonly string[];
    /** Theirs, and not used where this agent works (`notUsedHere`), as `allowed` names them. Absent: none. */
    readonly notHere?: readonly string[];
    /** Their settings file, if it switches off the mode without questions. */
    readonly bypass?: string;
}

const REMOTE = /^(?:(?:https?|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/i;
/** The place on this machine a source names, `null` for one elsewhere, `undefined` for one Genie does not know. */
function localPlace({ source, path, repo, url }: Fields, configDir: string): string | null | undefined {
    if (source === 'directory' || source === 'file') return typeof path === 'string' ? resolve(configDir, path) : undefined;
    if (source === 'github') return typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo) ? null : undefined;
    if ((source !== 'git' && source !== 'url') || typeof url !== 'string') return undefined;
    if (REMOTE.test(url)) return null;
    return /^file:/i.test(url) ? fileURLToPath(url) : resolve(configDir, url);
}

/**
 * THE PERSON'S OWN PLUGINS THAT ARE NOT USED WHERE THE AGENT WORKS (Tynn #1541): whose folder lies in the folder it works in, or holds it.
 * That is every plugin Claude Code keeps for them when the agent works in their home folder or above it. The driver takes no such folder, says
 * nothing of it, and ends the session when the plugin is loaded; so each is left out by its name. This is the only place that decides it.
 */
function notUsedHere(cwd: readonly string[], folders: PersonsPlugins['allowed']): string[] {
    const here = folders.filter(({ path }) => { const at = partsOf(path); return under(at, cwd) !== null || under(cwd, at) !== null; });
    return [...new Set(here.map(({ source }) => source))];
}

/** The account's own, as `personsPlugins` has them: for a start under "all tools" whose settings could not be read. */
export async function accountPlugins(places: Places): Promise<Pick<PersonsPlugins, 'allowed' | 'notHere'>> {
    try {
        const { allowed } = await fromTheAccount(places, await workspaceOf(places)), notHere = notUsedHere(await placeOf(places.cwd), allowed);
        return { allowed: allowed.filter(({ source }) => !notHere.includes(source)), notHere };
    } catch { return { allowed: [] }; }
}

/** Only what really lies in that folder of theirs. */
async function fromTheAccount({ configDir }: Places, inWorkspace: (path: string) => Promise<boolean>): Promise<Pick<PersonsPlugins, 'allowed' | 'leftOut'>> {
    const allowed: { path: string; source: string }[] = [], leftOut = new Set<string>();
    for (const { name, where } of await syncedPlugins(configDir)) {
        const real = await (async () => { try { return await inWorkspace(where) ? null : await realOf(where); } catch { return null; } })();
        if (real !== null && isSynced(configDir, real)) allowed.push({ path: real, source: name }); else leftOut.add(name);
    }
    return { allowed, leftOut: [...leftOut] };
}

/**
 * Only what the person's settings in the account's folder say counts, not the list of known marketplaces. What leads into the workspace, or cannot be followed, is left out.
 */
export async function personsPlugins(places: Places): Promise<PersonsPlugins> {
    const { configDir } = places, settings = await fileOf(join(configDir, 'settings.json')), inWorkspace = await workspaceOf(places), placesOf = await marketplaces(places);
    const outside = async (path: string): Promise<string | null> => { try { return await inWorkspace(path) ? null : await realOf(path); } catch { return null; } };
    const allOutside = async (paths: readonly string[]): Promise<string[] | null> => { const real = await Promise.all(paths.map(outside)); return real.includes(null) ? null : real as string[]; };

    const allowed = new Map<string, Fields>();
    for (const [name, entry] of Object.entries(fieldsOf(settings['extraKnownMarketplaces']))) {
        const source = fieldsOf(fieldsOf(entry)['source']), local = ((): string | null | undefined => { try { return localPlace(source, configDir); } catch { return undefined; } })();
        const real = typeof local === 'string' ? await outside(local) : null;
        if (local === undefined || (local !== null && real === null) || await allOutside(placesOf(name)) === null) continue;
        allowed.set(name, real === null ? source : 'path' in source ? { ...source, path: real } : source);
    }
    const folders: { path: string; source: string }[] = [], leftOut: string[] = [];
    const add = (name: string, real: readonly string[] | null, source: string | null = name): void => { if (real === null || source === null) leftOut.push(name); else folders.push(...real.map((path) => ({ path, source }))); };
    for (const { name, where } of await skillPlugins(configDir)) add(name, await allOutside([where]), await skillSource(where));
    const theirs = await fromTheAccount(places, inWorkspace);
    folders.push(...theirs.allowed);
    leftOut.push(...theirs.leftOut);
    const installed = await read(join(configDir, 'plugins', 'installed_plugins.json'), [], () => installedPlugins(places));
    for (const id of isOn(settings)) {
        // One of those, named in their settings: the folder says which there are.
        if (marketOf(id) === SYNCED && !allowed.has(SYNCED) && placesOf(SYNCED).length === 0) continue;
        const market = marketOf(id), copies = installed.filter(([name]) => name === id).map(([, at]) => resolve(configDir, at));
        // Its place as their settings have it, which the list need not have yet.
        const own = allowed.get(market), folder = own?.['source'] === 'directory' || own?.['source'] === 'file' ? own['path'] : undefined;
        const real = allowed.has(market) ? await allOutside([...copies, ...await inMarketplace([...placesOf(market), ...(typeof folder === 'string' ? [folder] : [])], id.slice(0, -market.length - 1))]) : null;
        add(id, real === null ? null : [...new Set(real)]);
    }
    // One they switched off is loaded nowhere; nor, in a session that asks, is one among their skills: the driver's list of marketplaces keeps
    // Claude Code from looking there (measured on 2.1.310 and 2.1.358). So neither is told of as not used here.
    const out = notUsedHere(await placeOf(places.cwd), folders), notHere = out.filter((name) => !name.endsWith('@skills-dir') && fieldsOf(settings['enabledPlugins'])[name] !== false);
    return { marketplaces: [...allowed].map(([name, source]) => ({ name, source })), allowed: folders.filter(({ source }) => !out.includes(source)), leftOut, ...(notHere.length > 0 ? { notHere } : {}), ...(noBypass(settings) ? { bypass: join(configDir, 'settings.json') } : {}) };
}

type Unreadable = Extract<PluginSeen, { kind: 'unread' }>;
const orUnread = async <T>(where: string, act: () => Promise<T>): Promise<T | Unreadable> => { try { return await act(); } catch (e) { return { kind: 'unread', where: e instanceof Unread ? e.where : where }; } };

/** For a start with the driver's own guard (core/plugin-guard.ts): `personsPlugins`, or what could not be read. */
export const personsForGuard = (places: Places): Promise<PersonsPlugins | Unreadable> => orUnread(places.configDir, () => personsPlugins(places));

/** What the project brings, for the same start: each plugin that is not the person's, and where it is switched on. */
export interface ProjectPlugins {
    /** Those its settings switch on, by `name@marketplace`. One of the person's marketplaces may have it. */
    readonly switchedOn: readonly { readonly name: string; readonly where: string }[];
    /** Those among its skills. `source`: as `allowed` has it, `null` when its manifest gives none. */
    readonly skills: readonly { readonly name: string; readonly where: string; readonly source: string | null }[];
    readonly names: readonly string[];
    /** As in `PersonsPlugins`, for the project's. */
    readonly bypass?: string;
}
export const projectForGuard = (places: Places): Promise<ProjectPlugins | Unreadable> => orUnread(join(places.cwd, '.claude'), async () => {
    const folders = await projectFolders(places), skills = await Promise.all((await Promise.all(folders.map(skillPlugins))).flat().map(async (one) => ({ ...one, source: await skillSource(one.where) })));
    // The person's own folder is none of the project's for its plugins; these two files in it are read all the same when it is the workspace's.
    const settings = await settingsIn([...new Set([...folders, join(places.cwd, '.claude')])]), off = settings.find(({ file }) => noBypass(file));
    const on = (await switchedOn(places, settings.filter(({ folder }) => folders.includes(folder)))).filter(({ theirs }) => !theirs).map(({ name, where }) => ({ name, where }));
    return { switchedOn: on, skills, names: [...new Set([...skills, ...on].map(({ name }) => name))], ...(off ? { bypass: off.where } : {}) };
});

/** The first of Genie's own plugin folders that is in the workspace or cannot be followed. */
export async function ownPluginInside(cwd: string, dirs: readonly string[]): Promise<string | null> {
    for (const dir of dirs) { try { if (under(await placeOf(dir), await placeOf(cwd)) !== null) return dir; } catch { return dir; } }
    return null;
}

/** The Claude folders of the project: its own, those above it and its worktrees', without the person's. */
async function projectFolders(places: Places): Promise<string[]> {
    const { cwd } = places, projects = foldersAbove(cwd);
    const theirs = (await Promise.all(personsFolders(places).map(placeOf))).map((p) => p.join('/'));
    const all = [...projects.map((p) => join(p, '.claude')), ...await read(join(cwd, '.claude', 'worktrees'), [], () => worktreeFolders(projects))];
    const at = await Promise.all(all.map(placeOf));
    return all.filter((_, i) => !theirs.includes(at[i]!.join('/')));
}

/** One that the project's Claude settings bring. */
export const workspacePlugin = (places: Places): Promise<PluginLook> => seen(join(places.cwd, '.claude'), async () => {
    const folders = await projectFolders(places);
    const [plugin] = (await Promise.all(folders.map(skillPlugins))).flat();
    const switched = settingsIn(folders).then((settings) => switchedOn(places, settings));
    if (!plugin) { const [first, ...more] = await switched; return first ? { kind: 'found', name: first.name, where: first.where, by: waysOf([first, ...more]) } : NONE; }
    return { kind: 'found', ...plugin, by: ['skills', ...await switched.then(waysOf, (): PluginWay[] => ['unread'])] };
});

const waysOf = (all: readonly { readonly way: PluginWay }[]): PluginWay[] => (['marketplace', 'switched-on'] as const).filter((w) => all.some(({ way }) => way === w));

interface SettingsIn { readonly folder: string; readonly where: string; readonly file: Fields }
const settingsIn = (folders: readonly string[]): Promise<SettingsIn[]> => Promise.all(folders.flatMap((folder) => SETTINGS.map(async (n) => ({ folder, where: join(folder, n), file: await fileOf(join(folder, n)) }))));

/** Those of the person's claude.ai account that their settings do not switch off. */
async function syncedOn({ configDir }: Places): Promise<Set<string>> {
    const theirs = fieldsOf((await fileOf(join(configDir, 'settings.json')))['enabledPlugins']);
    return new Set((await syncedPlugins(configDir)).map(({ name }) => name).filter((name) => theirs[name] !== false));
}

/** The plugins those settings switch on that are the project's doing. `theirs`: the person has one of that name on too. */
interface SwitchedOn { readonly name: string; readonly where: string; readonly way: PluginWay; readonly theirs: boolean }
async function switchedOn(places: Places, settings: readonly SettingsIn[]): Promise<SwitchedOn[]> {
    const on = settings.flatMap(({ folder, where, file }) => isOn(file).map((id) => ({ id, where, project: resolve(folder, '..') })));
    if (on.length === 0) return [];
    const named = new Set(settings.flatMap(({ file }) => Object.keys(fieldsOf(file['extraKnownMarketplaces'])))), persons = await personsOn(places), synced = await syncedOn(places), placesOf = await marketplaces(places);
    const found: SwitchedOn[] = [];
    for (const { id, where, project } of on) {
        const market = marketOf(id), inside = await Promise.all(placesOf(market).map(async (p) => under(await placeOf(p), await placeOf(project)) !== null));
        if (named.has(market) || inside.includes(true)) found.push({ name: id, where, way: 'marketplace', theirs: persons.has(id) });
        else if (!persons.has(id) && !synced.has(id)) found.push({ name: id, where, way: 'switched-on', theirs: false });
    }
    return found;
}

/** A module kept for that conversation in the account's folder. */
export async function ownModule(places: Places, sessionId: string | null): Promise<PluginLook> {
    if (sessionId === null) return NONE;
    const folder = join(places.configDir, 'dev-mods', sessionId);
    return seen(folder, async () => ((await entriesOf(folder)).length > 0 ? { kind: 'found', name: sessionId, where: folder } : NONE));
}

/**
 * What is looked for apart from the project's settings: a module kept for that conversation in the account's folder, and a plugin
 * of the person's that is in the workspace.
 */
export async function keptPlugin(places: Places, sessionId: string | null): Promise<PluginLook> {
    const module = await ownModule(places, sessionId);
    if (module.kind !== 'none') return module;
    return seen(places.configDir, async () => {
        const inWorkspace = await workspaceOf(places), persons = await personsOn(places), placesOf = await marketplaces(places);
        const installed = (await read(join(places.configDir, 'plugins', 'installed_plugins.json'), [], () => installedPlugins(places))).map(([name, where]) => ({ name, where: resolve(places.configDir, where) }));
        const theirs = [
            ...(await Promise.all([...new Set(personsFolders(places))].map(skillPlugins))).flat(),
            ...[...persons].flatMap((name) => placesOf(marketOf(name)).map((where) => ({ name, where }))),
            ...installed.filter(({ name }) => persons.has(name)),
            ...await syncedPlugins(places.configDir),
        ];
        const lead = await Promise.all(theirs.map(({ where }) => inWorkspace(where))), one = theirs[lead.indexOf(true)];
        return one ? { kind: 'found', ...one, yours: true } : NONE;
    });
}
