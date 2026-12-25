import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import { adoptAgent, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { deleteAgent, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';

/*
 * AN AGENT TAKEN OFF THIS COMPUTER AND PUT BACK (Tynn #1016) has its Tynn tools again. The real registry, unmount, adoption and
 * key vault, over a folder on disk; Tynn is a stand-in that answers as its agents API does.
 */
const PROJECT = 'project-42';
let dir: string;
let ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-unmount-1016-')); ws = join(dir, 'ws'); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Remote = { id: string; name: string; external_id: string | null; status: string; config: unknown; tokens: Array<{ id: string; public_id: string; active: boolean }> };
function tynnStandIn() {
    const agents: Remote[] = [];
    let minted = 0;
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const tynn = {
        status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => 'user-7',
        request: async (path: string, init: { method: string; body?: any }) => {
            if (path === base && init.method === 'GET') return answer(200, { project_id: PROJECT, agents });
            if (path === `/api/v1/projects/${PROJECT}/home?section=details`) return answer(200, { project_id: PROJECT, details: { identity: { owner_type: 'User' }, members: [{ id: 'user-7', role: 'owner' }] } });
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] };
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
    return { agents, tynn };
}

/** One computer: its registry and its vault, over a workspace linked to Tynn with `atlas` in it. */
async function computer(t: ReturnType<typeof tynnStandIn>, name = 'home') {
    await mkdir(join(ws, '.agents', 'atlas'), { recursive: true });
    await writeFile(join(ws, '.agents', 'atlas', 'AGENT.md'), 'Keeps the maps.\n');
    if (!existsSync(join(ws, 'project.json'))) await writeFile(join(ws, 'project.json'), JSON.stringify({ name: 'ws', tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Keeps the maps.', provider: 'claude' } } }));
    const registry = new Registry(new Store(join(dir, name)));
    await registry.load({ name: 'fixture', healthy: true });
    await registry.addWorkspace({ id: 'ws', path: ws });
    const held = new Map<string, string>();
    const prep = agentTynnPrep({
        vaultFile: join(dir, name, 'agent-credentials', 'agents.json'),
        secrets: {
            probe: async () => ({ ok: true as const }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
            get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
        } as never,
        tynn: () => t.tynn as never, workspaces: () => registry.listWorkspaces(), isLocalAgent: (id) => registry.listAgents().some((a) => a.id === id),
    });
    const adoption = {
        workspace: (id: string) => registry.workspace(id), agentsOf: (id: string) => registry.agentsOf(id), ...nodeAgentConfigFs(), listDirs: async () => ['atlas'],
        register: async (input: never) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
    } as unknown as AgentAdoptionPorts;
    const ops = {
        registry, host: { stop: () => true, probe: () => null }, linkedSystems: () => [], workspacePathFor: () => ws, realPath: async () => null,
        removeDir: async () => {}, removeHandoff: async () => {},
    } as unknown as AgentOpsPorts;
    const agent = (): AgentRecord => registry.agentsOf('ws').find((a) => a.name === 'atlas')!;
    return {
        registry, agent,
        mount: () => adoptAgent(adoption, 'ws', 'atlas'),
        off: (how: 'unmount' | 'delete') => deleteAgent(ops, agent().id, how, []),
        /** What a start gives it, and what its chat then says. */
        start: async () => ({ servers: (await prep.prepare(agent(), new AbortController().signal)).map((s) => s.name), said: prep.note(agent().id as AgentId) }),
    };
}
const TOOLS = { servers: ['tynn'], said: null };

describe('an agent put back on this computer has its Tynn tools', () => {
    const begin = async () => {
        const t = tynnStandIn(), here = await computer(t);
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start(), 'control: a first mount').toEqual(TOOLS);
        return { t, here };
    };
    it('unmounted, then mounted again', async () => {
        const { t, here } = await begin();
        expect(await here.off('unmount')).toMatchObject({ ok: true });
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
        expect(t.agents.map((a) => a.name), 'still one agent in Tynn').toEqual(['atlas']);
    });
    it('its workspace removed from Genie, then added again', async () => {
        const { here } = await begin();
        await here.registry.forgetWorkspace('ws');
        await here.registry.addWorkspace({ id: 'ws', path: ws });
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
    });
    it('deleted, then made again under the same name', async () => {
        const { here } = await begin();
        expect(await here.off('delete')).toMatchObject({ ok: true });
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(TOOLS);
    });
    it('control: on another computer it has them too', async () => {
        const { t } = await begin();
        const there = await computer(t, 'other');
        await there.mount();
        expect(await there.start()).toEqual(TOOLS);
    });
});
