import type { DeckItem } from './deck.js';
import { isAcpProvider } from './engine.js';
import type { AgentRecord } from './identity.js';
import { parseIssueWatchSetting } from './issue-watch.js';
import { SYNC_KEYS, type SyncedHere, type SyncKey } from './agent-sync-state.js';
import { labelOf, providerName, sameValue, sharedOf, short, type Standing } from './agent-sync.js';
import { isWider, splitShared, widerWords } from './shared-agent-settings.js';

/**
 * A SETTING CHANGED IN TYNN ARRIVES HERE (Tynn #1277): from another of this person's machines, from the website, or from somebody
 * else. Pure. The person's own applies whole. Somebody else's applies too, except what lets the agent do MORE on this machine: that
 * waits for one click, a line per person. Whose it is, is what Tynn proved about the last change of that setting; a change whose
 * person cannot be told is somebody else's.
 */
export interface TynnChange {
    /** The revision that made the setting what it is; 0 = Tynn's history does not say. */
    readonly rev: number;
    readonly by: { readonly id: string; readonly name: string } | null;
    /** ISO, as Tynn says it. */
    readonly at: string | null;
    /** Made by the person signed in here, themselves: never through an agent. */
    readonly own: boolean;
    readonly withheld?: true;
}
export type Changes = { readonly [K in SyncKey]?: TynnChange };
/** What the person said about one change, by its sign: a later change of the same setting is a new question. */
export type Said = { readonly [K in SyncKey]?: string };
export interface Arriving { readonly from: Changes; readonly keep: Said; readonly allow: Said }
export const NOTHING_ARRIVES: Arriving = { from: {}, keep: {}, allow: {} };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const words = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const UNKNOWN: TynnChange = { rev: 0, by: null, at: null, own: false };

/** The purpose is in the workspace's project.json, which git brings; the persona file is chosen on no page. Neither arrives this way. */
const ARRIVES: readonly SyncKey[] = SYNC_KEYS.filter((k) => k !== 'purpose' && k !== 'instructions');
/** Set in Tynn alone since the two last agreed, so it is on its way here. */
export const changedThere = (s: Standing): SyncKey[] => (s.tynn === null ? [] : ARRIVES.filter((k) => s.clash[k] === undefined && !s.kept.includes(k) && sameValue(s.seen[k], s.here[k]) && !sameValue(s.tynn![k], s.seen[k])));

/** One page of an agent's history, as far as Genie trusts it. null: it is not one. */
export function historyOf(body: unknown): { readonly rows: readonly Record<string, unknown>[]; readonly next: number | null } | null {
    if (!isRecord(body) || !Array.isArray(body.revisions) || !body.revisions.every((r) => isRecord(r) && typeof r.revision === 'number' && (isRecord(r.changes) || Array.isArray(r.changes)))) return null;
    return { rows: body.revisions as Record<string, unknown>[], next: typeof body.next === 'number' ? body.next : null };
}
/** Who last changed each of these settings, up to the revision the agent was read at. Newest row first, as Tynn answers. */
export function lastChanges(rows: readonly Record<string, unknown>[], upTo: number, me: string, before: Changes = {}): Changes {
    const found: Partial<Record<SyncKey, TynnChange>> = { ...before };
    for (const row of rows) {
        if ((row.revision as number) > upTo || !isRecord(row.changes)) continue;
        for (const k of ARRIVES) {
            const field = row.changes[k === 'name' ? 'name' : `config.${k}`];
            if (found[k] !== undefined || field === undefined) continue;
            const person = isRecord(row.person) && words(row.person.id) ? { id: row.person.id, name: words(row.person.name) ? row.person.name : '' } : null;
            found[k] = {
                rev: row.revision as number, by: person, at: words(row.at) ? row.at : null,
                own: person?.id === me && row.agent === null && row.approved_by === null && (row.via === 'genie' || row.via === 'web'),
                ...(isRecord(field) && field.withheld === true ? { withheld: true as const } : {}),
            };
        }
    }
    return found;
}

/** This very change: its revision, and its value for a history that does not say. */
export const signOf = (change: TynnChange, value: unknown): string => JSON.stringify([change.rev, value ?? null]);

/** `apply`: goes on here. `ask`: waits for the click. `kept`: the person keeps their own. `stays`: it cannot be used here, and why. */
export type Arrival = { readonly how: 'apply'; readonly narrows: boolean; readonly allowed: boolean } | { readonly how: 'ask' | 'kept' } | { readonly how: 'stays'; readonly why: string };

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : []);
/** Switched off here, and on again in Tynn. */
const onAgain = (mine: unknown, tynn: unknown): string[] => names(mine).filter((n) => !names(tynn).includes(n));

/** Is it a value this Genie can put on an agent? */
function known(key: SyncKey, v: unknown): boolean {
    switch (key) {
        case 'provider': return typeof v === 'string' && isAcpProvider(v);
        case 'name': return words(v);
        case 'model': return v === null || (words(v) && !v.startsWith('-'));
        case 'mode': return v === 'automated' || v === 'manual';
        case 'permissions': case 'auto_approve': case 'access_scope': return sharedOf(key, v) !== null;
        case 'skills_off': case 'mcp_off': return v === null || (Array.isArray(v) && v.every(words));
        case 'issue_watch': return v === null || typeof parseIssueWatchSetting(v) !== 'string';
        default: return false;
    }
}
/** Would it let the agent do more here than it may now? */
function widens(key: SyncKey, tynn: unknown, s: Standing, agent: AgentRecord): boolean {
    if (key === 'mcp_off' || key === 'skills_off') return onAgain(s.seen[key], tynn).length > 0;
    // The tool setting is Claude's alone: on another provider the agent has every tool.
    if (key === 'provider') return agent.provider === 'claude' && tynn !== 'claude' && (agent.permissions ?? 'all') !== 'all';
    const settings = sharedOf(key, tynn);
    return settings !== null && isWider(splitShared(settings, agent).wider);
}
const NARROWS: readonly SyncKey[] = ['permissions', 'auto_approve', 'access_scope'];

/** What becomes of each setting on its way here. A provider and its model are one choice. */
export function arrivalsOf(s: Standing, more: Arriving, agent: AgentRecord, providerHere: (provider: string) => boolean, /** Why it cannot be called that here, or null. */ nameHere: (name: string) => string | null = () => null): { readonly [K in SyncKey]?: Arrival } {
    const out: Partial<Record<SyncKey, Arrival>> = {};
    const there = changedThere(s);
    for (const k of there) {
        const v = s.tynn![k] ?? null;
        // Its provider differs: the model goes with it, below, or not at all.
        if (k === 'model' && !sameValue(s.tynn!.provider, s.seen.provider)) continue;
        if (k === 'permissions' && agent.provider !== 'claude') continue;
        const change = more.from[k] ?? UNKNOWN, sign = signOf(change, v);
        if (change.withheld) out[k] = { how: 'stays', why: `${labelOf(k)}: Tynn keeps the new value to itself, so ${agent.name} keeps its own here.` };
        else if (!known(k, v)) { if (v !== null) out[k] = { how: 'stays', why: `${labelOf(k)}: this Genie does not know Tynn’s value, so ${agent.name} keeps its own here.` }; }
        else if (more.keep[k] === sign && !change.own) out[k] = { how: 'kept' };
        else if (k === 'provider' && !providerHere(v as string)) out[k] = { how: 'stays', why: `Tynn says ${providerName(v)}. It is not set up here, so ${agent.name} stays on ${providerName(agent.provider)}.` };
        else if (k === 'name' && nameHere(v as string) !== null) out[k] = { how: 'stays', why: nameHere(v as string)! };
        else {
            const wider = widens(k, v, s, agent), allowed = more.allow[k] === sign;
            out[k] = wider && !change.own && !allowed ? { how: 'ask' } : { how: 'apply', narrows: NARROWS.includes(k) && !wider, allowed };
        }
    }
    if (out.provider && there.includes('model')) out.model = out.provider.how === 'stays' ? { how: 'kept' } : out.provider;
    return out;
}

/** The part of a list of what is switched off that makes it longer: it goes on while the rest waits. */
export const alsoOff = (s: Standing, key: 'skills_off' | 'mcp_off'): string[] => [...new Set([...names(s.seen[key]), ...names(s.tynn?.[key])])].sort();

/** Tynn's value of these settings, as an agent's record has it. */
export function putOf(values: { readonly [K in SyncKey]?: unknown }): SyncedHere {
    const put: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values) as [SyncKey, unknown][]) {
        if (k === 'skills_off') put.skillsOff = v ?? [];
        else if (k === 'mcp_off') put.mcpOff = v ?? [];
        else if (k === 'issue_watch') put.issueWatch = v ?? null;
        else if (k === 'model') put.model = v ?? null;
        else if (k === 'permissions' || k === 'auto_approve' || k === 'access_scope') Object.assign(put, sharedOf(k, v) ?? {});
        else put[k] = v;
    }
    return put as SyncedHere;
}

/** One person's changes that wait here. `token` names exactly what the line says: a click agrees to that and to nothing newer. */
export interface Waits { readonly by: string | null; readonly at: string | null; readonly words: string; readonly token: string }
export interface WaitGroup extends Waits { readonly keys: readonly SyncKey[] }

const joined = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');
const listed = (what: readonly string[], one: string, many: string): string => `${what.length === 1 ? one : many} ${joined(what.slice(0, 4).map(short))}${what.length > 4 ? ` and ${what.length - 4} more` : ''}`;
function saidOf(key: SyncKey, s: Standing): string[] {
    const v = s.tynn![key];
    if (key === 'provider') return [`runs on ${providerName(v)}${words(s.tynn!.model) ? ` (${short(s.tynn!.model)})` : ''}, where its limit on tools does not hold`];
    if (key === 'mcp_off') return [`may use ${listed(onAgain(s.seen.mcp_off, v), 'the MCP server', 'the MCP servers')}`];
    if (key === 'skills_off') return [`may use ${listed(onAgain(s.seen.skills_off, v), 'the skill', 'the skills')}`];
    return widerWords(sharedOf(key, v) ?? {});
}
/** What waits, one entry for each person who changed something, the oldest first. `token` makes a short name of a text. */
export function waitGroups(s: Standing, more: Arriving, arrivals: { readonly [K in SyncKey]?: Arrival }, token: (text: string) => string): WaitGroup[] {
    const people = new Map<string, SyncKey[]>();
    for (const k of SYNC_KEYS) {
        if (arrivals[k]?.how !== 'ask') continue;
        const who = more.from[k === 'model' ? 'provider' : k]?.by?.id ?? '';
        if (k === 'model' && arrivals.provider?.how === 'ask') { people.get(who)!.push(k); continue; }
        people.set(who, [...(people.get(who) ?? []), k]);
    }
    return [...people].map(([who, keys]) => {
        const changes = keys.flatMap((k) => more.from[k] ?? []);
        const name = changes.find((c) => c.by?.name)?.by?.name ?? '';
        const at = changes.map((c) => c.at).filter((t) => t !== null).sort().at(-1) ?? null;
        const text = JSON.stringify([who, keys.map((k) => [k, signOf(more.from[k] ?? UNKNOWN, s.tynn![k]), s.seen[k] ?? null])]);
        return { by: name === '' ? null : short(name), at, words: joined(keys.filter((k) => k !== 'model' || !keys.includes('provider')).flatMap((k) => saidOf(k, s))), token: token(text), keys };
    }).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
}

export const KEEP_MINE = 'Keep mine on this computer';
export const ALLOW = 'Allow';
export const SOMEBODY = 'Somebody';
export const AGENT_WIDER_DECK_PREFIX = 'genie:agent-wider:';
/** Which agent and which line a notice is about. */
export function widerIn(id: string): { readonly agentId: string; readonly token: string } | null {
    const rest = id.startsWith(AGENT_WIDER_DECK_PREFIX) ? id.slice(AGENT_WIDER_DECK_PREFIX.length) : '';
    const cut = rest.lastIndexOf(':');
    return cut > 0 && cut < rest.length - 1 ? { agentId: rest.slice(0, cut), token: rest.slice(cut + 1) } : null;
}
/** The same line where the person sees what needs them, counted with the rest. Its id names the line, so an answer to an older one is refused. */
export function widerDeckItem(agent: Pick<AgentRecord, 'id' | 'name' | 'workspaceId'>, waits: Waits, now: number): DeckItem {
    const at = waits.at === null ? NaN : Date.parse(waits.at);
    return {
        id: `${AGENT_WIDER_DECK_PREFIX}${agent.id}:${waits.token}`,
        source: 'genie',
        notice: 'action',
        agentId: agent.id,
        agentName: agent.name,
        workspaceId: agent.workspaceId,
        title: `${waits.by ?? SOMEBODY} changed ${agent.name}: it ${waits.words}`,
        blocking: false,
        priority: 'normal',
        at: Number.isFinite(at) ? at : now,
        answer: { kind: 'inline', options: [{ id: 'allow', label: ALLOW, tone: 'ok' }, { id: 'keep', label: KEEP_MINE, tone: 'neutral' }] },
        forwardedFrom: null,
    };
}
