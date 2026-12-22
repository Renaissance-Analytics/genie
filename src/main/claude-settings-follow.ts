import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { mayHoldKey, type FollowFound, type FollowPartId } from '../core/account-settings-follow.js';

/**
 * CLAUDE CODE'S SETTINGS, PASSED ON TO AN ACCOUNT'S OWN FOLDER (Tynn #1182). `settings.json` is NEVER linked or copied: it is where
 * keys are (`env`, `apiKeyHelper`), and measured (Claude Code 2.1.330, Linux, settings-share-probe) a linked one let a plugin turned
 * off in one account turn it off in the main one. What follows is an ALLOW-LIST, part by part:
 *
 * - instructions: `CLAUDE.md` as ONE line that imports the main one (so what it imports is found from there); `rules/` linked;
 * - skills: `skills/`, `commands/`, `agents/`, `output-styles/`, `workflows/` linked as folders;
 * - plugins: the main plugin folder NAMED to Claude Code at launch as a SEED (CLAUDE_CODE_PLUGIN_SEED_DIR: loaded in place, never
 *   written to), so an account cannot change it and what a plugin keeps for itself (`plugins/data`, where a key can be) is each
 *   account's own. Never linked (an update from the account made the main records point into its folder) and not the shared root
 *   CLAUDE_CODE_PLUGIN_CACHE_DIR (that shares `data`). Which are on is `enabledPlugins`, in the account's own settings;
 * - permission rules, model and look, hooks and status line: those keys, checked one by one, in the account's own settings.
 *
 * A PLUGIN'S OWN HOOKS COME WITH IT. `disableAllHooks` is the only switch for them, and in an account's settings it also turns off the
 * project's hooks, Genie's own Stop hook among them (config-sync-targets.ts), so it is not set and the choice says so instead.
 *
 * WHAT THE ACCOUNT CHANGED IS THE ACCOUNT'S. Genie notes what it wrote (`.genie-follow.json`, only allowed values) and touches that
 * again only while it is still what Genie wrote. A folder or file the account has of its own is left. A part that no longer follows
 * is taken away the same way: a link as a link, never what it points to.
 */
const FOLDERS: Readonly<Partial<Record<FollowPartId, readonly string[]>>> = {
    instructions: ['rules'],
    skills: ['skills', 'commands', 'agents', 'output-styles', 'workflows'],
};
const LOOK_KEYS = ['model', 'effortLevel', 'alwaysThinkingEnabled', 'outputStyle', 'language', 'theme', 'editorMode'] as const;
const RULE_LISTS = ['allow', 'deny', 'ask', 'additionalDirectories'] as const;
const MODES: readonly unknown[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'];
const PLUGIN_ID = /^[\w.-]{1,100}@[\w.-]{1,100}$/;
export const PLUGIN_DIR_VARIABLE = 'CLAUDE_CODE_PLUGIN_SEED_DIR';
const NOTE = '.genie-follow.json';

type Json = Record<string, unknown>;
/** One value by the path of its key, and one list by its key: what an account's settings hold of the allow-list. */
interface Units { readonly values: Map<string, unknown>; readonly lists: Map<string, readonly string[]> }
interface Note { readonly values: Json; readonly lists: Record<string, readonly string[]>; readonly files: Record<string, string> }

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '' && x.length <= 4_000) : []);
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A JSON object from a file: `{}` when there is none, `null` when it is there and cannot be read as one. */
function readObject(file: string): Json | null {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null; }
    try { const v: unknown = JSON.parse(text.replace(/^\uFEFF/, '')); return isObject(v) ? v : null; } catch { return null; }
}

function writeWhole(file: string, text: string): void {
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600 });
    try { renameSync(tmp, file); } catch (error) { unlinkSync(tmp); throw error; }
}

/** The hooks that may follow: whole entries, and only those with no sign of a key. */
function hooksOf(settings: Json): { follow: Json; count: number } {
    const follow: Json = {};
    let count = 0;
    if (!isObject(settings['hooks'])) return { follow, count };
    for (const [event, groups] of Object.entries(settings['hooks'])) {
        if (!/^[A-Za-z]{1,40}$/.test(event) || !Array.isArray(groups)) continue;
        const kept: unknown[] = [];
        for (const group of groups) {
            if (!isObject(group) || !Array.isArray(group['hooks'])) continue;
            count += group['hooks'].length;
            // Only commands: an HTTP hook carries headers, and what else there is may carry anything.
            const hooks = group['hooks'].filter((h) => isObject(h) && h['type'] === 'command' && typeof h['command'] === 'string' && !mayHoldKey(JSON.stringify(h)))
                .map((h) => { const { type, command, timeout } = h as Json; return { type, command, ...(typeof timeout === 'number' ? { timeout } : {}) }; });
            if (hooks.length > 0) kept.push({ ...(typeof group['matcher'] === 'string' ? { matcher: group['matcher'] } : {}), hooks });
        }
        if (kept.length > 0) follow[event] = kept;
    }
    return { follow, count };
}

function statusLineOf(settings: Json): Json | null {
    const s = settings['statusLine'];
    if (!isObject(s) || s['type'] !== 'command' || typeof s['command'] !== 'string' || mayHoldKey(s['command'])) return null;
    return { type: 'command', command: s['command'], ...(typeof s['padding'] === 'number' ? { padding: s['padding'] } : {}) };
}

/** THE ALLOW-LIST: what of these settings the parts pass on, and nothing else. A key it does not name does not exist for it. */
export function allowedUnits(settings: Json, parts: readonly FollowPartId[]): Units {
    const values = new Map<string, unknown>(), lists = new Map<string, readonly string[]>();
    if (parts.includes('look')) for (const key of LOOK_KEYS) {
        const v = settings[key];
        if (typeof v === 'boolean' || (typeof v === 'string' && v.length <= 200 && !mayHoldKey(v))) values.set(key, v);
    }
    if (parts.includes('plugins') && isObject(settings['enabledPlugins'])) for (const [id, on] of Object.entries(settings['enabledPlugins'])) {
        if (PLUGIN_ID.test(id) && typeof on === 'boolean') values.set(`enabledPlugins/${id}`, on);
    }
    if (parts.includes('permissions') && isObject(settings['permissions'])) {
        const p = settings['permissions'];
        for (const name of RULE_LISTS) { const list = strings(p[name]).filter((r) => !mayHoldKey(r)); if (list.length > 0) lists.set(`permissions/${name}`, list); }
        if (MODES.includes(p['defaultMode'])) values.set('permissions/defaultMode', p['defaultMode']);
    }
    if (parts.includes('hooks')) {
        const { follow } = hooksOf(settings);
        if (Object.keys(follow).length > 0) values.set('hooks', follow);
        const line = statusLineOf(settings);
        if (line) values.set('statusLine', line);
    }
    return { values, lists };
}

/** `a` or `a/b` in a settings object. A plugin's id may hold a dot, never a slash. */
const split = (path: string): [string, string | null] => { const i = path.indexOf('/'); return i < 0 ? [path, null] : [path.slice(0, i), path.slice(i + 1)]; };
function read(settings: Json, path: string): unknown {
    const [key, inner] = split(path);
    if (inner === null) return settings[key];
    const outer = settings[key];
    return isObject(outer) && Object.hasOwn(outer, inner) ? outer[inner] : undefined;
}
function write(settings: Json, path: string, value: unknown): void {
    const [key, inner] = split(path);
    if (inner === null) { if (value === undefined) delete settings[key]; else settings[key] = value; return; }
    const outer = isObject(settings[key]) ? { ...settings[key] } : {};
    if (value === undefined) delete outer[inner]; else outer[inner] = value;
    if (Object.keys(outer).length === 0) delete settings[key]; else settings[key] = outer;
}

/**
 * THE ACCOUNT'S SETTINGS WITH WHAT FOLLOWS IN THEM. A value is written while the account holds what Genie last wrote (or, the first
 * time, nothing); one the account changed or took away stays as it is. A list is the account's own entries and the ones that follow.
 */
export function mergeUnits(settings: Json, now: Units, last: Pick<Note, 'values' | 'lists'>): { settings: Json; values: Json; lists: Record<string, readonly string[]> } {
    const out: Json = { ...settings }, values: Json = {}, lists: Record<string, readonly string[]> = {};
    for (const path of new Set([...Object.keys(last.values), ...now.values.keys()])) {
        // `null` in the note: the account's own value, never written by Genie.
        const had = last.values[path] ?? undefined, next = now.values.get(path);
        const mine = isDeepStrictEqual(read(out, path), had);
        if (mine) write(out, path, next);
        // Kept in the note when the account chose otherwise, so its choice is still told apart next time.
        if (next !== undefined) values[path] = mine ? next : had ?? null;
    }
    for (const path of new Set([...Object.keys(last.lists), ...now.lists.keys()])) {
        const had = last.lists[path] ?? [], next = now.lists.get(path) ?? [];
        const current = strings(read(out, path));
        const gone = had.filter((r) => !current.includes(r));
        const list = [...new Set([...current.filter((r) => !had.includes(r) || next.includes(r)), ...next.filter((r) => !gone.includes(r))])];
        if (list.length > 0 || current.length > 0) write(out, path, list.length > 0 ? list : undefined);
        if (next.length > 0) lists[path] = next;
    }
    return { settings: out, values, lists };
}

const linkOf = (path: string): string | null => {
    try { return lstatSync(path).isSymbolicLink() ? resolve(dirname(path), readlinkSync(path).replace(/^\\\\\?\\/, '')) : null; } catch { return null; }
};
const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase().replace(/[\\/]+$/, '') === b.toLowerCase().replace(/[\\/]+$/, '') : a.replace(/\/+$/, '') === b.replace(/\/+$/, ''));
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };
/** A link removed as a link (a junction with rmdir on Windows): never what it points to. */
const removeLink = (path: string): void => { try { unlinkSync(path); } catch { rmdirSync(path); } };

/** One folder linked, or its link taken away. Genie's link is the one to the main folder's; any other is the account's own. */
function followFolder(from: string, to: string, wanted: boolean): void {
    const target = linkOf(to);
    if (!wanted || !isFolder(from)) { if (target !== null && samePath(target, resolve(from))) removeLink(to); return; }
    if (target !== null) return;
    // Something of the account's own is there: left, unless it is an empty folder Claude Code made.
    if (lstatSync(to, { throwIfNoEntry: false })) { try { rmdirSync(to); } catch { return; } }
    symlinkSync(resolve(from), to, process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * One small file Genie writes while it is what Genie wrote; `null` takes it away. The hash to note, or `null`. `line`: what to take out
 * of a file the account has added to since (its CLAUDE.md, with a memory of its own beside Genie's import line).
 */
function followFile(file: string, text: string | null, noted: string | undefined, line?: string): string | null {
    let current: string | null = null;
    try { current = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return noted ?? null; }
    if (text === null && current === null) return null;
    if (text === null && line !== undefined && noted !== undefined && current !== null && sha(current) !== noted && current.includes(line)) {
        writeWhole(file, current.replace(line, ''));
        return null;
    }
    // The account's own, or taken away in the account: its choice, still noted as such.
    if (current === null ? noted !== undefined : sha(current) !== noted) return noted ?? null;
    if (text === null) { if (current !== null) unlinkSync(file); return null; }
    if (current !== text) writeWhole(file, text);
    return sha(text);
}

/** The line that imports the main CLAUDE.md: forward slashes and escaped spaces, as Claude Code reads an import. */
export const importLine = (file: string): string => `@${file.replaceAll('\\', '/').replaceAll(' ', '\\ ')}\n`;

function noteOf(dir: string): Note {
    const n = readObject(join(dir, NOTE)) ?? {};
    const files = isObject(n['files']) ? Object.fromEntries(Object.entries(n['files']).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
    return { values: isObject(n['values']) ? n['values'] : {}, lists: isObject(n['lists']) ? Object.fromEntries(Object.entries(n['lists']).map(([k, v]) => [k, strings(v)])) : {}, files };
}

/**
 * PASS ON TO `dir` WHAT THE PARTS SAY, from `main`. Answers the variables a launch in `dir` needs, and what could not be done (each
 * step on its own: one that fails leaves the others). Never throws; no value of anybody's settings is in what it says.
 */
export function applyClaudeFollow(input: { readonly main: string; readonly dir: string; readonly parts: readonly FollowPartId[] }): { env: Record<string, string>; problems: string[] } {
    const { main, dir, parts } = input;
    const problems: string[] = [];
    if (samePath(resolve(main), resolve(dir)) || !isFolder(dir)) return { env: {}, problems };
    const step = <T>(what: string, fallback: T, run: () => T): T => { try { return run(); } catch (error) { problems.push(`${what}: ${(error as NodeJS.ErrnoException).code ?? 'failed'}`); return fallback; } };
    const last = noteOf(dir);
    for (const [part, names] of Object.entries(FOLDERS) as Array<[FollowPartId, readonly string[]]>) for (const name of names) {
        step(name, undefined, () => followFolder(join(main, name), join(dir, name), parts.includes(part)));
    }
    const files: Record<string, string> = {};
    const file = (name: string, text: () => string | null, line?: string) => {
        const kept = step(name, last.files[name] ?? null, () => followFile(join(dir, name), text(), last.files[name], line));
        if (kept !== null) files[name] = kept;
    };
    file('CLAUDE.md', () => (parts.includes('instructions') && lstatSync(join(main, 'CLAUDE.md'), { throwIfNoEntry: false }) ? importLine(resolve(main, 'CLAUDE.md')) : null), importLine(resolve(main, 'CLAUDE.md')));
    file('keybindings.json', () => {
        if (!parts.includes('look')) return null;
        const keys = readObject(join(main, 'keybindings.json'));
        const text = keys && Object.keys(keys).length > 0 ? `${JSON.stringify(keys, null, 2)}\n` : null;
        return text !== null && mayHoldKey(text) ? null : text;
    });
    const settled = step('settings.json', { values: last.values, lists: last.lists as Record<string, readonly string[]> }, () => {
        // A settings file that is not a JSON object is the person's to fix, on either side: nothing is changed.
        const from = readObject(join(main, 'settings.json')), own = readObject(join(dir, 'settings.json'));
        if (from === null || own === null) { problems.push(`settings.json: ${from === null ? 'the main one' : 'the account\'s'} is not a JSON object`); return { values: last.values, lists: last.lists as Record<string, readonly string[]> }; }
        const merged = mergeUnits(own, allowedUnits(from, parts), last);
        if (!isDeepStrictEqual(merged.settings, own)) writeWhole(join(dir, 'settings.json'), `${JSON.stringify(merged.settings, null, 2)}\n`);
        return { values: merged.values, lists: merged.lists };
    });
    const note: Note = { values: settled.values, lists: settled.lists, files };
    step(NOTE, null, () => { if (!isDeepStrictEqual(note, last)) writeWhole(join(dir, NOTE), `${JSON.stringify(note, null, 2)}\n`); return null; });
    const plugins = join(resolve(main), 'plugins');
    return { env: parts.includes('plugins') && isFolder(plugins) ? { [PLUGIN_DIR_VARIABLE]: plugins } : {}, problems };
}

/** What the main folder holds of each part: counts, never what is in it. */
export function findClaudeSettings(main: string): FollowFound {
    const names = (folder: string, keep: (name: string) => boolean): number => { try { return readdirSync(join(main, folder)).filter((n) => !n.startsWith('.') && keep(n)).length; } catch { return 0; } };
    const settings = readObject(join(main, 'settings.json')) ?? {};
    const permissions = isObject(settings['permissions']) ? settings['permissions'] : {};
    const rules = (['allow', 'deny', 'ask'] as const).flatMap((k) => strings(permissions[k]));
    const { count: hooks, follow } = hooksOf(settings);
    const statusLine = isObject(settings['statusLine']);
    const following = Object.values(follow).flatMap((groups) => (groups as Array<{ hooks: unknown[] }>).flatMap((g) => g.hooks)).length;
    return {
        counts: {
            instructions: (lstatSync(join(main, 'CLAUDE.md'), { throwIfNoEntry: false }) ? 1 : 0) + names('rules', (n) => n.endsWith('.md') || isFolder(join(main, 'rules', n))),
            skills: names('skills', (n) => isFolder(join(main, 'skills', n))) + ['commands', 'agents', 'output-styles', 'workflows'].reduce((sum, f) => sum + names(f, () => true), 0),
            plugins: isObject(settings['enabledPlugins']) ? Object.keys(settings['enabledPlugins']).filter((id) => PLUGIN_ID.test(id)).length : 0,
            permissions: rules.length,
            hooks: hooks + (statusLine ? 1 : 0),
        },
        hooks, statusLine, keyedRules: rules.filter(mayHoldKey).length,
        keyedHooks: hooks - following + (statusLine && statusLineOf(settings) === null ? 1 : 0),
    };
}
