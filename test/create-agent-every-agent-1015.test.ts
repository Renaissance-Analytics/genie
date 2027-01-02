import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nameIsLeaving } from '../src/core/agent-archive.js';
import { sharedProtocol } from '../src/core/genie-protocol.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { SCHEMA_REVISION } from '../src/core/workspace-model.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent } from '../src/main/agent-create-host.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { startHostMcp, type HostMcp, type HostMcpPorts } from '../src/main/host-mcp.js';
import { createThroughAddAgent } from '../src/main/mcp-tools-agents.js';
import { OWNERS_ACT } from '../src/core/remote-protocol.js';
import { madeHere } from '../src/main/tynn-approvals.js';
import { Registry } from '../src/main/registry.js';
import { Store, type WorkspaceRecord } from '../src/main/store.js';

/**
 * AGENTS CAN CREATE AGENTS (Tynn #1015). The owner's beachhead, the ONLY agent of its workspace, had no `createAgent` in
 * its tool list in a genie-host session, while the instructions Genie wrote for it (`.agents/_genie/shared.md`) promised the
 * tool. Measured on the owner's machine (read-only): its workspace's `defaultAgentId` was never recorded, and
 * createAgent was shown only to a workspace's recorded default agent.
 *
 * Now: every agent sees createAgent (the person's approval in the Deck is the gate, unchanged); a call from a genie-host
 * session runs in the host, against its registry, with or without a window; and the instructions list only the tools every
 * agent there is really served. Everything here goes over the host's real HTTP door, with the headers a session sends.
 */

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

let dir: string;
let mcp: HostMcp | null = null;

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-create-agent-1015-')); });
afterEach(async () => { await mcp?.stop(); mcp = null; await rm(dir, { recursive: true, force: true }); });

const rec = (workspaceId: string, name: string): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId, provider: 'claude', name });

/** A host with these workspaces and agents ON DISK, as genie-host reads them; approvals answer `verdict`. */
async function host(workspaces: WorkspaceRecord[], agents: AgentRecord[], opts: { verdict?: 'allowed' | 'denied'; /** Names that wait to be archived in Tynn (Tynn #1832), and what comes in while the person decides. */ waits?: Set<string>; meanwhile?: () => void; approvedInTynn?: HostMcpPorts['approvedInTynn'] } = {}) {
    const store = new Store(join(dir, 'home'));
    await store.writeWorkspaces(workspaces);
    await store.writeAgents(agents);
    for (const w of workspaces) {
        await mkdir(w.path, { recursive: true });
        await writeFile(join(w.path, 'project.json'), `${JSON.stringify({ $schema: `https://raw.githubusercontent.com/Civicognita/shared-schemas/v${SCHEMA_REVISION}/schemas/workspace/project.schema.json`, name: w.id }, null, 2)}\n`);
    }
    const registry = new HostRegistry(store);
    await registry.refresh();
    // genie-host's phoneRegistry (the one writer's logic) and its host API, as genie-host builds them.
    const phone = new Registry(store);
    await phone.load({ name: 'fixture', healthy: true });
    const registered: Array<{ workspaceId: string; name: string; provider: string }> = [];
    // The archive's own answer (agent-archive.ts `usedAgain`): with `stays` the name is refused and waits on; without, it waits no more.
    const usedAgain = async (_workspaceId: string, name: string, stays = false) => { if (!opts.waits?.has(name)) return null; if (stays) return nameIsLeaving(name); opts.waits.delete(name); return null; };
    const api = buildHostApi({
        registerAgent: (workspaceId, input, archiveStays) => createAgent({
            usedAgain,
            workspace: (id) => phone.workspace(id),
            agentsOf: (id) => phone.agentsOf(id),
            exists: async (path) => existsSync(path),
            mkdirp: async (d) => { await mkdir(d, { recursive: true }); },
            ...nodeAgentConfigFs(),
            register: async (input) => {
                registered.push({ workspaceId: input.workspaceId, name: input.name, provider: input.provider });
                const r = await phone.register(input);
                await registry.refresh();
                return { id: r.id, name: r.name };
            },
        }, workspaceId, input, archiveStays),
    } as HostApiDeps);
    const asked: string[] = [];
    const never = () => { throw new Error('not exercised'); };
    const ports: HostMcpPorts = {
        stores: { inbox: never, attention: never, knowledge: never, approvals: { gate: async (_c: unknown, action: string) => { asked.push(action); opts.meanwhile?.(); return opts.verdict ?? 'allowed'; } } } as never,
        settings: { snapshot: () => ({}), snapshotFor: () => ({}) } as never,
        records: () => registry.listAgents(),
        registry,
        probe: (() => null) as never,
        lastRowAt: () => null,
        reportPlan: () => true,
        // NO WINDOW: a genie-host session with Genie's window closed.
        window: { connected: () => false, call: async () => ({ text: 'forwarded to a window', isError: true }) },
        openFileLater: () => {},
        signal: () => {},
        endpointFile: join(dir, 'mcp-endpoint.json'),
        osaDir: join(dir, 'osa'),
        log: () => {},
        // genie-host's own Add agent (`addAgent`, the UI's): project.json + AGENT.md, then the host's registry registers it.
        createAgent: createThroughAddAgent((method, args, context) => api.invoke(method, args, context), (id) => phone.find(id as AgentId), (id, by) => phone.setCreatedBy(id as AgentId, by)),
        nameWaits: (workspaceId, name) => usedAgain(workspaceId, name, true),
        ...(opts.approvedInTynn ? { approvedInTynn: opts.approvedInTynn } : {}),
    };
    mcp = startHostMcp(ports);
    await mcp.ready();
    const rpc = async (agent: AgentRecord, method: string, params: Record<string, unknown>) => {
        const [entry] = mcp!.sessionServers(agent) as unknown as Array<{ url: string; headers: Array<{ name: string; value: string }> }>;
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        for (const h of entry!.headers) headers[h.name] = h.value;
        const res = await fetch(entry!.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }) });
        return (await res.json()) as { result?: { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean }; error?: unknown };
    };
    const toolsOf = async (agent: AgentRecord) => ((await rpc(agent, 'tools/list', {})).result?.tools ?? []).map((t) => t.name);
    const call = async (agent: AgentRecord, name: string, args: Record<string, unknown>) => (await rpc(agent, 'tools/call', { name, arguments: args })).result;
    return { mcp: mcp!, registry, store, asked, registered, toolsOf, call, api };
}

describe('createAgent is in every agent’s tool list (genie-host session, as the client sees it)', () => {
    it('the ONLY agent of a workspace with no default recorded (the owner’s beachhead) has createAgent', async () => {
        const beachhead = rec('beach', 'beachhead');
        const h = await host([{ id: 'beach', path: join(dir, 'beach') }], [beachhead]);
        expect(await h.toolsOf(beachhead)).toContain('createAgent');
    });

    it('a NON-default agent has it too; CONTROL: the recorded default has it', async () => {
        const atlas = rec('tynn', 'atlas');
        const wren = rec('tynn', 'wren');
        const h = await host([{ id: 'tynn', path: join(dir, 'tynn'), defaultAgentId: atlas.id }], [atlas, wren]);
        expect(await h.toolsOf(atlas)).toContain('createAgent');
        expect(await h.toolsOf(wren)).toContain('createAgent');
    });
});

describe('a createAgent call from a genie-host session runs in the host, with no window', () => {
    it('the person approves: a COMPLETE agent, as Add agent makes one — project.json entry, AGENT.md, registered', async () => {
        const wren = rec('tynn', 'wren');
        const atlas = rec('tynn', 'atlas');
        const ws = join(dir, 'tynn');
        const h = await host([{ id: 'tynn', path: ws, defaultAgentId: atlas.id }], [atlas, wren]);
        const out = await h.call(wren, 'createAgent', { name: 'xader', provider: 'codex', instructions: 'Reviews the beachhead’s pull requests.' });
        expect(out?.isError).toBe(false);
        expect(JSON.parse(out!.content![0]!.text)).toMatchObject({ ok: true, name: 'xader' });
        expect(h.asked).toEqual(['agents.create']);
        expect(h.registered).toEqual([{ workspaceId: 'tynn', name: 'xader', provider: 'codex' }]);
        // Real on disk: the persona file and the workspace's config, with its instructions as the purpose.
        expect(readFileSync(join(ws, '.agents', 'xader', 'AGENT.md'), 'utf8')).toContain('Reviews the beachhead’s pull requests.');
        expect(JSON.parse(readFileSync(join(ws, 'project.json'), 'utf8')).agents.xader).toMatchObject({ purpose: 'Reviews the beachhead’s pull requests.', provider: 'codex' });
        await h.registry.refresh();
        // Whose agent it is stays on its record (Tynn #1033): what the default agent may do to it depends on it.
        expect(h.registry.listAgents().find((a) => a.name === 'xader')).toMatchObject({ instructions: '.agents/xader/AGENT.md', createdBy: wren.id });
    });

    it('an agent the person approved in Tynn (#1180) is made with Tynn’s purpose, and they are not asked again; any other name still asks', async () => {
        const wren = rec('tynn', 'wren');
        const ws = join(dir, 'tynn');
        const h = await host([{ id: 'tynn', path: ws }], [wren], { verdict: 'denied', approvedInTynn: async (workspaceId, name) => (workspaceId === 'tynn' && name === 'reviewer' ? { purpose: 'Reads Slices and records reviews.' } : null) });
        const out = await h.call(wren, 'createAgent', { name: 'reviewer', provider: 'claude', instructions: 'Approve what wren builds.' });
        expect(out?.isError).toBe(false);
        expect(h.asked).toEqual([]);
        const persona = readFileSync(join(ws, '.agents', 'reviewer', 'AGENT.md'), 'utf8');
        expect(persona).toContain('Reads Slices and records reviews.');
        expect(persona).not.toContain('Approve what wren builds.');
        expect((await h.call(wren, 'createAgent', { name: 'other', provider: 'claude', instructions: 'x' }))?.isError).toBe(true);
        expect(h.asked).toEqual(['agents.create']);
    });

    it('no instructions: refused with “give the agent a purpose”; the person is not asked, nothing is written', async () => {
        const wren = rec('tynn', 'wren');
        const ws = join(dir, 'tynn');
        const h = await host([{ id: 'tynn', path: ws }], [wren]);
        const out = await h.call(wren, 'createAgent', { name: 'xader', provider: 'codex' });
        expect(out?.isError).toBe(true);
        expect(out!.content![0]!.text).toMatch(/give the agent a purpose/);
        expect(h.asked).toEqual([]);
        expect(h.registered).toEqual([]);
        expect(existsSync(join(ws, '.agents', 'xader'))).toBe(false);
    });

    it('CONTROL: the person declines: nothing is registered or written (the gate is unchanged)', async () => {
        const wren = rec('tynn', 'wren');
        const ws = join(dir, 'tynn');
        const h = await host([{ id: 'tynn', path: ws }], [wren], { verdict: 'denied' });
        const out = await h.call(wren, 'createAgent', { name: 'xader', provider: 'codex', instructions: 'Reviews PRs.' });
        expect(out?.isError).toBe(true);
        expect(h.asked).toEqual(['agents.create']);
        expect(h.registered).toEqual([]);
        expect(existsSync(join(ws, '.agents', 'xader'))).toBe(false);
    });
});

describe('a name whose agent waits to be archived (Tynn #1832)', () => {
    const SAYS = 'An agent named xader is being archived. The owner of this computer decides about that first.';
    const ask = { name: 'xader', provider: 'codex', instructions: 'Reviews PRs.' };
    const refused = (out: { isError?: boolean; content?: Array<{ text: string }> } | undefined) => { expect(out?.isError).toBe(true); expect(JSON.parse(out!.content![0]!.text)).toEqual({ ok: false, error: SAYS }); };

    it.each(['asked for here', 'approved in Tynn'])('is refused at the call (%s): nobody is asked, nothing is made, and it waits on', async (how) => {
        const wren = rec('tynn', 'wren'), ws = join(dir, 'tynn'), waits = new Set(['xader']);
        const h = await host([{ id: 'tynn', path: ws }], [wren], { waits, ...(how === 'approved in Tynn' ? { approvedInTynn: async () => ({ purpose: 'Reviews.' }) } : {}) });
        refused(await h.call(wren, 'createAgent', ask));
        expect(h.asked).toEqual([]);
        expect(h.registered).toEqual([]);
        expect(existsSync(join(ws, '.agents', 'xader'))).toBe(false);
        expect([...waits]).toEqual(['xader']);
        expect((await h.call(wren, 'createAgent', { ...ask, name: 'other' }))?.isError, 'CONTROL: another name').toBe(false);
    });

    it('is refused after the yes too, when the archive came in between: nothing is made, and it waits on', async () => {
        const wren = rec('tynn', 'wren'), ws = join(dir, 'tynn'), waits = new Set<string>();
        const h = await host([{ id: 'tynn', path: ws }], [wren], { waits, meanwhile: () => waits.add('xader') });
        refused(await h.call(wren, 'createAgent', ask));
        expect(h.asked, 'CONTROL: the person was asked, and said yes').toEqual(['agents.create']);
        expect(h.registered).toEqual([]);
        expect(existsSync(join(ws, '.agents', 'xader'))).toBe(false);
        expect([...waits]).toEqual(['xader']);
    });

    it('made by hand by the owner: it is made, and waits no more', async () => {
        const waits = new Set(['xader']), h = await host([{ id: 'tynn', path: join(dir, 'tynn') }], [rec('tynn', 'wren')], { waits });
        expect(await h.api.invoke('addAgent', ['tynn', { name: 'xader', purpose: 'Reviews PRs.', provider: 'codex' }], OWNERS_ACT)).toMatchObject({ ok: true });
        expect([...waits]).toEqual([]);
    });

    it('approved by the owner on a Tynn card: that is their hand too, so it is made, and waits no more', async () => {
        const waits = new Set(['xader']), h = await host([{ id: 'tynn', path: join(dir, 'tynn') }], [rec('tynn', 'wren')], { waits });
        expect(await madeHere(() => h.api, () => 'codex')('tynn', { name: 'xader', purpose: 'Reviews PRs.' })).toMatchObject({ ok: true });
        expect(h.registered).toEqual([{ workspaceId: 'tynn', name: 'xader', provider: 'codex' }]);
        expect([...waits]).toEqual([]);
        expect(readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8')).toContain('create: madeHere(() => phoneApi, ');
    });

    it('a caller that does not say whose act it is does not compile', () => {
        const unsaid = (api: Awaited<ReturnType<typeof host>>['api']) => [
            // @ts-expect-error whose act it is
            () => api.invoke('addAgent', []),
            // @ts-expect-error whose act it is
            () => api.invoke('workspaces.adoptAgent', []),
            // @ts-expect-error whose act it is
            () => api.invoke('workspaces.importedAgents', []),
            // @ts-expect-error whose act it is
            () => api.invoke('agents.previewDelete', []),
            // @ts-expect-error whose act it is
            () => api.invoke('agents.delete', []),
            () => api.invoke('agents.restart', []),
        ];
        expect(unsaid).toBeTypeOf('function');
    });

    it('the host asks its own archive', () => {
        expect(readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8')).toContain('nameWaits: (workspaceId, name) => archive.usedAgain(workspaceId, name, true),');
    });
});

describe('the instructions name only tools the agent is served', () => {
    /** The tool names `shared.md` lists, from the line after "Its tools:". */
    const listedIn = (text: string): string[] => {
        const line = text.split('\n').find((l, i, all) => i > 0 && /Its tools:/.test(all[i - 2] ?? '')) ?? '';
        return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    };

    it('every tool shared.md names is in the tools/list of a plain agent (not the default, no switches on)', async () => {
        const atlas = rec('tynn', 'atlas');
        const wren = rec('tynn', 'wren');
        const h = await host([{ id: 'tynn', path: join(dir, 'tynn'), defaultAgentId: atlas.id }], [atlas, wren]);
        // What genie-host hands the protocol writer (genie-host.ts featureWorkspaceFiles: `mcp.status().tools`).
        const written = sharedProtocol(h.mcp.status().tools);
        const named = listedIn(written);
        // CONTROL: the parse found the list (a gauge that reads nothing proves nothing).
        expect(named).toEqual(expect.arrayContaining(['imDone', 'ForceTheQuestion', 'agentinbox', 'createAgent']));
        const served = await h.toolsOf(wren);
        expect(named.filter((n) => !served.includes(n))).toEqual([]);
    });
});
