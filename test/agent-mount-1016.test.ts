import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import { adoptAgent, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent, type AgentCreatePorts } from '../src/main/agent-create-host.js';
import { deleteAgent, previewDelete, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { TynnAccount } from '../src/main/tynn-account.js';
import { removeWorkspace, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';
import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';

/*
 * MOUNTED BY ONE CLICK, UNMOUNTED BY ONE (Tynn #1016). Mounting adds the agent here, finds or registers it in Tynn and gets
 * this person's key; unmounting takes back exactly that key. The real registry, unmount, workspace removal, adoption, create
 * and key vault, over a folder on disk; Tynn is a stand-in that answers as its agents API does.
 */
const PROJECT = 'project-42';
let dir: string;
let ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mount-1016-')); ws = join(dir, 'ws'); });
/** What an unmount does after its answer (the key out of the keychain, taken back, its record gone) ends before its folder does. */
const atWork: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(atWork.splice(0).map((ended) => ended())); await rm(dir, { recursive: true, force: true }); });

interface Token { id: string; public_id: string; active: boolean; by: string }
interface Remote { id: string; name: string; external_id: string | null; status: string; config: unknown; tokens: Token[] }
function tynnStandIn() {
    const agents: Remote[] = [];
    const calls: string[] = [];
    const line = {
        offline: false, signedIn: true, user: 'user-7', maintainer: true,
        /** The next revoke is done and its answer is lost. */ loseRevoke: false,
        /** A mint waits for this. */ hold: null as Promise<void> | null,
        /** The next list waits for this, once asked. */ holdList: null as Promise<void> | null, listAsked: () => {},
        /** What the account route answers a sign-in that stands; null = nothing. */ me: 200 as number | null,
        /** Run once, after the list is read and before what follows. */ afterList: null as null | (() => Promise<void> | void),
    };
    let minted = 0;
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const tynn = {
        status: () => ({ signedIn: line.signedIn }), userId: () => (line.signedIn ? line.user : null), savedUserId: () => line.user,
        request: async (path: string, init: { method: string; body?: any }) => {
            if (!line.signedIn) throw new Error('Sign in to Tynn first');
            calls.push(`${init.method} ${path}`);
            if (line.offline) throw new Error('no answer');
            if (path === `/api/v1/projects/${PROJECT}/home?section=details`) return answer(200, { project_id: PROJECT, details: { identity: { owner_type: 'User' }, members: [{ id: line.user, role: 'owner' }] } });
            if (path === '/api/v1/me') { if (line.me === null) throw new Error('no answer'); return answer(line.me, line.me === 200 ? { id: line.user, name: 'Ada', email: 'ada@example.invalid' } : {}); }
            if (!line.maintainer) return answer(404, {});
            if (path === base && init.method === 'GET') {
                const wait = line.holdList; line.holdList = null; if (wait) { line.listAsked(); await wait; }
                const said = answer(200, { project_id: PROJECT, agents });
                const then = line.afterList; line.afterList = null; await then?.();
                return said;
            }
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] };
                agents.push(row);
                return answer(201, { created: true, agent: row });
            }
            if (path === '/api/v1/projects/agent-token' && init.method === 'POST') {
                const row = agents.find((a) => a.name === init.body.agent_name);
                if (!row) return answer(404, {});
                await line.hold;
                minted++;
                const publicId = String(minted).padStart(26, '0');
                row.tokens.push({ id: `key-${minted}`, public_id: publicId, active: true, by: line.user });
                return answer(200, { token: `rpk_${publicId}.${minted.toString(16).repeat(64).slice(0, 64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            const one = /\/agents\/([^/]+)\/tokens\/([^/]+)$/.exec(path);
            const key = one && agents.find((a) => a.id === one[1])?.tokens.find((k) => k.id === one[2]);
            if (key && init.method === 'DELETE') {
                // Tynn #1003: only the key's own person may take it back.
                if (key.by !== line.user) return answer(404, {});
                key.active = false;
                if (line.loseRevoke) { line.loseRevoke = false; throw new Error('no answer'); }
                return answer(200, { token: { id: key.id, public_id: key.public_id, active: false } });
            }
            return answer(404, {});
        },
    };
    const keys = () => agents.flatMap((a) => a.tokens);
    return Object.assign(line, { agents, calls, tynn, keys, live: () => keys().filter((k) => k.active).map((k) => k.id), count: (what: string) => calls.filter((c) => c.startsWith(what)).length });
}

/**
 * The real account of this computer, signed in to that stand-in. `revoke`: its sign-in is revoked on tynn.ai; from then on
 * Tynn answers it 404 everywhere, and Genie is not told.
 */
async function signedInAccount(t: ReturnType<typeof tynnStandIn>) {
    const HOST = 'https://tynn.example', behind = t.tynn;
    let live = false, codes = 0;
    const jar = new Map<string, string>();
    const say = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    const account = await TynnAccount.open({
        ...fakeTynnStorage(), credentials: plainCredentialStore, host: () => HOST,
        cookies: { set: async (_h, name, value) => { jar.set(name, value); }, get: async (_h, name) => jar.get(name) ?? null, clear: async () => { jar.clear(); } },
        fetch: async (url, init) => {
            const path = url.slice(HOST.length);
            if (isTynnMetaCall(path, init)) return matchingTynnMeta();
            if (path === '/api/v1/me' && init.credentials === 'include') { live = true; return say(200, { id: t.user, name: 'Ada', email: 'ada@example.invalid', pairing_token: PAIRING_TOKEN, pairing_scopes: PAIRING_SCOPES }); }
            if (!live) return say(404, {});
            const answer = await behind.request(path, { method: init.method, ...(init.body === undefined ? {} : { body: JSON.parse(init.body) as unknown }) });
            return say(answer.status, await answer.json());
        },
    });
    const signIn = async () => { expect(await account.signIn(String(++codes).padStart(64, 'a'))).toMatchObject({ ok: true }); };
    await signIn();
    t.tynn = account as never;
    return { account, signIn, revoke: () => { live = false; } };
}

/** One computer, wired as genie-host.ts and host-alone-api.ts wire it. */
async function computer(t: ReturnType<typeof tynnStandIn>, name = 'home', options: { readonly linked?: boolean; readonly waitMs?: number } = {}) {
    for (const agent of ['atlas', 'bolt']) {
        await mkdir(join(ws, '.agents', agent), { recursive: true });
        await writeFile(join(ws, '.agents', agent, 'AGENT.md'), 'Keeps the maps.\n');
    }
    await writeFile(join(ws, 'project.json'), JSON.stringify({ name: 'ws', ...(options.linked === false ? {} : { tynn: { projectId: PROJECT } }), agents: { atlas: { purpose: 'Keeps the maps.', provider: 'claude' }, bolt: { purpose: 'Bolts.', provider: 'claude' } } }));
    const store = new Store(join(dir, name));
    const registry = new Registry(store);
    await registry.load({ name: 'fixture', healthy: true });
    await registry.addWorkspace({ id: 'ws', path: ws });
    const host = new HostRegistry(store);
    await host.refresh();
    const vaultFile = join(dir, name, 'agent-credentials', 'agents.json');
    const held = new Map<string, string>();
    const chain = { deletes: true };
    const logged: string[] = [];
    let prep: ReturnType<typeof agentTynnPrep>;
    /** What each agent's row said when its window was last told to draw it. */
    const drawn = new Map<string, string | null>();
    const rowSays = (id: string): string | null => (registry.snapshot().agents.find((a) => a.id === id) as { tynnMissing?: string } | undefined)?.tynnMissing ?? null;
    (registry as { setTynnMissing?(of: (id: string) => string | null): void }).setTynnMissing?.((id) => prep.missing(id));
    const open = () => {
        prep = agentTynnPrep({
            vaultFile,
            secrets: {
                probe: async () => ({ ok: true as const }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
                get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
                delete: async (n: string) => { if (!chain.deletes) return { ok: false as const, reason: 'locked' }; held.delete(n); return { ok: true as const }; },
            } as never,
            tynn: () => t.tynn as never, workspaces: () => registry.listWorkspaces(),
            whereabouts: (agent) => host.whereabouts(agent), readAgainFor: (id) => host.readAgainFor(id), log: (line) => { logged.push(line); },
            settled: async () => { await host.refresh(); },
            current: (id: string) => registry.find(id as AgentId),
            mountWaitMs: options.waitMs ?? 5_000,
            onKeyState: (id: string) => { drawn.set(id, rowSays(id)); },
            onAdopted: async (agent, settings, kept) => { await registry.applyMountedSettings(agent.id, settings, kept); },
        } as Parameters<typeof agentTynnPrep>[0]);
        const mine = prep as typeof prep & { settleOwed?(): Promise<void> };
        atWork.push(async () => { await mine.settleOwed?.(); });
    };
    open();
    const late = () => prep as typeof prep & { mount?(agent: AgentRecord): Promise<string | null>; hasKey?(id: string): Promise<boolean>; leave?(ids: readonly string[]): Promise<unknown>; settleOwed?(): Promise<void> };
    const spoiled = { text: null as string | null };
    const both = {
        workspace: (id: string) => registry.workspace(id), agentsOf: (id: string) => registry.agentsOf(id), ...nodeAgentConfigFs(), listDirs: async () => ['atlas', 'bolt'],
        exists: async (path: string) => existsSync(path), mkdirp: async (path: string) => { await mkdir(path, { recursive: true }); },
        register: async (input: never) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
        mountInTynn: async (id: string) => { if (spoiled.text !== null) { await writeFile(join(ws, 'project.json'), spoiled.text); spoiled.text = null; } return late().mount?.(registry.find(id as AgentId)!) ?? null; },
    };
    const run = { ends: true };
    const session = {
        stop: () => true, probe: () => null,
        ended: async () => (run.ends ? { verified: true, ended: 1 } : { verified: false, reason: 'one process is still there', survivors: [{ pid: 1 }] }),
    };
    const leaveTynn = async (ids: readonly string[]) => late().leave?.(ids);
    const ops = { registry, host: session, linkedSystems: () => [], workspacePathFor: () => ws, realPath: async () => null, toTrash: async () => ({ ok: true, undo: async () => {} }), leaveTynn, hasTynnKey: async (id: string) => await late().hasKey?.(id) ?? false } as unknown as AgentOpsPorts;
    const workspaces = { registry, host: { ...session, probe: () => ({ running: true }) }, leaveTynn } as unknown as WorkspaceOpsPorts;
    const agent = (named = 'atlas'): AgentRecord => registry.agentsOf('ws').find((a) => a.name === named)!;
    const then = async <T>(work: Promise<T>): Promise<T> => { const result = await work; await host.refresh(); return result; };
    return {
        registry, held, logged, vaultFile, agent, run, chain,
        /** Genie starts again: what it only remembered is gone. */
        restart: open,
        /** project.json is this from the moment the mount asks Tynn. */
        spoilAtMount: async (text: string) => { spoiled.text = text; },
        mount: (named = 'atlas') => then(adoptAgent(both as unknown as AgentAdoptionPorts, 'ws', named)),
        create: (named: string) => then(createAgent(both as unknown as AgentCreatePorts, 'ws', { name: named, purpose: 'Made here.', provider: 'claude' })),
        off: (how: 'unmount' | 'delete' = 'unmount', named = 'atlas') => then(deleteAgent(ops, agent(named).id, how, [])),
        /** What the question before it says goes. */
        goes: async (how: 'unmount' | 'delete', named = 'atlas') => { const asked = await previewDelete(ops, agent(named).id, how, []); return asked.ok ? asked.plan.removes : asked.reason; },
        removeWorkspace: () => then(removeWorkspace(workspaces, 'ws')),
        start: async (named = 'atlas', signal = new AbortController().signal) => ({ servers: (await prep.prepare(agent(named), signal)).map((s) => s.name), said: prep.note(agent(named).id as AgentId) }),
        takeOver: (named = 'atlas') => prep.takeOver(agent(named), 5_000),
        renew: (named = 'atlas') => prep.renew(agent(named)),
        /** Its row: as last drawn, and as it would be now. They are to be the same. */
        row: (named = 'atlas') => { const id = agent(named).id; return { drawn: drawn.get(id) ?? null, now: rowSays(id) }; },
        keyState: (named = 'atlas') => prep.keyState(agent(named).id),
        /** What a sign-in or Tynn's return does. */
        recover: () => prep.recovery(),
        waiting: () => prep.waiting(),
        settled: async () => { await late().settleOwed?.(); },
        vault: async () => { try { return Object.values((JSON.parse(await readFile(vaultFile, 'utf8')) as { records: Record<string, Record<string, unknown>> }).records); } catch { return []; } },
    };
}
const TOOLS = { servers: ['tynn'], said: null };

describe('mounting', () => {
    it('gets the key with the click, and starts nothing; its first start asks for no other', async () => {
        const t = tynnStandIn(), here = await computer(t);
        const answer = await here.mount();
        expect(answer).toMatchObject({ ok: true });
        expect(answer).not.toHaveProperty('note');
        expect(t.live()).toEqual(['key-1']);
        expect([...here.held.keys()]).toHaveLength(1);
        expect(await here.start()).toEqual(TOOLS);
        expect(t.count('POST'), 'one registration, one key').toBe(2);
    });
    it('creating one here is the same', async () => {
        const t = tynnStandIn(), here = await computer(t);
        expect(await here.create('cobalt')).toMatchObject({ ok: true });
        expect(t.live()).toEqual(['key-1']);
        expect(await here.start('cobalt')).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('a second person finds the agent and gets a key of their own, beside the first', async () => {
        const t = tynnStandIn(), first = await computer(t);
        await first.mount();
        t.user = 'user-8';
        const second = await computer(t, 'other');
        expect(await second.mount()).toMatchObject({ ok: true });
        expect(t.agents.map((a) => a.name)).toEqual(['atlas']);
        expect(t.keys().map((k) => [k.by, k.active])).toEqual([['user-7', true], ['user-8', true]]);
        await second.off(); await second.settled();
        expect(t.keys().map((k) => [k.by, k.active]), 'only theirs went').toEqual([['user-7', true], ['user-8', false]]);
    });
    it('signed out: it is here and says so; the sign-in brings the key, with nothing running', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        const answer = await here.mount();
        expect(answer).toMatchObject({ ok: true, note: expect.stringMatching(/when you sign in to Tynn/) });
        expect((await here.start()).servers, 'it runs').toEqual([]);
        expect(t.keys()).toEqual([]);
        t.signedIn = true;
        await here.recover();
        expect(t.live()).toEqual(['key-1']);
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('Tynn away: it is here, it is asked for again, and once', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.offline = true;
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/did not answer/) });
        expect(here.waiting()).toBe(true);
        t.offline = false;
        await Promise.all([here.recover(), here.recover()]);
        expect(t.live()).toEqual(['key-1']);
        expect(here.waiting()).toBe(false);
    });
    it.each(['Tynn’s return', 'its next start'])('what its row says it misses is drawn, and goes with %s', async (by) => {
        const t = tynnStandIn(), here = await computer(t);
        t.offline = true; await here.mount();
        expect(here.row().now).toMatch(/did not answer/);
        expect(here.row().drawn).toBe(here.row().now);
        t.offline = false;
        if (by === 'its next start') expect(await here.start()).toEqual(TOOLS); else await here.recover();
        expect(here.row()).toEqual({ drawn: null, now: null });
    });
    it('signed out, then signed in: its row is drawn both times', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false; await here.mount();
        expect(here.row().drawn).toMatch(/when you sign in to Tynn/);
        t.signedIn = true; await here.recover();
        expect(here.row()).toEqual({ drawn: null, now: null });
    });
    it('its place is another agent’s: its row says so, and no longer once it has its own', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount(); t.agents[0]!.name = 'bolt'; await here.mount('bolt');
        expect(here.row('bolt').drawn).toMatch(/place in Tynn/);
        t.agents[0]!.name = 'atlas';
        expect(await here.start('bolt')).toEqual(TOOLS);
        expect(here.row('bolt')).toEqual({ drawn: null, now: null });
    });
    it('Genie started again before the sign-in: the first start brings the key', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false; await here.mount(); here.restart(); t.signedIn = true;
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('two clicks at once, and a start among them: one agent, one key', async () => {
        const t = tynnStandIn(), here = await computer(t);
        const answers = await Promise.all([here.mount(), here.mount()]);
        await Promise.all([here.start(), here.start()]);
        expect(answers.filter((a) => a.ok)).toHaveLength(1);
        expect(t.agents).toHaveLength(1);
        expect(t.live()).toEqual(['key-1']);
    });
    it('Tynn takes its time: neither the click nor the start waits it out, and the key it then makes is kept', async () => {
        const t = tynnStandIn(), here = await computer(t, 'home', { waitMs: 60 });
        let go = () => {};
        t.hold = new Promise((done) => { go = done; });
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/did not answer/) });
        expect((await here.start()).servers).toEqual([]);
        expect(here.waiting(), 'looked at again').toBe(true);
        go(); t.hold = null;
        await here.recover();
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('a start that is stopped registers nothing, and whoever still wants the key gets it', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false; await here.mount(); here.restart(); t.signedIn = true;
        let go = () => {};
        t.holdList = new Promise((done) => { go = done; });
        const asked = new Promise<void>((done) => { t.listAsked = done; });
        const stop = new AbortController();
        const started = here.start('atlas', stop.signal).catch((error: unknown) => error);
        await asked;
        const window = here.takeOver();
        await new Promise((done) => { setTimeout(done, 20); });
        stop.abort(); go();
        expect(await started).toBeInstanceOf(Error);
        expect((await window).server?.name).toBe('tynn');
        expect(t.agents).toHaveLength(1);
        expect(t.live()).toEqual(['key-1']);
    });
    it('stopped while Tynn makes the key: it is kept, not left unconfirmed', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false; await here.mount(); here.restart(); t.signedIn = true;
        let go = () => {};
        t.hold = new Promise((done) => { go = done; });
        const stop = new AbortController();
        const started = here.start('atlas', stop.signal).catch((error: unknown) => error);
        await expect.poll(() => t.calls.includes('POST /api/v1/projects/agent-token')).toBe(true);
        stop.abort(); go(); t.hold = null;
        expect(await started).toBeInstanceOf(Error);
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('a person who may not change the project’s agents: it is here and runs, and its page says why', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.maintainer = false;
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/no such project for your account, or your account may not change its agents/) });
        const started = await here.start();
        expect(started.servers).toEqual([]);
        expect(started.said).toMatch(/no such project for your account, or your account may not change its agents/);
        expect(here.keyState()).toBe('not-allowed');
    });
    it('...and gets its key by itself once a person who may is signed in, with nothing started and no polling', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.maintainer = false; await here.mount();
        expect(here.waiting()).toBe(false);
        t.maintainer = true; t.user = 'user-8';
        await here.recover();
        expect(t.keys().map((k) => [k.by, k.active])).toEqual([['user-8', true]]);
        expect(here.row()).toEqual({ drawn: null, now: null });
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it.each(['the first refusal', 'a refusal the account had stood by a moment before'])('its sign-in was revoked on tynn.ai: it says to sign in, not that the person may not (%s)', async (when) => {
        const t = tynnStandIn(), { account, signIn, revoke } = await signedInAccount(t), here = await computer(t);
        const before = when !== 'the first refusal';
        if (before) {
            t.maintainer = false;
            expect(await here.mount('bolt'), 'control: this one is true').toMatchObject({ note: expect.stringMatching(/no such project for your account, or your account may not change its agents/) });
            t.maintainer = true;
        }
        revoke();
        expect(account.status().signedIn, 'Genie does not know it yet').toBe(true);
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/when you sign in to Tynn/) });
        expect(here.row().drawn).toMatch(/when you sign in to Tynn/);
        expect(account.status().signedIn).toBe(false);
        await signIn(); await here.recover();
        expect(t.live()).toHaveLength(before ? 2 : 1);
        expect(here.row()).toEqual({ drawn: null, now: null });
        expect(await here.start()).toEqual(TOOLS);
    });
    it.each([503, null])('Tynn refuses the list and does not say who is signed in (%s): it did not answer, and a key that is here is used', async (me) => {
        const t = tynnStandIn(); await signedInAccount(t);
        const here = await computer(t);
        await here.mount('bolt');
        t.maintainer = false; t.me = me;
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/did not answer/) });
        expect(await here.start('bolt')).toEqual(TOOLS);
        expect(here.waiting()).toBe(true);
        t.maintainer = true; t.me = 200;
        await here.recover();
        expect(await here.start()).toEqual(TOOLS);
        expect(here.waiting()).toBe(false);
    });
    it('a name Tynn has for another agent of this computer is said and not taken', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.agents[0]!.name = 'bolt';
        expect(await here.mount('bolt')).toMatchObject({ ok: true, note: expect.stringMatching(/place in Tynn/) });
        expect(t.live()).toEqual(['key-1']);
    });
    it('a link to Tynn that cannot be read is said, never taken for none; its start brings the key once it can', async () => {
        const t = tynnStandIn(), here = await computer(t);
        const good = await readFile(join(ws, 'project.json'), 'utf8');
        await here.spoilAtMount('{ "name": ');
        expect(await here.mount()).toMatchObject({ ok: true, note: expect.stringMatching(/link to Tynn could not be read/) });
        expect(t.calls).toEqual([]);
        await writeFile(join(ws, 'project.json'), good);
        expect(await here.start()).toEqual(TOOLS);
        expect(t.live()).toEqual(['key-1']);
    });
    it('no link to Tynn: nothing is asked and nothing said', async () => {
        const t = tynnStandIn(), here = await computer(t, 'home', { linked: false });
        const answer = await here.mount();
        expect(answer).toMatchObject({ ok: true });
        expect(answer).not.toHaveProperty('note');
        expect(t.calls).toEqual([]);
    });
});

describe('unmounting', () => {
    const mounted = async () => { const t = tynnStandIn(), here = await computer(t); await here.mount(); expect(t.live(), 'control').toEqual(['key-1']); return { t, here }; };
    it('takes back this key, here and in Tynn; mounted again there is one live key', async () => {
        const { t, here } = await mounted();
        expect(await here.off()).toMatchObject({ ok: true });
        await here.settled();
        expect(t.live()).toEqual([]);
        expect([...here.held.keys()]).toEqual([]);
        expect(await here.vault()).toEqual([]);
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(t.live()).toEqual(['key-2']);
        expect(await here.start()).toEqual(TOOLS);
        expect(t.agents).toHaveLength(1);
    });
    it.each(['unmount', 'delete'] as const)('the question before it names the key, when there is one here (%s)', async (how) => {
        const { t, here } = await mounted();
        const key = 'its Tynn key on this computer';
        expect(await here.goes(how)).toContain(key);
        t.signedIn = false; await here.mount('bolt');
        expect(await here.goes(how, 'bolt'), 'this one has none').not.toContain(key);
        expect(await here.off(how)).toMatchObject({ ok: true, plan: { removes: expect.arrayContaining([key]) } });
    });
    it('the other agents of its workspace keep theirs', async () => {
        const { t, here } = await mounted();
        await here.mount('bolt');
        await here.off(); await here.settled();
        expect(t.live()).toEqual(['key-2']);
        expect(here.held.size).toBe(1);
        expect(await here.start('bolt')).toEqual(TOOLS);
        expect(t.keys()).toHaveLength(2);
    });
    it('a new key the person asked for is still being made: the unmount waits for that one too', async () => {
        const { t, here } = await mounted();
        t.keys()[0]!.active = false;
        let go = () => {};
        t.hold = new Promise((done) => { go = done; });
        const made = here.renew();
        await expect.poll(() => t.count('POST /api/v1/projects/agent-token')).toBe(2);
        const off = here.off();
        setTimeout(() => { go(); }, 30);
        await made;
        expect(await off).toMatchObject({ ok: true });
        await here.settled();
        expect(t.keys()).toHaveLength(2);
        expect(t.live()).toEqual([]);
        expect(here.held.size).toBe(0);
    });
    it('deleted here: the same', async () => {
        const { t, here } = await mounted();
        await here.off('delete'); await here.settled();
        expect(t.live()).toEqual([]);
        expect(t.agents.map((a) => a.status), 'its agent in Tynn stays').toEqual(['active']);
    });
    it('its workspace taken out of Genie: every agent of it, and no other', async () => {
        const { t, here } = await mounted();
        await here.mount('bolt');
        t.agents.push({ id: 'remote-x', name: 'elsewhere', external_id: 'x', status: 'active', config: null, tokens: [{ id: 'key-x', public_id: 'X'.repeat(26), active: true, by: 'user-7' }] });
        expect(await here.removeWorkspace()).toMatchObject({ ok: true, agentsForgotten: 2 });
        await here.settled();
        expect(t.live()).toEqual(['key-x']);
        expect(here.held.size).toBe(0);
    });
    it('Tynn away: the key is gone here, its revoke is written down by its id alone, and done when Tynn is back, also after a restart', async () => {
        const { t, here } = await mounted();
        const secret = [...here.held.values()][0]!;
        t.offline = true;
        expect(await here.off()).toMatchObject({ ok: true });
        await here.settled();
        expect(here.held.size).toBe(0);
        expect(await here.vault()).toMatchObject([{ state: 'owed', userId: 'user-7', publicId: t.keys()[0]!.public_id }]);
        expect(await readFile(here.vaultFile, 'utf8')).not.toContain(secret.split('.')[1]);
        expect(here.waiting()).toBe(true);
        here.restart(); t.offline = false;
        await here.recover();
        expect(t.live()).toEqual([]);
        expect(await here.vault()).toEqual([]);
        expect(here.waiting()).toBe(false);
    });
    it('a lost answer: asked again, and "already revoked" ends it', async () => {
        const { t, here } = await mounted();
        t.loseRevoke = true;
        await here.off(); await here.settled(); await here.recover();
        expect(t.live()).toEqual([]);
        expect(await here.vault()).toEqual([]);
        expect(t.count('DELETE')).toBe(1);
    });
    it('no such key any more: that ends it too', async () => {
        const { t, here } = await mounted();
        t.agents[0]!.tokens.length = 0;
        await here.off(); await here.settled();
        expect(await here.vault()).toEqual([]);
        expect(t.count('DELETE')).toBe(0);
    });
    it('Tynn refuses it: it stays owed and is tried again, with no word to the person and no polling', async () => {
        const { t, here } = await mounted();
        t.keys()[0]!.by = 'user-9';
        expect(await here.off()).toMatchObject({ ok: true });
        await here.settled();
        expect(await here.vault()).toMatchObject([{ state: 'owed' }]);
        expect(here.waiting()).toBe(false);
        t.keys()[0]!.by = 'user-7';
        await here.recover();
        expect(await here.vault()).toEqual([]);
    });
    it('keys of two accounts here: each goes when its account is signed in', async () => {
        const { t, here } = await mounted();
        t.user = 'user-8';
        await here.start();
        expect(t.live()).toEqual(['key-1', 'key-2']);
        await here.off(); await here.settled();
        expect(here.held.size, 'both are gone from the keychain').toBe(0);
        expect(t.live()).toEqual(['key-1']);
        expect(await here.vault()).toMatchObject([{ userId: 'user-7', state: 'owed' }]);
        expect(t.count('DELETE'), 'nobody else asks for it').toBe(1);
        t.user = 'user-7';
        await here.recover();
        expect(t.live()).toEqual([]);
    });
    it('another computer’s key, of the same person, stays', async () => {
        const { t, here } = await mounted();
        const other = await computer(t, 'other');
        await other.mount();
        await here.off(); await here.settled();
        expect(t.live()).toEqual(['key-2']);
        expect(await other.start()).toEqual(TOOLS);
    });
    it('asked again right before the revoke: a key an agent here holds by then is not taken', async () => {
        const { t, here } = await mounted();
        t.offline = true; await here.off(); await here.settled(); t.offline = false;
        const publicId = t.keys()[0]!.public_id;
        t.afterList = async () => {
            const file = JSON.parse(await readFile(here.vaultFile, 'utf8')) as { records: Record<string, object> };
            const back = { userId: 'user-7', projectId: PROJECT, genieId: 'agent_back', remoteAgentId: 'remote-1', state: 'ready', publicId };
            file.records[JSON.stringify(['user-7', PROJECT, 'agent_back'])] = back;
            await writeFile(here.vaultFile, JSON.stringify(file));
        };
        await here.recover();
        expect(t.live()).toEqual(['key-1']);
        expect(t.count('DELETE')).toBe(0);
    });
    it('the process does not end: it stays listed with the reason, and keeps its key', async () => {
        const { t, here } = await mounted();
        here.run.ends = false;
        expect(await here.off()).toMatchObject({ ok: false, reason: expect.stringMatching(/did not stop/) });
        expect(await here.removeWorkspace()).toMatchObject({ ok: false, reason: expect.stringMatching(/did not stop/) });
        await here.settled();
        expect(here.agent()).toBeTruthy();
        expect(t.live()).toEqual(['key-1']);
        expect(await here.start()).toEqual(TOOLS);
    });
    it('its key still being made: the unmount waits for it and takes it back', async () => {
        const t = tynnStandIn(), here = await computer(t, 'home', { waitMs: 40 });
        let go = () => {};
        t.hold = new Promise((done) => { go = done; });
        await here.mount();
        // The mount answers after its wait, wherever it is by then: the key is being made once Tynn was asked for it.
        await expect.poll(() => t.count('POST /api/v1/projects/agent-token')).toBe(1);
        const off = here.off();
        setTimeout(() => { go(); }, 30);
        expect(await off).toMatchObject({ ok: true });
        await here.settled();
        expect(t.keys()).toHaveLength(1);
        expect(t.live()).toEqual([]);
        expect(here.held.size).toBe(0);
    });
    it('a keychain that does not let go: tried again, and the record stays until it has', async () => {
        const { t, here } = await mounted();
        here.chain.deletes = false;
        await here.off(); await here.settled();
        expect(t.live()).toEqual([]);
        expect(await here.vault()).toHaveLength(1);
        here.chain.deletes = true;
        await here.recover();
        expect(here.held.size).toBe(0);
        expect(await here.vault()).toEqual([]);
    });
    it('no key reaches the workspace or the log', async () => {
        const { here } = await mounted();
        const secret = [...here.held.values()][0]!.split('.')[1]!;
        await here.start(); await here.off(); await here.settled();
        const files = (await readdir(ws, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
        expect(files.length, 'control').toBeGreaterThan(2);
        for (const f of files) expect(await readFile(join(f.parentPath, f.name), 'utf8')).not.toContain(secret);
        expect(here.logged.join('\n')).not.toContain(secret);
    });
});

describe('only a mount registers an agent or makes its first key', () => {
    it('one place in Genie asks for that', () => {
        const folder = join(import.meta.dirname, '..', 'src', 'main');
        const uses = readdirSync(folder).filter((f) => f.endsWith('.ts')).flatMap((f) => (readFileSync(join(folder, f), 'utf8').match(/tokens\.ensure\(/g) ?? []).map(() => f));
        expect(uses).toEqual(['agent-tynn-prep.ts', 'agent-tynn-prep.ts']);
        const prep = readFileSync(join(folder, 'agent-tynn-prep.ts'), 'utf8');
        expect(prep.match(/tokens\.ensure\(\{[^\n]*renew: true/g), 'the other is the person’s own “Make a new key”').toHaveLength(1);
    });
});
