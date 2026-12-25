import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import { adoptAgent, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent, type AgentCreatePorts } from '../src/main/agent-create-host.js';
import { deleteAgent, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';

/*
 * AN AGENT TAKEN OFF THIS COMPUTER AND PUT BACK (Tynn #1315) has its Tynn tools again. It comes back with a new id of Genie's,
 * and the key record of the old one said another agent here held its Tynn agent. The real registry, unmount, adoption, create
 * and key vault, over a folder on disk; Tynn is a stand-in that answers as its agents API does.
 */
const PROJECT = 'project-42';
let dir: string;
let ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-put-back-1315-')); ws = join(dir, 'ws'); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Remote = { id: string; name: string; external_id: string | null; status: string; config: unknown; tokens: Array<{ id: string; public_id: string; active: boolean }> };
function tynnStandIn() {
    const agents: Remote[] = [];
    let minted = 0;
    let made = 0;
    const line = { offline: false };
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const tynn = {
        status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => 'user-7',
        request: async (path: string, init: { method: string; body?: any }) => {
            if (line.offline) throw new Error('no answer');
            if (path === base && init.method === 'GET') return answer(200, { project_id: PROJECT, agents });
            if (path === `/api/v1/projects/${PROJECT}/home?section=details`) return answer(200, { project_id: PROJECT, details: { identity: { owner_type: 'User' }, members: [{ id: 'user-7', role: 'owner' }] } });
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${++made}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] };
                agents.push(row);
                return answer(201, { created: true, agent: row });
            }
            if (path === '/api/v1/projects/agent-token' && init.method === 'POST') {
                const row = agents.find((a) => a.name === init.body.agent_name);
                if (!row) return answer(404, {});
                minted++;
                const publicId = String(minted).padStart(26, '0');
                row.tokens.push({ id: `key-${minted}`, public_id: publicId, active: true });
                return answer(200, { token: `rpk_${publicId}.${minted.toString(16).repeat(64).slice(0, 64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            return answer(404, {});
        },
    };
    return Object.assign(line, { agents, tynn });
}

/** One computer: its registry as the window and as genie-host have it, and its vault, over workspaces linked to one Tynn project. */
async function computer(t: ReturnType<typeof tynnStandIn>, name = 'home') {
    const folder = async (path: string) => {
        await mkdir(join(path, '.agents', 'atlas'), { recursive: true });
        await writeFile(join(path, '.agents', 'atlas', 'AGENT.md'), 'Keeps the maps.\n');
        if (!existsSync(join(path, 'project.json'))) await writeFile(join(path, 'project.json'), JSON.stringify({ name: 'ws', tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Keeps the maps.', provider: 'claude' } } }));
    };
    await folder(ws);
    const store = new Store(join(dir, name));
    const registry = new Registry(store);
    await registry.load({ name: 'fixture', healthy: true });
    await registry.addWorkspace({ id: 'ws', path: ws });
    const host = new HostRegistry(store);
    await host.refresh();
    const vaultFile = join(dir, name, 'agent-credentials', 'agents.json');
    const held = new Map<string, string>();
    const prep = agentTynnPrep({
        vaultFile,
        secrets: {
            probe: async () => ({ ok: true as const }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
            get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
        } as never,
        tynn: () => t.tynn as never,
        // Its folder may be away: the workspace is still open here.
        workspaces: () => registry.listWorkspaces(),
        // As genie-host.ts wires it.
        isLocalAgent: ((id: string) => host.registered(id)) as never,
    });
    const both = {
        workspace: (id: string) => registry.workspace(id), agentsOf: (id: string) => registry.agentsOf(id), ...nodeAgentConfigFs(), listDirs: async () => ['atlas'],
        exists: async (path: string) => existsSync(path), mkdirp: async (path: string) => { await mkdir(path, { recursive: true }); },
        register: async (input: never) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
    };
    const ops = {
        registry, host: { stop: () => true, probe: () => null }, linkedSystems: () => [], workspacePathFor: () => ws, realPath: async () => null,
        removeDir: async () => {}, removeHandoff: async () => {},
    } as unknown as AgentOpsPorts;
    const agent = (workspace = 'ws'): AgentRecord => registry.agentsOf(workspace).find((a) => a.name === 'atlas')!;
    /** genie-host's view follows each write of the registry (agent-stores-host.ts). */
    const then = async <T>(work: Promise<T>): Promise<T> => { const result = await work; await host.refresh(); return result; };
    return {
        registry, host, agent, held, vaultFile, agentsFile: store.agentsFile,
        vault: async () => Object.values((JSON.parse(await readFile(vaultFile, 'utf8')) as { records: Record<string, Record<string, unknown>> }).records),
        addWorkspace: async (id: string, path: string) => { await folder(path); await then(registry.addWorkspace({ id, path })); },
        removeWorkspace: () => then(registry.forgetWorkspace('ws')),
        mount: (workspace = 'ws') => then(adoptAgent(both as unknown as AgentAdoptionPorts, workspace, 'atlas')),
        create: () => then(createAgent(both as unknown as AgentCreatePorts, 'ws', { name: 'atlas', purpose: 'Keeps the maps.', provider: 'codex' })),
        off: (how: 'unmount' | 'delete') => then(deleteAgent(ops, agent().id, how, [])),
        /** What a start gives it, and what its chat then says. */
        start: async (workspace = 'ws', record = agent(workspace)) => ({ servers: (await prep.prepare(record, new AbortController().signal)).map((s) => s.name), said: prep.note(record.id as AgentId) }),
    };
}
const TOOLS = { servers: ['tynn'], said: null };
const none = (said: RegExp) => ({ servers: [], said: expect.stringMatching(said) as unknown });
const TWIN = /Another agent on this computer already uses this agent’s place in Tynn.*Unmount the one you do not need/;
const UNSURE = /Genie could not read all of its own list of agents.*Restart Genie/;

const begin = async () => {
    const t = tynnStandIn(), here = await computer(t);
    expect(await here.mount()).toMatchObject({ ok: true });
    expect(await here.start(), 'control: a first mount').toEqual(TOOLS);
    return { t, here, first: here.agent() };
};

describe('an agent put back on this computer has its Tynn tools (Tynn #1315)', () => {
    it('unmounted, then mounted again; and at each start after that', async () => {
        const { t, here } = await begin();
        expect(await here.off('unmount')).toMatchObject({ ok: true });
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
        expect(await here.start(), 'its next start').toEqual(TOOLS);
        expect(t.agents.map((a) => a.name), 'still one agent in Tynn').toEqual(['atlas']);
        expect(t.agents[0]!.tokens, 'one key asked for, not one a start').toHaveLength(2);
    });
    it('its workspace removed from Genie, then added again', async () => {
        const { here } = await begin();
        await here.removeWorkspace();
        await here.addWorkspace('ws', ws);
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
    });
    it('deleted, then created again under the same name', async () => {
        const { t, here } = await begin();
        expect(await here.off('delete')).toMatchObject({ ok: true });
        await rm(join(ws, '.agents', 'atlas'), { recursive: true, force: true });
        expect(await here.create()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
        expect(t.agents).toHaveLength(1);
    });
    it('taken off and put back twice', async () => {
        const { here } = await begin();
        for (let i = 0; i < 2; i++) { await here.off('unmount'); await here.mount(); expect(await here.start()).toEqual(TOOLS); }
        expect((await here.vault()).map((r) => r.state)).toEqual(['owed', 'owed', 'ready']);
    });
    it('control: on another computer it has them too', async () => {
        const { t } = await begin();
        const there = await computer(t, 'other');
        await there.mount();
        expect(await there.start()).toEqual(TOOLS);
    });
    it('the key it had stays on record as owed to Tynn: its id, account and project, and no key text', async () => {
        const { here, first } = await begin();
        const before = (await here.vault())[0]!;
        await here.off('unmount'); await here.mount(); await here.start();
        expect(before).toEqual({ userId: 'user-7', projectId: PROJECT, genieId: first.id, remoteAgentId: 'remote-1', state: 'ready', publicId: '1'.padStart(26, '0') });
        expect((await here.vault()).find((r) => r.genieId === first.id)).toEqual({ ...before, state: 'owed' });
        expect(await readFile(here.vaultFile, 'utf8')).not.toMatch(/rpk_/);
        expect([...here.held.keys()], 'its keychain entry is left for what revokes it').toHaveLength(2);
    });
});

describe('a computer an older Genie left this way', () => {
    /** The home of 2.0.0-beta.69.1 after Unmount, Reattach and a refused start: the vault holds the gone agent only. */
    const old = async () => {
        const world = await begin();
        await world.here.off('unmount');
        await world.here.mount();
        await writeFile(world.here.vaultFile, JSON.stringify({ version: 1, records: { [JSON.stringify(['user-7', PROJECT, world.first.id])]: { userId: 'user-7', projectId: PROJECT, genieId: world.first.id, remoteAgentId: 'remote-1', state: 'ready', publicId: '1'.padStart(26, '0') } } }));
        return world;
    };
    it('is put right at the agent’s next start, with nothing to press', async () => {
        const { here } = await old();
        expect(await here.start()).toEqual(TOOLS);
        expect((await here.vault()).map((r) => r.state)).toEqual(['owed', 'ready']);
    });
    it('control: an agent that has a working key keeps exactly it', async () => {
        const { t, here } = await begin();
        const before = await readFile(here.vaultFile, 'utf8');
        expect(await here.start()).toEqual(TOOLS);
        expect(await readFile(here.vaultFile, 'utf8')).toBe(before);
        expect(t.agents[0]!.tokens).toHaveLength(1);
    });
});

describe('one Tynn agent is never handed to two agents of this computer', () => {
    /** A second checkout of the same project, with its own `atlas`. */
    const twin = async () => { const world = await begin(); await world.here.addWorkspace('ws2', join(dir, 'ws2')); await world.here.mount('ws2'); return world; };
    it('both here: the second is refused, and told what to do in Genie', async () => {
        const { t, here } = await twin();
        const { said, servers } = await here.start('ws2');
        expect(servers).toEqual([]);
        expect(said).toMatch(TWIN);
        expect(said).not.toMatch(/Resolve it in Tynn/);
        expect(t.agents[0]!.tokens).toHaveLength(1);
        expect(await here.start(), 'the first keeps its own').toEqual(TOOLS);
    });
    it('what it is told to do works: the first unmounted, the second has the tools', async () => {
        const { here } = await twin();
        expect(await here.start('ws2')).toMatchObject({ servers: [] });
        await here.off('unmount');
        expect(await here.start('ws2')).toEqual(TOOLS);
    });
    it('the first in a hibernated workspace is still here', async () => {
        const { here } = await twin();
        await here.registry.setAsleep('ws', true); await here.host.refresh();
        expect(await here.start('ws2')).toEqual(none(TWIN));
    });
    it('the first’s drive is away: it is still here', async () => {
        const { here } = await twin();
        await rm(ws, { recursive: true, force: true }); await here.host.refresh();
        expect(await here.start('ws2')).toEqual(none(TWIN));
    });
    it('the vault’s own record is enough: Tynn names neither', async () => {
        const { t, here } = await twin();
        t.agents[0]!.external_id = 'agent_elsewhere';
        expect(await here.start('ws2')).toEqual(none(TWIN));
    });

    /** Put back, but genie-host cannot read its list as it is now. */
    const unread = async (spoil: (rows: unknown[], first: AgentRecord) => string | null) => {
        const world = await begin();
        await world.here.off('unmount'); await world.here.mount();
        const good = await readFile(world.here.agentsFile, 'utf8');
        const bad = spoil(JSON.parse(good) as unknown[], world.first);
        if (bad === null) await rm(world.here.agentsFile); else await writeFile(world.here.agentsFile, bad);
        await world.here.host.refresh().catch(() => {});
        return { ...world, mend: async () => { await writeFile(world.here.agentsFile, good); await world.here.host.refresh(); } };
    };
    const cases: ReadonlyArray<readonly [string, (rows: unknown[], first: AgentRecord) => string | null]> = [
        ['the list is no JSON', () => '[{"id":'],
        ['the list is no list', () => '{}'],
        ['the list is gone', () => null],
        ['it has a row that names no agent', (rows) => JSON.stringify([...rows, { name: 'atlas' }])],
        ['its row for the first cannot be read', (rows, first) => JSON.stringify([...rows, { id: first.id }])],
    ];
    for (const [what, spoil] of cases) {
        it(`${what}: the first counts as still here, until the list is read well again`, async () => {
            const { t, here, mend } = await unread(spoil);
            expect(await here.start()).toEqual(none(UNSURE));
            expect(t.agents[0]!.tokens, 'no key asked for').toHaveLength(1);
            expect((await here.vault()).map((r) => r.state), 'and the record is as it was').toEqual(['ready']);
            await mend();
            expect(await here.start()).toEqual(TOOLS);
        });
    }
    it('a list never read says nothing of anybody', () => {
        expect(new HostRegistry(new Store(join(dir, 'never'))).registered('agent_x')).toBeNull();
    });

    it('the first comes back with its old id (a restored list) while the second has its place: refused, off grid too', async () => {
        const { here, first, t } = await begin();
        await here.off('unmount'); await here.mount(); await here.start();
        expect(await here.start('ws', first)).toEqual(none(TWIN));
        t.offline = true;
        expect(await here.start('ws', first)).toMatchObject({ servers: [] });
        t.offline = false;
        expect(await here.start()).toEqual(TOOLS);
    });
    it('and once the second is gone, it has its own key back', async () => {
        const { here, first, t } = await begin();
        await here.off('unmount'); await here.mount(); await here.start();
        const rows = JSON.parse(await readFile(here.agentsFile, 'utf8')) as object[];
        await writeFile(here.agentsFile, JSON.stringify([{ ...rows[0]!, id: first.id }])); await here.host.refresh();
        expect(await here.start('ws', first)).toEqual(TOOLS);
        expect(t.agents[0]!.tokens, 'no new key').toHaveLength(2);
        expect((await here.vault()).map((r) => r.state)).toEqual(['ready', 'owed']);
    });
});

describe('what the chat says when the two are not both here', () => {
    it('a different agent of that name in Tynn: rename it there', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.agents.push({ id: 'remote-9', name: 'Atlas', external_id: null, status: 'active', config: null, tokens: [] });
        await here.mount();
        expect(await here.start()).toEqual(none(/Tynn has a different agent with this name.*Rename that one in Tynn/));
    });
    it('Tynn no longer has this agent: put back here, it is made there again', async () => {
        const { t, here } = await begin();
        t.agents.splice(0);
        expect(await here.start()).toEqual(none(/Tynn no longer has the agent.*Unmount this agent, then reattach it/));
        await here.off('unmount'); await here.mount();
        expect(await here.start()).toEqual(TOOLS);
        expect(t.agents).toHaveLength(1);
    });
});
