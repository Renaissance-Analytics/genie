import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { renameOverSync } from '../core/atomic-rename.js';
import { readText } from './claude-account-dirs.js';
import { unwrapped } from './claude-wrappers.js';
import { mayHoldKey, type FollowFound, type FollowOwn, type FollowPartId } from '../core/account-settings-follow.js';

/**
 * CLAUDE CODE'S SETTINGS, PASSED ON TO AN ACCOUNT'S OWN FOLDER (Tynn #1182). `settings.json` is NEVER linked or copied: it is where
 * keys are (`env`, `apiKeyHelper`), and measured (Claude Code 2.1.330, Linux, settings-share-probe) a linked one let a plugin turned
 * off in one account turn it off in the main one. What follows is an ALLOW-LIST, part by part:
 *
 * - instructions: `CLAUDE.md` as ONE line that imports the main one (so what it imports is found from there); `rules/` linked;
 * - skills: `skills/`, `commands/`, `agents/`, `output-styles/`, `workflows/` linked as folders;
 * - plugins: records of the account's OWN (`plugins/installed_plugins.json`, `known_marketplaces.json`) that point at the main one's
 *   installed files. Measured (Claude Code 2.1.356, Linux, plugin-ways-probe): they load at the first start, a plugin gets the
 *   account's own `plugins/data` (where it may keep a key), and an update, disable or uninstall there changes nothing in the main
 *   folder. Not the seed folder (CLAUDE_CODE_PLUGIN_SEED_DIR: nothing at the first start, and never a plugin from a marketplace
 *   that is a local folder), not CLAUDE_CODE_PLUGIN_CACHE_DIR (shares `data`), and never linked (an update from the account made
 *   the main records point into its folder). Which are on is `enabledPlugins`, in the account's own settings;
 * - permission rules, model and look, hooks and status line: those keys, checked one by one, in the account's own settings.
 *
 * A PLUGIN'S OWN HOOKS COME WITH IT. `disableAllHooks` is the only switch for them, and in an account's settings it also turns off the
 * project's hooks, Genie's own Stop hook among them (config-sync-targets.ts), so it is not set and the choice says so instead.
 *
 * THE PERSON'S OWN HOOKS AND STATUS LINE follow unless they chose otherwise (Tynn #1243), each with what says when and how it runs: a
 * hook without its condition would run more often than in the main account, so one with a setting Genie does not know stays. Turned off
 * there (`disableAllHooks`), none is passed on.
 *
 * A DENY OR ASK RULE WITH A KEY IN IT IS NOT PASSED ON, AND NEITHER IS WHAT WOULD RUN IT UNASKED (Tynn #1186). Claude Code reads deny,
 * then ask, then allow, and a deny holds in every mode; without it, an allow rule or a mode that asks nothing would let the denied
 * command run on the other account. So those stay too, and the person is told that a deny rule is missing there.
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
/** The modes that run nothing the rules would have asked about. */
const ASKING_MODES: readonly unknown[] = ['default', 'plan', 'dontAsk'];
const PLUGIN_ID = /^[\w.-]{1,100}@[\w.-]{1,100}$/;
const NOTE = '.genie-follow.json';

type Json = Record<string, unknown>;
/** One value by the path of its key, and one list by its key: what an account's settings hold of the allow-list. */
interface Units { readonly values: Map<string, unknown>; readonly lists: Map<string, readonly string[]> }
/** `lists`: what Genie put in each. `removed`: what the account took out of it again. `both`: what is the account's own and the main one's too. */
interface Note { readonly values: Json; readonly lists: Record<string, readonly string[]>; readonly removed: Record<string, readonly string[]>; readonly both: Record<string, readonly string[]>; readonly files: Record<string, string>; readonly plugins: Record<string, string>; readonly markets: Record<string, string> }

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);
const LONGEST_RULE = 4_000;
const strings = (v: unknown): string[] => texts(v).filter((x) => x.length <= LONGEST_RULE);
const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

/** A JSON object from a file: `{}` when there is none, `null` when it is there and cannot be read as one. */
function readObject(file: string): Json | null {
    const text = readText(file);
    if (typeof text !== 'string') return text === undefined ? {} : null;
    try { const v: unknown = JSON.parse(text); return isObject(v) ? v : null; } catch { return null; }
}

export function writeWhole(file: string, text: string | Buffer): void {
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600 });
    renameOverSync(tmp, file);
}

const isText = (v: unknown): boolean => typeof v === 'string', isFlag = (v: unknown): boolean => typeof v === 'boolean', isNumber = (v: unknown): boolean => typeof v === 'number';
/** Every setting a command hook has, and the status line (Claude Code's reference, read 2026-12-23). */
const HOOK_FIELDS: Readonly<Record<string, (v: unknown) => boolean>> = {
    type: (v) => v === 'command', command: isText, args: (v) => Array.isArray(v) && v.every(isText), if: isText, timeout: isNumber, statusMessage: isText,
    async: isFlag, asyncRewake: isFlag, once: isFlag, shell: isText, onFailure: isText,
};
const LINE_FIELDS: Readonly<Record<string, (v: unknown) => boolean>> = { type: (v) => v === 'command', command: isText, padding: isNumber, refreshInterval: isNumber, hideVimModeIndicator: isFlag };
const GROUP_FIELDS: Readonly<Record<string, (v: unknown) => boolean>> = { matcher: isText, hooks: Array.isArray };
/** Whether Genie knows all of it. Without a setting it does not know, it could run differently on the other account, so it stays. */
const knownWhole = (value: Json, fields: typeof HOOK_FIELDS): boolean => Object.entries(value).every(([k, v]) => Object.hasOwn(fields, k) && fields[k]!(v));
/** Why one stays: it may hold a key, or it is of a kind that is not passed on (an HTTP hook, a setting Genie does not know). */
type Stays = 'keyed' | 'other';
/** A hook or a status line, or why it stays. */
function commandOf(h: unknown, fields: typeof HOOK_FIELDS): Json | Stays {
    if (!isObject(h)) return 'other';
    const { command, args } = h;
    // Program and arguments apart are read as the one command they are.
    const line = typeof command !== 'string' ? '' : args === undefined ? command : [command, ...texts(args)].map((w) => JSON.stringify(w)).join(' ');
    if (mayHoldKey(line) || mayHoldKey(JSON.stringify(h))) return 'keyed';
    return h['type'] === 'command' && typeof command === 'string' && knownWhole(h, fields) ? h : 'other';
}

/** The hooks that may follow, whole, and how many stay for each reason. Turned off (`disableAllHooks`) there are none. */
function hooksOf(settings: Json): { follow: Json; count: number } & Record<Stays, number> {
    const follow: Json = {}, stays = { keyed: 0, other: 0 };
    let count = 0;
    if (!isObject(settings['hooks']) || settings['disableAllHooks'] === true) return { follow, count, ...stays };
    for (const [event, groups] of Object.entries(settings['hooks'])) {
        if (!/^[A-Za-z]{1,40}$/.test(event) || !Array.isArray(groups)) continue;
        const kept: unknown[] = [];
        for (const group of groups) {
            if (!isObject(group) || !Array.isArray(group['hooks'])) continue;
            count += group['hooks'].length;
            const { hooks: all, ...rest } = group as Json & { hooks: unknown[] };
            const why: Stays | null = mayHoldKey(JSON.stringify(rest)) ? 'keyed' : knownWhole(group, GROUP_FIELDS) ? null : 'other';
            const hooks: Json[] = [];
            for (const h of all) {
                const one = commandOf(h, HOOK_FIELDS);
                if (typeof one === 'string') stays[one] += 1; else if (why !== null) stays[why] += 1; else hooks.push(one);
            }
            if (hooks.length > 0) kept.push({ ...rest, hooks });
        }
        if (kept.length > 0) follow[event] = kept;
    }
    return { follow, count, ...stays };
}

/** The status line, why it stays, or `null`: there is none. Claude Code turns it off with the hooks. */
const statusLineOf = (settings: Json): Json | Stays | null => (settings['disableAllHooks'] === true || !isObject(settings['statusLine']) ? null : commandOf(settings['statusLine'], LINE_FIELDS));

/** `Bash(curl *)` as its tool and what it says of it. Tools that one rule covers together count as one. */
function ruleOf(rule: string): { readonly tool: string; readonly says: string | null } {
    const [, tool = rule, says] = /^([^()]*)(?:\(([\s\S]*)\))?$/.exec(rule) ?? [];
    return { tool: /^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool) ? 'Read' : /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool) ? 'Edit' : tool, says: says === undefined || /^:?\*?$/.test(says) ? null : says };
}
/** Up to its first `*`, and whether there is one. */
const startOf = (says: string): { readonly text: string; readonly open: boolean } => { const s = says.replace(/:\*$/, ' *'), i = s.indexOf('*'); return { text: (i < 0 ? s : s.slice(0, i)).trim(), open: i >= 0 }; };

/** Whether an allow rule may let through something a deny or ask rule names. Yes where Genie cannot tell. */
export function mayAllow(allow: string, stopped: string): boolean {
    const a = ruleOf(allow), s = ruleOf(stopped);
    if (/[()]/.test(s.tool)) return true; // Not a rule Genie can read.
    if (a.tool !== s.tool) return a.tool.includes('*') || s.tool.includes('*') || s.tool.startsWith(`${a.tool}__`);
    // Only Bash rules are the command's own text: a path or a PowerShell name can be written in more than one way.
    if (a.tool !== 'Bash' || a.says === null || s.says === null) return true;
    const to = startOf(s.says), program = to.text.split(/\s/)[0]!;
    const meets = (says: string): boolean => { const from = startOf(says); return from.text === to.text || (from.open && to.text.startsWith(from.text)) || (to.open && from.text.startsWith(to.text)); };
    // Behind the programs Claude Code sees through (`timeout 5 cur*`), which may leave the command open (`timeout *`).
    const behind = unwrapped(a.says.replace(/:\*$/, ' *'));
    return meets(a.says) || behind === null || behind.some(meets)
        // Behind any other (`doas curl *`): named in what is left, not in what was taken off, where `timeout` may be in every rule.
        || (behind.at(-1) ?? a.says).split(/\s+/).slice(1).some((w) => w.replace(/:?\*$/, '') === program);
}

interface Rules { readonly lists: ReadonlyMap<string, readonly string[]>; readonly mode: unknown; readonly found: Pick<FollowFound, 'keyedRules' | 'keyedDeny' | 'keyedAsk' | 'longStops' | 'heldAllow' | 'heldMode'> }
/** The permission rules that may follow, and how many stay behind for what reason. */
function rulesOf(settings: Json): Rules {
    const p = isObject(settings['permissions']) ? settings['permissions'] : {};
    const all = new Map(RULE_LISTS.map((name) => [name, strings(p[name])] as const)), keyed = (name: typeof RULE_LISTS[number]) => all.get(name)!.filter(mayHoldKey);
    const lists = new Map<string, readonly string[]>(RULE_LISTS.map((name) => [name, all.get(name)!.filter((r) => !mayHoldKey(r))]));
    // One too long to pass on stays behind as one with a key does: said, and what it stops held back.
    const long = (name: 'deny' | 'ask') => texts(p[name]).filter((r) => r.length > LONGEST_RULE), longStops = long('deny').length + long('ask').length;
    const deny = [...keyed('deny'), ...long('deny')], ask = [...keyed('ask'), ...long('ask')], stops = [...deny, ...ask], allow = lists.get('allow')!;
    const follow = allow.filter((rule) => !stops.some((s) => mayAllow(rule, s)));
    lists.set('allow', follow);
    const known = MODES.includes(p['defaultMode']), heldMode = known && stops.length > 0 && !ASKING_MODES.includes(p['defaultMode']);
    return { lists, mode: known && !heldMode ? p['defaultMode'] : undefined, found: { keyedRules: keyed('allow').length, keyedDeny: deny.length, keyedAsk: ask.length, longStops, heldAllow: allow.length - follow.length, heldMode } };
}

const KEY_NAMES = 'escape|esc|enter|return|tab|space|up|down|left|right|home|end|pageup|pagedown|backspace|delete|insert|wheelup|wheeldown|f\\d{1,2}';
/** `ctrl+x ctrl+k`: up to four keys, each a character or a named one after its modifiers. */
const KEYSTROKE = new RegExp(`^(?:(?:(?:ctrl|control|shift|alt|opt|option|meta|cmd|command|super|win)\\+)*(?:${KEY_NAMES}|\\S)(?: (?=\\S)|$)){1,4}$`, 'i');
/** `chat:submit`, or `command:` and a command's name. */
const KEY_ACTION = /^(command(:[\w-]{1,60}){1,3}|[A-Za-z]{1,40}:[A-Za-z]{1,40})$/;
/** The shortcuts that may follow (code.claude.com/docs/en/keybindings): contexts, keystrokes and actions. Nothing else in the file. */
function shortcutsOf(file: Json): Json | null {
    const bindings = (Array.isArray(file['bindings']) ? file['bindings'] : []).flatMap((block: unknown) => {
        if (!isObject(block) || typeof block['context'] !== 'string' || !/^[A-Za-z]{1,40}$/.test(block['context']) || !isObject(block['bindings'])) return [];
        const keys = Object.entries(block['bindings']).filter(([key, action]) => KEYSTROKE.test(key) && (action === null || (typeof action === 'string' && KEY_ACTION.test(action) && !mayHoldKey(action))));
        return keys.length > 0 ? [{ context: block['context'], bindings: Object.fromEntries(keys) }] : [];
    });
    return bindings.length > 0 ? { bindings } : null;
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
        const rules = rulesOf(settings);
        for (const [name, list] of rules.lists) if (list.length > 0) lists.set(`permissions/${name}`, list);
        if (rules.mode !== undefined) values.set('permissions/defaultMode', rules.mode);
    }
    if (parts.includes('hooks')) {
        const { follow } = hooksOf(settings);
        if (Object.keys(follow).length > 0) values.set('hooks', follow);
        const line = statusLineOf(settings);
        if (isObject(line)) values.set('statusLine', line);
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
 * time, nothing); one the account changed or took away stays as it is. A list is the account's own entries, then the ones that follow in
 * the main one's order: a rule that comes back later is where it is in the main one, not at the end.
 *
 * WHAT THE PERSON TOOK OUT STAYS OUT (Tynn #1189), also when it stops following for a while, until they put it back. Remembered for
 * what allows more (LOOSER); a deny or ask rule that follows again comes back. An entry that was there before Genie wrote it is the
 * account's own, and stays when the main one drops it. While the main one has it too it is noted as such (`both`): Genie did not write
 * it, and without that note its absence later would read as a new rule of the main one's and be written back. A note from before this cannot tell: such an entry goes with the main one's.
 *
 * NOTHING THE ACCOUNT WROTE IS LOST BECAUSE GENIE CANNOT READ IT: an entry too long to pass on, or that is no text, stays; a list that
 * is no list, or `permissions` that is no object, is left as it is and nothing is put in it.
 */
const LOOSER: ReadonlySet<string> = new Set(['permissions/allow', 'permissions/additionalDirectories']);
/** Whether the account has something at this path, or where it would go, that Genie cannot add to. */
const isForeign = (settings: Json, path: string, list: boolean): boolean => {
    const [key, inner] = split(path), outer = settings[key], value = read(settings, path);
    return (inner !== null && outer !== undefined && !isObject(outer)) || (list && value !== undefined && !Array.isArray(value));
};
export function mergeUnits(settings: Json, now: Units, last: Pick<Note, 'values' | 'lists' | 'removed' | 'both'>): { settings: Json } & Pick<Note, 'values' | 'lists' | 'removed' | 'both'> {
    const out: Json = { ...settings }, values: Json = {}, lists: Record<string, readonly string[]> = {}, removed: Record<string, readonly string[]> = {}, both: Record<string, readonly string[]> = {};
    for (const path of new Set([...Object.keys(last.values), ...now.values.keys()])) {
        // `null` in the note: the account's own value, never written by Genie.
        if (isForeign(out, path, false)) { if (Object.hasOwn(last.values, path)) values[path] = last.values[path]; continue; }
        const had = last.values[path] ?? undefined, next = now.values.get(path);
        // A mode of its own that the account took out is not an empty place for the main one's.
        const mode = path === 'permissions/defaultMode', mine = isDeepStrictEqual(read(out, path), had) && !(mode && last.values[path] === null);
        if (mine) write(out, path, next);
        // Kept in the note when the account chose otherwise, so its choice is still told apart next time.
        if (next !== undefined) values[path] = mine ? next : had ?? null;
        // A mode that is held back for a while is not put back over the account's choice either.
        else if (!mine && mode && Object.hasOwn(last.values, path)) values[path] = had ?? null;
    }
    for (const path of new Set([...Object.keys(last.lists), ...Object.keys(last.removed), ...Object.keys(last.both), ...now.lists.keys()])) {
        const had = last.lists[path] ?? [], next = now.lists.get(path) ?? [];
        if (isForeign(out, path, true)) { if (had.length > 0) lists[path] = had; if (last.removed[path]) removed[path] = last.removed[path]; if (last.both[path]) both[path] = last.both[path]; continue; }
        const current = (read(out, path) ?? []) as readonly unknown[], own = current.filter((r) => typeof r !== 'string' || !had.includes(r));
        // An older Genie may have passed on a rule with a key in it: never written down again.
        const noted = (r: string) => next.includes(r) || (LOOSER.has(path) && !mayHoldKey(r));
        // Every rule the main one is known to have had: here still, or taken out.
        const known = [...new Set([...(last.removed[path] ?? []), ...had, ...(last.both[path] ?? [])])].filter(noted);
        const gone = known.filter((r) => !current.includes(r)), shared = [...new Set([...known, ...next])].filter((r) => own.includes(r));
        const follow = [...new Set(next)].filter((r) => !gone.includes(r) && !own.includes(r));
        const list = [...own, ...follow];
        // With nothing to add or take away it stays in the order the person has it in.
        const asItIs = list.length === current.length && follow.every((r) => current.includes(r));
        if (!asItIs) write(out, path, list.length > 0 ? list : undefined);
        if (follow.length > 0) lists[path] = follow;
        if (gone.length > 0) removed[path] = gone;
        if (shared.length > 0) both[path] = shared;
    }
    return { settings: out, values, lists, removed, both };
}

export const linkOf = (path: string): string | null => {
    try { return lstatSync(path).isSymbolicLink() ? resolve(dirname(path), readlinkSync(path).replace(/^\\\\\?\\/, '')) : null; } catch { return null; }
};
export const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase().replace(/[\\/]+$/, '') === b.toLowerCase().replace(/[\\/]+$/, '') : a.replace(/\/+$/, '') === b.replace(/\/+$/, ''));
export const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };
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
export function followFile(file: string, text: string | null, noted: string | undefined, line?: string): string | null {
    // As bytes: what the person wrote there goes back as it was, whatever its encoding.
    let current: Buffer | null = null;
    try { current = readFileSync(file); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return noted ?? null; }
    if (text === null && current === null) return null;
    if (text === null && line !== undefined && noted !== undefined && current !== null && sha(current) !== noted && current.includes(line)) {
        const at = current.indexOf(line);
        writeWhole(file, Buffer.concat([current.subarray(0, at), current.subarray(at + Buffer.byteLength(line))]));
        return null;
    }
    // The account's own, or taken away in the account: its choice, still noted as such.
    if (current === null ? noted !== undefined : sha(current) !== noted) return noted ?? null;
    if (text === null) { if (current !== null) unlinkSync(file); return null; }
    if (current === null) writeWhole(file, text);
    else if (sha(current) !== sha(text)) writeWhole(file, text);
    return sha(text);
}

/** One of Claude Code's plugin records, and where it says the thing is: that is how Genie knows its own again. */
interface PluginRecord { readonly value: Json; readonly at: string }
const MARKET = /^[A-Za-z0-9][\w.-]{0,99}$/;
const pathOf = (v: unknown): string | null => (typeof v === 'string' && isAbsolute(v) && existsSync(v) ? v : null);

/** A plugin installed for the person (not for one project), as an allow-list of its record. */
function installedOf(plugins: Json): Map<string, PluginRecord> {
    const out = new Map<string, PluginRecord>();
    for (const [id, list] of Object.entries(plugins)) {
        const it = PLUGIN_ID.test(id) && Array.isArray(list) ? list.find((x): x is Json => isObject(x) && x['scope'] === 'user') : undefined;
        const at = pathOf(it?.['installPath']);
        if (it === undefined || at === null) continue;
        const value: Json = { scope: 'user', installPath: at };
        for (const [key, form] of [['version', /^[\w.+-]{1,100}$/], ['installedAt', /^[\dTZ:.+-]{1,40}$/], ['lastUpdated', /^[\dTZ:.+-]{1,40}$/], ['gitCommitSha', /^[0-9a-f]{7,64}$/]] as const) {
            const v = it[key];
            if (typeof v === 'string' && form.test(v)) value[key] = v;
        }
        // Yes and no only: the plugin's own declarations can be here too, with whatever they hold.
        if (isObject(it['entryDeclarations'])) value['entryDeclarations'] = Object.fromEntries(Object.entries(it['entryDeclarations']).filter(([, v]) => typeof v === 'boolean'));
        out.set(id, { value, at });
    }
    return out;
}

/** An address with no sign-in in it, or `null`. `git@host:owner/repo` is no URL and holds none. */
function addressOf(text: string): string | null {
    if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) return text;
    try { const url = new URL(text); if (/^https?:$/.test(url.protocol)) url.username = ''; url.password = ''; url.search = ''; url.hash = ''; return url.href; } catch { return null; }
}

/**
 * A marketplace, as an allow-list of its record. Claude Code loads no plugin of one it does not know, so none is left out: one whose
 * source has a form Genie does not know, or may hold a key even so, is named as the folder the main account has it in.
 * Never updated from the account: Claude Code refuses to refresh one outside the account's own folder.
 */
function marketsOf(markets: Json): Map<string, PluginRecord> {
    const out = new Map<string, PluginRecord>();
    for (const [name, it] of Object.entries(markets)) {
        const at = isObject(it) && typeof it['installLocation'] === 'string' && isAbsolute(it['installLocation']) ? it['installLocation'] : null;
        if (!MARKET.test(name) || !isObject(it) || at === null) continue;
        const from = isObject(it['source']) ? it['source'] : {};
        const source: Json = {};
        for (const key of ['source', 'repo', 'url', 'ref', 'path', 'package']) {
            const v = from[key], text = typeof v === 'string' && v.length <= 1_000 ? key === 'url' ? addressOf(v) : v : null;
            if (text !== null) source[key] = text;
        }
        const known = ['github', 'git', 'url', 'npm', 'file', 'directory'].includes(String(source['source'])) && ['repo', 'url', 'path', 'package'].some((k) => k in source);
        const clean = Object.entries(source).every(([key, v]) => key === 'path' || !mayHoldKey(v as string));
        const updated = it['lastUpdated'];
        out.set(name, { at, value: { source: known && clean ? source : { source: 'directory', path: at }, installLocation: at,
            ...(typeof updated === 'string' && /^[\dTZ:.+-]{1,40}$/.test(updated) ? { lastUpdated: updated } : {}), autoUpdate: false } });
    }
    return out;
}

/**
 * THE ACCOUNT'S RECORDS WITH THE ONES THAT FOLLOW IN THEM. A record is Genie's while it points where Genie pointed it; one the
 * account updated, installed or removed itself is the account's. `''` in the note: the account's own, never written by Genie.
 * What a record has beside the fields Genie writes is not Genie's: it stays while the record does.
 */
const besides = (entry: unknown, known: readonly string[]): Json => (isObject(entry) ? Object.fromEntries(Object.entries(entry).filter(([k]) => !known.includes(k))) : {});
const INSTALL_FIELDS = ['scope', 'installPath', 'version', 'installedAt', 'lastUpdated', 'gitCommitSha', 'entryDeclarations'], MARKET_FIELDS = ['source', 'installLocation', 'lastUpdated', 'autoUpdate'];
function mergeRecords(own: Json, now: ReadonlyMap<string, PluginRecord>, last: Readonly<Record<string, string>>, at: (entry: unknown) => string | undefined, put: (entry: unknown, value: Json | undefined) => unknown): { own: Json; noted: Record<string, string> } {
    const out: Json = { ...own }, noted: Record<string, string> = {};
    for (const id of new Set([...Object.keys(last), ...now.keys()])) {
        const had = Object.hasOwn(last, id) ? last[id] : undefined, next = now.get(id), entry = Object.hasOwn(out, id) ? out[id] : undefined;
        const mine = at(entry) === had || (next !== undefined && at(entry) === next.at);
        if (mine) { const v = put(entry, next?.value); if (v === undefined) delete out[id]; else out[id] = v; }
        if (next) noted[id] = mine ? next.at : had ?? '';
    }
    return { own: out, noted };
}

/** The account's plugin records made to match, or what Genie wrote taken out of them. The main folder is only read. */
function followPlugins(main: string, dir: string, wanted: boolean, last: Pick<Note, 'plugins' | 'markets'>, problems: string[]): Pick<Note, 'plugins' | 'markets'> {
    const folder = join(dir, 'plugins');
    // Linked by the person: what is written there is written somewhere else.
    if (linkOf(folder) !== null || (!wanted && Object.keys(last.plugins).length + Object.keys(last.markets).length === 0)) return last;
    const one = (name: string, had: Readonly<Record<string, string>>, open: (file: Json) => Json | null, close: (records: Json, file: Json) => Json, now: (records: Json) => Map<string, PluginRecord>, at: (entry: unknown) => string | undefined, put: (entry: unknown, value: Json | undefined) => unknown): Record<string, string> => {
        const file = join(folder, name), read = (path: string) => { const v = readObject(path); return v === null ? null : Object.keys(v).length === 0 ? {} : open(v); };
        const from = wanted ? read(join(main, 'plugins', name)) : {}, own = read(file);
        if (from === null || own === null) { problems.push(`${name}: ${from === null ? 'the main one' : 'the account\'s'} is not in a form Genie knows`); return { ...had }; }
        const merged = mergeRecords(own, now(from), had, at, put);
        if (!isDeepStrictEqual(merged.own, own)) {
            const whole = close(merged.own, readObject(file) ?? {});
            if (Object.keys(merged.own).length === 0 && Object.keys(whole).every((k) => k === 'version' || k === 'plugins')) unlinkSync(file);
            else { mkdirSync(folder, { recursive: true }); writeWhole(file, `${JSON.stringify(whole, null, 2)}\n`); }
        }
        return merged.noted;
    };
    // An install is one entry per scope: only the person's own is Genie's to write.
    const users = (entry: unknown): Json | undefined => (Array.isArray(entry) ? entry.find((x): x is Json => isObject(x) && x['scope'] === 'user') : undefined);
    const where = (v: unknown): string | undefined => (v === undefined ? undefined : typeof v === 'string' ? v : '?');
    // The marketplaces first: a plugin recorded without its own is one Claude Code calls missing.
    const markets = one('known_marketplaces.json', last.markets, (f) => f, (r) => r, marketsOf, (e) => (e === undefined ? undefined : where(isObject(e) ? e['installLocation'] ?? '?' : '?')), (e, value) => value && { ...besides(e, MARKET_FIELDS), ...value });
    const plugins = one('installed_plugins.json', last.plugins, (f) => (f['version'] === 2 && isObject(f['plugins']) ? f['plugins'] : null), (r, file) => ({ ...file, version: 2, plugins: r }), installedOf,
        (e) => { const it = users(e); return it === undefined ? (e === undefined || Array.isArray(e) ? undefined : '?') : where(it['installPath'] ?? '?'); },
        (e, value) => { const others = Array.isArray(e) ? e.filter((x) => x !== users(e)) : []; return value === undefined && others.length === 0 ? undefined : value === undefined ? others : [{ ...besides(users(e), INSTALL_FIELDS), ...value }, ...others]; });
    return { plugins, markets };
}

/** The line that imports the main CLAUDE.md: forward slashes and escaped spaces, as Claude Code reads an import. */
export const importLine = (file: string): string => `@${file.replaceAll('\\', '/').replaceAll(' ', '\\ ')}\n`;

function noteOf(dir: string): Note {
    const n = readObject(join(dir, NOTE)) ?? {};
    const words = (v: unknown): Record<string, string> => (isObject(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {});
    const rules = (v: unknown): Record<string, readonly string[]> => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, list]) => [k, strings(list)])) : {});
    return { values: isObject(n['values']) ? n['values'] : {}, lists: rules(n['lists']), removed: rules(n['removed']), both: rules(n['both']), files: words(n['files']), plugins: words(n['plugins']), markets: words(n['markets']) };
}

/**
 * PASS ON TO `dir` WHAT THE PARTS SAY, from `main`. Answers what could not be done (each step on its own: one that fails leaves the
 * others). Never throws; no value of anybody's settings is in what it says.
 */
export function applyClaudeFollow(input: { readonly main: string; readonly dir: string; readonly parts: readonly FollowPartId[] }): { problems: string[] } {
    const { main, dir, parts } = input;
    const problems: string[] = [];
    if (samePath(resolve(main), resolve(dir)) || !isFolder(dir)) return { problems };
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
        const found = readObject(join(main, 'keybindings.json'));
        // Not "there are none": what the account was given stays.
        if (found === null) throw new Error('the main one could not be read');
        const keys = shortcutsOf(found);
        return keys && `${JSON.stringify(keys, null, 2)}\n`;
    });
    const unchanged: Pick<Note, 'values' | 'lists' | 'removed' | 'both'> = { values: last.values, lists: last.lists, removed: last.removed, both: last.both };
    const settled = step('settings.json', unchanged, () => {
        // A settings file that is not a JSON object is the person's to fix, on either side: nothing is changed.
        const from = readObject(join(main, 'settings.json')), own = readObject(join(dir, 'settings.json'));
        if (from === null || own === null) { problems.push(`settings.json: ${from === null ? 'the main one' : 'the account\'s'} is not a JSON object`); return unchanged; }
        const merged = mergeUnits(own, allowedUnits(from, parts), last);
        if (!isDeepStrictEqual(merged.settings, own)) writeWhole(join(dir, 'settings.json'), `${JSON.stringify(merged.settings, null, 2)}\n`);
        return { values: merged.values, lists: merged.lists, removed: merged.removed, both: merged.both };
    });
    const records = step('plugins', { plugins: last.plugins, markets: last.markets }, () => followPlugins(resolve(main), dir, parts.includes('plugins'), last, problems));
    const note: Note = { values: settled.values, lists: settled.lists, removed: settled.removed, both: settled.both, files, plugins: records.plugins, markets: records.markets };
    step(NOTE, null, () => { if (!isDeepStrictEqual(note, last)) writeWhole(join(dir, NOTE), `${JSON.stringify(note, null, 2)}\n`); return null; });
    return { problems };
}

/** What the main folder holds of each part: counts, never what is in it. */
export function findClaudeSettings(main: string): FollowFound {
    const names = (folder: string, keep: (name: string) => boolean): number => { try { return readdirSync(join(main, folder)).filter((n) => !n.startsWith('.') && keep(n)).length; } catch { return 0; } };
    const settings = readObject(join(main, 'settings.json')) ?? {};
    const permissions = isObject(settings['permissions']) ? settings['permissions'] : {};
    const rules = (['allow', 'deny', 'ask'] as const).flatMap((k) => texts(permissions[k]));
    const { count: hooks, keyed, other } = hooksOf(settings), line = statusLineOf(settings), statusLine = line !== null;
    return {
        counts: {
            instructions: (lstatSync(join(main, 'CLAUDE.md'), { throwIfNoEntry: false }) ? 1 : 0) + names('rules', (n) => n.endsWith('.md') || isFolder(join(main, 'rules', n))),
            skills: names('skills', (n) => isFolder(join(main, 'skills', n))) + ['commands', 'agents', 'output-styles', 'workflows'].reduce((sum, f) => sum + names(f, () => true), 0),
            plugins: isObject(settings['enabledPlugins']) ? Object.keys(settings['enabledPlugins']).filter((id) => PLUGIN_ID.test(id)).length : 0,
            permissions: rules.length,
            hooks: hooks + (statusLine ? 1 : 0),
        },
        hooks, statusLine, ...rulesOf(settings).found,
        keyedHooks: keyed + (line === 'keyed' ? 1 : 0), otherHooks: other + (line === 'other' ? 1 : 0), statusLineStays: typeof line === 'string' ? line : null,
    };
}

/** Of the hooks and status line that would follow to `dir`, those it has its own of instead: neither Genie's nor the same. */
export function ownInClaudeFolder(main: string, dir: string): FollowOwn {
    const from = allowedUnits(readObject(join(main, 'settings.json')) ?? {}, ['hooks']).values, own = readObject(join(dir, 'settings.json')) ?? {}, last = noteOf(dir).values;
    const has = (key: string) => from.has(key) && own[key] !== undefined && !isDeepStrictEqual(own[key], from.get(key)) && !isDeepStrictEqual(own[key], last[key]);
    return { hooks: has('hooks'), statusLine: has('statusLine') };
}
