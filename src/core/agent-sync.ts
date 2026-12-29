import { sameName } from './agent-folder.js';
import type { AgentRecord } from './identity.js';
import { SYNC_KEYS, type SyncedHere, type SyncKey, type SyncLine } from './agent-sync-state.js';
import { isWider, splitShared, type SharedAgentSettings } from './shared-agent-settings.js';

/**
 * THE SETTINGS OF A SHARED AGENT THAT GO TO TYNN (Tynn #1005), and how two people's changes of them are told apart. Pure.
 * They come from a fixed list, never from the whole record: budgets, caps, chosen agents, threads and every local id stay
 * on this machine. Each is held as Tynn has it; `null` is "not set".
 */
export type Values = { readonly [K in SyncKey]?: unknown };
/** The seven every Tynn knows; the others only a Tynn with revisions (Tynn #1004). */
export const KNOWN_KEYS: readonly SyncKey[] = ['provider', 'model', 'instructions', 'permissions', 'mode', 'auto_approve', 'access_scope'];
const LABEL: Record<SyncKey, string> = {
    provider: 'Provider', model: 'Model', instructions: 'Persona file', permissions: 'Tools', mode: 'Mode', auto_approve: 'Works without asking',
    access_scope: 'Takes messages from', skills_off: 'Skills off', mcp_off: 'MCP servers off', issue_watch: 'IssueWatch', purpose: 'Purpose', name: 'Name',
};
/** Tynn's name of each setting that decides what the agent may do, and its name on the record. */
const ACCESS = { auto_approve: 'autoApprove', permissions: 'permissions', access_scope: 'accessScope' } as const;
type AccessKey = keyof typeof ACCESS;
const isAccess = (key: SyncKey): key is AccessKey => key in ACCESS;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sorted = (v: readonly unknown[]): unknown[] => [...v].sort();
/** One value, the same however it was written: Tynn does not keep the order of an object's words. */
function plain(key: SyncKey, value: unknown): unknown {
    if (key === 'skills_off' || key === 'mcp_off') return Array.isArray(value) && value.length > 0 ? sorted(value) : null;
    if (key === 'issue_watch') return isRecord(value) ? { delivery: value.delivery, kinds: Array.isArray(value.kinds) ? sorted(value.kinds) : [] } : null;
    if (typeof value === 'string' && value.trim() === '') return null;
    return value ?? null;
}
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What this machine has for an agent. */
export function valuesOf(agent: AgentRecord, purpose: string | null): Values {
    const raw: Record<SyncKey, unknown> = {
        provider: agent.provider, model: agent.model, instructions: agent.instructions, permissions: [agent.permissions ?? 'all'], mode: agent.mode,
        auto_approve: agent.autoApprove === true, access_scope: agent.accessScope, skills_off: agent.skillsOff, mcp_off: agent.mcpOff, issue_watch: agent.issueWatch, purpose, name: agent.name,
    };
    return Object.fromEntries(SYNC_KEYS.map((k) => [k, plain(k, raw[k])]));
}

/** An agent as Tynn answers it. */
export interface Held { readonly config?: unknown; readonly purpose?: unknown; readonly name?: unknown }
export function heldValues(remote: Held): Values {
    const config = isRecord(remote.config) ? remote.config : {};
    const purpose = isRecord(remote.purpose) ? remote.purpose.description : null;
    return Object.fromEntries(SYNC_KEYS.map((k) => [k, plain(k, k === 'purpose' ? purpose : k === 'name' ? remote.name : config[k])]));
}

/** The settings this machine keeps its own of since it mounted the agent (Tynn #1274), by Tynn's names. */
export const keptOf = (agent: AgentRecord): SyncKey[] => (Object.keys(ACCESS) as AccessKey[]).filter((k) => agent.sharedKept?.includes(ACCESS[k]) === true);

export interface Clash {
    /** Tynn's narrower value is in force here; `was` is what this machine had. */
    readonly applied?: true;
    readonly was?: unknown;
}
/** How one agent stands for one person: `here` = agreed with Tynn when last asked, `seen` = this machine's when last looked at. */
export interface Standing {
    readonly here: Values;
    readonly seen: Values;
    /** What Tynn had when last asked; null = it never answered about this agent. */
    readonly tynn: Values | null;
    readonly clash: { readonly [K in SyncKey]?: Clash | undefined };
    readonly kept: readonly SyncKey[];
}
/** The settings changed here that Tynn does not have yet. */
export const pendingKeys = (s: Standing): SyncKey[] => SYNC_KEYS.filter((k) => s.clash[k] === undefined && !s.kept.includes(k) && !sameValue(s.seen[k], s.here[k]));

const PAIR: readonly SyncKey[] = ['provider', 'model'];

/** What Tynn has is where Genie said the file is: nothing yet, the place this machine knew, or an agent's folder. */
const filesPlace = (tynn: unknown, seen: unknown): boolean => (tynn ?? null) === null || sameValue(tynn, seen) || (typeof tynn === 'string' && /^[.]agents[/][^/]+[/]AGENT[.]md$/.test(tynn));

/**
 * This machine's settings looked at again. `own`: what changed since the last look was changed under this entry's account.
 * One set here while Tynn's narrower value was in use is the person's newer choice: it goes to Tynn like any other change.
 */
export function observed(s: Standing, now: Values, kept: readonly SyncKey[], own: boolean): Standing {
    const here: Record<string, unknown> = { ...s.here };
    const clash: Partial<Record<SyncKey, Clash | undefined>> = { ...s.clash };
    for (const k of SYNC_KEYS) {
        // Kept aside until now and set here since: what Tynn has was known, and this is the person's own.
        if (s.kept.includes(k) && !kept.includes(k) && s.tynn) here[k] = s.tynn[k] ?? null;
        if (sameValue(now[k], s.seen[k])) continue;
        if (own && !clash[k]?.applied) {
            // Its file has another place: Tynn hears of that where Genie wrote what stands there, and not over somebody's own words.
            if (k === 'instructions' && s.tynn && !filesPlace(s.tynn[k], s.seen[k])) here[k] = now[k] ?? null;
            continue;
        }
        // A name is the agent's, whoever is signed in when it goes (Tynn #1277).
        here[k] = (own || k === 'name' ? s.tynn?.[k] : now[k]) ?? null;
        delete clash[k];
    }
    // Set to what Tynn has: nothing is left to choose. A provider and its model are one choice.
    for (const k of SYNC_KEYS) {
        const both = PAIR.includes(k) ? PAIR : [k];
        if (!clash[k] || clash[k].applied || !s.tynn || !both.every((b) => sameValue(now[b], s.tynn![b]))) continue;
        here[k] = now[k] ?? null;
        delete clash[k];
    }
    return { ...s, here, seen: now, kept: [...kept], clash };
}

export function sharedOf(key: SyncKey, value: unknown): SharedAgentSettings | null {
    if (key === 'permissions') {
        const p = Array.isArray(value) && value.length === 1 ? value[0] : null;
        return p === 'all' || p === 'ask' || p === 'edits' ? { permissions: p } : null;
    }
    if (key === 'auto_approve') return typeof value === 'boolean' ? { autoApprove: value } : null;
    if (key === 'access_scope') return value === 'none' || value === 'self' || value === 'specific' || value === 'all' ? { accessScope: value } : null;
    return null;
}
/** Tynn's value of an access setting when it lets the agent do no more than it may here; null when it would, or is unclear. */
function narrowerOf(key: SyncKey, tynn: unknown, agent: AgentRecord): SharedAgentSettings | null {
    const settings = isAccess(key) ? sharedOf(key, tynn) : null;
    return settings !== null && !isWider(splitShared(settings, agent).wider) ? settings : null;
}

/**
 * TYNN'S SIDE READ AGAIN. A setting only one side changed is that side's. One both changed is a clash: Tynn's stays there,
 * and this machine keeps its own, except that a narrower access applies here (`narrower`). On the first answer nobody can
 * tell which of two different values is newer, so nothing changes on either side; what Tynn never held is this machine's to send.
 */
export function reconciled(s: Standing, remote: Values, agent: AgentRecord): { readonly next: Standing; readonly narrower: SyncedHere | null } {
    const first = s.tynn === null;
    const here: Record<string, unknown> = { ...s.here };
    const clash: Partial<Record<SyncKey, Clash | undefined>> = { ...s.clash };
    let narrower: SyncedHere | null = null;
    for (const k of SYNC_KEYS) {
        const r = remote[k] ?? null, mine = s.seen[k] ?? null;
        if (sameValue(r, mine)) { if (!clash[k]?.applied) delete clash[k]; here[k] = mine; continue; }
        if (clash[k]?.applied) delete clash[k];
        // Its own old name: this computer's is the newer one. Any other was given elsewhere, and arrives.
        if (first && k === 'name') { here[k] = typeof r === 'string' && agent.formerNames?.some((n) => sameName(n, r)) ? r : mine; continue; }
        if (clash[k] || s.kept.includes(k) || sameValue(r, here[k])) continue;
        if (first && r === null) { here[k] = null; continue; }
        // Changed on Tynn's side alone: it arrives another way (Tynn #1277), and is not undone from here.
        const changed = !sameValue(mine, here[k]);
        if (!changed && !(first && (mine !== null || k === 'model'))) continue;
        // A tool setting is Claude's alone, and no page changes the persona's file: neither is a question for the person.
        if (k === 'instructions' || (k === 'permissions' && agent.provider !== 'claude')) { here[k] = mine; continue; }
        const less = first ? null : narrowerOf(k, r, agent);
        if (less) { narrower = { ...(narrower ?? {}), ...less }; clash[k] = { applied: true, was: mine }; } else clash[k] = {};
    }
    // A provider and its model are one choice: never one of them from each person.
    if (clash.model && !sameValue(remote.provider, s.seen.provider)) clash.provider = {};
    if (clash.provider && !sameValue(remote.model, s.seen.model)) clash.model = {};
    return { next: { ...s, here, tynn: remote, clash }, narrower };
}

/** The narrower values just applied are what this machine has now. */
export function narrowed(s: Standing): Standing {
    const now: Record<string, unknown> = {};
    for (const k of SYNC_KEYS) if (s.clash[k]?.applied && s.tynn) now[k] = s.tynn[k] ?? null;
    return { ...s, here: { ...s.here, ...now }, seen: { ...s.seen, ...now } };
}

/** The settings one line stands for. */
const lineKeys = (key: SyncKey, s: Standing): readonly SyncKey[] => (key === 'provider' && s.clash.model ? PAIR : [key]);
/** What this machine can do without. */
const MAY_BE_EMPTY: readonly SyncKey[] = ['model', 'skills_off', 'mcp_off', 'issue_watch'];
const tynnEmpty = (key: SyncKey, s: Standing): boolean => lineKeys(key, s).some((k) => !MAY_BE_EMPTY.includes(k) && (s.tynn?.[k] ?? null) === null);

/**
 * THE LINE THE PERSON PRESSED, WITH THIS MACHINE'S SETTINGS AS THEY ARE NOW (`now`): what was set here since the page showed it may
 * have ended its difference, and "Use Tynn's" still means Tynn's value.
 */
export function asPressed(shown: Standing, now: Standing, key: SyncKey): Standing {
    const clash: Partial<Record<SyncKey, Clash | undefined>> = { ...now.clash };
    for (const k of lineKeys(key, shown)) clash[k] ??= sameValue(now.seen[k], now.tynn?.[k]) ? shown.clash[k] : {};
    return { ...now, clash };
}

/** The person chose. `mine`: theirs goes next. `tynn`: Tynn's is what this machine has now. */
export function chosen(s: Standing, key: SyncKey, choice: 'mine' | 'tynn'): Standing {
    const here: Record<string, unknown> = { ...s.here }, seen: Record<string, unknown> = { ...s.seen };
    const clash: Partial<Record<SyncKey, Clash | undefined>> = { ...s.clash };
    for (const k of lineKeys(key, s)) {
        const tynn = s.tynn?.[k] ?? null, was = s.clash[k];
        here[k] = tynn;
        if (choice === 'tynn') seen[k] = tynn; else if (was?.applied) seen[k] = was.was ?? null;
        delete clash[k];
    }
    return { ...s, here, seen, clash };
}

/** What a choice puts on this machine's record; null = nothing changes here. 'empty': Tynn has none, and this machine must have one. */
export function toPutHere(s: Standing, key: SyncKey, choice: 'mine' | 'tynn'): SyncedHere | 'empty' | null {
    if (choice === 'mine' && s.clash[key]?.applied !== true) return null;
    if (choice === 'tynn' && tynnEmpty(key, s)) return 'empty';
    const put: Record<string, unknown> = {};
    for (const k of lineKeys(key, s)) {
        const v = choice === 'tynn' ? s.tynn?.[k] ?? null : s.clash[k]?.was ?? null;
        if (k === 'model') put.model = typeof v === 'string' ? v : null;
        else if (k === 'skills_off') put.skillsOff = v ?? [];
        else if (k === 'mcp_off') put.mcpOff = v ?? [];
        else if (k === 'issue_watch') put.issueWatch = v;
        else if (isAccess(k)) Object.assign(put, sharedOf(k, v) ?? {});
        else put[k] = v;
    }
    return put as SyncedHere;
}

/**
 * The body of a change. The settings this machine does not change are said as Tynn just had them, so a Tynn that replaces
 * the seven it knows (one from before revisions, also when it became that a moment ago) loses none.
 */
export function changeBody(s: Standing, keys: readonly SyncKey[], raw: Held): { config: Record<string, unknown>; purpose?: Record<string, unknown>; name?: unknown } {
    const held = isRecord(raw.config) ? raw.config : {};
    const config: Record<string, unknown> = {};
    for (const k of SYNC_KEYS) {
        if (k === 'purpose' || k === 'name') continue;
        if (keys.includes(k)) config[k] = s.seen[k] ?? null;
        else if (KNOWN_KEYS.includes(k) && held[k] !== undefined && held[k] !== null) config[k] = held[k];
    }
    return { config, ...(keys.includes('name') ? { name: s.seen.name } : {}), ...(keys.includes('purpose') ? { purpose: { ...(isRecord(raw.purpose) ? raw.purpose : {}), description: s.seen.purpose ?? null } } : {}) };
}

/** The shapes a key has, and a folder of one computer: Tynn's own list (PrivateValue there), asked here first so none leaves. */
const KEY_SHAPES: readonly RegExp[] = [
    /\beyJ[\w-]+\.[\w-]+\.[\w-]+/, /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,})/, /\b(?:sk|rk|pk)[-_](?=[\w-]*\d)[\w-]{16,}/,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, /\bAIza[\w-]{30,}/, /\b(?:rpk|gpk|tynn)_[A-Za-z0-9]{16,}/, /\b[A-Fa-f0-9]{32,}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const FOLDER_SHAPES: readonly RegExp[] = [
    /\\\\[^\s\\]+\\/, /(?<!\w)[A-Za-z]:[\\/][^\s/]/, /(?<![\w/])~[\\/]/,
    /(?<![\w.:/\]-])\/(?:home|Users|root|mnt|media|opt|var|etc|tmp|usr|srv|private|Volumes|workspace|workspaces|data|app)\/[^\s/]/,
];
export function privateKind(value: unknown): 'a key' | 'a folder of this computer' | null {
    if (typeof value === 'object' && value !== null) {
        for (const inner of Object.values(value)) { const found = privateKind(inner); if (found) return found; }
        return null;
    }
    if (typeof value !== 'string') return null;
    if (KEY_SHAPES.some((shape) => shape.test(value))) return 'a key';
    return FOLDER_SHAPES.some((shape) => shape.test(value)) ? 'a folder of this computer' : null;
}

const PROVIDER: Record<string, string> = { claude: 'Claude', codex: 'Codex' };
export const short = (text: string): string => { const one = text.replace(/\s+/g, ' ').trim(); return one.length > 80 ? `${one.slice(0, 79)}…` : one; };
export const providerName = (v: unknown): string => (typeof v === 'string' ? PROVIDER[v] ?? short(v) : 'no provider');
const TOOLS: Record<string, string> = { all: 'every tool', ask: 'asks before shell commands', edits: 'file edits only' };
const REACH: Record<string, string> = { all: 'every workspace', self: 'this workspace', specific: 'chosen agents', none: 'nobody' };
const HEARS: Record<string, string> = { push: 'at once', 'next-turn': 'when running', count: 'the count only', off: 'off' };
/** A setting's value, for a person. Somebody else's words are cut short and shown as text. */
function said(key: SyncKey, value: unknown): string {
    if (key === 'model') return typeof value === 'string' ? short(value) : 'the usual model';
    if (value === null || value === undefined) return 'not set';
    if (key === 'auto_approve') return value === true ? 'yes' : 'no';
    if (key === 'issue_watch' && isRecord(value)) {
        const how = HEARS[String(value.delivery)] ?? short(String(value.delivery));
        const kinds = Array.isArray(value.kinds) ? value.kinds.length : 0;
        return value.delivery === 'off' ? how : `${how}, ${kinds} ${kinds === 1 ? 'kind' : 'kinds'}`;
    }
    const text = Array.isArray(value) ? value.map(String).join(', ') : String(value);
    const words = key === 'permissions' ? TOOLS : key === 'access_scope' ? REACH : key === 'provider' ? PROVIDER : {};
    return Object.hasOwn(words, text) ? words[text]! : short(text);
}
/** What two people chose differently, one line per setting; a provider's model is said with it. */
export function linesOf(s: Standing): SyncLine[] {
    return SYNC_KEYS.filter((k) => s.clash[k] !== undefined && !(k === 'model' && s.clash.provider)).map((key) => {
        const words = (v: Values) => lineKeys(key, s).map((k) => said(k, v[k])).join(', ');
        const clash = s.clash[key];
        return { key, label: LABEL[key], here: clash?.applied ? said(key, clash.was) : words(s.seen), tynn: words(s.tynn ?? {}), ...(clash?.applied ? { applied: true as const } : {}), ...(tynnEmpty(key, s) ? { tynnEmpty: true as const } : {}) };
    });
}
export const labelOf = (key: SyncKey): string => LABEL[key];
/** The settings Tynn's refusal names. */
export const keysNamed = (fields: readonly string[]): SyncKey[] => SYNC_KEYS.filter((k) => fields.some((f) => { const name = f.replace(/^config\./, ''); return name === k || name.startsWith(`${k}.`); }));
