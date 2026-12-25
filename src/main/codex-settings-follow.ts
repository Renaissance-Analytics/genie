import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync, symlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { renameOverSync } from '../core/atomic-rename.js';
import { mayHoldKey, pluginServerId, type FollowFound, type FollowPartId } from '../core/account-settings-follow.js';
import { tomlNames, tomlReader, withTomlValue, type TomlValue } from '../core/codex-config.js';
import { codexRulesOf, type CodexRules } from '../core/codex-rules.js';
import { readText, removeLink } from './claude-account-dirs.js';
import { followFile, isFolder, linkOf, samePath, writeWhole } from './claude-settings-follow.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';

/**
 * CODEX'S SETTINGS, PASSED ON TO AN ACCOUNT'S OWN FOLDER (Tynn #1187). `config.toml` is NEVER linked or copied: it is where keys are
 * (`mcp_servers`, `model_providers`, `shell_environment_policy`). What follows is an ALLOW-LIST, part by part:
 *
 * - instructions: the file Codex uses (`AGENTS.override.md` when it says anything, else `AGENTS.md`) copied as the account's `AGENTS.md`;
 *   an `AGENTS.override.md` of the account's own still wins there;
 * - skills: each one linked by itself. The folder is not: Codex writes its own skills into it, and that went into the main one;
 * - plugins: the installed files copied, with a table that turns the plugin on and one that keeps each of its MCP servers OFF until the
 *   person turns it on. A copy, so nothing an account does to a plugin reaches the main one;
 * - permissions: the rules in a file of Genie's own beside the account's, the approval setting and the sandbox, with which one Windows uses;
 * - look: model and reasoning effort.
 *
 * While anything follows, hooks are off (`features.hooks`): a plugin's would run there, and one of the person's may hold a key.
 *
 * WHAT THE ACCOUNT CHANGED IS THE ACCOUNT'S. Genie notes what it wrote (`.genie-follow.json`, only allowed values) and touches that
 * again only while it is still what Genie wrote.
 */
const NOTE = '.genie-follow.json';
export const RULES_FILE = join('rules', 'genie.rules');
const PLUGIN = /^[A-Za-z0-9][\w.-]{0,99}@[A-Za-z0-9][\w.-]{0,99}$/;
const APPROVALS: readonly unknown[] = ['untrusted', 'on-request', 'on-failure', 'never'], SANDBOXES: readonly unknown[] = ['read-only', 'workspace-write', 'danger-full-access'], WINDOWS_SANDBOXES: readonly unknown[] = ['elevated', 'unelevated'];
/** What would run a stopped command without a question, were the stop missing. */
const LOOSE: readonly unknown[] = ['on-failure', 'never', 'danger-full-access'];
const HOOKS = ['features', 'hooks'];

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A path in config.toml as one key, and back. A plugin's id holds dots. */
const keyOf = (path: readonly string[]): string => JSON.stringify(path);
type Units = Map<string, TomlValue>;

/** `values`: `null` for the account's own value, never written by Genie. `plugins`: what was copied, and what it was here then. */
interface Note { readonly values: Record<string, TomlValue | null>; readonly files: Record<string, string>; readonly skills: readonly string[]; readonly plugins: Record<string, { readonly from: string; readonly here: string }> }
function noteOf(dir: string): Note {
    const text = readText(join(dir, NOTE));
    let n: Json = {};
    try { const v: unknown = JSON.parse(text ?? '{}'); if (isObject(v)) n = v; } catch { /* as if nothing was noted: what is there is the account's */ }
    const only = <T>(v: unknown, ok: (x: unknown) => boolean): Record<string, T> => (isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => ok(x))) as Record<string, T> : {});
    const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
    const isPath = (key: string): boolean => { try { return texts(JSON.parse(key)); } catch { return false; } };
    const values = only<TomlValue | null>(n['values'], (x) => x === null || typeof x === 'string' || typeof x === 'boolean' || texts(x));
    return {
        values: Object.fromEntries(Object.entries(values).filter(([key]) => isPath(key))),
        files: only(n['files'], (x) => typeof x === 'string'), skills: texts(n['skills']) ? n['skills'] : [],
        plugins: only(n['plugins'], (x) => isObject(x) && typeof x['from'] === 'string' && typeof x['here'] === 'string'),
    };
}

// ---- the main folder, read only

/** The instructions Codex uses there; `keyed` when they may hold a key or are no text. */
function instructionsOf(main: string): { readonly text: string | null; readonly keyed: boolean } {
    for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
        const text = readText(join(main, name));
        if (text === null) return { text: null, keyed: true };
        if (text !== undefined && text.trim() !== '') return text.split('\n').some(mayHoldKey) ? { text: null, keyed: true } : { text, keyed: false };
    }
    return { text: null, keyed: false };
}

function rulesIn(main: string, before = ''): CodexRules {
    let names: string[] = [];
    try { names = readdirSync(join(main, 'rules')).filter((n) => n.endsWith('.rules')).sort(); } catch { /* none */ }
    return codexRulesOf(names.map((n) => readText(join(main, 'rules', n)) ?? null), before);
}

const skillsIn = (main: string): string[] => { try { return readdirSync(join(main, 'skills')).filter((n) => !n.startsWith('.') && isFolder(join(main, 'skills', n))).sort(); } catch { return []; } };

type Reader = (path: readonly string[]) => TomlValue | null | undefined;
/** A setting as main has it in use: its chosen profile's, else the one at the top. */
const inUse = (read: Reader, ...name: string[]): TomlValue | null | undefined => { const profile = read(['profile']); return (typeof profile === 'string' ? read(['profiles', profile, ...name]) : undefined) ?? read(name); };

/** What a plugin's files say of its MCP servers, or `null` when Genie cannot tell, or one of them may hold a key. */
interface Plugin { readonly servers: readonly string[]; /** Its versions and what they declare; and with when each was installed. */ readonly mark: string; readonly installed: string }
/** Whether a link is anywhere in a folder: nothing of another place may come along as a plugin's. */
function holdsLink(folder: string): boolean {
    return readdirSync(folder, { withFileTypes: true }).some((e) => e.isSymbolicLink() || (e.isDirectory() && holdsLink(join(folder, e.name))));
}
/** Per installed version, once: a window asks for its accounts often, and a plugin can have thousands of files. */
const linked = new Map<string, boolean>();
function pluginAt(folder: string): Plugin | null {
    const mark = createHash('sha256'), servers = new Set<string>();
    let versions: string[];
    try { versions = readdirSync(folder).filter((v) => !v.startsWith('.') && isFolder(join(folder, v))).sort(); } catch { return null; }
    if (versions.length === 0 || linkOf(folder) !== null) return null;
    let installed = '';
    const holds = (v: unknown): boolean => (typeof v === 'string' ? mayHoldKey(v)
        : Array.isArray(v) ? v.some(holds) || mayHoldKey(v.filter((x) => typeof x === 'string').join(' '))
            : isObject(v) && Object.entries(v).some(([k, x]) => holds(x) || (typeof x === 'string' && mayHoldKey(`${k}=${x}`))));
    for (const version of versions) {
        const at = join(folder, version);
        if (linkOf(at) !== null) return null;
        const when = `${at} ${statSync(at).mtimeMs}`;
        if (!linked.has(when)) linked.set(when, holdsLink(at));
        if (linked.get(when)) return null;
        installed += `${statSync(at).mtimeMs} `;
        mark.update(`\n${version}\n`);
        /** `undefined`: no such file. `null`: outside the plugin, not JSON, or it may hold a key. */
        const file = (name: string): Json | null | undefined => {
            const path = resolve(at, name), inside = relative(at, path);
            if (inside.startsWith('..') || isAbsolute(inside)) return null;
            const text = readText(path);
            if (typeof text !== 'string') return text;
            mark.update(`${inside}\n${text}\n`);
            try { const v: unknown = JSON.parse(text); return isObject(v) && !holds(v) ? v : null; } catch { return null; }
        };
        const manifest = file(join('.codex-plugin', 'plugin.json'));
        if (!manifest) return null;
        const named = (key: string): Array<Json | null | undefined> => { const v = manifest[key]; return v === undefined ? [] : typeof v === 'string' ? [file(v) ?? null] : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? file(x) ?? null : isObject(x) ? x : null)) : [isObject(v) ? v : null]; };
        if ([file(join('hooks', 'hooks.json')), file('hooks.json'), ...named('hooks')].includes(null)) return null;
        for (const declared of [file('.mcp.json'), ...named('mcpServers')]) {
            if (declared === null) return null;
            const list = declared === undefined ? {} : isObject(declared['mcpServers']) ? declared['mcpServers'] : declared;
            for (const [name, it] of Object.entries(list)) if (isObject(it)) servers.add(name);
        }
    }
    const digest = mark.digest('hex');
    return { servers: [...servers], mark: digest, installed: `${digest} ${installed.trim()}` };
}
const cacheOf = (home: string, id: string): string => { const [name, market] = id.split('@') as [string, string]; return join(home, 'plugins', 'cache', market, name); };
/** The plugins turned on in the main folder. */
const pluginsOn = (text: string, read: Reader): string[] => tomlNames(text, ['plugins']).filter((id) => PLUGIN.test(id) && read(['plugins', id, 'enabled']) === true);

/** Everything Genie knows of the main folder's config.toml; `null` when it cannot be read as one. */
function configOf(main: string): { readonly text: string; readonly read: Reader } | null {
    const text = readText(join(main, 'config.toml'));
    if (text === null) return null;
    const read = tomlReader(text ?? '');
    return read === null ? null : { text: text ?? '', read };
}

/**
 * THE ALLOW-LIST of config.toml, but for the plugins. `freer`: a rule that stops something is not there. `unknown`: what is set in a way
 * Genie does not pass on. An approval value Codex does not know keeps it from starting (measured, 0.180.0), so only known ones go.
 */
function valuesOf(read: Reader, parts: readonly FollowPartId[], freer: boolean): { readonly units: Units; readonly held: string[]; readonly unknown: NonNullable<FollowFound['unknownSettings']> } {
    const units: Units = new Map(), held: string[] = [], unknown: Array<{ part: FollowPartId; words: string }> = [];
    const short = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 200 && !mayHoldKey(v);
    if (parts.includes('look')) {
        const model = inUse(read, 'model'), effort = inUse(read, 'model_reasoning_effort'), provider = inUse(read, 'model_provider');
        // A model of a provider the person set up is not one the account's own sign-in has.
        const own = provider !== undefined && provider !== 'openai';
        if (short(model) && !own) units.set(keyOf(['model']), model);
        else if (model !== undefined) unknown.push({ part: 'look', words: own ? 'the default model of your own model provider' : 'a default model Genie does not know' });
        if (short(effort)) units.set(keyOf(['model_reasoning_effort']), effort);
    }
    // With permission profiles in use these two are not what holds there.
    const profile = read(['default_permissions']) !== undefined;
    if (parts.includes('permissions') && profile) unknown.push({ part: 'permissions', words: 'your permission profile' });
    if (parts.includes('permissions') && !profile) {
        for (const [name, known, words] of [['approval_policy', APPROVALS, 'approval setting'], ['sandbox_mode', SANDBOXES, 'sandbox setting']] as const) {
            const v = inUse(read, name);
            if (v === undefined) continue;
            if (!known.includes(v)) unknown.push({ part: 'permissions', words: `${words.startsWith('a') ? 'an' : 'a'} ${words} Genie does not know` });
            else if (freer && LOOSE.includes(v)) held.push(`the ${words}`); else units.set(keyOf([name]), v!);
        }
        // On Windows workspace-write is read-only unless this says which sandbox to use (measured, 0.180.0), so it goes with the mode.
        const windows = inUse(read, 'windows', 'sandbox');
        if (WINDOWS_SANDBOXES.includes(windows)) units.set(keyOf(['windows', 'sandbox']), windows!);
        else if (windows !== undefined) unknown.push({ part: 'permissions', words: 'a Windows sandbox Genie does not know' });
        for (const name of ['network_access', 'exclude_tmpdir_env_var', 'exclude_slash_tmp']) { const v = read(['sandbox_workspace_write', name]); if (typeof v === 'boolean') units.set(keyOf(['sandbox_workspace_write', name]), v); }
        const roots = read(['sandbox_workspace_write', 'writable_roots']);
        if (Array.isArray(roots) && roots.length > 0 && (roots as readonly string[]).every(short)) units.set(keyOf(['sandbox_workspace_write', 'writable_roots']), roots);
    }
    return { units, held, unknown };
}

// ---- the account's folder

/** Off until the person says on: a line that is not there says nothing, so it is written again. */
const isSwitch = (path: readonly string[]): boolean => keyOf(path) === keyOf(HOOKS) || (path[0] === 'plugins' && path[2] === 'mcp_servers');
/** What lets an agent do more: its own that the account took out is not an empty place for the main one's. */
const isLooser = (path: readonly string[]): boolean => ['approval_policy', 'sandbox_mode', 'sandbox_workspace_write', 'windows', 'plugins'].includes(path[0]!);
/**
 * The account's config.toml with what follows in it. A value is written while the account holds what Genie last wrote (or, the first
 * time, nothing); one it changed or took away stays as it is. `refused`: what could not be written.
 */
function mergeValues(text: string, now: Units, last: Note['values'], refused: Set<string>): { readonly text: string; readonly values: Note['values'] } {
    const values: Record<string, TomlValue | null> = {};
    for (const key of new Set([...now.keys(), ...Object.keys(last)])) {
        const path = JSON.parse(key) as string[], noted = Object.hasOwn(last, key), had = noted ? last[key] : undefined;
        const current = tomlReader(text)!(path);
        const mine = current === undefined && isSwitch(path) ? true : had === null ? current === undefined && !isLooser(path) : current !== null && isDeepStrictEqual(current, had);
        // A plugin is only turned on where its MCP servers and its hooks could be turned off.
        const next = path[0] === 'plugins' && path.at(-1) === 'enabled' && path.length === 3 && (refused.has(path[1]!) || refused.has(keyOf(HOOKS))) ? undefined : now.get(key);
        if (mine && !isDeepStrictEqual(current, next)) {
            const written = withTomlValue(text, path, next);
            if (written === null || !isDeepStrictEqual(tomlReader(written)?.(path), next)) { refused.add(path[0] === 'plugins' ? path[1]! : key); if (noted) values[key] = had ?? null; continue; }
            text = written;
        }
        if (next !== undefined) { if (current === null) refused.add(path[0] === 'plugins' ? path[1]! : key); values[key] = mine ? next : had ?? null; }
        else if (!mine && noted) values[key] = had ?? null;
    }
    return { text, values };
}

/** Each skill linked, and the links of ones that went taken away. Genie's link is one to the main folder's; any other is the account's. */
function followSkills(main: string, dir: string, wanted: readonly string[], last: readonly string[]): string[] {
    const folder = join(dir, 'skills');
    // Linked by the person: what is written there is written somewhere else.
    if (linkOf(folder) !== null) return [...last];
    const noted: string[] = [];
    for (const name of new Set([...last, ...wanted])) {
        const from = join(main, 'skills', name), to = join(folder, name), target = linkOf(to), mine = target !== null && samePath(target, resolve(from));
        if (!wanted.includes(name)) { if (mine) removeLink(to); continue; }
        // Taken out, or its own under that name: the account's choice, still noted as such.
        if (!mine && !last.includes(name) && lstatSync(to, { throwIfNoEntry: false }) === undefined) {
            mkdirSync(folder, { recursive: true });
            symlinkSync(resolve(from), to, process.platform === 'win32' ? 'junction' : 'dir');
        }
        noted.push(name);
    }
    return noted;
}

/** Copy a plugin's files, and only files: it has no links (holdsLink). */
function copyTree(from: string, to: string): void {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
        if (entry.isDirectory()) copyTree(join(from, entry.name), join(to, entry.name));
        else if (entry.isFile()) copyFileSync(join(from, entry.name), join(to, entry.name));
    }
}

/** What the plugins that follow are, and what the account's config.toml says of them. */
function pluginUnits(main: string, dir: string, config: { text: string; read: Reader }, last: Note, on: readonly string[]): { readonly units: Units; readonly plugins: ReadonlyMap<string, string> } {
    const units: Units = new Map(), plugins = new Map<string, string>(), enabled: Array<[string, TomlValue]> = [];
    for (const id of pluginsOn(config.text, config.read)) {
        const it = pluginAt(cacheOf(main, id));
        if (it === null) continue;
        plugins.set(id, it.installed);
        const own = cacheOf(dir, id), here = pluginAt(own);
        // Taken out in the account: it stays out.
        if (Object.hasOwn(last.plugins, id) && !isFolder(own)) continue;
        // The account's own copy may bring other servers than the main one's.
        for (const server of new Set([...it.servers, ...(here?.servers ?? [])])) units.set(keyOf(['plugins', id, 'mcp_servers', server, 'enabled']), on.includes(pluginServerId(id, server)));
        enabled.push([keyOf(['plugins', id, 'enabled']), true]);
    }
    for (const [key, value] of enabled) units.set(key, value);
    return { units, plugins };
}

/** A folder of Genie's own beside the account's plugins: a copy being made, or one put aside to be deleted. */
const ASIDE = /^[.]genie-[0-9a-f]{8}(?:-old)?$/;
const asideIn = (dir: string): string => join(dir, 'plugins', `.genie-${randomUUID().slice(0, 8)}`);
/** Deleted off the host's loop (Tynn #1240), never through a link. What stays, a file in use or a host that ended, goes the next time. */
function deleteAside(path: string): void { void removeTreeNoFollow(path, 1).catch(() => {}); }

/** The plugins' files made to match. A copy is Genie's while it is what Genie put there. */
function followPlugins(main: string, dir: string, wanted: ReadonlyMap<string, string>, last: Note['plugins'], refused: ReadonlySet<string>, problems: string[]): Note['plugins'] {
    const noted: Record<string, { from: string; here: string }> = {};
    if ([join(dir, 'plugins'), join(dir, 'plugins', 'cache')].some((p) => linkOf(p) !== null)) return last;
    if (isFolder(join(dir, 'plugins'))) for (const name of readdirSync(join(dir, 'plugins'))) if (ASIDE.test(name)) deleteAside(join(dir, 'plugins', name));
    for (const id of new Set([...Object.keys(last), ...wanted.keys()])) {
        if (!PLUGIN.test(id)) continue;
        const to = cacheOf(dir, id), from = wanted.get(id), had = Object.hasOwn(last, id) ? last[id]! : undefined, there = isFolder(to);
        try {
            const mine = had !== undefined && there && pluginAt(to)?.mark === had.here;
            if (from === undefined || refused.has(id) || refused.has(keyOf(HOOKS))) { if (mine) { const old = asideIn(dir); renameSync(to, old); deleteAside(old); if (readdirSync(dirname(to)).length === 0) rmdirSync(dirname(to)); } continue; }
            // Its own, or taken out: the account's.
            if (had === undefined ? there : !mine) { if (had !== undefined) noted[id] = had; continue; }
            if (had?.from === from) { noted[id] = had; continue; }
            // Whole or not at all, and never half of one version under another's name.
            const temp = asideIn(dir), old = `${temp}-old`;
            try {
                copyTree(cacheOf(main, id), temp);
                mkdirSync(dirname(to), { recursive: true });
                if (there) renameSync(to, old);
                try { renameOverSync(temp, to); } catch (error) { if (there) renameSync(old, to); throw error; }
            } finally { for (const left of [temp, old]) if (isFolder(left)) deleteAside(left); }
            noted[id] = { from, here: pluginAt(to)?.mark ?? '' };
        } catch (error) {
            problems.push(`plugin ${id}: ${(error as NodeJS.ErrnoException).code ?? 'failed'}`);
            if (had !== undefined) noted[id] = had;
        }
    }
    return noted;
}

/**
 * PASS ON TO `dir` WHAT THE PARTS SAY, from `main`, which is only read. Answers what could not be done (each step on its own: one that
 * fails leaves the others). Never throws; no value of anybody's settings is in what it says.
 */
export function applyCodexFollow(input: { readonly main: string; readonly dir: string; readonly parts: readonly FollowPartId[]; readonly servers?: readonly string[] }): { problems: string[] } {
    const { main, dir, parts } = input;
    const problems: string[] = [];
    const real = (path: string): string => { try { return realpathSync.native(path); } catch { return resolve(path); } };
    if (!isFolder(dir) || samePath(real(main), real(dir))) return { problems };
    const step = <T>(what: string, fallback: T, run: () => T): T => { try { return run(); } catch (error) { problems.push(`${what}: ${(error as NodeJS.ErrnoException).code ?? 'failed'}`); return fallback; } };
    const last = noteOf(dir), files: Record<string, string> = {};
    const file = (name: string, text: string | null): boolean => step(name, false, () => {
        if (linkOf(dirname(join(dir, name))) !== null) return false;
        if (text !== null) mkdirSync(dirname(join(dir, name)), { recursive: true });
        const kept = followFile(join(dir, name), text, last.files[name]);
        if (kept !== null) files[name] = kept;
        return true;
    });
    file('AGENTS.md', parts.includes('instructions') ? instructionsOf(main).text : null);
    const skills = step('skills', [...last.skills], () => followSkills(main, dir, parts.includes('skills') ? skillsIn(main) : [], last.skills));
    const rules = parts.includes('permissions') ? rulesIn(main, readText(join(dir, RULES_FILE)) ?? '') : null;
    // The rules before what they hold back: were they not written, nothing would stop what they stop.
    const ruled = file(RULES_FILE, rules === null || rules.text === '' ? null : rules.text);
    const freer = rules !== null && (!ruled || rules.keyedDeny + rules.keyedAsk + rules.unread > 0);

    const settled = step('config.toml', { values: last.values, plugins: last.plugins }, () => {
        const from = configOf(main), text = readText(join(dir, 'config.toml'));
        const own = text === null || tomlReader(text ?? '') === null ? null : text ?? '';
        if (own === null) { problems.push('config.toml: the account\'s cannot be read'); return { values: last.values, plugins: last.plugins }; }
        const units: Units = new Map(parts.length > 0 ? [[keyOf(HOOKS), false]] : []);
        let plugins: ReadonlyMap<string, string> | null = new Map();
        if (from === null) {
            // The main one is the person's to fix: what follows already goes on as it is, but for what a missing stop holds back.
            problems.push('config.toml: the main one cannot be read');
            for (const [key, value] of Object.entries(last.values)) if (parts.length > 0 && value !== null && !(freer && LOOSE.includes(value))) units.set(key, value);
            if (parts.length > 0) plugins = null;
        } else {
            for (const [key, value] of valuesOf(from.read, parts, freer).units) units.set(key, value);
            if (parts.includes('plugins')) { const it = pluginUnits(main, dir, from, last, input.servers ?? []); plugins = it.plugins; for (const [key, value] of it.units) units.set(key, value); }
        }
        const refused = new Set<string>();
        const merged = mergeValues(own, units, last.values, refused);
        // The switches first, the files after: a server that is new in an update is off before Codex can see it.
        if (merged.text !== own) writeWhole(join(dir, 'config.toml'), merged.text);
        if (refused.size > 0) problems.push(`config.toml: ${refused.size} of the settings could not be written`);
        return { values: merged.values, plugins: plugins === null ? last.plugins : step('plugins', last.plugins, () => followPlugins(main, dir, plugins!, last.plugins, refused, problems)) };
    });
    const note: Note = { values: settled.values, files, skills, plugins: settled.plugins };
    step(NOTE, null, () => { if (!isDeepStrictEqual(note, last)) writeWhole(join(dir, NOTE), `${JSON.stringify(note, null, 2)}\n`); return null; });
    return { problems };
}

/** What the main folder holds of each part: counts and names, never a value. */
export function findCodexSettings(main: string): FollowFound {
    const config: { readonly text: string; readonly read: Reader } = configOf(main) ?? { text: '', read: () => undefined };
    const rules = rulesIn(main), instructions = instructionsOf(main);
    const plugins = pluginsOn(config.text, config.read).map((id) => ({ id, it: pluginAt(cacheOf(main, id)) }));
    const { keyedRules, keyedDeny, keyedAsk, unread, heldAllow } = rules;
    const settings = valuesOf(config.read, ['look', 'permissions'], keyedDeny + keyedAsk + unread > 0);
    return {
        counts: { instructions: instructions.text !== null || instructions.keyed ? 1 : 0, skills: skillsIn(main).length, plugins: plugins.length, permissions: rules.count },
        // Hooks and the notify command never follow, so there is no part to count them in.
        hooks: 0, statusLine: false, keyedHooks: 0, otherHooks: 0, statusLineStays: null, keyedRules, keyedDeny, keyedAsk, longStops: 0, heldAllow, heldMode: false,
        keyedInstructions: instructions.keyed, uncheckedPlugins: plugins.filter((p) => p.it === null).length, unreadRules: unread,
        heldSettings: settings.held, unknownSettings: settings.unknown,
        servers: plugins.flatMap((p) => (p.it?.servers ?? []).map((server) => ({ plugin: p.id, server }))),
    };
}
