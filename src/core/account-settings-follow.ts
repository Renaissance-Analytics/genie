export { mayHoldKey } from './key-in-text.js';

/**
 * WHICH OF THE PERSON'S OWN SETTINGS FOLLOW A SWITCH (Tynn #1182, the owner's pick of 2026-12-22). Each account Genie adds has a
 * folder of its own, so after a switch agents lost the person's instructions, skills, plugins and permission rules. One choice for
 * every account of a provider says which PARTS follow from the main one (the folder the provider's CLI was first set up in):
 * `same` (each part's default), `choose` (the parts named) or `separate` (none).
 *
 * PER PROVIDER: a provider with a list here has the choice; one without has none, and nothing of it is passed on. What a part IS
 * on disk belongs to that provider's follower in the host (main/claude-settings-follow.ts, main/codex-settings-follow.ts), which passes
 * on an ALLOW-LIST only.
 */
export type FollowPartId = 'instructions' | 'skills' | 'plugins' | 'permissions' | 'look' | 'hooks';

export interface FollowPart {
    readonly id: FollowPartId;
    readonly label: string;
    readonly detail: string;
    /** On when nobody chose. */
    readonly on: boolean;
}

export interface FollowProvider {
    /** Whose settings they are, in the block's title. */
    readonly title: string;
    readonly parts: readonly FollowPart[];
    /** With `same`: what stays with the main account all the same, as a sentence's start. */
    readonly stays: string;
    /** What comes along with a part that follows, whatever is off: said wherever that part is on. */
    readonly brings: { readonly with: readonly FollowPartId[]; readonly words: string };
    /** What never follows, whatever is chosen. */
    readonly never: string;
}

const FOLLOW: Readonly<Record<string, FollowProvider>> = {
    claude: {
        title: 'Claude Code settings',
        parts: [
            { id: 'instructions', label: 'Instructions', detail: 'CLAUDE.md and rules', on: true },
            { id: 'skills', label: 'Skills, commands and subagents', detail: 'Also saved workflows and output styles', on: true },
            { id: 'plugins', label: 'Plugins', detail: 'The plugins you installed, on or off as you set them', on: true },
            { id: 'permissions', label: 'Permission rules', detail: 'What Claude Code may do without asking', on: true },
            { id: 'look', label: 'Model and look', detail: 'Default model, effort, output style, language, theme, shortcuts', on: true },
            { id: 'hooks', label: 'Your own hooks and status line', detail: 'Commands Claude Code runs by itself. One that may hold a key stays with its account.', on: true },
        ],
        stays: 'Environment variables and your own MCP servers',
        brings: { with: ['skills', 'plugins'], words: 'A plugin, skill or subagent that follows can still run hooks and MCP servers of its own.' },
        never: 'Sign-ins, keys and the commands that fetch them. Environment variables and your own MCP servers can hold keys too, so they stay with the account they were set up in.',
    },
    // Tynn #1187. No hooks part: Codex's hooks and its notify command never follow.
    codex: {
        title: 'Codex settings',
        parts: [
            { id: 'instructions', label: 'Instructions', detail: 'AGENTS.md', on: true },
            { id: 'skills', label: 'Skills', detail: 'The skills you added', on: true },
            { id: 'plugins', label: 'Plugins', detail: 'The plugins you installed and turned on', on: true },
            { id: 'permissions', label: 'Rules and approvals', detail: 'Your command rules, when Codex asks, and its sandbox', on: true },
            { id: 'look', label: 'Model and effort', detail: 'Default model and reasoning effort', on: true },
        ],
        stays: 'Your hooks, the notify command, environment variables and your own MCP servers',
        brings: { with: ['instructions', 'skills', 'plugins', 'permissions', 'look'], words: 'Hooks are off on your other accounts, a project\'s and a plugin\'s too, and a plugin\'s MCP server is off there until you turn it on.' },
        never: 'Sign-ins, hooks, the notify command, model providers and which folders you trust. Environment variables and your own MCP servers can hold keys too, so they stay with the account they were set up in.',
    },
};

/** A provider's parts, or `null`: Genie passes nothing on for it. */
export const followProvider = (provider: string): FollowProvider | null => (Object.hasOwn(FOLLOW, provider) ? FOLLOW[provider]! : null);

export type FollowMode = 'same' | 'choose' | 'separate';
export interface FollowChoice { readonly mode: FollowMode; readonly parts: readonly FollowPartId[] }

/** The choice per provider, as JSON (`{"claude":{"mode":"choose","parts":["skills"]}}`). Hidden: drawn with the accounts. */
export const ACCOUNT_SETTINGS_FOLLOW_SETTING = 'account_settings_follow';
/** What stayed behind and the person has put away, per provider. */
export const ACCOUNT_SETTINGS_LEFT_SETTING = 'account_settings_left_seen';

/** The MCP servers of plugins that the person turned on for the other accounts, per provider (Tynn #1187): `{"codex":["pack@market/server"]}`. */
export const ACCOUNT_PLUGIN_SERVERS_SETTING = 'account_plugin_servers';

export const isFollowMode = (value: unknown): value is FollowMode => value === 'same' || value === 'choose' || value === 'separate';

function table(raw: unknown): Record<string, unknown> {
    if (typeof raw !== 'string') return {};
    try { const v: unknown = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; }
}

/** The parts of `ids` the provider has, in its own order. */
export function knownParts(provider: string, ids: unknown): FollowPartId[] {
    return Array.isArray(ids) ? (followProvider(provider)?.parts ?? []).map((p) => p.id).filter((id) => ids.includes(id)) : [];
}

/** The choice as stored, resolved to the parts that follow. Nothing stored, or nothing readable, is `same`. */
export function followChoiceOf(raw: unknown, provider: string): FollowChoice {
    const known = followProvider(provider);
    if (known === null) return { mode: 'separate', parts: [] };
    const stored = table(raw);
    const entry = (Object.hasOwn(stored, provider) ? stored[provider] : null) as { mode?: unknown; parts?: unknown } | null;
    const mode = isFollowMode(entry?.mode) ? entry.mode : 'same';
    return { mode, parts: mode === 'separate' ? [] : mode === 'choose' ? knownParts(provider, entry?.parts) : known.parts.filter((p) => p.on).map((p) => p.id) };
}

/** `raw` with one provider's choice in it. */
export function withFollowChoice(raw: unknown, provider: string, choice: { readonly mode: FollowMode; readonly parts?: readonly FollowPartId[] | undefined }): string {
    return JSON.stringify({ ...table(raw), [provider]: choice.mode === 'choose' ? { mode: 'choose', parts: knownParts(provider, choice.parts ?? []) } : { mode: choice.mode } });
}

export function leftSeen(raw: unknown, provider: string): string | null {
    const stored = table(raw);
    return Object.hasOwn(stored, provider) && typeof stored[provider] === 'string' ? stored[provider] as string : null;
}
export const withLeftSeen = (raw: unknown, provider: string, key: string): string => JSON.stringify({ ...table(raw), [provider]: key });

/** One MCP server a plugin brings, as one name. */
export const pluginServerId = (plugin: string, server: string): string => `${plugin}/${server}`;
export function pluginServersOn(raw: unknown, provider: string): string[] {
    const stored = table(raw), list = Object.hasOwn(stored, provider) ? stored[provider] : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}
export const withPluginServer = (raw: unknown, provider: string, id: string, on: boolean): string =>
    JSON.stringify({ ...table(raw), [provider]: [...pluginServersOn(raw, provider).filter((x) => x !== id), ...(on ? [id] : [])] });

/** What the main folder holds of each part, as counts and one word; nothing of what it says. */
export interface FollowFound {
    readonly counts: Readonly<Partial<Record<FollowPartId, number>>>;
    /** Of the hooks part: hooks, and whether there is a status line. */
    readonly hooks: number;
    readonly statusLine: boolean;
    /** Allow rules that stay behind because they may hold a key, */
    readonly keyedRules: number;
    /** and the deny and ask rules that do. Without them the other account would be freer, */
    readonly keyedDeny: number;
    readonly keyedAsk: number;
    /** Of those two, the ones that stay because they are too long to check. */
    readonly longStops: number;
    /** so these stay too: the allow rules that would run what those name unasked, and a permission mode that would. */
    readonly heldAllow: number;
    readonly heldMode: boolean;
    /** Of the hooks and status line, those that stay behind even when that part follows, for the same reason, */
    readonly keyedHooks: number;
    /** those that are of a kind that is not passed on, */
    readonly otherHooks: number;
    /** and for which of the two the status line does. */
    readonly statusLineStays: 'keyed' | 'other' | null;
    /** Codex (Tynn #1187): instructions that may hold a key, and plugins Genie could not check for one. They stay. */
    readonly keyedInstructions?: boolean;
    readonly uncheckedPlugins?: number;
    /** Files of rules Genie cannot read: they may stop anything, so they are counted with the stops. */
    readonly unreadRules?: number;
    /** What stays with a missing stop, beside allow rules and a permission mode, in words (`the sandbox setting`). */
    readonly heldSettings?: readonly string[];
    /** What is set in a way Genie does not know, so it is not passed on (`an approval setting Genie does not know`), by the part it is of. */
    readonly unknownSettings?: ReadonlyArray<{ readonly part: FollowPartId; readonly words: string }>;
    /** The MCP servers its plugins bring. */
    readonly servers?: ReadonlyArray<{ readonly plugin: string; readonly server: string }>;
}

/** What the windows draw of it: the choice, what was found, and what stayed behind. */
export interface AccountSettingsFollowView {
    readonly mode: FollowMode;
    /** The main account's name, or what its folder is called when no account is in it. */
    readonly main: string;
    readonly parts: ReadonlyArray<{ readonly id: FollowPartId; readonly on: boolean; readonly found: string }>;
    /** What the other accounts are not kept from, while permission rules follow: said in Settings for as long as it is so. */
    readonly missing?: string | undefined;
    /** What does not follow though its part does, and why: said in Settings only. */
    readonly stayed?: string | undefined;
    /** Which accounts keep hooks or a status line of their own: said in Settings only. */
    readonly own?: string | undefined;
    /** The MCP servers of plugins that follow, off on the other accounts until the person turns one on (Tynn #1187). */
    readonly servers?: ReadonlyArray<{ readonly id: string; readonly plugin: string; readonly server: string; readonly on: boolean }>;
    /** The notice after a switch, until it is put away. */
    readonly left?: { readonly key: string; readonly words: string } | undefined;
}

const some = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const listed = (things: readonly string[]): string => (things.length > 1 ? `${things.slice(0, -1).join(', ')} and ${things.at(-1)}` : things[0] ?? '');
const sentence = (words: string): string => `${words[0]!.toUpperCase()}${words.slice(1)}`;

export function foundWords(id: FollowPartId, found: FollowFound): string {
    const n = found.counts[id] ?? 0;
    if (id === 'look' || n === 0) return '';
    return id === 'instructions' ? 'Found' : id === 'permissions' ? some(n, 'rule') : `${n} found`;
}

/**
 * WHAT NOTHING STOPS ON ANOTHER ACCOUNT (Tynn #1186), or `null`: a deny or ask rule with a key in it is not passed on, and a rule that
 * is not there makes an account freer, not poorer. Said as that, never as one of the rules agents "run without".
 */
export function missingStops(input: { readonly choice: FollowChoice; readonly found: FollowFound; readonly main: string; readonly on: string }): string | null {
    const { found, main, on } = input, { keyedDeny: deny, keyedAsk: ask, heldAllow, heldMode } = found;
    const unread = found.unreadRules ?? 0, stops = deny + ask + unread;
    if (!input.choice.parts.includes('permissions') || stops === 0) return null;
    const said: string[] = [];
    const why = (n: number) => (found.longStops === 0 ? 'that may hold a key' : found.longStops === deny + ask ? 'too long to check' : `that may hold a key or ${n === 1 ? 'is' : 'are'} too long to check`);
    if (deny > 0) said.push(`${some(deny, 'deny rule')} ${why(deny)} stayed with ${main}: nothing on ${on} stops what ${deny === 1 ? 'it denies' : 'they deny'}.`);
    if (ask > 0) said.push(`${some(ask, 'ask rule')} ${why(ask)} stayed with ${main}: nothing on ${on} asks first about what ${ask === 1 ? 'it names' : 'they name'}.`);
    if (unread > 0) said.push(`${some(unread, 'rules file')} Genie cannot read stayed with ${main}: what ${unread === 1 ? 'it stops' : 'they stop'} may run on ${on}.`);
    const held = listed([...(heldAllow > 0 ? [some(heldAllow, 'allow rule')] : []), ...(heldMode ? ['the permission mode'] : []), ...(found.heldSettings ?? [])]);
    if (held) said.push(`${sentence(held)} that would run ${stops === 1 ? 'it' : 'them'} unasked stayed too.`);
    return said.join(' ');
}

/**
 * WHAT STAYS THOUGH ITS PART FOLLOWS, and why, or `null` (Tynn #1243). Agents elsewhere run without it and nothing is freer for that, so
 * it is said in Settings, not after each switch. What the person kept apart is not said: the choice itself shows it.
 */
export function stayedBehind(input: { readonly choice: FollowChoice; readonly found: FollowFound; readonly main: string; readonly on: string }): string | null {
    const { choice, found, main, on } = input, line = choice.parts.includes('hooks') ? found.statusLineStays : null;
    const those = (hooks: number, withLine: boolean, rules: number) => {
        const only = hooks - (withLine ? 1 : 0);
        return { count: hooks + rules, words: listed([...(only > 0 ? [some(only, 'hook')] : []), ...(withLine ? ['the status line'] : []), ...(rules > 0 ? [some(rules, 'allow rule')] : [])]) };
    };
    const hooks = choice.parts.includes('hooks');
    const keyed = those(hooks ? found.keyedHooks : 0, line === 'keyed', choice.parts.includes('permissions') ? found.keyedRules : 0);
    const other = those(hooks ? found.otherHooks : 0, line === 'other', 0);
    if (keyed.count + other.count === 0) return null;
    const said: string[] = [];
    if (keyed.count > 0) said.push(`${sentence(keyed.words)} may hold a key, so ${keyed.count === 1 ? 'it stays' : 'they stay'} with ${main}.`);
    if (other.count > 0) said.push(`${sentence(other.words)} ${other.count === 1 ? 'is' : 'are'} of a kind Genie does not pass on, so ${other.count === 1 ? 'it stays' : 'they stay'} ${keyed.count > 0 ? 'too' : `with ${main}`}.`);
    return `${said.join(' ')} Agents on ${on} run without ${keyed.count + other.count === 1 ? 'it' : 'them'}.`;
}

/** Which of the hooks and status line that would follow an account has its own of instead. */
export interface FollowOwn { readonly hooks: boolean; readonly statusLine: boolean }

/** WHERE THE MAIN ONE'S DO NOT FOLLOW because the account has its own (Tynn #1243), in one line for all accounts, or `null`. */
export function ownKept(input: { readonly choice: FollowChoice; readonly main: string; readonly accounts: ReadonlyArray<FollowOwn & { readonly label: string }> }): string | null {
    const has = input.choice.parts.includes('hooks') ? input.accounts.filter((a) => a.hooks || a.statusLine) : [], [first] = has;
    if (first === undefined) return null;
    if (has.length > 1) return `${listed(has.map((a) => a.label))} keep hooks or a status line of their own, so those from ${input.main} do not follow there.`;
    const what = [...(first.hooks ? ['hooks'] : []), ...(first.statusLine ? ['status line'] : [])].join(' and ');
    return `${first.label} keeps its own ${what}, so ${first.hooks ? `those from ${input.main} do` : `the one from ${input.main} does`} not follow there.`;
}

/** What Genie could not pass on although its part follows, with how many it is; nothing for a provider that says none of it. */
function uncheckedOf(choice: FollowChoice, found: FollowFound): { readonly things: readonly string[]; readonly count: number } {
    const instructions = choice.parts.includes('instructions') && found.keyedInstructions === true, plugins = choice.parts.includes('plugins') ? found.uncheckedPlugins ?? 0 : 0;
    const unknown = (found.unknownSettings ?? []).filter((s) => choice.parts.includes(s.part)).map((s) => s.words);
    return { things: [...(instructions ? ['the instructions that may hold a key'] : []), ...(plugins > 0 ? [`${some(plugins, 'plugin')} Genie could not check for keys`] : []), ...unknown], count: (instructions ? 2 : 0) + plugins + unknown.length };
}

/** The same in words: said in Settings only (Tynn #1243). */
export function uncheckedWords(input: { readonly choice: FollowChoice; readonly found: FollowFound; readonly main: string }): string | null {
    const { things, count } = uncheckedOf(input.choice, input.found);
    return things.length === 0 ? null : `${sentence(listed(things))} stayed with ${input.main}, so your other accounts run without ${count === 1 ? 'it' : 'them'}.`;
}

/** THE NOTICE AFTER A SWITCH, or `null`: only a missing deny or ask rule, which makes the account freer (Tynn #1243). */
export function leftBehind(input: { readonly choice: FollowChoice; readonly found: FollowFound; readonly main: string; readonly on: string }): { key: string; words: string } | null {
    const { found } = input, words = missingStops(input);
    // By what stayed, not by the accounts' names: put away once is put away on every account, until something else stays.
    return words === null ? null : { key: `${found.keyedDeny} deny, ${found.keyedAsk} ask, ${found.heldAllow} allow${found.heldMode ? ', mode' : ''}${found.unreadRules ? `, ${found.unreadRules} unread` : ''}${(found.heldSettings ?? []).map((x) => `, ${x}`).join('')}`, words };
}
