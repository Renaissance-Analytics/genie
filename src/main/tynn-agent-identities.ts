import type { TynnMismatchKind } from '../core/tynn-api-version.js';
import { answeredApart, isApart, tynnApart } from '../core/tynn-apart.js';
import { readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Doubt, LookedFor } from '../core/agent-whereabouts.js';
import { isAcpProvider } from '../core/engine.js';
import type { AgentRecord } from '../core/identity.js';
import { isWider, splitShared, type SharedAgentSettings, type WiderSettings } from '../core/shared-agent-settings.js';
import { TYNN_HOST } from '../core/tynn.js';
import { TYNN_AGENT_KEY } from '../core/tynn-agent-key.js';
import { tynnConflictWords, type TynnConflict, type TynnConflictWhy } from '../core/tynn-conflict.js';
import { tynnKeyWords, type TynnKeyState } from '../core/tynn-key-state.js';
import { isOnlyMaintainer } from './tynn-shared-settings.js';
import type { TynnAgentToken, TynnSessionPort } from './tynn-agent-token.js';
import type { KeychainRead, KeychainResult, SecretName } from './keychain.js';
import type { MigrationSource, OldRead } from './keychain-migration.js';
import { preparePrivateCredential, writePrivateCredential } from './private-credentials.js';

/**
 * WHERE AN AGENT'S KEY IS HELD: the host's keychain (P3.4, genie#1457). Only the host reaches it (`Keychain` is this port);
 * since Tynn #961 no window does. Named by the key's public id, which is no secret.
 */
export interface AgentSecrets {
    probe(): Promise<KeychainResult>;
    get(name: SecretName): Promise<KeychainRead>;
    set(name: SecretName, value: string): Promise<KeychainResult>;
    /** Gone either way: what is not there is fine. */
    delete(name: SecretName): Promise<KeychainResult>;
}
export interface AgentCredentialPorts {
    readonly file: string;
    readonly secrets: AgentSecrets;
    /**
     * Is this one of THIS machine's agents (the registry)? A Tynn agent whose Genie id is here belongs to another local agent,
     * and is never mounted by a second one (Tynn #1016). A doubt, and why, counts as here where a record of this vault says that
     * agent had it (Tynn #1315). Absent = only the vault's own bindings say so.
     */
    readonly whereabouts?: (agent: LookedFor) => boolean | Doubt;
    readonly log?: (line: string) => void;
}
/** The settings Tynn holds for an agent, as Genie keeps them: what a mounting machine applies (Tynn #1016). */
export type TynnAgentSettings = SharedAgentSettings;
/** An agent's settings as Tynn's config holds them (Tynn AgentConfig: a closed set of keys). Sent on register; a later change goes through agent-sync-queue.ts. */
export function tynnConfigOf(agent: AgentRecord): Record<string, unknown> {
    return {
        provider: agent.provider, ...(agent.model ? { model: agent.model } : {}),
        ...(agent.instructions ? { instructions: agent.instructions } : {}), permissions: [agent.permissions ?? 'all'], mode: agent.mode,
        auto_approve: agent.autoApprove === true, access_scope: agent.accessScope,
    };
}
const ACCESS_SCOPES: ReadonlySet<string> = new Set(['none', 'self', 'specific', 'all']);
type FailureCode = 'offline' | TynnMismatchKind | 'inactive' | 'conflict' | 'pending' | 'storage' | 'refused';
class ProvisionFailure extends Error {
    /** `key`: what is the matter with this agent's key here. `answered`: Tynn itself said no, so what was asked was not done. */
    constructor(readonly code: FailureCode, message: string, readonly key?: TynnKeyState, readonly answered = false, readonly conflict?: TynnConflict, readonly status?: number) { super(message); }
}
/** What this file is kept in could not be read or saved (Tynn #1338): not the keychain, and nothing a new key would cure. */
const notKept = (what: string): ProvisionFailure => new ProvisionFailure('storage', `Genie could not ${what} its record of its agents’ Tynn keys. Restart Genie, then try again.`, 'not-kept');
/** Nothing was heard of Tynn: it did not answer, or could not be asked. The key an agent has is then used as it is. */
const notThere = (code: FailureCode): boolean => code === 'offline' || isApart(code);
/** This agent has no record here: only a mount registers it and makes its first key (Tynn #1016). */
class NotMounted extends ProvisionFailure { constructor() { super('refused', 'This agent has no Tynn key on this computer yet.'); } }
const conflict = (of: TynnConflict | TynnConflictWhy): ProvisionFailure => { const c = typeof of === 'string' ? { why: of } : of; return new ProvisionFailure('conflict', tynnConflictWords(c), undefined, false, c); };
interface Stored {
    readonly userId: string;
    readonly projectId: string;
    readonly genieId: string;
    readonly remoteAgentId: string;
    /** Its name here (`renamed`, Tynn #1277); a record from before Tynn #1315 has none, and Tynn's name stands for it. */
    readonly name?: string;
    /**
     * `owed` (Tynn #1315): this agent is no longer on this computer and another one here has its Tynn agent now. Its key still
     * works in Tynn, so what a revoke needs is kept: whose, which project, which agent, and the key's public id if one came.
     * One taken off this computer (Tynn #1016) is owed under a name of its own (`owedKey`), so the agent can be mounted again
     * while the revoke still waits.
     */
    readonly state: 'pending' | 'ready' | 'owed';
    readonly publicId?: string;
    /** Owed, and the keychain has let go of it. */
    readonly wiped?: true;
    /** While pending: the agent's keys Tynn listed before this one was asked for, so one that never arrived can be told from them (Tynn #1289). */
    readonly listed?: readonly string[];
    /** An older Genie's safeStorage copy of the key, until the migration deletes it. Nothing reads it but `legacyKeys`. */
    readonly tokenEnc?: string;
}
interface RemoteAgent {
    readonly id: string;
    readonly name: string;
    readonly external_id: string | null;
    readonly status: 'active' | 'suspended' | 'archived';
    readonly tokens: readonly { readonly id?: string; readonly public_id: string; readonly active: boolean; readonly scope_target?: string; readonly last_used_at?: string | null }[];
    readonly config?: unknown;
}
const STATES: ReadonlySet<unknown> = new Set<Stored['state']>(['pending', 'ready', 'owed']);
/** The record of an agent that is here again, as it was before it was owed. */
const asItWas = (record: Stored): Stored => (record.state === 'owed' ? { ...record, state: record.publicId ? 'ready' : 'pending' } : record);
/** An agent Tynn has put away, by which it is. */
const putAway = (status: RemoteAgent['status']): TynnKeyState => (status === 'archived' ? 'archived' : 'suspended');
const agentEntry = (publicId: string): SecretName => `tynn/agent/${publicId}`;
const owedKey = (r: Stored): string => JSON.stringify([r.userId, r.projectId, r.genieId, r.publicId]);
const sameId = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
const MCP_URL = `${TYNN_HOST}/mcp/tynn`;
const RPK = new RegExp(`^${TYNN_AGENT_KEY}$`, 'i');
const object = (value: unknown): Record<string, unknown> | null => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** What of Tynn's config this agent takes: only values Genie knows, and a model only for the provider it names. */
export function settingsFrom(config: unknown, agent: Pick<AgentRecord, 'provider'>): TynnAgentSettings {
    const c = object(config) ?? {};
    const permission = Array.isArray(c.permissions) && c.permissions.length === 1 ? c.permissions[0] : undefined;
    return {
        ...(permission === 'all' || permission === 'ask' || permission === 'edits' ? { permissions: permission } : {}),
        ...(c.mode === 'automated' || c.mode === 'manual' ? { mode: c.mode } : {}),
        ...(typeof c.auto_approve === 'boolean' ? { autoApprove: c.auto_approve } : {}),
        ...(typeof c.access_scope === 'string' && ACCESS_SCOPES.has(c.access_scope) ? { accessScope: c.access_scope as AgentRecord['accessScope'] } : {}),
        ...(typeof c.model === 'string' && c.model.trim() && !c.model.startsWith('-') && c.provider === agent.provider ? { model: c.model } : {}),
    };
}
function remoteAgent(value: unknown): RemoteAgent | null {
    const row = object(value);
    if (!row || typeof row.id !== 'string' || !row.id || typeof row.name !== 'string' || !row.name.trim()
        || (row.external_id !== null && typeof row.external_id !== 'string') || !['active', 'suspended', 'archived'].includes(String(row.status)) || !Array.isArray(row.tokens)) return null;
    if (row.tokens.some((token) => { const t = object(token); return !t || typeof t.public_id !== 'string' || typeof t.active !== 'boolean'; })) return null;
    return row as unknown as RemoteAgent;
}

/** The agents of `projectId` in Tynn's answer, or null when it is not that project's or not agents. */
export function remoteAgentsOf(answer: unknown, projectId: string): RemoteAgent[] | null {
    const list = object(answer);
    if (list?.project_id !== projectId || !Array.isArray(list.agents)) return null;
    const agents = list.agents.map(remoteAgent);
    return agents.some((a) => a === null) ? null : agents as RemoteAgent[];
}

/** Main-process vault and identity provisioner. No project file supplies or receives an agent credential. */
export function tynnAgentIdentities(ports: AgentCredentialPorts) {
    /** The file's permissions are made right once, for all who read it first: a second time, beside a write, would be refused on Windows. Its contents are read each time: another process may write it (the one-time move). */
    let prepared: Promise<void> | null = null;
    let writes: Promise<unknown> = Promise.resolve();
    const inFlight = new Map<string, Promise<TynnAgentToken>>();
    const projects = new Map<string, Promise<unknown>>();
    /**
     * The unused keys each agent's page last spoke of, by public id (Tynn #1289). A click revokes only these: one that came
     * after the button was drawn was not agreed to.
     */
    const offered = new Map<string, ReadonlySet<string>>();

    const load = async (): Promise<Record<string, Stored>> => {
        let text: string;
        try {
            await (prepared ??= preparePrivateCredential(ports.file).catch((error: unknown) => { prepared = null; throw error; }));
            text = await readFile(ports.file, 'utf8');
        }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw notKept('read'); }
        try {
            const parsed = object(JSON.parse(text));
            const records = object(parsed?.records);
            if (parsed?.version !== 1 || !records) throw new Error();
            return records as unknown as Record<string, Stored>;
        } catch { throw new ProvisionFailure('storage', 'The private Tynn agent vault is invalid; no new key was requested.', 'damaged'); }
    };

    /** `change` answers the records as they are to be, or null to leave them. */
    const rewrite = (change: (records: Record<string, Stored>) => Record<string, Stored> | null): Promise<void> => {
        const run = async () => {
            const next = change(await load());
            if (next === null) return;
            try {
                await writePrivateCredential(ports.file, JSON.stringify({ version: 1, records: next }));
            } catch { throw notKept('save'); }
        };
        const work = writes.then(run, run); writes = work.catch(() => {}); return work;
    };
    /** `owed`: the records of agents that are gone, whose Tynn agent this one has from now on. In the same write. */
    const save = (key: string, record: Stored, owed: readonly string[] = []): Promise<void> => rewrite((records) => {
        const next = { ...records, [key]: record };
        for (const gone of owed) if (next[gone]) next[gone] = { ...next[gone], state: 'owed' };
        return next;
    });

    /** The stored key, from the keychain and checked against its own public id; never a replacement. */
    const unlock = async (known: Stored): Promise<string> => {
        if (!known.publicId) throw new ProvisionFailure('storage', 'The stored Tynn agent key is invalid.');
        const read = await ports.secrets.get(agentEntry(known.publicId));
        if (read.kind !== 'value') throw new ProvisionFailure('storage', 'This agent’s Tynn key cannot be read from the keychain. No replacement was minted.');
        if (RPK.exec(read.value)?.[1]?.toLowerCase() !== known.publicId.toLowerCase()) throw new ProvisionFailure('storage', 'The stored Tynn agent key is invalid.');
        return read.value;
    };
    const keychainAnswers = async (message: string): Promise<void> => {
        if (!(await ports.secrets.probe()).ok) throw new ProvisionFailure('storage', message);
    };

    /**
     * WHO ELSE HERE HAS THIS TYNN AGENT (Tynn #1016, #1315), by this vault, for one person and project. An agent that was
     * unmounted, deleted or went with its workspace is not here: its record is `gone`, and holds nothing. That is only said of
     * a list of agents that has the asking agent in it. A doubt about the one that had it counts as here.
     */
    const holders = (records: Record<string, Stored>, key: string, me: Pick<Stored, 'userId' | 'projectId' | 'genieId'>, remoteId: string, name: string): { held: TynnConflict | null; gone: string[] } => {
        const listed = ports.whereabouts?.({ id: me.genieId, name, projectId: me.projectId }) ?? false;
        const gone: string[] = [];
        let held: TynnConflict | null = null;
        for (const [k, r] of Object.entries(records)) {
            if (k === key || !object(r) || r.state === 'owed' || r.remoteAgentId !== remoteId || r.userId !== me.userId || r.projectId !== me.projectId) continue;
            const said = ports.whereabouts ? ports.whereabouts({ id: r.genieId, name: r.name ?? name, projectId: r.projectId }) : true;
            const here = said === false && listed !== true ? (typeof listed === 'object' ? listed : { why: 'list' as const, fault: `agents.json does not have ${me.genieId}, which is starting` }) : said;
            if (here === false) gone.push(k);
            else if (here === true) held = { why: 'twin' };
            else {
                held ??= here.why === 'entry' ? { why: 'entry', workspace: here.workspace } : { why: 'list' };
                ports.log?.(`agent ${me.genieId} gets no Tynn tools: ${r.genieId} had its place in Tynn and may still be here: ${here.fault}`);
            }
        }
        return { held, gone };
    };

    /**
     * OFF GRID (genie#1234): this agent's own READY key from the vault, with no round trip to Tynn — for when Genie is not
     * signed in yet (the saved account, unconfirmed this launch) or Tynn cannot be reached. Nothing is registered or minted
     * here, the key is bound to this account, project and agent, and it is marked unverified so it is checked with Tynn
     * once Tynn answers. Tynn itself still refuses a revoked key whenever the agent uses it.
     */
    async function stored(input: { projectId: string; agent: AgentRecord; signal?: AbortSignal }, userId: string, key: string): Promise<TynnAgentToken> {
        if (input.signal?.aborted) throw new ProvisionFailure('refused', 'Tynn agent credential preparation was cancelled.');
        await keychainAnswers('Unlock the keychain before using a Tynn agent credential.');
        const records = await load();
        const known = records[key];
        if (!Object.hasOwn(records, key)) throw new ProvisionFailure('refused', 'Sign in to Tynn before provisioning an agent credential.');
        if (!known || !object(known) || known.userId !== userId || known.projectId !== input.projectId || known.genieId !== input.agent.id || typeof known.remoteAgentId !== 'string' || !STATES.has(known.state)) {
            throw new ProvisionFailure('storage', 'The stored Tynn agent binding is invalid.');
        }
        const { held } = holders(records, key, known, known.remoteAgentId, input.agent.name);
        if (known.state === 'owed' && held) throw conflict(held);
        if (asItWas(known).state !== 'ready') throw new ProvisionFailure('pending', 'An earlier key request is unconfirmed.', 'unconfirmed');
        return { status: 'already', mcp: { url: MCP_URL, token: await unlock(known) }, remoteAgentId: known.remoteAgentId, unverified: true };
    }

    /**
     * `renew` (Tynn #1289): the person pressed "Make a new key" for an agent whose key here no longer works, or whose last
     * request got no answer. One key is asked for, for this person and this machine, by the same steps as a first one; no
     * other key is touched. Never set by a start.
     *
     * AN UNUSED KEY AFTER A LOST ANSWER. Tynn's list says no key's person or computer, so Genie cannot tell the lost one from one
     * another computer just got. It is only said, by a start as by a plain click. `revokeUnused`, the button that says it,
     * revokes those it was drawn for and then asks for the one new key. A key that was used, or was there before the
     * request, is never among them; and while one is not revoked, no key is asked for.
     */
    async function decide(input: { projectId: string; agent: AgentRecord; tynn: TynnSessionPort | null; signal?: AbortSignal }, userId: string, key: string, renew = false, revokeUnused = false, mount = true): Promise<TynnAgentToken> {
        const { projectId, agent, tynn } = input;
        await keychainAnswers('Unlock the keychain before provisioning a Tynn agent.');
        /** Set just before the key is asked for: from then on a Stop cuts nothing off, or the key Tynn is making would be left unconfirmed. */
        let committed = false;
        const currentAccount = () => {
            if (!committed && input.signal?.aborted) throw new ProvisionFailure('refused', 'Tynn agent credential preparation was cancelled.');
            if (!tynn?.status().signedIn || tynn.userId?.() !== userId) throw new ProvisionFailure('refused', 'The Tynn account changed. Check the account before provisioning this agent.');
        };
        currentAccount();
        const permissions = agent.permissions ?? 'all';
        if (!isAcpProvider(agent.provider) || !agent.name.trim() || agent.name !== agent.name.trim() || agent.name.length > 255 || /[\x00-\x1f]/.test(agent.name)
            || !['all', 'ask', 'edits'].includes(permissions) || !['automated', 'manual'].includes(agent.mode)
            || (agent.instructions !== null && (agent.instructions.length > 20_000 || /^[\\/]|^[A-Za-z]:|\x00/.test(agent.instructions) || agent.instructions.replace(/\\/g, '/').split('/').includes('..')))) {
            throw conflict('config');
        }
        const records = await load();
        let known = records[key];
        if (Object.hasOwn(records, key) && (!known || !object(known) || known.userId !== userId || known.projectId !== projectId || known.genieId !== agent.id || typeof known.remoteAgentId !== 'string' || !STATES.has(known.state))) {
            throw new ProvisionFailure('storage', 'The stored Tynn agent binding is invalid.');
        }
        const holding = (remoteId: string, name = agent.name) => holders(records, key, { userId, projectId, genieId: agent.id }, remoteId, name);
        // It is here again (a list put back as it was): its place too, unless another agent here has that now.
        if (known?.state === 'owed') {
            const { held, gone } = holding(known.remoteAgentId);
            if (held) throw conflict(held);
            known = asItWas(known);
            await save(key, known, gone);
        }
        if (!known && !mount) throw new NotMounted();
        if (renew && !known) throw new ProvisionFailure('refused', 'This agent has no Tynn key on this computer yet. It gets one when it starts.');
        const api = async (path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<Record<string, unknown>> => {
            currentAccount();
            try {
                const response = await tynn!.request(path, { method, ...(body === undefined ? {} : { body }), ...(input.signal && !committed ? { signal: input.signal } : {}) });
                currentAccount();
                const apart = response.ok ? null : await answeredApart(response);
                // Nothing was done: a key asked for this way was not made.
                if (apart) throw new ProvisionFailure(apart, tynnKeyWords(apart), undefined, true);
                if (!response.ok) throw new ProvisionFailure(response.status >= 500 ? 'offline' : 'refused', `Tynn refused the agent request (${response.status}).`, undefined, response.status >= 400 && response.status < 500 && response.status !== 408, undefined, response.status);
                const value = object(await response.json()); currentAccount();
                if (!value) throw new ProvisionFailure('refused', 'Tynn returned invalid agent data.');
                return value;
            } catch (error) {
                if (error instanceof ProvisionFailure) throw error;
                const apart = tynnApart(error);
                throw apart ? new ProvisionFailure(apart, tynnKeyWords(apart), undefined, true) : new ProvisionFailure('offline', 'Tynn could not be reached. No other agent credential was used.');
            }
        };
        const path = `/api/v1/projects/${encodeURIComponent(projectId)}/agents`;
        const list = await api(path, 'GET').catch(async (error: unknown): Promise<never> => {
            // Tynn says "you may not" as it says "there is no such thing" (404), and says that to a sign-in that has ended too. So
            // the account is asked before it is said: one that has ended, or no answer, leaves here as what it is.
            if (error instanceof ProvisionFailure && (error.status === 403 || error.status === 404)) {
                await api('/api/v1/me', 'GET');
                throw new ProvisionFailure('refused', tynnKeyWords('not-allowed'), 'not-allowed', true);
            }
            throw error;
        });
        if (list.project_id !== projectId || !Array.isArray(list.agents)) throw conflict('answer');
        const agents = list.agents.map(remoteAgent);
        if (agents.some((a) => a === null)) throw new ProvisionFailure('refused', 'Tynn returned invalid agent identities.');
        const matches = agents.filter((a) => a?.external_id === agent.id) as RemoteAgent[];
        if (matches.length > 1) throw conflict('double');
        let remote = matches[0];
        /** The records of agents no longer here that had this Tynn agent: owed once this one has it. */
        let gone: string[] = [];
        // MOUNTED (Tynn #1016): the binding this vault holds names Tynn's agent by its id, whatever Genie id Tynn has on it
        // (the machine that registered it).
        if (!remote && known) {
            const mine = known.remoteAgentId;
            remote = (agents as RemoteAgent[]).find((a) => a.id === mine);
            const { held } = holding(mine, remote?.name);
            if (remote && held) throw conflict(held);
        }
        if (known && (!remote || remote.id !== known.remoteAgentId)) throw conflict('gone');
        let adopted: TynnAgentSettings | undefined;
        let kept: WiderSettings | undefined;
        if (!remote) {
            const called = (name: string) => agents.filter((a) => a!.name.toLowerCase() === name.toLowerCase()) as RemoteAgent[];
            // Renamed here before Tynn heard of it (Tynn #1277): it is the shared agent of its old name, which then gets the new one.
            const name = [agent.name, ...(agent.formerNames ?? [])].find((n) => called(n).length > 0) ?? agent.name;
            const named = called(name);
            const same = named.length === 1 && named[0]!.name === name && named[0]!.external_id !== null ? named[0]! : undefined;
            /*
             * THE SHARED AGENT (Tynn #1016; the owner's ruling #1003: agents belong to the workspace, keys are minted per
             * person on mount). Tynn's agent of exactly this name, registered by ANOTHER machine, is this agent: it gets a key
             * of its own and the settings Tynn holds. Never when that agent is one of THIS machine's own (two local agents
             * never share one Tynn identity), and never a name that differs only in case. One that was this machine's own and is
             * no longer here (Tynn #1315) stands in nobody's way.
             */
            if (same) {
                const inVault = holding(same.id);
                // Who registered it, with no record here (another person's): in the way only when this list has its id.
                const registrar = ports.whereabouts?.({ id: same.external_id!, name: same.name, projectId }) ?? false;
                if (registrar === true) throw conflict('twin');
                if (inVault.held) throw conflict(inVault.held);
                if (typeof registrar === 'object' && registrar.why === 'entry' && registrar.sure) throw conflict({ why: 'entry', workspace: registrar.workspace });
                remote = same;
                gone = inVault.gone;
                adopted = settingsFrom(same.config, agent);
                // What would let it do more here than it may is not applied unless the person took it on the mount step
                // (then this agent has it already) or the settings are their own (Tynn #1274).
                const { plain, wider } = splitShared(adopted, agent);
                if (isWider(wider) && !(await isOnlyMaintainer({ projectId, tynn: tynn!, ...(input.signal ? { signal: input.signal } : {}) }))) { adopted = plain; kept = wider; }
            } else {
                if (named.length > 0) throw conflict('name');
                const registered = await api(path, 'POST', { name: agent.name, external_id: agent.id, config: tynnConfigOf({ ...agent, permissions }) });
                remote = remoteAgent(registered.agent) ?? undefined;
                if (!remote || remote.external_id !== agent.id) throw conflict('answer');
            }
        }
        if (remote.status !== 'active') throw new ProvisionFailure('inactive', `This agent is ${remote.status} in Tynn, so it gets no key.`, putAway(remote.status));
        const forAgents = (t: RemoteAgent['tokens'][number]) => t.scope_target === undefined || t.scope_target === 'mcp';
        const revoke = async (t: RemoteAgent['tokens'][number], state: TynnKeyState): Promise<void> => {
            const refused = () => new ProvisionFailure('refused', 'Tynn did not revoke the unused key, so no new one was made. It may be another person’s: only they or the project’s owner can revoke it.', state);
            if (typeof t.id !== 'string' || !t.id) throw refused();
            const answer = await api(`${path}/${encodeURIComponent(remote!.id)}/tokens/${encodeURIComponent(t.id)}`, 'DELETE').catch((error: unknown): never => {
                if (error instanceof ProvisionFailure && isApart(error.code)) throw error;
                if (error instanceof ProvisionFailure && error.answered) throw refused();
                if (error instanceof ProvisionFailure && error.code === 'offline') throw new ProvisionFailure('offline', 'Tynn gave no answer about the unused key, so no new one was made. Try again.', state);
                throw error;
            });
            if (object(answer.token)?.active !== false) throw refused();
        };
        /** The key a new one takes the place of, once Tynn has said that it no longer works. */
        let dead: string | undefined;
        if (known?.state === 'pending') {
            // A record an older Genie left names no key that was there before: then none can be told from those, and none is offered.
            const before = Array.isArray(known.listed) ? new Set(known.listed.map((id) => String(id).toLowerCase())) : null;
            const unused = before ? remote.tokens.filter((t) => t.active && forAgents(t) && !t.last_used_at && !before.has(t.public_id.toLowerCase())) : [];
            const agreed = offered.get(key);
            offered.set(key, new Set(unused.map((t) => t.public_id)));
            const left = (n: number): TynnKeyState => (n === 0 ? 'unconfirmed' : n === 1 ? 'unused-key' : 'unused-keys');
            const state = left(unused.length);
            if (!renew) throw new ProvisionFailure('pending', 'An earlier key request is unconfirmed.', state);
            if (unused.length > 0 && !(revokeUnused && unused.every((t) => agreed?.has(t.public_id)))) {
                throw new ProvisionFailure('pending', 'Nothing was revoked and no key was made.', state);
            }
            for (const [i, t] of unused.entries()) await revoke(t, left(unused.length - i));
        } else if (known) {
            const live = remote.tokens.find((t) => t.public_id.toLowerCase() === known.publicId?.toLowerCase());
            if (live?.active && forAgents(live)) {
                const token = await unlock(known);
                currentAccount();
                return { status: 'already', mcp: { url: MCP_URL, token }, remoteAgentId: remote.id };
            }
            if (!renew) throw new ProvisionFailure('inactive', 'This agent’s Tynn key was revoked, expired or changed. Only the person makes a new one.', 'revoked');
            if (!live?.active) dead = known.publicId;
        }
        const binding: Stored = { userId, projectId, genieId: agent.id, remoteAgentId: remote.id, name: agent.name, state: 'pending' };
        /** Ask Tynn for the key and keep it. Whatever goes wrong here, Tynn may have made one. */
        async function issue(): Promise<string> {
            const minted = await api('/api/v1/projects/agent-token', 'POST', { project_id: projectId, agent_name: remote!.name });
            const principal = object(minted.agent);
            const token = typeof minted.token === 'string' ? minted.token : '';
            const publicId = RPK.exec(token)?.[1];
            if (principal?.id !== remote!.id || !publicId || minted.mcp_url !== MCP_URL || (minted.scope_target !== undefined && minted.scope_target !== 'mcp')) {
                throw new ProvisionFailure('pending', 'Tynn did not confirm the expected agent key. Review the pending key before trying again.');
            }
            currentAccount();
            const held = await ports.secrets.set(agentEntry(publicId), token).catch(() => ({ ok: false }));
            if (!held.ok) throw new ProvisionFailure('pending', 'The issued Tynn key could not be kept in the keychain. Review the pending key before trying again.');
            await save(key, { ...binding, state: 'ready', publicId });
            // Nothing names the old one any more, so an unmount could not take it out of the keychain (Tynn #1016).
            if (dead && !sameId(dead, publicId)) await ports.secrets.delete(agentEntry(dead)).catch(() => {});
            return token;
        }
        // Persist intent before a non-idempotent mint. A lost response or crash must not multiply live keys.
        currentAccount();
        committed = true;
        await save(key, { ...binding, listed: remote.tokens.map((t) => t.public_id) }, gone);
        const token = await issue().catch(async (error: unknown): Promise<never> => {
            // Tynn said no to a renewal: no key was made, so the record is as it was and the button is there again.
            if (known && error instanceof ProvisionFailure && error.answered) { await save(key, known); throw error; }
            if (error instanceof ProvisionFailure) throw new ProvisionFailure(error.code, error.message, error.key === 'not-kept' ? error.key : 'unconfirmed');
            throw error;
        });
        currentAccount();
        return { status: 'minted', mcp: { url: MCP_URL, token }, remoteAgentId: remote.id, ...(adopted ? { adopted } : {}), ...(kept ? { kept } : {}) };
    }

    /**
     * THE TYNN AGENTS THIS MACHINE'S VAULT BINDS AN AGENT TO, one for each person who has a key for it here (Tynn #1005): what its
     * settings are sent to. Not one whose key was asked for and never came: who it is for is not settled yet.
     */
    async function bindings(genieId: string): Promise<{ userId: string; projectId: string; remoteId: string }[]> {
        return Object.values(await load()).filter((r) => object(r) && r.genieId === genieId && r.state === 'ready' && typeof r.remoteAgentId === 'string')
            .map((r) => ({ userId: r.userId, projectId: r.projectId, remoteId: r.remoteAgentId }));
    }
    /** Which Tynn agent an agent here is (Tynn #1275), one for each person who has or asked for a key for it, also one whose key never came. */
    async function places(genieId: string): Promise<{ userId: string; projectId: string; remoteId: string }[]> {
        return Object.values(await load()).filter((r) => object(r) && r.genieId === genieId && r.state !== 'owed' && typeof r.remoteAgentId === 'string')
            .map((r) => ({ userId: r.userId, projectId: r.projectId, remoteId: r.remoteAgentId }));
    }
    /** The agents this vault says are that Tynn agent, by their ids here. They may be long gone from this computer. */
    async function whoIs(projectId: string, remoteId: string): Promise<string[]> {
        return Object.values(await load()).filter((r) => object(r) && r.state !== 'owed' && r.projectId === projectId && r.remoteAgentId === remoteId).map((r) => r.genieId);
    }

    /**
     * TAKEN OFF THIS COMPUTER (Tynn #1016): the keys these agents have here are owed to Tynn from now on, in one write. The key
     * goes from the keychain only after that, and only its id is written down. A request for one of them that is under way ends
     * first: the key it makes would be nobody's. One that never came has no id, so it cannot be told from another computer's:
     * it is left as it is.
     */
    async function release(genieIds: readonly string[]): Promise<void> {
        const gone = new Set(genieIds);
        const asked = [...inFlight].filter(([key]) => gone.has((JSON.parse(key.slice(key.indexOf('['))) as string[])[2]!)).map(([, work]) => work);
        await Promise.allSettled(asked);
        await rewrite((records) => {
            const mine = Object.entries(records).filter(([, r]) => object(r) && gone.has(r.genieId));
            if (mine.length === 0) return null;
            const next = { ...records };
            for (const [key, r] of mine) { delete next[key]; owe(next, r); }
            return next;
        });
    }
    const owe = (records: Record<string, Stored>, r: Stored): void => {
        if (!r.publicId) { ports.log?.(`agent ${r.genieId}: its request for a Tynn key was never answered, so none is taken back`); return; }
        const { tokenEnc: _enc, listed: _listed, ...rest } = r;
        records[owedKey(r)] = { ...rest, state: 'owed' };
    };

    /** Does an agent here have this very key? Then it is not owed at all. */
    const inUse = (records: Record<string, Stored>, owed: Stored): boolean =>
        Object.values(records).some((r) => object(r) && r.state !== 'owed' && r.remoteAgentId === owed.remoteAgentId && sameId(r.publicId, owed.publicId));

    /**
     * WHAT IS OWED TO TYNN IS TAKEN BACK (Tynn #1016), quietly: nobody waits for it. Each key by its own id, by the account it
     * was made for; the others wait until theirs is signed in. What fails stays owed for the next time: a sign-in, Tynn's
     * return, Genie's next start. Answers whether Tynn could not be reached for one of them.
     */
    async function settleOwed(tynn: TynnSessionPort | null): Promise<boolean> {
        let away = false;
        for (const [key, owed] of Object.entries(await load())) {
            if (!object(owed) || owed.state !== 'owed') continue;
            const project = JSON.stringify([owed.userId, owed.projectId]);
            // In the same line as every request for a key of that person and project: none is made or given back meanwhile.
            const one = () => settleOne(key, away ? null : tynn);
            const work = (projects.get(project) ?? Promise.resolve()).then(one, one);
            const line = work.catch(() => {});
            projects.set(project, line);
            await work.catch((error: unknown) => { if (error instanceof ProvisionFailure && notThere(error.code)) away = true; });
            if (projects.get(project) === line) projects.delete(project);
        }
        return away;
    }

    async function settleOne(was: string, tynn: TynnSessionPort | null): Promise<void> {
        let key = was;
        let owed = (await load())[key];
        if (!owed || owed.state !== 'owed') return;
        const drop = (): Promise<void> => rewrite((records) => { const { [key]: _done, ...rest } = records; return rest; });
        if (key !== owedKey(owed)) {
            // Another agent took its place (Tynn #1315): owed only while it is certain that it is not here itself.
            if (ports.whereabouts?.({ id: owed.genieId, name: owed.name ?? '', projectId: owed.projectId }) !== false) return;
            const moved = owed;
            await rewrite((records) => { const next = { ...records }; delete next[was]; owe(next, moved); return next; });
            key = owedKey(moved);
            owed = (await load())[key];
            if (!owed) return;
        }
        if (inUse(await load(), owed)) return drop();
        if (!owed.wiped && (await ports.secrets.delete(agentEntry(owed.publicId!))).ok) {
            owed = { ...owed, wiped: true };
            await save(key, owed);
        }
        if (!tynn) return;
        const { userId, projectId, remoteAgentId, publicId } = owed;
        const ask = async (path: string, method: 'GET' | 'DELETE'): Promise<Record<string, unknown>> => {
            if (!tynn.status().signedIn || tynn.userId?.() !== userId) throw new ProvisionFailure('refused', 'The Tynn account changed.');
            let response: Awaited<ReturnType<TynnSessionPort['request']>>, value: Record<string, unknown> | null;
            try { response = await tynn.request(path, { method }); value = response.ok ? object(await response.json()) : null; }
            catch (error) { throw new ProvisionFailure(tynnApart(error) ?? 'offline', 'Tynn could not be reached.'); }
            if (!value) throw new ProvisionFailure(response.status >= 500 || response.status === 408 || response.status === 429 ? 'offline' : 'refused', `Tynn answered ${response.status}.`);
            return value;
        };
        const path = `/api/v1/projects/${encodeURIComponent(projectId)}/agents`;
        const agents = remoteAgentsOf(await ask(path, 'GET'), projectId);
        if (agents === null) return;
        const live = agents.find((a) => a.id === remoteAgentId)?.tokens.find((t) => sameId(t.public_id, publicId));
        // Asked again now, right before it: a key an agent here holds is never taken from it.
        if (inUse(await load(), owed)) return drop();
        // Already revoked, or no such key: that is the end of it.
        if (live?.active) {
            if (typeof live.id !== 'string' || !live.id) return;
            const answer = await ask(`${path}/${encodeURIComponent(remoteAgentId)}/tokens/${encodeURIComponent(live.id)}`, 'DELETE');
            if (object(answer.token)?.active !== false) return;
        }
        if (owed.wiped) await drop();
    }

    /** An agent here has another name (Tynn #1277). What is owed to Tynn for one that left keeps its own. */
    async function renamed(genieId: string, name: string): Promise<void> {
        await rewrite((records) => {
            const mine = Object.entries(records).filter(([, r]) => object(r) && r.genieId === genieId && r.state !== 'owed' && r.name !== name);
            return mine.length === 0 ? null : { ...records, ...Object.fromEntries(mine.map(([key, r]) => [key, { ...r, name }])) };
        });
    }
    /**
     * A NEW RECORD IN PLACE OF A DAMAGED ONE (Tynn #1277), for the person's click alone. The damaged one is put aside as it is.
     * False: it can be read, and nothing is done.
     */
    function startAnew(): Promise<boolean> {
        const run = async (): Promise<boolean> => {
            try { await load(); return false; } catch (error) { if (!(error instanceof ProvisionFailure) || error.key !== 'damaged') throw error; }
            // Beside its folder: that one holds this record alone (private-credentials.ts).
            try { await rename(ports.file, `${dirname(ports.file)}.json.corrupt-${Date.now()}`); } catch { throw notKept('save'); }
            offered.clear();
            return true;
        };
        const work = writes.then(run, run); writes = work.catch(() => {}); return work;
    }

    return {
        renamed,
        startAnew,
        bindings,
        places,
        whoIs,
        release,
        settleOwed,
        /** The keys an older Genie sealed with safeStorage, for the one-time move (keychain-migration.ts). Only a window can open them. */
        async legacyKeys(cipher: { decrypt(bytes: Buffer): string }): Promise<MigrationSource[]> {
            const records = await load();
            return Object.entries(records).filter(([, row]) => object(row) && typeof row.tokenEnc === 'string' && typeof row.publicId === 'string').map(([key, row]) => ({
                name: agentEntry(row.publicId!),
                old: {
                    read: async (): Promise<OldRead> => {
                        const now = (await load())[key];
                        if (!now?.tokenEnc) return { kind: 'none' };
                        try {
                            const token = cipher.decrypt(Buffer.from(now.tokenEnc, 'base64'));
                            return RPK.exec(token)?.[1]?.toLowerCase() === now.publicId?.toLowerCase() ? { kind: 'value', value: token } : { kind: 'unreadable' };
                        } catch { return { kind: 'unreadable' }; }
                    },
                    remove: async (): Promise<void> => {
                        const now = (await load())[key];
                        // Nothing sealed in it any more: a window writes this file for that alone (ended-writes.ts).
                        if (!now?.tokenEnc) return;
                        const { tokenEnc: _gone, ...kept } = now;
                        await save(key, kept);
                    },
                },
            }));
        },
        /**
         * KEYS THE KEYCHAIN LOST (P7.3: a rebuilt machine has an empty keychain). `ids`: the public ids on record as ready,
         * for whoever asks the keychain whether each is held. `forget`: THE EXPLICIT RENEWAL the rest of this file asks for:
         * the person said to make new keys, so each ready record whose key the keychain answers is MISSING (never one it
         * could not read) is taken off record; that agent's next `ensure` finds its identity in Tynn and mints one key, by
         * the same path as a first key. The lost key is not revoked here: it stays listed in Tynn until the person does.
         */
        lostKeys: {
            async ids(): Promise<string[]> {
                const records = await load();
                return Object.values(records).filter((r) => object(r) && r.state === 'ready' && typeof r.publicId === 'string').map((r) => r.publicId!);
            },
            forget(): Promise<number> {
                const run = async (): Promise<number> => {
                    if (!(await ports.secrets.probe()).ok) return 0;
                    const records = await load();
                    const kept: Record<string, Stored> = {};
                    let lost = 0;
                    for (const [key, record] of Object.entries(records)) {
                        if (object(record) && record.state === 'ready' && typeof record.publicId === 'string' && (await ports.secrets.get(agentEntry(record.publicId))).kind === 'missing') { lost += 1; continue; }
                        kept[key] = record;
                    }
                    if (lost > 0) {
                        try { await writePrivateCredential(ports.file, JSON.stringify({ version: 1, records: kept })); }
                        catch { throw notKept('save'); }
                    }
                    return lost;
                };
                const work = writes.then(run, run); writes = work.catch(() => {}); return work;
            },
        },
        /** The key this agent already has here, with nothing asked of Tynn, or `null`: for one who waited for `ensure` long enough. */
        async held(input: { projectId: string; agent: AgentRecord; tynn: TynnSessionPort | null }): Promise<TynnAgentToken | null> {
            const userId = input.tynn?.status().signedIn === true ? input.tynn.userId?.() : input.tynn?.savedUserId?.();
            if (!userId) return null;
            return stored(input, userId, JSON.stringify([userId, input.projectId, input.agent.id])).catch(() => null);
        },
        ensure(input: { projectId: string; agent: AgentRecord; tynn: TynnSessionPort | null; signal?: AbortSignal; /** The person asked for a new key (Tynn #1289): `decide`. */ renew?: boolean; revokeUnused?: boolean; /** Only the key it has: an agent with none is not registered and gets none (Tynn #1016). */ onlyHeld?: boolean }): Promise<TynnAgentToken> {
            // Signed in: Tynn is asked first, as always. Not (yet) signed in: only the saved account's stored key (genie#1234).
            const signedIn = input.tynn?.status().signedIn === true;
            const renew = input.renew === true;
            const revokeUnused = renew && input.revokeUnused === true;
            if (renew && !signedIn) return Promise.resolve({ status: 'failed', code: 'refused', reason: 'Sign in to Tynn first (Settings → Accounts), then make the key.' });
            const userId = signedIn ? input.tynn?.userId?.() : input.tynn?.savedUserId?.();
            if (!userId) return Promise.resolve({ status: 'failed', code: 'refused', reason: 'Sign in to Tynn before provisioning an agent credential.' });
            const key = JSON.stringify([userId, input.projectId, input.agent.id]);
            // Pressed twice is one request; a start under way is not one, and the click waits for it (`projects`).
            const asked = renew ? `${revokeUnused ? 'revoke' : 'renew'}:${key}` : input.onlyHeld ? `held:${key}` : key;
            const pending = inFlight.get(asked) ?? (input.onlyHeld ? inFlight.get(key) : undefined); if (pending) return pending;
            // Tynn upserts by case-insensitive name. Different local ids share that namespace, so serializing only
            // identical ids would still let two name-colliding registrations overwrite each other.
            const project = JSON.stringify([userId, input.projectId]);
            const before = projects.get(project) ?? Promise.resolve();
            // Tynn unreachable (network, 5xx) is the only failure the stored key answers; a refusal Tynn GAVE stands.
            const run = renew ? () => decide(input, userId, key, true, revokeUnused) : signedIn
                ? () => decide(input, userId, key, false, false, input.onlyHeld !== true).catch((error: unknown) => {
                    if (!(error instanceof ProvisionFailure) || !notThere(error.code) || input.signal?.aborted) throw error;
                    return stored(input, userId, key).catch(() => { throw error; });
                })
                : () => stored(input, userId, key);
            const work = before.then(run, run).catch((error: unknown): TynnAgentToken => ({
                status: 'failed', code: error instanceof ProvisionFailure ? error.code : 'storage',
                reason: error instanceof ProvisionFailure ? error.message : 'Tynn agent provisioning could not be completed. No other credential was used.',
                ...(error instanceof NotMounted ? { notMounted: true as const } : {}),
                ...(error instanceof ProvisionFailure && error.key ? { key: error.key } : {}),
                ...(error instanceof ProvisionFailure && error.conflict ? { conflict: error.conflict } : {}),
            })).finally(() => { inFlight.delete(asked); if (projects.get(project) === work) projects.delete(project); });
            projects.set(project, work); inFlight.set(asked, work); return work;
        },
    };
}
