import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import { adoptAgent, readImportedAgents, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent, type AgentCreatePorts } from '../src/main/agent-create-host.js';
import { deleteAgent, previewDelete, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { agentSyncFile } from '../src/main/agent-sync-file.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { sharedAgentsOf } from '../src/main/tynn-shared-settings.js';

/*
 * DELETED FOR EVERYONE, AND RESTORED (Tynn #1275). The real registry, delete, mount, create, key vault and .trash over a folder
 * on disk; Tynn is a stand-in with revisions (Tynn #1004), or from before them, where an archive is final.
 */
const archives = await import('../src/main/agent-archive.js').catch(() => null);
const trash = await import('../src/main/agent-trash.js').catch(() => null);
const PROJECT = 'project-42';
let dir: string;
let ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-delete-1275-')); ws = join(dir, 'ws'); });
/** The list of unfinished mounts is still being written when a click has its answer: that ends before its folder does. */
const writing = new Set<Promise<void>>();
const written = async (): Promise<void> => { do { await new Promise((turn) => setImmediate(turn)); await Promise.allSettled(writing); await new Promise((turn) => setImmediate(turn)); } while (writing.size > 0); };
afterEach(async () => {
    await written();
    await rm(dir, { recursive: true, force: true });
});

interface Token { id: string; public_id: string; active: boolean; by: string; created_at: string }
interface Remote { id: string; name: string; external_id: string | null; status: string; config: unknown; tokens: Token[]; revision: number; archivedAt?: number; change?: string }
function tynnStandIn() {
    const agents: Remote[] = [];
    const calls: { method: string; path: string; body: any }[] = [];
    const line = {
        signedIn: true, user: 'user-7', away: false, maintainer: true, revisions: true, clock: 1_000_000,
        /** The next change is made and its answer is lost. */ loseAnswer: false,
        /** Run once, after the list is read and before what follows. */ afterList: null as null | (() => Promise<void> | void),
    };
    let minted = 0;
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const answer = (status: number, body: unknown) => { const text = JSON.stringify(body); return { ok: status < 300, status, json: async () => JSON.parse(text) as unknown }; };
    const said = (a: Remote) => { const { revision, archivedAt: _at, change: _change, ...rest } = a; return line.revisions ? { ...rest, revision } : rest; };
    const mint = (a: Remote, by: string): Token => {
        minted++;
        const token = { id: `key-${minted}`, public_id: String(minted).padStart(26, '0'), active: true, by, created_at: new Date(line.clock).toISOString() };
        a.tokens.push(token);
        return token;
    };
    const tynn = {
        status: () => ({ signedIn: line.signedIn }), userId: () => (line.signedIn ? line.user : null), savedUserId: () => line.user,
        request: async (path: string, init: { method: string; body?: any }) => {
            if (!line.signedIn) throw new Error('Sign in to Tynn first');
            calls.push({ method: init.method, path, body: init.body });
            if (line.away) throw new Error('no answer');
            if (path === '/api/v1/me') return answer(200, { id: line.user });
            if (path.includes('/home?')) return answer(200, { project_id: PROJECT, details: { identity: { owner_type: 'User' }, members: [{ id: line.user, role: 'owner' }] } });
            if (!line.maintainer) return answer(404, {});
            if (path === base && init.method === 'GET') {
                const list = answer(200, { project_id: PROJECT, agents: agents.map(said) });
                const then = line.afterList; line.afterList = null; await then?.();
                return list;
            }
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [], revision: 0 };
                agents.push(row);
                return answer(201, { created: true, agent: said(row) });
            }
            if (path === '/api/v1/projects/agent-token') {
                const row = agents.find((a) => a.name === init.body.agent_name && a.status === 'active');
                if (!row) return answer(404, {});
                const token = mint(row, line.user);
                return answer(200, { token: `rpk_${token.public_id}.${'a'.repeat(64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            const [, id, more] = /\/agents\/([^/]+)(?:\/(.+))?$/.exec(path) ?? [];
            const a = agents.find((x) => x.id === id);
            if (!a) return answer(404, {});
            if (more?.startsWith('tokens/') && init.method === 'DELETE') {
                const key = a.tokens.find((k) => `tokens/${k.id}` === more);
                if (!key || key.by !== line.user) return answer(404, {});
                key.active = false;
                return answer(200, { token: key });
            }
            const lost = <T>(reply: T): T => { if (line.loseAnswer) { line.loseAnswer = false; throw new Error('no answer'); } return reply; };
            if (more === undefined && init.method === 'PATCH' && init.body.status === 'archived') {
                if (line.revisions && init.body.change_id && a.change === init.body.change_id) return lost(answer(200, { agent: said(a), change: { repeated: true } }));
                if (a.status === 'archived') return answer(409, { error: 'agent-archived', fields: [], agent: said(a) });
                if (line.revisions && init.body.expected_revision > a.revision) return answer(409, { error: 'agent-changed', fields: [], agent: said(a) });
                a.status = 'archived'; a.revision++; a.change = init.body.change_id;
                return lost(answer(200, { agent: said(a) }));
            }
            if (more === 'restore' && line.revisions && init.method === 'POST') {
                if (a.status !== 'archived') return answer(409, { error: 'agent-not-archived', fields: [], agent: said(a) });
                a.status = 'active'; a.revision++;
                return lost(answer(200, { agent: said(a) }));
            }
            return answer(404, {});
        },
    };
    return Object.assign(line, {
        agents, calls, tynn, mint, archivals: () => calls.filter((c) => c.method === 'PATCH' && c.body?.status === 'archived'),
        agent: (name = 'atlas') => agents.find((a) => a.name === name)!, live: () => agents.flatMap((a) => a.tokens).filter((k) => k.active).map((k) => k.id),
        /** Since which tests look at what is sent. */ forget: () => { calls.length = 0; },
    });
}

/** One computer, wired as genie-host.ts and host-alone-api.ts wire it. */
async function computer(t: ReturnType<typeof tynnStandIn>, name = 'home') {
    for (const agent of ['atlas', 'bolt']) {
        await mkdir(join(ws, '.agents', agent, 'notes'), { recursive: true });
        await writeFile(join(ws, '.agents', agent, 'AGENT.md'), `${agent} keeps the maps.\n`);
        await writeFile(join(ws, '.agents', agent, 'notes', 'one.md'), 'A note.\n');
    }
    await writeFile(join(ws, 'project.json'), JSON.stringify({ name: 'ws', tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: 'Bolts.', provider: 'claude' } } }));
    const store = new Store(join(dir, name));
    /** `listAfter`: the list of those that wait can be written this many times more. */
    const broken = { list: false, listAfter: null as number | null, trash: null as string | null, agents: false, workspaces: false, mounts: false };
    const [changeAgents, changeWorkspaces] = [store.changeAgents.bind(store), store.changeWorkspaces.bind(store)];
    store.changeAgents = async (change) => { if (broken.agents) throw new Error('ENOSPC'); return changeAgents(change); };
    store.changeWorkspaces = async (change) => { if (broken.workspaces) throw new Error('ENOSPC'); return changeWorkspaces(change); };
    const registry = new Registry(store);
    await registry.load({ name: 'fixture', healthy: true });
    await registry.addWorkspace({ id: 'ws', path: ws });
    const host = new HostRegistry(store);
    await host.refresh();
    const held = new Map<string, string>();
    const timers: { ms: number; run: () => void; off: boolean }[] = [];
    let ids = 0;
    let prep: ReturnType<typeof agentTynnPrep>;
    let archive: ReturnType<NonNullable<typeof archives>['agentArchive']> | null = null;
    const listFile = join(dir, name, 'agent-archive', 'waiting.json');
    const byName = (named: string): AgentRecord | null => registry.agentsOf('ws').find((a) => a.name === named) ?? null;
    const open = () => {
        const mounts = agentSyncFile(join(dir, name, 'agent-mounts', 'unfinished.json'));
        prep = agentTynnPrep({
            vaultFile: join(dir, name, 'agent-credentials', 'agents.json'),
            secrets: {
                probe: async () => ({ ok: true as const }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
                get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
                delete: async (n: string) => { held.delete(n); return { ok: true as const }; },
            } as never,
            tynn: () => t.tynn as never, workspaces: () => registry.listWorkspaces(), whereabouts: (agent) => host.whereabouts(agent), readAgainFor: (id) => host.readAgainFor(id),
            settled: async () => { await host.refresh(); }, current: (id: string) => registry.find(id as AgentId), mountWaitMs: 5_000,
            unfinished: { ...mounts, read: async () => { if (broken.mounts) throw new Error('EBUSY'); return mounts.read(); }, write: (text: string) => { const work = mounts.write(text).finally(() => writing.delete(work)); writing.add(work); return work; } },
        } as Parameters<typeof agentTynnPrep>[0]);
        registry.setTynnMissing((id) => prep.missing(id));
        for (const timer of timers) timer.off = true;
        const file = agentSyncFile(listFile);
        archive = archives?.agentArchive({
            file: { ...file, write: async (text) => { if (broken.list || (broken.listAfter !== null && broken.listAfter-- <= 0)) throw new Error('ENOSPC'); await file.write(text); } },
            tynn: () => t.tynn as never,
            placeOf: async (id) => { const agent = registry.find(id as AgentId); return agent ? prep.placeOf(agent) : null; },
            placeTaken: async (p) => (await prep.whoIs(p.projectId, p.remoteId)).some((id) => host.registered(id) !== false),
            projectOf: async () => PROJECT,
            registered: (_id, named) => byName(named) !== null,
            putBack: async (_id, named) => trash!.putBackFromTrash(ws, [`.agents/${named}`, `.ai/handoff/${named}.md`]),
            restored: async (_id, named) => { const agent = byName(named); if (agent) await prep.restored(agent); },
            schedule: (ms, run) => { const timer = { ms, run, off: false }; timers.push(timer); return () => { timer.off = true; }; },
            now: () => t.clock, newId: () => `id-${String(++ids).padStart(4, '0')}`, onChange: () => {},
        }) ?? null;
        (registry as { setLeaving?(of: (id: string) => readonly unknown[]): void }).setLeaving?.((id) => archive?.of(id) ?? []);
    };
    open();
    const both = {
        workspace: (id: string) => registry.workspace(id), agentsOf: (id: string) => registry.agentsOf(id), ...nodeAgentConfigFs(),
        listDirs: async (path: string) => (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name),
        exists: async (path: string) => existsSync(path), mkdirp: async (path: string) => { await mkdir(path, { recursive: true }); },
        register: async (input: never) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
        mountInTynn: (id: string) => prep.mount(registry.find(id as AgentId)!),
        usedAgain: async (id: string, named: string, stays?: boolean) => (await archive?.usedAgain(id, named, stays)) ?? null,
        isLeaving: (id: string, named: string) => archive?.of(id).some((a) => a.name === named) ?? false,
        sharedSettings: () => sharedAgentsOf({ projectId: PROJECT, tynn: t.tynn as never, hasIt: (_r, external) => registry.agentsOf('ws').some((a) => a.id === external), isLeaving: (id: string) => archive?.isLeaving(id) ?? false } as Parameters<typeof sharedAgentsOf>[0]),
    } as unknown as AgentAdoptionPorts & AgentCreatePorts;
    const ops = {
        registry, host: { stop: () => true, probe: () => null, ended: async () => null }, linkedSystems: () => [], workspacePathFor: () => ws,
        realPath: async (path: string) => (existsSync(path) ? path : null),
        // As before Tynn #1275, for the tests' own first run.
        removeDir: async (path: string) => { await rm(path, { recursive: true, force: true }); }, removeHandoff: async (r: AgentRecord) => { await rm(join(ws, '.ai', 'handoff', `${r.name}.md`), { force: true }); },
        toTrash: async (_r: AgentRecord, rels: readonly string[]) => (broken.trash !== null ? { ok: false, reason: broken.trash } : trash!.moveToTrash(ws, rels)),
        leaveTynn: (gone: readonly string[]) => prep.leave(gone), hasTynnKey: (id: string) => prep.hasKey(id), get archive() { return archive ?? undefined; },
    } as unknown as AgentOpsPorts;
    const then = async <T>(work: Promise<T>): Promise<T> => { const result = await work; await host.refresh(); await archive?.settle(); await prep.settleOwed(); return result; };
    const row = (named = 'atlas') => (registry.snapshot().workspaces?.[0] as { leaving?: { id: string; name: string; state: string }[] } | undefined)?.leaving?.find((a) => a.name === named) ?? null;
    return {
        registry, broken, timers, held, listFile,
        /** `stays`: by somebody who may not use the owner's Tynn (Tynn #1832). */
        mount: (named = 'atlas', stays?: boolean) => then(adoptAgent(both, 'ws', named, undefined, stays)),
        create: (named = 'atlas', stays?: boolean) => then(createAgent(both, 'ws', { name: named, purpose: 'Made here.', provider: 'claude' }, stays)),
        delete: (named = 'atlas') => then(deleteAgent(ops, byName(named)!.id, 'delete', [])),
        /** By somebody who may not use the owner's Tynn (Tynn #1832). */
        leaves: (named = 'atlas') => then(deleteAgent(ops, byName(named)!.id, 'delete', [], { leaveInTynn: true })),
        asksLeaving: async () => { const p = await previewDelete(ops, byName('atlas')!.id, 'delete', [], true); if (!p.ok) throw new Error(p.reason); return p.plan; },
        unmount: (named = 'atlas') => then(deleteAgent(ops, byName(named)!.id, 'unmount', [])),
        asks: async (how: 'delete' | 'unmount' = 'delete') => { const p = await previewDelete(ops, byName('atlas')!.id, how, []); if (!p.ok) throw new Error(p.reason); return p.plan; },
        start: async (named = 'atlas') => (await prep.prepare(byName(named)!, new AbortController().signal)).map((s) => s.name),
        says: (named = 'atlas') => prep.missing(byName(named)!.id),
        here: (named = 'atlas') => byName(named) !== null,
        /** Genie starts again: what it only remembered is gone. */
        restart: async () => { open(); await prep.owedFromBefore?.(); await archive?.settle(); await prep.recovery(); },
        look: async () => { await prep.recovery(); await archive?.settle(); },
        names: () => prep.recovery(),
        /** What the workspace's list of agents shows. */
        looked: () => readImportedAgents(both, 'ws'),
        list: async () => { const r = await readImportedAgents(both, 'ws') as { ok: true; agents: { name: string }[]; inTynn?: { name: string }[]; archived?: { remoteId: string; name: string }[] }; return { files: r.agents.map((a) => a.name), inTynn: (r.inTynn ?? []).map((a) => a.name), archived: (r.archived ?? []).map((a) => a.name) }; },
        waits: () => row()?.state ?? null,
        settle: async (choice: 'keep' | 'archive' | 'dismiss') => archive!.choose('ws', row()!.id, choice),
        restore: (named = 'atlas') => archive!.restore('ws', t.agent(named).id),
        waitingFor: () => timers.filter((x) => !x.off).map((x) => x.ms),
        fire: async () => { const next = timers.find((x) => !x.off)!; next.off = true; next.run(); await archive!.settle(); },
        /** The names in the list of unfinished mounts on disk. */
        unfinished: async () => { const { agents } = JSON.parse(await readFile(join(dir, name, 'agent-mounts', 'unfinished.json'), 'utf8')) as { agents: string[] }; return agents.map((id) => registry.find(id as AgentId)?.name ?? id).sort(); },
        written: async () => { try { return await readFile(listFile, 'utf8'); } catch { return ''; } },
    };
}
const folder = (name = 'atlas') => join(ws, '.agents', name);
const inTrash = async () => { try { return await Promise.all((await readdir(join(ws, '.trash'))).map(async (id) => (JSON.parse(await readFile(join(ws, '.trash', id, 'genie-trash.json'), 'utf8')) as { origin: { rel: string } }).origin.rel)); } catch { return []; } };

describe('Delete', () => {
    it('archives the agent in Tynn for everyone, once, with the revision it was seen at; its key here is taken back and its files are in .trash', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        await mkdir(join(ws, '.ai', 'handoff'), { recursive: true });
        await writeFile(join(ws, '.ai', 'handoff', 'atlas.md'), 'Half way.\n');
        const asked = await here.asks();
        expect(asked.removes[0]).toBe('the agent in Tynn, archived for everyone');
        expect(asked).toMatchObject({ everyone: true, note: expect.stringMatching(/restore it under Archived/) });
        expect(await here.delete()).toMatchObject({ ok: true });
        expect(t.agent().status).toBe('archived');
        expect(t.archivals().map((c) => c.body)).toEqual([{ status: 'archived', expected_revision: 0, change_id: expect.any(String) }]);
        expect(t.live()).toEqual([]);
        expect(here.here()).toBe(false);
        expect(existsSync(folder())).toBe(false);
        expect((await inTrash()).sort()).toEqual(['.agents/atlas', '.ai/handoff/atlas.md']);
        expect(here.waits(), 'nothing waits any more').toBeNull();
        expect(await here.list()).toEqual({ files: ['bolt'], inTynn: [], archived: ['atlas'] });
        expect(here.waitingFor(), 'and nothing is asked by the clock').toEqual([]);
    });
    it('Unmount archives nothing and says so', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        expect(await here.asks('unmount')).not.toHaveProperty('everyone');
        await here.unmount();
        expect(t.agent().status).toBe('active');
        expect(existsSync(folder())).toBe(true);
        expect((await here.list()).files).toEqual(['atlas', 'bolt']);
    });
    it('by somebody who may not use the owner’s Tynn: off this computer only; it stays in Tynn with its files here, they are told so, and it can be mounted again (Tynn #1832)', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        const asked = await here.asksLeaving();
        expect(asked).toMatchObject({ outcome: 'delete', inTynn: true, note: 'It stays in Tynn and its files stay here, so the owner of this computer can mount it again.' });
        expect(asked).not.toHaveProperty('everyone');
        expect(asked.removes.join()).not.toMatch(/Tynn, archived|trash/);
        expect(asked.keeps).toEqual(expect.arrayContaining(['the agent in Tynn', '.agents/atlas/ (every file)']));
        expect(await here.leaves()).toMatchObject({ ok: true, plan: { inTynn: true } });
        expect(here.here()).toBe(false);
        expect(t.agent().status).toBe('active');
        expect(t.archivals()).toEqual([]);
        expect(here.waits(), 'nothing is owed to Tynn').toBeNull();
        expect(t.live(), 'this computer’s key of it is taken back').toEqual([]);
        expect(existsSync(folder())).toBe(true);
        expect(await inTrash()).toEqual([]);
        expect((await here.list()).files).toEqual(['atlas', 'bolt']);
        await here.mount();
        expect(await here.start()).toEqual(['tynn']);
        expect(t.agents).toHaveLength(1);
    });
    it('a file in use: nothing is deleted, archived or taken back, and the person reads why', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        here.broken.trash = '.agents/atlas could not be moved to .trash: a file in it is in use (EBUSY).';
        expect(await here.delete()).toEqual({ ok: false, reason: 'atlas is stopped but was not deleted. .agents/atlas could not be moved to .trash: a file in it is in use (EBUSY).' });
        expect(here.here()).toBe(true);
        expect(existsSync(folder())).toBe(true);
        expect(t.agent().status).toBe('active');
        expect(t.live()).toEqual(['key-1']);
        expect(await here.start()).toEqual(['tynn']);
    });
    it('the archive cannot be written down: it stays, with its files where they were', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        here.broken.list = true;
        expect(await here.delete()).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas stays here: .*archived in Tynn/) });
        expect(here.here()).toBe(true);
        expect(await readFile(join(folder(), 'notes', 'one.md'), 'utf8')).toBe('A note.\n');
        expect(await inTrash()).toEqual([]);
        expect(t.agent().status).toBe('active');
        expect(t.live()).toEqual(['key-1']);
    });
    it('it cannot be taken off the list: it stays, with its files, nothing is archived, and its next start has Tynn’s tools', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        here.broken.agents = true;
        expect(await here.delete()).toEqual({ ok: false, reason: 'atlas stays here: Genie could not take it off this computer’s list. ENOSPC Its Tynn key here is taken back, and it gets a new one at its next start.' });
        expect(here.here()).toBe(true);
        expect(await readFile(join(folder(), 'notes', 'one.md'), 'utf8')).toBe('A note.\n');
        expect(await inTrash()).toEqual([]);
        here.broken.agents = false;
        await here.look();
        await here.restart();
        expect(here.here()).toBe(true);
        expect(t.archivals()).toEqual([]);
        expect(await here.written()).not.toContain('remote-1');
        expect(await here.start()).toEqual(['tynn']);
        expect(t.live(), 'the one it had is taken back').toEqual(['key-2']);
        expect(t.agents).toHaveLength(1);
    });
    it('...nor can the archive be taken back then: it is not sent all the same, and it is taken back later', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        here.broken.agents = true; here.broken.listAfter = 1;
        expect(await here.delete()).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas stays here/) });
        expect(existsSync(folder())).toBe(true);
        expect(await here.written()).toContain('remote-1');
        expect(here.waitingFor()).toHaveLength(1);
        here.broken.listAfter = null;
        await here.fire();
        expect(await here.written()).not.toContain('remote-1');
        expect(t.archivals()).toEqual([]);
        expect(t.agent().status).toBe('active');
    });
    it('it is off the list, and the workspace’s next default agent cannot be written down: it is deleted as asked', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        expect(here.registry.workspace('ws')?.defaultAgentId).toBe(here.registry.agentsOf('ws')[0]!.id);
        here.broken.workspaces = true;
        expect(await here.delete()).toMatchObject({ ok: true });
        here.broken.workspaces = false;
        expect(here.here()).toBe(false);
        expect(existsSync(folder())).toBe(false);
        expect(t.agent().status).toBe('archived');
        expect(t.live()).toEqual([]);
    });
    it('Tynn away: it is gone here, the question said that it waits, and it is archived once when Tynn is back, also after a restart', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.away = true;
        expect(await here.asks()).toMatchObject({ everyone: true, note: expect.stringMatching(/does not answer now.*cancel/) });
        await here.delete();
        expect(here.waits()).toBe('no-answer');
        expect(await here.list()).toMatchObject({ files: ['bolt'], inTynn: [] });
        expect(here.waitingFor()).toHaveLength(1);
        await here.restart();
        expect(here.waits()).toBe('no-answer');
        t.away = false;
        await here.fire();
        expect(t.agent().status).toBe('archived');
        expect(t.archivals()).toHaveLength(1);
        expect(here.waits()).toBeNull();
    });
    it('a lost answer: the very same change again, and Tynn counts it once', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.loseAnswer = true;
        await here.delete();
        await here.fire().catch(() => {});
        expect(t.agent()).toMatchObject({ status: 'archived', revision: 1 });
        expect(new Set(t.archivals().map((c) => c.body.change_id)).size).toBe(1);
        expect(here.waits()).toBeNull();
    });
    it('a lost answer, and somebody restored it meanwhile: it is not archived a second time', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.loseAnswer = true;
        await here.delete();
        t.agent().status = 'active'; t.agent().revision++;
        await here.look();
        expect(t.agent().status).toBe('active');
        expect(here.waits()).toBeNull();
    });
    it('signed out: it waits for the account that deleted it, and another one’s sign-in does not send it', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.signedIn = false;
        expect(await here.asks()).toMatchObject({ note: expect.stringMatching(/Nobody is signed in/) });
        await here.delete();
        expect(here.waits()).toBe('signed-out');
        t.signedIn = true; t.user = 'user-8';
        await here.look();
        expect(t.agent().status).toBe('active');
        t.user = 'user-7';
        await here.look();
        expect(t.agent().status).toBe('archived');
    });
    it('a person who may not: the question says it is this computer’s alone, and nothing waits', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.maintainer = false;
        const asked = await here.asks();
        expect(asked).not.toHaveProperty('everyone');
        expect(asked.note).toMatch(/on this computer only/);
        await here.delete();
        expect(here.here()).toBe(false);
        expect(here.waits()).toBeNull();
        t.maintainer = true;
        await here.look();
        expect(t.agent().status).toBe('active');
    });
    it('...and one who learns it only when it is sent reads it on its row', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.mount();
        t.away = true; await here.delete();
        t.away = false; t.maintainer = false;
        await here.look();
        expect(here.waits()).toBe('not-allowed');
        expect(await here.settle('dismiss')).toEqual({ ok: true });
        expect(here.waits()).toBeNull();
    });
    it('an agent that never had a place in Tynn: deleted here, and Tynn is told nothing', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false; await here.mount(); t.signedIn = true; t.forget();
        expect(await here.asks()).not.toHaveProperty('note');
        await here.delete();
        expect(t.calls.filter((c) => c.method !== 'GET')).toEqual([]);
        expect(here.waits()).toBeNull();
        await here.restart();
        expect(t.agents, 'nor by the sign-in after it').toEqual([]);
    });
});

describe('a Tynn that cannot restore', () => {
    const waiting = async () => { const t = tynnStandIn(), here = await computer(t); t.revisions = false; await here.mount(); await here.delete(); return { t, here }; };
    it('is sent nothing: the question says it waits, and its row does', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.revisions = false; await here.mount();
        expect(await here.asks()).toMatchObject({ everyone: true, note: expect.stringMatching(/cannot restore an agent yet.*cancel/) });
        await here.delete();
        expect(t.archivals()).toEqual([]);
        expect(t.agent().status).toBe('active');
        expect(here.waits()).toBe('cannot-restore');
    });
    it('while it waits it does not come back here: not by a restart, a sign-in, nor by its files', async () => {
        const { t, here } = await waiting();
        await here.restart();
        await here.look();
        // A pull brings the folder again.
        await mkdir(folder(), { recursive: true }); await writeFile(join(folder(), 'AGENT.md'), 'atlas\n');
        expect(here.here()).toBe(false);
        expect(await here.list()).toEqual({ files: ['bolt'], inTynn: [], archived: [] });
        expect(here.waits()).toBe('cannot-restore');
        expect(t.live()).toEqual([]);
    });
    it('archives it once Tynn can', async () => {
        const { t, here } = await waiting();
        t.revisions = true;
        await here.fire();
        expect(t.agent().status).toBe('archived');
        expect(here.waits()).toBeNull();
        expect((await here.list()).archived).toEqual(['atlas']);
    });
    it('Cancel: nothing is sent any more, its files are back, and one click mounts it', async () => {
        const { t, here } = await waiting();
        expect(await here.settle('keep')).toEqual({ ok: true });
        t.revisions = true;
        await here.restart();
        expect(t.archivals()).toEqual([]);
        expect(await readFile(join(folder(), 'notes', 'one.md'), 'utf8')).toBe('A note.\n');
        expect((await here.list()).files).toEqual(['atlas', 'bolt']);
        expect(await here.mount()).toMatchObject({ ok: true });
        expect(await here.start()).toEqual(['tynn']);
        expect(t.agents).toHaveLength(1);
    });
    it('Cancel over a folder that is there again: that one stays as it is', async () => {
        const { here } = await waiting();
        await mkdir(folder(), { recursive: true }); await writeFile(join(folder(), 'AGENT.md'), 'Somebody else’s.\n');
        expect(await here.settle('keep')).toEqual({ ok: true });
        expect(await readFile(join(folder(), 'AGENT.md'), 'utf8')).toBe('Somebody else’s.\n');
        expect(await inTrash()).toContain('.agents/atlas');
    });
    it('the same name made here again: it is that agent, and it is not archived', async () => {
        const { t, here } = await waiting();
        expect(await here.create()).toMatchObject({ ok: true });
        t.revisions = true;
        await here.restart();
        expect(t.agent().status).toBe('active');
        expect(t.archivals()).toEqual([]);
        expect(here.waits()).toBeNull();
        expect(await here.start()).toEqual(['tynn']);
    });
    it.each(['made', 'mounted'] as const)('the same name %s by somebody who may not use the owner’s Tynn: refused in a sentence, and the archive goes on (Tynn #1832)', async (how) => {
        const { t, here } = await waiting(), was = here.waits();
        expect(was, 'CONTROL: it waits').not.toBeNull();
        if (how === 'mounted') { await mkdir(folder(), { recursive: true }); await writeFile(join(folder(), 'AGENT.md'), 'Put here by hand.\n'); }
        const no = { ok: false, reason: 'An agent named atlas is being archived. The owner of this computer decides about that first.' };
        expect(how === 'made' ? await here.create('Atlas', true) : await here.mount('atlas', true)).toEqual(no);
        expect(here.here(), 'not on this computer').toBe(false);
        expect(existsSync(folder()), 'nothing was written').toBe(how === 'mounted');
        expect(here.waits()).toBe(was);
        // Another name is nobody's.
        expect(await here.create('cobalt', true)).toMatchObject({ ok: true });
        t.revisions = true;
        await here.restart();
        expect(t.agents.find((a) => a.name === 'atlas')?.status).toBe('archived');
    });
    it.each(['Tynn was there at the delete', 'it was not'])('somebody set it up elsewhere before the archive is sent (%s): not archived, the person decides', async (how) => {
        const t = tynnStandIn(), here = await computer(t);
        t.revisions = false; await here.mount();
        t.away = how === 'it was not';
        t.clock += 60_000; await here.delete();
        t.away = false; t.clock += 60_000;
        t.mint(t.agent(), 'user-9');
        t.revisions = true;
        await here.look();
        expect(t.agent().status).toBe('active');
        expect(here.waits()).toBe('used-again');
        await here.restart();
        expect(here.waits(), 'and it stays so').toBe('used-again');
        expect(await here.settle('archive')).toEqual({ ok: true });
        expect(t.agent().status).toBe('archived');
        expect(here.waits()).toBeNull();
    });
    it('no key and no secret is in what is written down', async () => {
        const { here } = await waiting();
        expect(await here.written()).toContain('remote-1');
        expect(await here.written()).not.toMatch(/rpk_/);
    });
});

describe('Restore', () => {
    const archived = async () => { const t = tynnStandIn(), here = await computer(t); await here.mount(); await here.delete(); return { t, here }; };
    it('brings it back in Tynn and its files here; mounting stays its own click', async () => {
        const { t, here } = await archived();
        expect(await here.restore()).toEqual({ ok: true });
        expect(t.agent().status).toBe('active');
        expect(await readFile(join(folder(), 'notes', 'one.md'), 'utf8')).toBe('A note.\n');
        expect(here.here()).toBe(false);
        expect(await here.list()).toEqual({ files: ['atlas', 'bolt'], inTynn: [], archived: [] });
        await here.mount();
        expect(await here.start()).toEqual(['tynn']);
        expect(t.agents).toHaveLength(1);
    });
    it('never writes over a folder that is there', async () => {
        const { here } = await archived();
        await mkdir(folder(), { recursive: true }); await writeFile(join(folder(), 'AGENT.md'), 'Somebody else’s.\n');
        expect(await here.restore()).toEqual({ ok: true });
        expect(await readFile(join(folder(), 'AGENT.md'), 'utf8')).toBe('Somebody else’s.\n');
        expect(existsSync(join(folder(), 'notes'))).toBe(false);
        expect(await inTrash()).toContain('.agents/atlas');
    });
    it('no answer, or a person who may not: said, and nothing has changed here', async () => {
        const { t, here } = await archived();
        t.away = true;
        expect(await here.restore()).toEqual({ ok: false, reason: 'Tynn did not answer. Try again.' });
        expect(await here.looked(), 'the list is told that Tynn did not say').toMatchObject({ unanswered: true });
        t.away = false;
        expect(await here.looked()).not.toHaveProperty('unanswered');
        t.maintainer = false;
        expect(await here.looked(), 'it said no').not.toHaveProperty('unanswered');
        expect(await here.restore()).toMatchObject({ ok: false, reason: expect.stringMatching(/may not change its agents/) });
        t.signedIn = false;
        expect(await here.restore()).toMatchObject({ ok: false, reason: expect.stringMatching(/Sign in to Tynn/) });
        expect(existsSync(folder())).toBe(false);
        expect(t.agent().status).toBe('archived');
    });
    it('a lost answer, pressed again: it is back, and that is the end of it', async () => {
        const { t, here } = await archived();
        t.loseAnswer = true;
        expect(await here.restore()).toMatchObject({ ok: false });
        expect(await here.restore()).toEqual({ ok: true });
        expect(existsSync(folder())).toBe(true);
        expect(t.agent().status).toBe('active');
    });
    it('an agent of an archived name made here has no Tynn tools and its row can restore it; then it has them at its next idle', async () => {
        const { t, here } = await archived();
        expect(await here.create()).toMatchObject({ ok: true, note: expect.stringMatching(/archived in Tynn/) });
        expect(await here.start()).toEqual([]);
        expect((await here.list()).archived).toEqual(['atlas']);
        expect(await here.restore()).toEqual({ ok: true });
        expect(here.says()).toBeNull();
        expect(await here.names(), 'a running one restarts for them').toEqual([(await here.registry.agentsOf('ws'))[0]!.id]);
        expect(await here.start()).toEqual(['tynn']);
        expect(t.agents).toHaveLength(1);
    });
    it('a second person sees it under Archived and restores it, with no files of it on their computer', async () => {
        const { t } = await archived();
        t.user = 'user-8';
        const first = ws; ws = join(dir, 'theirs');
        const theirs = await computer(t, 'their-home');
        await rm(folder(), { recursive: true });
        expect((await theirs.list()).archived).toEqual(['atlas']);
        expect(await theirs.restore()).toEqual({ ok: true });
        expect(await theirs.list()).toMatchObject({ files: ['bolt'], inTynn: ['atlas'], archived: [] });
        ws = first;
    });
    it('a Tynn that cannot restore offers none', async () => {
        const { t, here } = await archived();
        t.revisions = false;
        expect((await here.list()).archived).toEqual([]);
    });
});

describe('an agent made or mounted before the sign-in', () => {
    it('is finished by the sign-in also after Genie was started again, with nothing running', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        await here.create('cobalt'); await here.mount('bolt');
        await here.restart();
        expect(here.says('cobalt')).toMatch(/when you sign in/);
        expect(t.agents).toEqual([]);
        t.signedIn = true;
        await here.look();
        expect(t.agents.map((a) => a.name).sort()).toEqual(['bolt', 'cobalt']);
        expect(here.says('cobalt')).toBeNull();
        await here.restart(); await here.look();
        expect(t.live(), 'one key each, once').toHaveLength(2);
    });
    it('started meanwhile without its tools: the same', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        await here.create('cobalt');
        expect(await here.start('cobalt')).toEqual([]);
        await here.restart();
        t.signedIn = true;
        await here.look();
        expect(t.agents.map((a) => a.name)).toEqual(['cobalt']);
    });
    it('the list of them cannot be read for a while: those in it are not lost by the next mount', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        await here.create('cobalt');
        here.broken.mounts = true;
        await here.restart();
        await here.mount('bolt');
        expect(await here.unfinished(), 'never written over unread').toEqual(['cobalt']);
        here.broken.mounts = false;
        await here.look();
        await written();
        expect(await here.unfinished()).toEqual(['bolt', 'cobalt']);
        await here.restart();
        t.signedIn = true;
        await here.look();
        expect(t.agents.map((a) => a.name).sort()).toEqual(['bolt', 'cobalt']);
    });
    it('one that has its key while the list cannot be read is off it once it can', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        await here.create('cobalt');
        here.broken.mounts = true;
        await here.restart();
        t.signedIn = true;
        expect(await here.start('cobalt')).toEqual(['tynn']);
        here.broken.mounts = false;
        await here.look();
        await written();
        expect(await here.unfinished()).toEqual([]);
        expect(t.live()).toHaveLength(1);
    });
    it('one that nobody mounted since the upgrade is not registered by it', async () => {
        const t = tynnStandIn(), here = await computer(t);
        await here.registry.register({ workspaceId: 'ws', provider: 'claude', name: 'atlas', instructions: '.agents/atlas/AGENT.md' });
        await here.restart(); await here.look();
        expect(t.agents).toEqual([]);
    });
    it('unmounted before the sign-in: it is not registered either', async () => {
        const t = tynnStandIn(), here = await computer(t);
        t.signedIn = false;
        await here.mount(); await here.unmount();
        t.signedIn = true;
        await here.restart(); await here.look();
        expect(t.agents).toEqual([]);
    });
});

describe('what a Delete moves to .trash', () => {
    it('is all of it or nothing, and comes back whole', async () => {
        if (!trash) throw new Error('nothing moves it yet');
        await computer(tynnStandIn());
        const moved = await trash.moveToTrash(ws, ['.agents/atlas', '.ai/handoff/atlas.md']);
        expect(moved.ok).toBe(true);
        expect(await inTrash()).toEqual(['.agents/atlas']);
        if (moved.ok) await moved.undo();
        expect(await readFile(join(folder(), 'notes', 'one.md'), 'utf8')).toBe('A note.\n');
        expect(await inTrash()).toEqual([]);
    });
    it('the newest of two is the one that comes back', async () => {
        if (!trash) throw new Error('nothing moves it yet');
        await computer(tynnStandIn());
        await trash.moveToTrash(ws, ['.agents/atlas'], () => 1_000);
        await mkdir(folder(), { recursive: true }); await writeFile(join(folder(), 'AGENT.md'), 'The second.\n');
        await trash.moveToTrash(ws, ['.agents/atlas'], () => 2_000);
        expect(await trash.putBackFromTrash(ws, ['.agents/atlas'])).toBeNull();
        expect(await readFile(join(folder(), 'AGENT.md'), 'utf8')).toBe('The second.\n');
    });
    it.runIf(process.platform === 'win32')('a file held open on Windows: said, and everything is where it was', async () => {
        if (!trash) throw new Error('nothing moves it yet');
        await computer(tynnStandIn());
        const { spawn } = await import('node:child_process');
        // A process whose current folder it is holds it, as a terminal opened there does.
        const holder = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1000)'], { cwd: folder(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        await new Promise((ready) => holder.stdout.once('data', ready));
        try {
            expect(await trash.moveToTrash(ws, ['.agents/atlas'])).toEqual({ ok: false, reason: expect.stringMatching(/^\.agents\/atlas could not be moved to \.trash: a file in it is in use/) });
            expect(existsSync(join(folder(), 'notes', 'one.md'))).toBe(true);
            expect(await inTrash()).toEqual([]);
        } finally { const gone = new Promise((done) => holder.once('exit', done)); holder.kill(); await gone; }
    }, 30_000);
});
