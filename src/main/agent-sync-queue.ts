import { createHash } from 'node:crypto';
import { NEVER_EMPTY, SYNC_KEYS, type AgentSyncState, type AgentSyncView, type SyncAnswer, type SyncChoice, type SyncedHere, type SyncKey, type SyncRefused, type WaitChoice } from '../core/agent-sync-state.js';
import {
    KNOWN_KEYS, asPressed, changeBody, chosen, heldValues, keptOf, keysNamed, labelOf, linesOf, narrowed, observed, pendingKeys, privateKind, reconciled, sameValue, toPutHere, valuesOf,
    type Standing, type Values,
} from '../core/agent-sync.js';
import { NOTHING_ARRIVES, alsoOff, arrivalsOf, changedThere, historyOf, lastChanges, putOf, signOf, waitGroups, type Arrival, type Arriving, type Changes, type WaitGroup } from '../core/agent-arrivals.js';
import type { AgentRecord, AgentPermissions } from '../core/identity.js';
import { remoteAgentsOf } from './tynn-agent-identities.js';
import { startWait, type StartWait } from './start-wait.js';
import type { TynnSessionPort } from './tynn-agent-token.js';

/**
 * AN AGENT'S SETTINGS FOLLOW IT TO TYNN (Tynn #1005; the owner, 2026-11-21: "agents created and updated in genie need to
 * auto sync with tynn"). Whatever door changed an agent, the registry is written, and this looks at the agents after each
 * write. What differs from what was agreed with Tynn is a change, so one made while signed out, or a moment before Genie
 * ended, is still one at the next start. The list is on disk, and is written before anything is sent.
 *
 * - ONCE. A change is numbered by the revision it started from and named by an id. Until its answer arrives it is repeated
 *   as it was, and Tynn counts it once.
 * - NOBODY ELSE'S IS UNDONE. Only changed settings go. One that somebody else changed too stays as Tynn has it, and the
 *   person chooses on the agent's page (core/agent-sync.ts `reconciled`).
 * - A TYNN FROM BEFORE REVISIONS says no `revision` with its agents. That is read anew each time: it gets the seven settings
 *   it knows, unnumbered, and the others stay on the list until it says one.
 * - WHAT WAS CHANGED ELSEWHERE COMES HERE (Tynn #1277), at a sign-in, when Tynn is there again, and before a session starts. It goes on
 *   between turns, a provider only while the agent is stopped. What lets the agent do more, and is somebody else's, waits for the click.
 * - NOT ALL AT ONCE. One request at a time, a few changes in a go, and the first request with no answer ends the go.
 */
export interface SyncFile {
    /** null = there is none yet. Anything else that keeps it from being read throws. */
    read(): Promise<string | null>;
    write(text: string): Promise<void>;
    setAside(): Promise<void>;
}
export interface SyncBinding { readonly userId: string; readonly projectId: string; readonly remoteId: string }
/** `write`: the registry changed. `bound`: an agent was prepared, and may have its Tynn agent now. */
/** `back`: Tynn may be there again after a while without it. */
export type SyncReason = 'start' | 'signed-in' | 'bound' | 'write' | 'retry' | 'back';
/** What this machine can say and do for a setting that comes from Tynn. */
export interface ArrivePorts {
    /** Is that provider installed and signed in here? */
    providerHere(provider: string): boolean;
    /** `busy`: in a turn, or holding a question. `idle`: a session between turns. */
    activity(agentId: string): 'stopped' | 'idle' | 'busy';
    /** Put settings on this machine's record, by the same doors as the agent's settings page. */
    put(agentId: string, settings: SyncedHere): Promise<SyncAnswer>;
    /** Why an agent here cannot be called that, in words, or null (Tynn #1277). */
    nameHere?(agentId: string, name: string): string | null;
    /** When it is known whether somebody is signed in to Tynn. */
    ready?(): Promise<unknown>;
}
export interface AgentSyncPorts {
    readonly file: SyncFile;
    /** The agents of the open workspaces. */
    agents(): readonly AgentRecord[];
    /** Has this machine that agent at all, asleep in a hibernated workspace too? null: it cannot tell. */
    registered(agentId: string): boolean | null;
    /** The Tynn agents this machine's vault binds an agent to, one for each person. None: it was never started, or its workspace is not linked. null: not now. */
    bindings(agent: AgentRecord): Promise<readonly SyncBinding[] | null>;
    purposeOf(agent: AgentRecord): Promise<string | null>;
    tynn(): TynnSessionPort | null;
    /** Put a narrower access on this machine's record. */
    applyNarrower(agentId: string, settings: SyncedHere): Promise<void>;
    /** Absent: nothing that was changed elsewhere goes on here. */
    readonly arrive?: ArrivePorts;
    schedule(ms: number, run: () => void): () => void;
    newId(): string;
    log?(line: string): void;
    /** The wait that all sessions' starts share. Absent = one of its own. */
    readonly starts?: StartWait;
    /** How an agent stands changed: its page is told. */
    onView?(agentId: string): void;
}

/** After no answer; the last one repeats while something waits. */
const RETRY_MS: readonly number[] = [30_000, 120_000, 600_000, 1_800_000];
/** Tynn takes 60 changes a minute from one person, and theirs are not the only ones. */
const CHANGES_A_GO = 10;
const NEXT_GO_MS = 15_000;
/** What is said of a name Tynn keeps for another agent, after "stays on this computer". */
const NAME_TAKEN = 'another agent of this project already has it in Tynn. Choose another name';
const MAY_NOT = 'Tynn has no such project for your account, or your account may not change its agents. Nothing was renamed.';
/** A change refused because the agent moved on is made again from what Tynn has now, this often in one go. */
const TRIES = 5;
/** Asked so short a time ago, a start does not ask again. */
const FRESH_MS = 10_000;
/** How far back one agent's history is read, in pages of 50. */
const PAGES = 10;

type Remote = NonNullable<ReturnType<typeof remoteAgentsOf>>[number] & { readonly revision?: unknown; readonly purpose?: unknown };
interface Sending { readonly body: Record<string, unknown>; readonly values: Values }
interface Entry extends Standing { readonly userId: string; readonly projectId: string; readonly agentId: string; readonly remoteId: string; /** Sent, and its answer not here yet. */ readonly sending?: Sending | undefined; /** Who changed what in Tynn, as read at `rev`, and what the person said of it (Tynn #1277). */ readonly more?: (Arriving & { readonly rev: number }) | undefined }
/** What was learned since Genie started. */
interface Note { outcome?: Extract<AgentSyncState, 'waiting' | 'not-allowed' | 'archived' | 'gone'> | undefined; numbered?: boolean; readonly refused: Map<SyncKey, { readonly value: unknown; readonly why: string }>; /** What came and could not be put here, by its sign. */ readonly stays: Map<SyncKey, { readonly sign: string; readonly why: string }>; /** The name Tynn has, as a refusal here said it to the person. */ said?: unknown }
type Reply = { readonly status: number; readonly body: unknown };
/** Tynn gave no answer, or none that says yes or no: later. */
class Later extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const refusal = (status: number): boolean => status >= 400 && status < 500 && ![401, 408, 419, 426, 429].includes(status);
const said = (error: unknown): string => { const e = error as NodeJS.ErrnoException | null; return typeof e?.code === 'string' ? e.code : error instanceof Error ? error.name : 'unknown'; };

function parsed(text: string): Record<string, Entry> {
    const list: unknown = JSON.parse(text);
    if (!isRecord(list) || list.version !== 1 || !isRecord(list.agents)) throw new Error('not this list');
    for (const e of Object.values(list.agents)) {
        if (!isRecord(e) || ![e.userId, e.projectId, e.agentId, e.remoteId].every((v) => typeof v === 'string') || !isRecord(e.here) || !isRecord(e.seen) || (e.tynn !== null && !isRecord(e.tynn)) || !isRecord(e.clash) || !Array.isArray(e.kept)) throw new Error('not this list');
    }
    const entries = list.agents as unknown as Record<string, Entry>;
    // What is known of the changes elsewhere can be read from Tynn again.
    for (const [key, e] of Object.entries(entries)) if (e.more !== undefined && !(isRecord(e.more) && typeof e.more.rev === 'number' && isRecord(e.more.from) && isRecord(e.more.keep) && isRecord(e.more.allow))) entries[key] = { ...e, more: undefined };
    return entries;
}

const tokenOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24);
/** An agent as it was when last looked at. */
const asSeen = (agent: AgentRecord, seen: Values): AgentRecord => ({
    ...agent, provider: seen.provider as AgentRecord['provider'], permissions: (seen.permissions as AgentPermissions[] | undefined)?.[0] ?? 'all', autoApprove: seen.auto_approve === true, accessScope: seen.access_scope as AgentRecord['accessScope'],
});

export function agentSyncQueue(ports: AgentSyncPorts) {
    let entries: Record<string, Entry> | null = null;
    let written: string | null = null;
    const notes = new Map<string, Note>();
    const bound = new Map<string, readonly SyncBinding[]>();
    const looked = new Map<string, string>();
    const shown = new Map<string, string>();
    /** Agents something came for that goes on once they are in this state. */
    const due = new Map<string, 'idle' | 'stopped'>();
    const askedAt = new Map<string, number>();
    const putting = new Map<string, Promise<unknown>>();
    /** Names the person asked for that Tynn is asked about first: its record has the old one until Tynn says yes. */
    const wanted = new Map<string, Pick<Values, 'name' | 'instructions'>>();
    const valuesNow = (agent: AgentRecord, purpose: string | null): Values => ({ ...valuesOf(agent, purpose), ...wanted.get(agent.id) });
    let timer: (() => void) | null = null;
    let failures = 0;
    /** Tynn was asked what it has and did not say: the next try asks for that too, not only for what waits here. */
    let owed = false;
    const starts = ports.starts ?? startWait({ schedule: ports.schedule });
    let running: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const work = running.then(run, run); running = work.catch(() => {}); return work; };

    const log = (line: string) => ports.log?.(`tynn agent settings ${line}`);
    const note = (key: string): Note => { let n = notes.get(key); if (!n) { n = { refused: new Map(), stays: new Map() }; notes.set(key, n); } return n; };
    const signedIn = (): string | null => { const tynn = ports.tynn(); return tynn?.status().signedIn ? tynn.userId?.() ?? null : null; };
    /** Whose changes are made now: signed in, or the saved account. null: nobody's in particular. */
    const person = (): string | null => signedIn() ?? ports.tynn()?.savedUserId?.() ?? null;

    const load = async (): Promise<boolean> => {
        if (entries !== null) return true;
        try {
            const text = await ports.file.read();
            entries = text === null ? {} : parsed(text);
            written = text;
            return true;
        } catch (error) { log(`list unreadable code=${said(error)}`); return false; }
    };
    const save = async (): Promise<void> => {
        const text = JSON.stringify({ version: 1, agents: entries });
        if (text === written) return;
        try { await ports.file.write(text); written = text; }
        catch (error) { log(`list not written code=${said(error)}`); throw new Later(); }
    };

    /** The changes of an entry that can go now. */
    const sendable = (key: string, e: Entry): SyncKey[] => {
        const n = note(key);
        const keys = pendingKeys(e).filter((k) => {
            const refused = n.refused.get(k);
            if (refused && !sameValue(refused.value, e.seen[k])) n.refused.delete(k);
            return !n.refused.has(k) && privateKind(e.seen[k]) === null && (n.numbered !== false || k === 'name' || KNOWN_KEYS.includes(k));
        });
        // The file's new place is part of the new name: while Tynn does not take the one, the other stays here too.
        return wanted.has(e.agentId) && !keys.includes('name') ? keys.filter((k) => k !== 'instructions') : keys;
    };

    const arrivals = (e: Entry, agent: AgentRecord): { readonly [K in SyncKey]?: Arrival } => (ports.arrive ? arrivalsOf(e, e.more ?? NOTHING_ARRIVES, agent, (p) => ports.arrive!.providerHere(p), (name) => ports.arrive!.nameHere?.(agent.id, name) ?? null) : {});
    /**
     * The person knows the name Tynn has, and that this computer does not use it: the page says so, or a refusal did. The name they
     * give now is the newer choice, and without this they could give none (Tynn #1277).
     */
    const nameKnown = (key: string, e: Entry, agent: AgentRecord): boolean => {
        if (e.tynn === null || sameValue(e.tynn.name, e.seen.name)) return false;
        const n = note(key), how = arrivals(e, asSeen(agent, e.seen)).name?.how;
        return n.said === e.tynn.name || (n.numbered !== false && (how === 'stays' || (how === 'apply' && n.stays.get('name')?.sign === signNow(e, 'name'))));
    };
    /** One the person was told of, or kept their own of, and sets here now: Tynn's value was known, so this is the newer choice. */
    const answered = (key: string, e: Entry, now: Values, agent: AgentRecord): Entry => {
        const how = arrivals(e, asSeen(agent, e.seen)), here: Record<string, unknown> = { ...e.here };
        for (const k of SYNC_KEYS) if (k !== 'provider' && k !== 'model' && (how[k]?.how === 'ask' || how[k]?.how === 'kept' || (k === 'name' && nameKnown(key, e, agent))) && !sameValue(now[k], e.seen[k])) here[k] = e.tynn?.[k] ?? null;
        return { ...e, here };
    };

    /** Look at the agents: who has a Tynn agent, and what changed since the last look. The keys of the entries that did. */
    const observe = async (reason: SyncReason): Promise<Set<string>> => {
        const list = entries!, who = person(), changed = new Set<string>(), here = new Set<string>();
        for (const agent of ports.agents()) {
            here.add(agent.id);
            const sign = JSON.stringify([valuesOf(agent, null), agent.sharedKept ?? []]);
            if ((reason === 'write' || reason === 'retry') && looked.get(agent.id) === sign) continue;
            let bindings: readonly SyncBinding[] | null, now: Values;
            try { bindings = await ports.bindings(agent); if (bindings === null) continue; now = bindings.length > 0 ? valuesOf(agent, await ports.purposeOf(agent)) : {}; }
            catch (error) { log(`agent=${agent.id} not looked at code=${said(error)}`); continue; }
            looked.set(agent.id, sign); bound.set(agent.id, bindings);
            for (const b of bindings) {
                const key = JSON.stringify([b.userId, b.projectId, agent.id]);
                const held = list[key], kept = keptOf(agent);
                // A list from before names were in it (Tynn #1277): its name here was agreed until now.
                const was = held && !Object.hasOwn(held.seen, 'name') ? { ...held, here: { ...held.here, name: now.name }, seen: { ...held.seen, name: now.name }, tynn: held.tynn && { ...held.tynn, name: now.name } } : held;
                if (was?.remoteId !== b.remoteId) { list[key] = { ...b, agentId: agent.id, here: now, seen: now, tynn: null, clash: {}, kept }; notes.delete(key); changed.add(key); continue; }
                const own = who === null || who === b.userId;
                const next = { ...was, ...observed(own ? answered(key, was, now, agent) : was, now, kept, own) };
                if (JSON.stringify(next.seen) !== JSON.stringify(was.seen) || JSON.stringify(next.kept) !== JSON.stringify(was.kept)) changed.add(key);
                list[key] = next;
            }
        }
        for (const [key, e] of Object.entries(list)) if (!here.has(e.agentId) && ports.registered(e.agentId) === false) { delete list[key]; notes.delete(key); }
        for (const id of [...bound.keys()]) if (!here.has(id)) { looked.delete(id); bound.delete(id); shown.delete(id); due.delete(id); askedAt.delete(id); }
        return changed;
    };

    const ask = async (user: string, path: string, method: 'GET' | 'PATCH', body?: unknown): Promise<Reply> => {
        const tynn = ports.tynn();
        if (!tynn || signedIn() !== user) throw new Later();
        try {
            const answer = await tynn.request(path, { method, ...(body === undefined ? {} : { body }) });
            if (signedIn() !== user) throw new Later();
            if (!answer.ok && !refusal(answer.status)) throw new Later();
            return { status: answer.status, body: await answer.json().catch((error: unknown) => { if (answer.ok) throw error; return null; }) };
        } catch { throw new Later(); }
    };
    const pathOf = (projectId: string): string => `/api/v1/projects/${encodeURIComponent(projectId)}/agents`;
    /** Tynn's agents of a project; null = this person may not change them. */
    const list = async (user: string, projectId: string): Promise<Remote[] | null> => {
        const answer = await ask(user, pathOf(projectId), 'GET');
        if (answer.status >= 400) {
            // Tynn says "you may not" as it says that a sign-in has ended (404), so the account is asked before it is said (Tynn #1016).
            if ((await ask(user, '/api/v1/me', 'GET')).status >= 400) throw new Later();
            return null;
        }
        const agents = remoteAgentsOf(answer.body, projectId);
        if (agents === null) throw new Later();
        return agents as Remote[];
    };
    const oneOf = (body: unknown, e: Entry): Remote => {
        const found = remoteAgentsOf({ project_id: e.projectId, agents: [isRecord(body) ? body.agent : null] }, e.projectId)?.[0];
        if (!found || found.id !== e.remoteId) throw new Later();
        return found as Remote;
    };

    /** Who changed what is on its way here, from Tynn's history. */
    const whose = async (key: string, remote: Remote, user: string): Promise<void> => {
        const e = entries![key]!, there = changedThere(e), was = e.more, rev = remote.revision as number;
        if (there.length === 0 || (was?.rev === rev && there.every((k) => was.from[k] !== undefined))) return;
        let found: Changes = {}, reached = false, before: number | null = null;
        for (let page = 0; page < PAGES && !reached && !there.every((k) => found[k]); page++) {
            const answer = await ask(user, `${pathOf(e.projectId)}/${encodeURIComponent(e.remoteId)}/revisions?limit=50${before === null ? '' : `&before=${before}`}`, 'GET');
            const history = answer.status < 400 ? historyOf(answer.body) : null;
            // No history to read: nothing is said of who it was.
            if (history === null) { found = {}; break; }
            found = lastChanges(history.rows, rev, user, found);
            const oldest = history.rows.at(-1)?.revision as number | undefined;
            reached = history.next === null || (was !== undefined && oldest !== undefined && oldest <= was.rev + 1);
            if (before !== null && history.next !== null && history.next >= before) break;
            before = history.next;
        }
        const from: Changes = { ...(reached && was ? was.from : {}), ...found };
        const unknown = Object.fromEntries(there.filter((k) => from[k] === undefined).map((k) => [k, { rev: 0, by: null, at: null, own: false }]));
        entries![key] = { ...entries![key]!, more: { rev, from: { ...from, ...unknown }, keep: was?.keep ?? {}, allow: was?.allow ?? {} } };
    };
    const signNow = (e: Entry, k: SyncKey): string => signOf(e.more?.from[k] ?? { rev: 0, by: null, at: null, own: false }, e.tynn?.[k]);

    /** What came goes on here, as far as the agent is free for it. */
    const take = async (key: string): Promise<void> => {
        const arrive = ports.arrive, n = note(key), id = entries![key]!.agentId;
        // A Tynn from before revisions sends nothing here, also not after it refused a name (Tynn #1277).
        if (!arrive || n.numbered === false) return;
        due.delete(id);
        const units: (readonly SyncKey[])[] = [['provider', 'model'], ...SYNC_KEYS.filter((k) => k !== 'provider' && k !== 'model').map((k) => [k])];
        for (const unit of units) {
            const agent = ports.agents().find((a) => a.id === id), e = entries![key]!;
            if (!agent) return;
            const how = arrivals(e, agent), keys = unit.filter((k) => how[k]?.how === 'apply');
            const values: Partial<Record<SyncKey, unknown>> = Object.fromEntries(keys.map((k) => [k, e.tynn![k] ?? null]));
            const list = unit[0] === 'skills_off' || unit[0] === 'mcp_off' ? unit[0] : null;
            // Somebody else switched one off and another on again: the first is off now, the second waits.
            if (list !== null && how[list]?.how === 'ask' && !sameValue(alsoOff(e, list), e.seen[list])) values[list] = alsoOff(e, list);
            const all = Object.keys(values) as SyncKey[];
            if (all.length === 0 || all.every((k) => n.stays.get(k)?.sign === signNow(e, k))) continue;
            const first = how[all[0]!]!, at = arrive.activity(id);
            if (all.includes('provider') ? at !== 'stopped' : !(first.how === 'apply' && (first.narrows || first.allowed)) && at === 'busy') {
                due.set(id, all.includes('provider') ? due.get(id) ?? 'stopped' : 'idle');
                continue;
            }
            looked.delete(id);
            const work = arrive.put(id, putOf(values)).catch((error: unknown): SyncAnswer => { log(`agent=${id} not put here code=${said(error)}`); return { ok: false, reason: 'Genie could not write it down.' }; });
            putting.set(id, work);
            const done = await work;
            putting.delete(id);
            const now = ports.agents().find((a) => a.id === id);
            if (!now) return;
            const has = valuesOf(now, (e.seen.purpose ?? null) as string | null), there = all.filter((k) => sameValue(has[k], values[k]));
            entries![key] = { ...e, here: { ...e.here, ...Object.fromEntries(there.map((k) => [k, values[k]])) }, seen: { ...e.seen, ...Object.fromEntries(there.map((k) => [k, values[k]])) } };
            for (const k of all) if (!there.includes(k)) n.stays.set(k, { sign: signNow(e, k), why: done.ok ? 'It was changed here meanwhile.' : done.reason });
            log(`agent=${id} taken from Tynn ${there.join(',') || 'nothing'}${there.length < all.length ? ` not ${all.filter((k) => !there.includes(k)).join(',')}` : ''}`);
        }
    };

    /** Bring one entry to where Tynn has it all, or to why not. False: this go has made its share of changes. */
    const settle = async (key: string, found: Remote | undefined, user: string, go: { made: number }): Promise<boolean> => {
        const all = entries!, n = note(key);
        const set = (more: Partial<Entry>) => { all[key] = { ...all[key]!, ...more }; };
        let remote = found, asked = false;
        for (let tries = 0; tries < TRIES * 2; tries++) {
            const e = all[key]!;
            if (!remote) { n.outcome = 'gone'; set({ sending: undefined }); return true; }
            n.numbered = typeof remote.revision === 'number';
            // Known again by its values: an older Tynn counts no change by its name.
            if (e.sending && !n.numbered) { set({ sending: undefined }); continue; }
            let sending = e.sending;
            if (!sending) {
                if (remote.status === 'archived') { n.outcome = 'archived'; return true; }
                const agent = ports.agents().find((a) => a.id === e.agentId);
                if (!agent) return true;
                // As it is now: Tynn's answer took a moment, and the person may have set something in it. The next look reads the
                // record anew, whatever it was at the last one: a narrower value may go on it here, and be set back at once.
                looked.delete(e.agentId);
                const { next, narrower } = reconciled(observed(e, valuesNow(agent, (e.seen.purpose ?? null) as string | null), keptOf(agent), true), heldValues(remote), agent);
                set(next);
                if (narrower) {
                    try { await ports.applyNarrower(e.agentId, narrower); set(narrowed(all[key]!)); log(`agent=${e.agentId} narrower applied ${Object.keys(narrower).join(',')}`); }
                    catch (error) { log(`agent=${e.agentId} narrower not applied code=${said(error)}`); set({ clash: Object.fromEntries(Object.entries(next.clash).map(([k, c]) => [k, c?.applied ? {} : c])) }); }
                }
                if (ports.arrive && n.numbered) { await whose(key, remote, user); await take(key); }
                const keys = sendable(key, all[key]!);
                n.outcome = undefined;
                if (keys.length === 0) return true;
                if (go.made >= CHANGES_A_GO) return false;
                const now = all[key]!;
                sending = {
                    body: { ...changeBody(now, keys, remote), ...(n.numbered ? { expected_revision: remote.revision, change_id: ports.newId() } : {}) },
                    values: Object.fromEntries(keys.map((k) => [k, now.seen[k] ?? null])),
                };
                if (n.numbered) set({ sending });
            }
            // On disk before it is sent: a lost answer, or an end of Genie here, repeats this very change.
            await save();
            go.made += 1;
            const answer = await ask(user, `${pathOf(e.projectId)}/${encodeURIComponent(e.remoteId)}`, 'PATCH', sending.body);
            const keys = Object.keys(sending.values) as SyncKey[];
            if (answer.status < 400) {
                remote = oneOf(answer.body, e);
                set({ sending: undefined, here: { ...all[key]!.here, ...sending.values } });
                log(`agent=${e.agentId} sent ${keys.join(',')}`);
                continue;
            }
            if (answer.status === 409) { remote = oneOf(answer.body, e); set({ sending: undefined }); continue; }
            if (answer.status === 404 || answer.status === 403) {
                const agents: Remote[] | null = asked ? null : await list(user, e.projectId);
                asked = true;
                if (agents === null) { n.outcome = 'not-allowed'; return true; }
                remote = agents.find((a) => a.id === e.remoteId);
                continue;
            }
            const errors = isRecord(answer.body) && isRecord(answer.body.errors) ? Object.keys(answer.body.errors) : [];
            const named = keysNamed(errors).filter((k) => keys.includes(k));
            for (const k of named.length > 0 ? named : keys) n.refused.set(k, { value: sending.values[k], why: k === 'name' ? NAME_TAKEN : 'Tynn does not take it' });
            set({ sending: undefined });
            log(`agent=${e.agentId} refused ${answer.status} ${(named.length > 0 ? named : keys).join(',')}`);
        }
        return false;
    };

    const wait = (ms: number): void => { timer?.(); timer = ports.schedule(ms, () => { timer = null; void look(owed ? 'back' : 'retry'); }); };
    const noWait = (): void => { timer?.(); timer = null; };

    /** Ask Tynn about what is due, one agent after another. `only`: just these. */
    const contact = async (reason: SyncReason, changed: ReadonlySet<string>, only: ReadonlySet<string> | null, first?: { readonly key: string; readonly settled: () => void }): Promise<void> => {
        const user = signedIn();
        if (user === null) { noWait(); failures = 0; return; }
        const all = reason === 'start' || reason === 'signed-in' || reason === 'back';
        const due = Object.entries(entries!).filter(([key, e]) => {
            if (e.userId !== user || (only !== null && !only.has(key))) return false;
            const n = note(key);
            if (first !== undefined) return true;
            if (all) { if (reason !== 'back') n.refused.clear(); n.stays.clear(); delete n.numbered; return true; }
            // Said once, it is not asked again by what else happens here: only for a new change, or when the agent starts.
            if (n.outcome !== undefined && n.outcome !== 'waiting' && !changed.has(key) && reason !== 'bound') return false;
            return e.sending !== undefined || e.tynn === null || sendable(key, e).length > 0;
        }).map(([key]) => key).sort((a, b) => Number(b === first?.key) - Number(a === first?.key));
        if (due.length === 0) return;
        const go = { made: 0 };
        let more = false;
        try {
            for (const projectId of new Set(due.map((key) => entries![key]!.projectId))) {
                const keys = due.filter((key) => entries![key]!.projectId === projectId);
                const agents = await list(user, projectId);
                for (const key of keys) {
                    askedAt.set(entries![key]!.agentId, Date.now());
                    if (agents === null) { note(key).outcome = 'not-allowed'; continue; }
                    if (!await settle(key, agents.find((a) => a.id === entries![key]!.remoteId), user, go)) more = true;
                    if (key === first?.key) first.settled();
                }
            }
            await save();
            failures = 0;
            if (all) owed = false;
            if (more) wait(NEXT_GO_MS); else if (only === null) noWait();
        } catch (error) {
            if (!(error instanceof Later)) { log(`stopped code=${said(error)}`); }
            for (const key of due) { const n = note(key); if (n.outcome === undefined) n.outcome = 'waiting'; }
            if (signedIn() === null) { noWait(); failures = 0; return; }
            if (all || first !== undefined) owed = true;
            wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!);
            failures += 1;
        }
    };

    const pass = async (why: SyncReason, force: ReadonlySet<string> = new Set()): Promise<void> => {
        const fresh = entries === null;
        if (!await load()) {
            for (const agent of ports.agents()) if (!bound.has(agent.id)) bound.set(agent.id, await ports.bindings(agent).catch(() => null) ?? []);
            tell();
            return;
        }
        const reason = fresh ? 'start' : why;
        const changed = new Set([...await observe(reason), ...force]);
        try { await save(); } catch { wait(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!); tell(); return; }
        tell();
        // While a wait runs, what else is written here does not hurry it: only a new change goes at once, and alone.
        if (!(reason === 'write' && timer !== null && changed.size === 0)) await contact(reason, changed, reason === 'write' && timer !== null ? changed : null);
        tell();
    };

    const refusedOf = (key: string, e: Entry): SyncRefused[] => pendingKeys(e).flatMap((k): SyncRefused[] => {
        const kind = privateKind(e.seen[k]), refused = note(key).refused.get(k);
        const why = kind !== null ? `it holds ${kind}` : (refused && sameValue(refused.value, e.seen[k]) ? refused.why : null);
        return why === null ? [] : [{ key: k, label: labelOf(k), why }];
    });
    const mine = (agentId: string): [string, Entry] | null => {
        const who = person();
        return Object.entries(entries ?? {}).find(([, e]) => e.agentId === agentId && (who === null || e.userId === who)) ?? null;
    };
    const waiting = (key: string): readonly WaitGroup[] => {
        const e = entries![key]!, agent = ports.agents().find((a) => a.id === e.agentId);
        return agent && ports.arrive && note(key).outcome !== 'gone' && note(key).outcome !== 'archived' ? waitGroups(e, e.more ?? NOTHING_ARRIVES, arrivals(e, agent), tokenOf) : [];
    };
    /** What came from elsewhere, as the page says it. */
    const comes = (key: string): Pick<AgentSyncView, 'waits' | 'stays' | 'comes'> => {
        const e = entries![key]!, agent = ports.agents().find((a) => a.id === e.agentId), n = note(key);
        if (!agent) return {};
        // A Tynn from before revisions sends nothing here, so nothing of it is said to come.
        const how = (Object.entries(arrivals(e, agent)) as [SyncKey, Arrival][]).filter(([k]) => k !== 'name' || n.numbered !== false);
        const refused = (k: SyncKey) => { const s = n.stays.get(k); return s?.sign === signNow(e, k) ? s.why : null; };
        const waits = waiting(key).map(({ by, at, words, token }) => ({ by, at, words, token }));
        const stays = how.flatMap(([k, a]) => { if (a.how === 'stays') return [a.why]; const why = a.how === 'apply' ? refused(k) : null; return why === null ? [] : [`${labelOf(k)}: Tynn’s value could not be used here. ${why}`]; });
        return { ...(waits.length > 0 ? { waits } : {}), ...(stays.length > 0 ? { stays } : {}), ...(how.some(([k, a]) => a.how === 'apply' && refused(k) === null) ? { comes: true as const } : {}) };
    };
    const view = (agentId: string): AgentSyncView | null => {
        if (entries === null) return (bound.get(agentId)?.length ?? 0) > 0 ? { state: 'unreadable' } : null;
        const found = mine(agentId);
        if (!found) return Object.values(entries).some((e) => e.agentId === agentId && pendingKeys(e).length > 0) ? { state: 'other-account' } : null;
        const [key, e] = found, { outcome } = note(key);
        if (outcome === 'gone' || outcome === 'archived') return { state: outcome };
        const pending = pendingKeys(e).length > 0;
        if (outcome === 'not-allowed') return pending ? { state: 'not-allowed' } : null;
        const lines = linesOf(e), refused = refusedOf(key, e);
        const nameWaits = pendingKeys(e).includes('name') && ![...lines, ...refused].some((l) => l.key === 'name');
        const more = { ...(lines.length > 0 ? { lines } : {}), ...(refused.length > 0 ? { refused } : {}), ...(nameWaits ? { nameWaits: true as const } : {}), ...comes(key) };
        if (lines.length > 0) return { state: 'clash', ...more };
        if (refused.length > 0) return { state: 'refused', ...more };
        if (pending || e.sending !== undefined) return { state: 'waiting', ...more };
        return e.tynn === null ? null : { state: 'synced', ...more };
    };
    const tell = (): void => {
        for (const { id } of ports.agents()) {
            const now = JSON.stringify(view(id));
            if ((shown.get(id) ?? 'null') === now) continue;
            shown.set(id, now);
            ports.onView?.(id);
        }
    };

    const look = (reason: SyncReason): Promise<void> => inTurn(() => pass(reason));

    return {
        look,
        /** When what was begun has ended. */
        settled: async (): Promise<void> => { await running; },
        view,
        /** The agents that wait for the person's word, one entry a person who changed something. */
        waiting: (): { readonly agentId: string; readonly by: string | null; readonly at: string | null; readonly words: string; readonly token: string }[] => {
            if (entries === null || !ports.arrive) return [];
            return ports.agents().flatMap(({ id }) => { const found = mine(id); return found ? waiting(found[0]).map(({ by, at, words, token }) => ({ agentId: id, by, at, words, token })) : []; });
        },
        /** An agent's session has changed: what came for it goes on if it is free now. */
        free: (agentId: string): void => {
            const needs = due.get(agentId);
            if (needs === undefined || !ports.arrive) return;
            const at = ports.arrive.activity(agentId);
            if (at !== 'stopped' && at !== needs) return;
            void inTurn(async () => {
                const found = entries === null ? null : mine(agentId);
                if (!found || !due.has(agentId)) return;
                await take(found[0]);
                try { await save(); } catch { /* It is on the agent's record, and found equal at the next look. */ }
                tell();
            });
        },
        /**
         * BEFORE A SESSION STARTS: what was changed elsewhere, if Tynn says it soon (start-wait.ts). Slow, away, refusing or signed out,
         * the session starts with what is here, and Tynn is asked again by itself. One question answers for every agent of the project.
         */
        beforeStart: async (agentId: string): Promise<void> => {
            const arrive = ports.arrive;
            if (!arrive) return;
            const fresh = () => Date.now() - (askedAt.get(agentId) ?? 0) < FRESH_MS;
            let over = starts.left() <= 0, settled = (): void => {};
            // Its own are here: it does not wait for the others'.
            const mineAreHere = new Promise<void>((done) => { settled = done; });
            const work = (async () => {
                await arrive.ready?.();
                if (signedIn() === null) return;
                await inTurn(async () => {
                    // Its session has started: one try for all of them is enough, and the person's click does not stand behind theirs.
                    if (over) { owed = true; if (timer === null) wait(RETRY_MS[0]!); return; }
                    if (signedIn() === null || !await load()) return;
                    const changed = await observe('write');
                    const found = mine(agentId);
                    if (!found) return;
                    if (fresh()) await take(found[0]); else await contact('bound', changed, new Set([...Object.entries(entries!).filter(([, e]) => e.userId === found[1].userId && e.projectId === found[1].projectId).map(([key]) => key), ...changed]), { key: found[0], settled });
                    try { await save(); } catch { /* As above. */ }
                    tell();
                });
            })().catch((error: unknown) => { log(`agent=${agentId} not asked for before its start code=${said(error)}`); });
            if (!over) {
                await starts.within(Promise.race([work, mineAreHere]));
                over = true;
            }
            // A provider being changed is not started beside itself.
            await putting.get(agentId);
        },
        /** THE PERSON'S WORD on what somebody else changed. `token` is the line they read: another one since is not agreed to. */
        decide: (agent: AgentRecord, choice: WaitChoice, token: string): Promise<SyncAnswer> => inTurn(async () => {
            if (entries !== null) { looked.delete(agent.id); await observe('write'); }
            const found = entries === null ? null : mine(agent.id);
            const group = found ? waiting(found[0]).find((g) => g.token === token) : undefined;
            if (!found || !group) { tell(); return { ok: false, reason: 'This is no longer waiting as it was shown. Look at the agent’s page again.' }; }
            const [key] = found, n = note(key), before = entries![key]!, field = choice === 'allow' ? 'allow' : 'keep';
            for (const k of group.keys) n.stays.delete(k);
            const more = before.more ?? { ...NOTHING_ARRIVES, rev: 0 };
            entries![key] = { ...before, more: { ...more, [field]: { ...more[field], ...Object.fromEntries(group.keys.map((k) => [k, signNow(before, k)])) } } };
            try { await save(); } catch { entries![key] = before; return { ok: false, reason: 'Genie could not write this down. Try again.' }; }
            let refused: string | undefined;
            if (choice === 'allow') {
                await take(key);
                refused = group.keys.map((k) => n.stays.get(k)?.why).find((why) => why !== undefined);
                // Not in force, so not agreed for good either: it waits as before, and can be pressed again.
                if (refused !== undefined) {
                    for (const k of group.keys) n.stays.delete(k);
                    const now = entries![key]!;
                    entries![key] = { ...now, more: { ...now.more!, allow: more.allow } };
                }
                try { await save(); } catch { /* As above. */ }
            }
            tell();
            return refused === undefined ? { ok: true } : { ok: false, reason: refused };
        }),
        /**
         * THE PERSON'S CHOICE on a line of the agent's page. `seen`: Tynn's value as the line showed it, the one they agree to.
         * `apply` puts settings on this machine's record, by the same doors as the agent's settings page.
         */
        resolve: (agent: AgentRecord, key: SyncKey, choice: SyncChoice, seen: string, apply: (settings: SyncedHere) => Promise<SyncAnswer>): Promise<SyncAnswer> => inTurn(async () => {
            const found = entries === null ? null : mine(agent.id);
            const line = found ? linesOf(found[1]).find((l) => l.key === key) : undefined;
            if (!found || !line) return { ok: false, reason: 'This is settled already.' };
            if (line.tynn !== seen) return { ok: false, reason: 'It was changed in Tynn again. Look at the new value first.' };
            // The record may have been set since the page showed this line, a moment before the press.
            const [id, shown] = found;
            looked.delete(agent.id);
            const changed = await observe('write'), now = entries![id];
            if (!now || now.remoteId !== shown.remoteId) return { ok: false, reason: 'This is settled already.' };
            // "Use mine" where that change is the newer one: it stays, and goes.
            const settled = choice === 'mine' && now.clash[key] === undefined;
            const e: Entry = settled ? now : { ...now, ...asPressed(shown, now, key) };
            const put = settled ? null : toPutHere(e, key, choice);
            const done: SyncAnswer = put === null ? { ok: true } : put === 'empty' ? { ok: false, reason: NEVER_EMPTY } : await apply(put);
            // Refused: the difference stays, so what is here is not sent as if it had been chosen.
            entries![id] = done.ok && !settled ? { ...e, ...chosen(e, key, choice) } : e;
            looked.delete(agent.id);
            await pass('write', new Set([...changed, ...(done.ok && choice === 'mine' ? [id] : [])]));
            return done;
        }),
        /**
         * THE PERSON GIVES AN AGENT ANOTHER NAME (Tynn #1277). Tynn is asked first: a name it keeps for another agent changes nothing
         * here. When it cannot be asked, the agent has its new name here at once (`later`), and the same Tynn agent gets it as any
         * other change made meanwhile. `file`: where its AGENT.md is then, sent in the same change. `apply` renames it on this computer;
         * when that fails, Tynn is given both back as they were.
         */
        rename: (agent: AgentRecord, to: string, file: string | null, apply: () => Promise<SyncAnswer>): Promise<SyncAnswer & { readonly later?: true }> => inTurn(async () => {
            const id = agent.id;
            const here = async (later: boolean): Promise<SyncAnswer & { readonly later?: true }> => {
                wanted.delete(id);
                const done = await apply().catch((error: unknown): SyncAnswer => { log(`agent=${id} not renamed here code=${said(error)}`); return { ok: false, reason: 'Genie could not rename it here.' }; });
                looked.delete(id);
                void look('write');
                return done.ok && later ? { ok: true, later: true } : done;
            };
            if (!await load()) return here((bound.get(id)?.length ?? 0) > 0);
            looked.delete(id);
            await observe('write');
            const found = mine(id), user = signedIn();
            // No place in Tynn, or none for whoever is signed in: another person's goes when they are.
            if (!found) return here(Object.values(entries!).some((e) => e.agentId === id));
            const [key, { projectId, remoteId, userId }] = found;
            if (user === null || user !== userId) return here(true);
            const n = note(key), now = () => entries![key]!;
            const go = { made: 0 };
            let before: { readonly here: Values; readonly seen: Values; readonly refused: ReturnType<Note['refused']['get']> } | null = null;
            /** Tynn has not taken it: the entry says of the name what it said. */
            const asBefore = (): void => {
                wanted.delete(id); looked.delete(id);
                if (before === null) return;
                const e = now(), { name: _clash, ...clash } = e.clash;
                entries![key] = { ...e, clash, here: { ...e.here, name: before.here.name, instructions: before.here.instructions }, seen: { ...e.seen, name: before.seen.name, instructions: before.seen.instructions } };
                if (before.refused) n.refused.set('name', before.refused); else n.refused.delete('name');
            };
            const refused = async (reason: string): Promise<SyncAnswer> => {
                asBefore();
                await take(key);
                try { await save(); } catch { /* It is on the agent's record, and found equal at the next look. */ }
                tell();
                return { ok: false, reason };
            };
            try {
                let agents = await list(user, projectId);
                const remote = () => agents?.find((a) => a.id === remoteId);
                if (agents !== null && remote() && (now().sending !== undefined || now().tynn === null || pendingKeys(now()).length > 0)) {
                    // What waited goes first, and by itself: its answer is not this one's.
                    await settle(key, remote(), user, go);
                    agents = await list(user, projectId);
                }
                if (agents === null) return await refused(MAY_NOT);
                const there = remote();
                if (!there || there.status === 'archived') return here(there !== undefined);
                const holder = agents.find((a) => a.id !== remoteId && a.name.trim().toLowerCase() === to.toLowerCase());
                if (holder) return await refused(`Tynn already has an agent called ${holder.name} in this project${holder.status === 'archived' ? '. It is archived, and keeps its name' : ''}.`);
                before = { here: now().here, seen: now().seen, refused: n.refused.get('name') };
                if (nameKnown(key, now(), agent)) entries![key] = { ...now(), here: { ...now().here, name: now().tynn!.name ?? null } };
                wanted.set(id, { name: to, instructions: file });
                await settle(key, there, user, { made: 0 });
                const e = now();
                if (n.outcome === 'not-allowed') return await refused(MAY_NOT);
                if (e.clash.name !== undefined) n.said = e.tynn?.name;
                if (e.clash.name !== undefined) return await refused(`Somebody called it ${String(e.tynn?.name)} in Tynn meanwhile. Look at it first.`);
                if (n.refused.has('name')) return await refused(`Tynn already has an agent called ${to} in this project.`);
                await save();
                return await here(e.sending !== undefined || !sameValue(e.here.name, to));
            } catch (error) {
                if (!(error instanceof Later)) log(`agent=${id} rename not asked code=${said(error)}`);
                return here(true);
            }
        }),
        /** The list cannot be read: put it aside and begin again. What differs is then shown, never guessed. */
        startAnew: (): Promise<SyncAnswer> => inTurn(async () => {
            if (await load()) { await pass('write'); return { ok: false, reason: 'Genie can read its list again.' }; }
            try { await ports.file.setAside(); } catch (error) { log(`list not put aside code=${said(error)}`); return { ok: false, reason: 'The old list could not be put aside. Try again.' }; }
            await pass('start');
            return entries === null ? { ok: false, reason: 'The new list could not be read.' } : { ok: true };
        }),
    };
}
export type AgentSyncQueue = ReturnType<typeof agentSyncQueue>;
