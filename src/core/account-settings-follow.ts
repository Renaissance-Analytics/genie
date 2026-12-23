export { mayHoldKey } from './key-in-text.js';

/**
 * WHICH OF THE PERSON'S OWN SETTINGS FOLLOW A SWITCH (Tynn #1182, the owner's pick of 2026-12-22). Each account Genie adds has a
 * folder of its own, so after a switch agents lost the person's instructions, skills, plugins and permission rules. One choice for
 * every account of a provider says which PARTS follow from the main one (the folder the provider's CLI was first set up in):
 * `same` (each part's default), `choose` (the parts named) or `separate` (none).
 *
 * PER PROVIDER: a provider with a list here has the choice; one without has none, and nothing of it is passed on. What a part IS
 * on disk belongs to that provider's follower in the host (main/claude-settings-follow.ts), which passes on an ALLOW-LIST only.
 */
export type FollowPartId = 'instructions' | 'skills' | 'plugins' | 'permissions' | 'look' | 'hooks';

export interface FollowPart {
    readonly id: FollowPartId;
    readonly label: string;
    readonly detail: string;
    /** On when nobody chose. A part that runs commands by itself is off. */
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
            { id: 'hooks', label: 'Your own hooks and status line', detail: 'Commands Claude Code runs by itself. They can contain a key.', on: false },
        ],
        stays: 'Your own hooks, the status line, environment variables and your own MCP servers',
        brings: { with: ['skills', 'plugins'], words: 'A plugin, skill or subagent that follows can still run hooks and MCP servers of its own.' },
        never: 'Sign-ins, keys and the commands that fetch them. Environment variables and your own MCP servers can hold keys too, so they stay with the account they were set up in.',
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
    /** Of the hooks and status line, those that stay behind even when that part follows, for the same reason. */
    readonly keyedHooks: number;
    readonly keyedInstructions?: boolean;
    readonly uncheckedPlugins?: number;
    readonly servers?: ReadonlyArray<{ readonly plugin: string; readonly server: string }>;
}

/** What the windows draw of it: the choice, what was found, and what stayed behind after a switch. */
export interface AccountSettingsFollowView {
    readonly mode: FollowMode;
    /** The main account's name, or what its folder is called when no account is in it. */
    readonly main: string;
    readonly parts: ReadonlyArray<{ readonly id: FollowPartId; readonly on: boolean; readonly found: string }>;
    /** What the other accounts are not kept from, while permission rules follow: said in Settings for as long as it is so. */
    readonly missing?: string | undefined;
    readonly servers?: ReadonlyArray<{ readonly id: string; readonly plugin: string; readonly server: string; readonly on: boolean }>;
    readonly left?: { readonly key: string; readonly words: string } | undefined;
}

const some = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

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
    if (!input.choice.parts.includes('permissions') || deny + ask === 0) return null;
    const said: string[] = [];
    const why = (n: number) => (found.longStops === 0 ? 'that may hold a key' : found.longStops === deny + ask ? 'too long to check' : `that may hold a key or ${n === 1 ? 'is' : 'are'} too long to check`);
    if (deny > 0) said.push(`${some(deny, 'deny rule')} ${why(deny)} stayed with ${main}: nothing on ${on} stops what ${deny === 1 ? 'it denies' : 'they deny'}.`);
    if (ask > 0) said.push(`${some(ask, 'ask rule')} ${why(ask)} stayed with ${main}: nothing on ${on} asks first about what ${ask === 1 ? 'it names' : 'they name'}.`);
    const held = [...(heldAllow > 0 ? [some(heldAllow, 'allow rule')] : []), ...(heldMode ? ['the permission mode'] : [])].join(' and ');
    if (held) said.push(`${held[0]!.toUpperCase()}${held.slice(1)} that would run ${deny + ask === 1 ? 'it' : 'them'} unasked stayed too.`);
    return said.join(' ');
}

/** WHAT AGENTS ON ANOTHER ACCOUNT RUN WITHOUT, or `null`: only what the person might not expect, never what they kept apart. */
export function leftBehind(input: { readonly choice: FollowChoice; readonly found: FollowFound; readonly main: string; readonly on: string }): { key: string; words: string } | null {
    const { choice, found } = input;
    if (choice.mode === 'separate') return null;
    const things: string[] = [];
    let count = 0;
    if (!choice.parts.includes('hooks')) {
        if (found.hooks > 0) { things.push(some(found.hooks, 'hook')); count += found.hooks; }
        if (found.statusLine) { things.push('the status line'); count += 1; }
    } else if (found.keyedHooks > 0) { things.push(`${some(found.keyedHooks, 'hook')} that may hold a key`); count += found.keyedHooks; }
    if (choice.parts.includes('permissions') && found.keyedRules > 0) { things.push(`${some(found.keyedRules, 'permission rule')} that may hold a key`); count += found.keyedRules; }
    const list = things.join(' and '), stops = missingStops(input);
    if (things.length === 0 && stops === null) return null;
    const lacks = things.length > 0 ? `${list[0]!.toUpperCase()}${list.slice(1)} stayed with ${input.main}, so agents on ${input.on} run without ${count === 1 ? 'it' : 'them'}.` : '';
    // By what stayed, not by the accounts' names: put away once is put away on every account, until something else stays.
    const key = [...(list ? [list] : []), ...(stops === null ? [] : [`${found.keyedDeny} deny, ${found.keyedAsk} ask, ${found.heldAllow} allow${found.heldMode ? ', mode' : ''}`])].join('; ');
    return { key, words: [lacks, stops].filter(Boolean).join(' ') };
}

export const pluginServersOn = (_raw: unknown, _provider: string): string[] => [];
export const withPluginServer = (_raw: unknown, _provider: string, _id: string, _on: boolean): string => '{}';
