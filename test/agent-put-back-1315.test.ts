import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ledgerRow } from '../src/core/stream-view.js';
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
    const line = { offline: false, project: PROJECT, signedIn: true, user: 'user-7' };
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const tynn = {
        status: () => ({ signedIn: line.signedIn }), userId: () => line.user, savedUserId: () => line.user,
        request: async (path: string, init: { method: string; body?: any }) => {
            if (line.offline) throw new Error('no answer');
            if (path === base && init.method === 'GET') return answer(200, { project_id: line.project, agents });
            if (path === `/api/v1/projects/${PROJECT}/home?section=details`) return answer(200, { project_id: PROJECT, details: { identity: { owner_type: 'User' }, members: [{ id: line.user, role: 'owner' }] } });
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
    const logged: string[] = [];
    const prep = agentTynnPrep({
        vaultFile,
        secrets: {
            probe: async () => ({ ok: true as const }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
            get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
            delete: async (n: string) => { held.delete(n); return { ok: true as const }; },
        } as never,
        tynn: () => t.tynn as never,
        // Its folder may be away: the workspace is still open here.
        workspaces: () => registry.listWorkspaces(),
        // As genie-host.ts wires them.
        whereabouts: (agent) => host.whereabouts(agent), readAgainFor: (id) => host.readAgainFor(id), log: (line) => { logged.push(line); },
    });
    const both = {
        workspace: (id: string) => registry.workspace(id), agentsOf: (id: string) => registry.agentsOf(id), ...nodeAgentConfigFs(), listDirs: async () => ['atlas'],
        exists: async (path: string) => existsSync(path), mkdirp: async (path: string) => { await mkdir(path, { recursive: true }); },
        register: async (input: never) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
    };
    const ops = {
        registry, host: { stop: () => true, ended: async () => null, probe: () => null }, linkedSystems: () => [], workspacePathFor: () => ws, realPath: async () => null,
        toTrash: async () => ({ ok: true, undo: async () => {} }),
    } as unknown as AgentOpsPorts;
    const agent = (workspace = 'ws'): AgentRecord => registry.agentsOf(workspace).find((a) => a.name === 'atlas')!;
    /** genie-host's view follows each write of the registry (agent-stores-host.ts). */
    const then = async <T>(work: Promise<T>): Promise<T> => { const result = await work; await host.refresh(); return result; };
    return {
        registry, host, agent, held, logged, vaultFile, agentsFile: store.agentsFile,
        vault: async () => Object.values((JSON.parse(await readFile(vaultFile, 'utf8')) as { records: Record<string, Record<string, unknown>> }).records),
        addWorkspace: async (id: string, path: string) => { await folder(path); await then(registry.addWorkspace({ id, path })); },
        removeWorkspace: () => then(registry.forgetWorkspace('ws')),
        mount: (workspace = 'ws') => then(adoptAgent(both as unknown as AgentAdoptionPorts, workspace, 'atlas')),
        create: () => then(createAgent(both as unknown as AgentCreatePorts, 'ws', { name: 'atlas', purpose: 'Keeps the maps.', provider: 'codex' })),
        off: (how: 'unmount' | 'delete') => then(deleteAgent(ops, agent().id, how, [])),
        /** What a start gives it, and what its chat then says. */
        start: async (workspace = 'ws', record = agent(workspace)) => ({ servers: (await prep.prepare(record, new AbortController().signal)).map((s) => s.name), said: prep.note(record.id as AgentId) }),
        /** The Tynn agents this agent's settings are sent to (Tynn #1005). */
        sentTo: async (record = agent()) => ((await prep.bindings(record)) ?? []).map((b) => b.remoteId),
        /** What a Take Over's window is given, and what the agent's own chat says meanwhile. */
        takeOver: async (workspace = 'ws') => { const got = await prep.takeOver(agent(workspace), 20_000); return { server: got.server?.name ?? null, why: got.why, said: prep.note(agent(workspace).id) }; },
    };
}
const TOOLS = { servers: ['tynn'], said: null };
const none = (said: RegExp) => ({ servers: [], said: expect.stringMatching(said) as unknown });
const TWIN = /Another agent on this computer already uses this agent’s place in Tynn.*Unmount the one you do not need/;
const LIST = /Genie could not read its list of agents.*The list is read again each time this agent starts/;
const ENTRY = /Genie cannot read one entry in its list of agents.*it may be the agent that has this one’s place in Tynn.*Genie’s log, genie-host[.]log/;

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
    it('a Take Over has them too, and hands no other agent’s', async () => {
        const { t, here } = await begin();
        await here.off('unmount'); await here.mount();
        expect(await here.takeOver()).toEqual({ server: 'tynn', why: null, said: null });
        await here.addWorkspace('ws2', join(dir, 'ws2')); await here.mount('ws2');
        await here.start('ws2');
        expect(await here.takeOver('ws2')).toEqual({ server: null, why: 'conflict', said: expect.stringMatching(TWIN) });
        expect(t.agents[0]!.tokens, 'and no key was asked for it').toHaveLength(2);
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
        expect(before).toEqual({ userId: 'user-7', projectId: PROJECT, genieId: first.id, remoteAgentId: 'remote-1', name: 'atlas', state: 'ready', publicId: '1'.padStart(26, '0') });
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
    it('its page shows the whole of it on a click, what to do included; a short notice has nothing to open', async () => {
        const { here } = await twin();
        const { said } = await here.start('ws2');
        const row = (message: string) => ledgerRow({ id: 'n1', at: null, event: { kind: 'notice', message } } as never);
        expect(row(said!)).toMatchObject({ expandable: true, full: expect.stringMatching(/Unmount the one you do not need/) as unknown });
        expect(row('Codex rate limit usage is unavailable.').expandable).toBe(false);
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

    /** Put back, with the list on disk as `spoil` leaves it. */
    type Spoil = (rows: unknown[], first: AgentRecord) => string | null;
    const spoiled = async (spoil: Spoil, older: boolean) => {
        const world = await begin();
        const { here } = world;
        // A record from before Tynn #1315 has no name of its own.
        if (older) await writeFile(here.vaultFile, (await readFile(here.vaultFile, 'utf8')).replace('"name":"atlas",', ''));
        await here.off('unmount'); await here.mount();
        const good = await readFile(here.agentsFile, 'utf8');
        const bad = spoil(JSON.parse(good) as unknown[], world.first);
        if (bad === null) await rm(here.agentsFile); else await writeFile(here.agentsFile, bad);
        await here.host.refresh().catch(() => {});
        return { ...world, mend: () => writeFile(here.agentsFile, good) };
    };
    const plus = (row: (first: AgentRecord) => unknown): Spoil => (rows, first) => JSON.stringify([...rows, row(first)]);
    const doubts: ReadonlyArray<readonly [string, Spoil, RegExp, RegExp]> = [
        ['the list is no JSON', () => '[{"id":', LIST, /not valid JSON/],
        ['the list is no list', () => '{}', LIST, /flatMap/],
        ['the list is gone', () => null, LIST, /does not have agent_/],
        ['a row that says nothing', plus(() => 7), ENTRY, /agents\.json\[2\]: not an object/],
        ['a row with its id', plus((first) => ({ id: first.id, name: 'other' })), ENTRY, /missing/],
        ['a row with its name and no id', plus(() => ({ name: 'Atlas' })), ENTRY, /missing/],
        ['a row with its folder and a damaged id', plus(() => ({ id: 'agent_12', instructions: '.agents/atlas/AGENT.md' })), ENTRY, /missing/],
        ['a row with its name, in this workspace', plus(() => ({ name: 'atlas', workspaceId: 'ws' })), /list of agents [(]in the workspace ws[)], and it may be/, /missing/],
        ['a row with its name, in a workspace Genie does not know', plus(() => ({ name: 'atlas', workspaceId: 'nowhere' })), ENTRY, /missing/],
    ];
    for (const [what, spoil, says, log] of doubts) for (const older of [false, true]) {
        it(`${what}${older ? ' (an older record)' : ''}: the first may still be here, until a start finds the list mended`, async () => {
            const { t, here, mend } = await spoiled(spoil, older);
            const start = await here.start();
            expect(start).toEqual(none(says));
            expect(start.said, 'no advice that does not help').not.toMatch(/[Rr]estart Genie|Unmount/);
            expect(here.logged.join(' ')).toMatch(log);
            expect(t.agents[0]!.tokens, 'no key asked for').toHaveLength(1);
            expect((await here.vault()).map((r) => r.state), 'and the record is as it was').toEqual(['ready']);
            await mend();
            expect(await here.start()).toEqual(TOOLS);
        });
    }
    const others: ReadonlyArray<readonly [string, unknown]> = [
        ['another agent’s id', { id: `agent_${'a'.repeat(32)}`, name: 'atlas' }],
        ['another name', { name: 'bolt', workspaceId: 'ws' }],
        ['another folder', { instructions: '.agents/bolt/AGENT.md' }],
        ['a workspace of another project', { name: 'atlas', workspaceId: 'ws3' }],
    ];
    /** One more row on disk, as genie-host then reads it. */
    const addRows = async (here: Awaited<ReturnType<typeof computer>>, ...more: unknown[]) => {
        await writeFile(here.agentsFile, JSON.stringify([...JSON.parse(await readFile(here.agentsFile, 'utf8')) as unknown[], ...more]));
        await here.host.refresh();
    };
    for (const [what, row] of others) {
        it(`a damaged row with ${what} is not the first: nothing stands in the way`, async () => {
            const { here } = await begin();
            await mkdir(join(dir, 'ws3'), { recursive: true });
            await writeFile(join(dir, 'ws3', 'project.json'), JSON.stringify({ name: 'ws3', tynn: { projectId: 'project-9' } }));
            await here.addWorkspace('ws3', join(dir, 'ws3'));
            await here.off('unmount'); await here.mount();
            await addRows(here, row);
            expect(await here.start()).toEqual(TOOLS);
            expect(here.logged).toEqual([]);
        });
    }
    it('control: no record here holds it, so a damaged row says nothing about an agent shared from another computer', async () => {
        const { t } = await begin();
        const there = await computer(t, 'other');
        await there.mount();
        await addRows(there, 7, { name: 'atlas' });
        expect(await there.start()).toEqual(TOOLS);
        expect(there.logged).toEqual([]);
    });
    it('control: nor about a new agent', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        await addRows(here, 7, { name: 'atlas' });
        expect(await here.start()).toEqual(TOOLS);
    });
    it('no record here, but the damaged row has the id of the agent that registered it: refused', async () => {
        const { t, here } = await twin();
        const rows = JSON.parse(await readFile(here.agentsFile, 'utf8')) as Array<{ workspaceId: string; id: string }>;
        await writeFile(here.agentsFile, JSON.stringify(rows.map((r) => (r.workspaceId === 'ws' ? { id: r.id } : r)))); await here.host.refresh();
        await writeFile(here.vaultFile, JSON.stringify({ version: 1, records: {} }));
        expect(await here.start('ws2')).toEqual(none(ENTRY));
        expect(t.agents[0]!.tokens).toHaveLength(1);
    });
    it('a list never read says nothing of anybody', () => {
        expect(new HostRegistry(new Store(join(dir, 'never'))).whereabouts({ id: 'agent_x', name: 'x', projectId: PROJECT })).toMatchObject({ why: 'list' });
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
    it('settings are sent for the one that has the place, and never for an old entry kept only for its key (Tynn #1005)', async () => {
        const { here, first } = await begin();
        expect(await here.sentTo(), 'control').toEqual(['remote-1']);
        await here.off('unmount'); await here.mount(); await here.start();
        expect((await here.vault()).map((r) => r.state)).toEqual(['owed', 'ready']);
        expect(await here.sentTo(first)).toEqual([]);
        expect(await here.sentTo()).toEqual(['remote-1']);
    });
    it('both in a restored list: the one that has the place keeps it, the old one is refused, signed out of Tynn too', async () => {
        const { here, first, t } = await begin();
        await here.off('unmount'); await here.mount(); await here.start();
        const now = here.agent(), rows = JSON.parse(await readFile(here.agentsFile, 'utf8')) as Array<{ id: string }>;
        await writeFile(here.agentsFile, JSON.stringify([{ ...rows.find((r) => r.id === now.id)!, id: first.id }, ...rows])); await here.host.refresh();
        for (const signedIn of [true, false]) {
            t.signedIn = signedIn;
            expect(await here.start('ws', now), `its place, signed in: ${signedIn}`).toEqual(TOOLS);
            expect(await here.start('ws', first), `not its place, signed in: ${signedIn}`).toEqual(none(TWIN));
        }
        expect((await here.vault()).map((r) => r.state)).toEqual(['owed', 'ready']);
    });
    it('another person signs in here: the first, which they have no record of, still has the place', async () => {
        const { here, t } = await twin();
        t.user = 'user-8';
        expect(await here.start('ws2')).toEqual(none(TWIN));
        expect(t.agents[0]!.tokens, 'no key asked for').toHaveLength(1);
        expect(await here.start(), 'control: the first gets this person’s own').toEqual(TOOLS);
        expect(t.agents[0]!.tokens).toHaveLength(2);
    });
    it('and once the second is gone, it has its own key back', async () => {
        const { here, first, t } = await begin();
        await here.off('unmount'); await here.mount(); await here.start();
        const rows = JSON.parse(await readFile(here.agentsFile, 'utf8')) as object[];
        await writeFile(here.agentsFile, JSON.stringify([{ ...rows[0]!, id: first.id }])); await here.host.refresh();
        expect(await here.start('ws', first)).toEqual(TOOLS);
        expect(t.agents[0]!.tokens, 'no new key').toHaveLength(2);
        expect((await here.vault()).map((r) => r.state)).toEqual(['ready', 'owed']);
        expect(await here.sentTo(first), 'and its settings go to Tynn again').toEqual(['remote-1']);
    });
});

describe('what the chat says when the two are not both here', () => {
    it('a different agent of that name in Tynn: rename it there', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.agents.push({ id: 'remote-9', name: 'Atlas', external_id: null, status: 'active', config: null, tokens: [] });
        await here.mount();
        expect(await here.start()).toEqual(none(/Tynn has a different agent with this name.*Rename that one in Tynn/));
        t.agents[0]!.name = 'Older atlas';
        expect(await here.start(), 'done as it says').toEqual(TOOLS);
    });
    it('Tynn no longer has this agent: put back here, it is made there again', async () => {
        const { t, here } = await begin();
        t.agents.splice(0);
        expect(await here.start()).toEqual(none(/Tynn no longer has the agent.*Unmount this agent, then mount it again/));
        await here.off('unmount'); await here.mount();
        expect(await here.start()).toEqual(TOOLS);
        expect(t.agents).toHaveLength(1);
    });
    it('two agents in Tynn for this one: remove one there', async () => {
        const { t, here } = await begin();
        t.agents.push({ ...t.agents[0]!, id: 'remote-2', name: 'atlas-2', tokens: [] });
        expect(await here.start()).toEqual(none(/Tynn has two agents that both stand for this one.*Remove the one you do not need in Tynn/));
        t.agents.pop();
        expect(await here.start(), 'done as it says').toEqual(TOOLS);
    });
    it('Tynn answers for another project: asked again at the next start', async () => {
        const { t, here } = await begin();
        t.project = 'project-9';
        expect(await here.start()).toEqual(none(/Tynn did not confirm this agent.*Restart this agent to ask again/));
        t.project = PROJECT;
        expect(await here.start(), 'done as it says').toEqual(TOOLS);
    });
});
