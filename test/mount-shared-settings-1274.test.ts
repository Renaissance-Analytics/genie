import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { OWNERS_ACT } from '../src/core/remote-protocol.js';
import { adoptAgent, readImportedAgents, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { agentSyncQueue } from '../src/main/agent-sync-queue.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { buildHostApi } from '../src/main/host-api.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { tynnAgentIdentities } from '../src/main/tynn-agent-identities.js';
import { withProjectJson } from './helpers/project-json.js';

/**
 * MOUNTING A SHARED AGENT ASKS BEFORE IT MAY DO MORE HERE (Tynn #1274). The mount step names the settings; one click takes
 * them. Without it the agent runs with this machine's own settings, nothing asks later, and Tynn's settings stay as they are.
 */
const PROJECT = 'project-42';
const SHARED = { provider: 'claude', permissions: ['edits'], mode: 'automated', auto_approve: true, access_scope: 'all', model: 'opus' };
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mount-1274-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Member = { id: string; role: string };
/** One Tynn project holding a shared `atlas` that another machine registered. */
function fakeTynn(over: { members?: Member[]; owner?: string; config?: Record<string, unknown>; home?: number; status?: string } = {}) {
    const state = { config: { ...(over.config ?? SHARED) } as Record<string, unknown>, up: true, signedIn: true, list: 200, listed: true, calls: [] as string[], sent: [] as any[] };
    const row = () => ({ id: 'remote-1', name: 'atlas', external_id: 'agent_elsewhere', status: over.status ?? 'active', config: state.config, tokens: [] });
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
    const tynn = {
        status: () => ({ signedIn: state.signedIn }), userId: () => 'user-7', savedUserId: () => 'user-7',
        request: async (path: string, init: { method: string; body?: any }) => {
            state.calls.push(`${init.method} ${path}`);
            if (!state.up) throw new Error('unreachable');
            const base = `/api/v1/projects/${PROJECT}`;
            if (path === `${base}/agents` && init.method === 'GET') return answer(state.list, { project_id: PROJECT, agents: state.listed ? [row()] : [] });
            if (path === `${base}/home?section=details`) return answer(over.home ?? 200, { project_id: PROJECT, details: { identity: { owner_type: over.owner ?? 'User' }, members: over.members ?? [{ id: 'user-7', role: 'owner' }, { id: 'user-9', role: 'maintainer' }] } });
            if (path === `${base}/agents/remote-1` && init.method === 'PATCH') { state.sent.push(init.body.config); state.config = init.body.config; return answer(200, { agent: row() }); }
            if (path === '/api/v1/projects/agent-token') { const id = '1'.padStart(26, '0'); return answer(200, { token: `rpk_${id}.${'1'.repeat(64)}`, agent: { id: 'remote-1' }, mcp_url: 'https://tynn.ai/mcp/tynn' }); }
            return answer(404, {});
        },
    };
    return { state, tynn: tynn as never };
}
const ALONE: Member[] = [{ id: 'user-7', role: 'owner' }, { id: 'user-9', role: 'viewer' }];
const atlas = (over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), ...over });
function keychain() {
    const held = new Map<string, string>();
    return {
        probe: async () => ({ ok: true as const }),
        get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
        set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
    };
}
const vault = () => tynnAgentIdentities({ file: join(dir, 'vault', 'agents.json'), secrets: keychain() as never, whereabouts: () => false });

describe('at its first start a mounted agent takes what applies by itself', () => {
    it('what would let it do more here is kept aside, not applied', async () => {
        const result = await vault().ensure({ projectId: PROJECT, agent: atlas(), tynn: fakeTynn().tynn }) as { status: string; adopted?: object; kept?: object };
        expect(result.status).toBe('minted');
        expect(result.adopted).toEqual({ permissions: 'edits', mode: 'automated', model: 'opus' });
        expect(result.kept).toEqual({ autoApprove: true, accessScope: 'all' });
    });

    it('settings accepted on the mount step are already the agent’s own: nothing is kept aside', async () => {
        const result = await vault().ensure({ projectId: PROJECT, agent: atlas({ autoApprove: true, accessScope: 'all' }), tynn: fakeTynn().tynn });
        expect(result).toMatchObject({ adopted: { autoApprove: true, accessScope: 'all' } });
        expect(result).not.toHaveProperty('kept');
    });

    it('for the project’s only maintainer the settings are their own, and apply whole', async () => {
        const result = await vault().ensure({ projectId: PROJECT, agent: atlas(), tynn: fakeTynn({ members: ALONE }).tynn });
        expect(result).toMatchObject({ adopted: { permissions: 'edits', mode: 'automated', autoApprove: true, accessScope: 'all', model: 'opus' } });
        expect(result).not.toHaveProperty('kept');
    });

    it.each([['an organization’s project', { members: ALONE, owner: 'Organization' }], ['Tynn refuses the question', { members: ALONE, home: 404 }]])('%s: Tynn does not show it, so they are kept aside', async (_name, over) => {
        const result = await vault().ensure({ projectId: PROJECT, agent: atlas(), tynn: fakeTynn(over).tynn });
        expect(result).toMatchObject({ status: 'minted', kept: { autoApprove: true, accessScope: 'all' } });
    });

    it('nothing wider: Tynn is not asked who maintains the project', async () => {
        const t = fakeTynn({ config: { ...SHARED, auto_approve: false, access_scope: 'self' } });
        await vault().ensure({ projectId: PROJECT, agent: atlas(), tynn: t.tynn });
        expect(t.state.calls.some((c) => c.includes('/home'))).toBe(false);
    });

    it('the host is told both, before the agent gets its servers', async () => {
        const ws = join(dir, 'ws'); await mkdir(ws);
        await writeFile(join(ws, 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
        const told: unknown[] = [];
        const prep = agentTynnPrep({
            vaultFile: join(dir, 'vault', 'agents.json'), secrets: keychain() as never, tynn: () => fakeTynn().tynn,
            workspaces: () => [{ id: 'ws', path: ws }] as never, onAdopted: async (_agent, settings, kept) => { told.push(settings, kept); },
        });
        expect((await prep.prepare(atlas(), new AbortController().signal)).map((s) => s.name)).toEqual(['tynn']);
        expect(told).toEqual([{ permissions: 'edits', mode: 'automated', model: 'opus' }, { autoApprove: true, accessScope: 'all' }]);
    });
});

/** A real registry over a Store on disk. */
async function registryWith(...agents: AgentRecord[]) {
    await mkdir(join(dir, 'home', 'runtime'), { recursive: true });
    await writeFile(join(dir, 'home', 'runtime', 'workspaces.json'), JSON.stringify([{ id: 'ws', path: dir }]));
    await writeFile(join(dir, 'home', 'runtime', 'agents.json'), JSON.stringify(agents));
    const open = async () => { const r = new Registry(new Store(join(dir, 'home'))); await r.load({ name: 'fixture', healthy: true }); return r; };
    return { registry: await open(), open };
}

describe('the record remembers which settings this machine keeps its own of', () => {
    it('over a restart, until the person sets that one here', async () => {
        const b = atlas();
        const { registry, open } = await registryWith(b);
        const after = await registry.applyMountedSettings(b.id, { mode: 'automated' }, { autoApprove: true, accessScope: 'all' });
        expect(after).toMatchObject({ mode: 'automated', accessScope: 'self', sharedKept: ['autoApprove', 'accessScope'] });
        expect(after?.autoApprove).not.toBe(true);
        const later = await open();
        expect(later.find(b.id)?.sharedKept).toEqual(['autoApprove', 'accessScope']);
        expect((await later.setAccessScope(b.id, 'none'))?.sharedKept).toEqual(['autoApprove']);
        expect(await later.setAutoApprove(b.id, false)).not.toHaveProperty('sharedKept');
        expect((await open()).find(b.id)).not.toHaveProperty('sharedKept');
    });

    it('a setting the agent has by now is not kept aside', async () => {
        const b = atlas({ autoApprove: true });
        const { registry } = await registryWith(b);
        expect(await registry.applyMountedSettings(b.id, {}, { autoApprove: true })).not.toHaveProperty('sharedKept');
    });
});

describe('Tynn’s settings stay as they are when this machine keeps its own', () => {
    /** As the machine that made the agent registered it: with its persona’s file. */
    const HELD = { ...SHARED, instructions: '.agents/atlas/AGENT.md' };
    /** The agent bound to Tynn's here, and the queue that sends its changes, looked at once. */
    const bound = async (t: ReturnType<typeof fakeTynn>, agent: AgentRecord) => {
        const v = vault(); await v.ensure({ projectId: PROJECT, agent, tynn: t.tynn });
        const roster = [agent];
        let text: string | null = null;
        const sync = agentSyncQueue({
            file: { read: async () => text, write: async (next) => { text = next; }, setAside: async () => { text = null; } },
            agents: () => roster, registered: () => true, bindings: (a) => v.bindings(a.id), purposeOf: async () => null, tynn: () => t.tynn,
            applyNarrower: async () => { throw new Error('nothing to apply'); }, schedule: () => () => {}, newId: () => 'change-0001',
        });
        await sync.look('start');
        return { sync, change: (over: Partial<AgentRecord>) => { roster[0] = { ...roster[0]!, ...over }; return sync.look('write'); } };
    };
    /** As it stands once it mounted Tynn's agent: the plain settings taken, the wider ones kept aside. */
    const mounted = (over: Partial<AgentRecord> = {}) => atlas({ mode: 'automated', permissions: 'edits', model: 'opus', sharedKept: ['autoApprove', 'accessScope'], ...over });

    it('a later change here sends that change, and what Tynn holds now for the rest', async () => {
        const t = fakeTynn({ config: HELD });
        const m = await bound(t, mounted());
        expect(t.state.sent, 'what is kept aside is no change').toEqual([]);
        t.state.config = { ...t.state.config, access_scope: 'none' };
        await m.change({ model: 'sonnet' });
        expect(t.state.sent).toEqual([{ ...HELD, access_scope: 'none', model: 'sonnet' }]);
    });

    it('CONTROL: a setting that is set here, and so no longer kept aside, is sent', async () => {
        const t = fakeTynn({ config: HELD });
        const m = await bound(t, mounted());
        await m.change({ sharedKept: ['accessScope'], autoApprove: false });
        expect(t.state.sent).toEqual([{ ...HELD, auto_approve: false }]);
    });

    it('Tynn cannot say what it holds: nothing is sent, and it is tried again later', async () => {
        const t = fakeTynn({ config: HELD });
        const m = await bound(t, mounted());
        t.state.up = false;
        await m.change({ model: 'sonnet' });
        expect(t.state.sent).toEqual([]);
        t.state.up = true;
        await m.sync.look('retry');
        expect(t.state.sent).toHaveLength(1);
    });

    // Tynn is there and would take the change: only what it holds now is not known.
    it.each([['answers its list with an error', { list: 503 }], ['no longer lists the agent', { listed: false }]])('Tynn %s: nothing is sent, and it does not count as sent', async (_name, over) => {
        const t = fakeTynn({ config: HELD });
        const m = await bound(t, mounted());
        Object.assign(t.state, over);
        await m.change({ model: 'sonnet' });
        expect(t.state.sent).toEqual([]);
        Object.assign(t.state, { list: 200, listed: true });
        await m.sync.look('signed-in');
        expect(t.state.sent).toHaveLength(1);
    });
});

/** A workspace with `.agents/atlas` and `.agents/bolt`, linked to the project, over the real registry. */
async function workspace(t: ReturnType<typeof fakeTynn>) {
    const { registry } = await registryWith();
    const files: Record<string, string> = { 'project.json': JSON.stringify({ tynn: { projectId: PROJECT } }), '.agents/atlas/AGENT.md': '# Atlas', '.agents/bolt/AGENT.md': '# Bolt' };
    const rel = (p: string) => p.replace(/\\/g, '/').slice(dir.replace(/\\/g, '/').length + 1);
    const ports: AgentAdoptionPorts = {
        workspace: () => ({ id: 'ws', path: dir }), agentsOf: (id) => registry.agentsOf(id),
        listDirs: async () => ['atlas', 'bolt'], ...withProjectJson({ readText: async (p: string) => files[rel(p)] ?? null, writeTextAtomic: async () => {} }),
        register: async (input) => registry.register(input as never),
        sharedSettings: async () => (await import('../src/main/tynn-shared-settings.js')).sharedAgentsOf({ projectId: PROJECT, tynn: t.tynn }),
        applyShared: async (id, wider) => { await registry.applyMountedSettings(id as never, wider); },
    };
    return { registry, ports, listed: async () => { const r = await readImportedAgents(ports, 'ws'); return r.ok ? r.agents : []; } };
}

describe('the mount step', () => {
    it('lists what Tynn’s agent of that name may do more, and only for it', async () => {
        const w = await workspace(fakeTynn());
        const [a, b] = await w.listed();
        expect(a).toMatchObject({ name: 'atlas', shared: { autoApprove: true, accessScope: 'all' } });
        expect(b).not.toHaveProperty('shared');
    });

    it.each(['suspended', 'archived'])('says nothing about an agent that is %s in Tynn: a first start does not mount that one', async (status) => {
        const [a] = await (await workspace(fakeTynn({ status }))).listed();
        expect(a).toMatchObject({ name: 'atlas' });
        expect(a).not.toHaveProperty('shared');
    });

    it('accepted with the mount: the agent has them at once, and its first start asks and changes nothing', async () => {
        const t = fakeTynn();
        const w = await workspace(t);
        const r = await adoptAgent(w.ports, 'ws', 'atlas', { autoApprove: true, accessScope: 'all' });
        expect(r).toEqual({ ok: true, id: expect.any(String), name: 'atlas' });
        const record = w.registry.agentsOf('ws')[0]!;
        expect(record).toMatchObject({ autoApprove: true, accessScope: 'all' });
        expect(await vault().ensure({ projectId: PROJECT, agent: record, tynn: t.tynn })).not.toHaveProperty('kept');
    });

    it('mounted without accepting: it works, with this machine’s own settings', async () => {
        const w = await workspace(fakeTynn());
        expect(await adoptAgent(w.ports, 'ws', 'atlas')).toEqual({ ok: true, id: expect.any(String), name: 'atlas' });
        expect(w.registry.agentsOf('ws')[0]).toMatchObject({ accessScope: 'self' });
        expect(w.registry.agentsOf('ws')[0]?.autoApprove).not.toBe(true);
    });

    it('a setting that changed since it was shown is not taken, and the person is told', async () => {
        const t = fakeTynn({ config: { ...SHARED, access_scope: 'self' } });
        const w = await workspace(t);
        const r = await adoptAgent(w.ports, 'ws', 'atlas', { autoApprove: true, accessScope: 'all' });
        expect(r).toMatchObject({ ok: true, note: expect.stringMatching(/changed or could not be read.*Settings/) });
        expect(w.registry.agentsOf('ws')[0]).toMatchObject({ autoApprove: true, accessScope: 'self' });
    });

    it.each([['signed out', (s: { signedIn: boolean; up: boolean }) => { s.signedIn = false; }], ['Tynn out of reach', (s: { signedIn: boolean; up: boolean }) => { s.up = false; }]])('%s: no line, and mounting works', async (_name, change) => {
        const t = fakeTynn();
        change(t.state);
        const w = await workspace(t);
        expect((await w.listed()).map((a) => [a.name, 'shared' in a])).toEqual([['atlas', false], ['bolt', false]]);
        expect(await adoptAgent(w.ports, 'ws', 'atlas')).toMatchObject({ ok: true });
    });

    it('for the project’s only maintainer there is no line: the settings are their own', async () => {
        const w = await workspace(fakeTynn({ members: ALONE }));
        expect((await w.listed()).some((a) => 'shared' in a)).toBe(false);
    });
});

describe('the window’s call', () => {
    it('carries what the person accepted; anything else is no accept', async () => {
        const adopt = vi.fn(async () => ({ ok: true }));
        const api = buildHostApi({ workspaceOps: { adoptAgent: adopt } } as never);
        const call = (...args: unknown[]) => api.invoke('workspaces.adoptAgent', args, OWNERS_ACT);
        await call('ws', 'atlas', { autoApprove: true, mode: 'automated' });
        await call('ws', 'atlas', 'yes');
        await call('ws', 'atlas');
        expect(adopt.mock.calls).toEqual([['ws', 'atlas', { autoApprove: true }], ['ws', 'atlas'], ['ws', 'atlas']]);
    });
});
