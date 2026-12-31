import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentShutdownDrain } from '../src/core/agent-shutdown-drain.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { resolveAddress } from '../src/core/inbox.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import type { StartRefused } from '../src/core/start-refused.js';
import type { StartWhy } from '../src/core/start-why.js';
import { ComesBack } from '../src/main/comes-back.js';
import { applyPersonalFeatureAction } from '../src/main/feature-personal.js';
import { deliverKeptOnNextRun } from '../src/main/flow-runner.js';
import { hostAgentWake, wireHostMailWake } from '../src/main/host-mail-wake.js';
import { helperAt } from '../src/main/host-plan-keepalive.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { Registry } from '../src/main/registry.js';
import { nudgeOnRoster } from '../src/main/scheduled-nudge.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { startForWork } from '../src/main/start-on-demand.js';
import { StoppedByPerson } from '../src/main/stopped-by-person.js';
import { Store } from '../src/main/store.js';
import { rmHome } from './helpers/mail.js';
import { processTable } from './support/process-table.js';

/**
 * AN AGENT THE PERSON STOPPED STAYS STOPPED (Tynn #1771; the owner: "I need a stop agent button in the dashboard so I don't have to go
 * to every agent's settings page just to stop a rogue agent"). Mail, a schedule and a flow each started a stopped agent again, so a rogue
 * one was back within a minute. Now only the person starts it: what came meanwhile is kept, and it gets it then. The host, the mail, the
 * roster and the chats are the real ones; only the provider's process is made up.
 */
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

async function home() {
    const dir = await mkdtemp(join(tmpdir(), 'stopped-by-person-')), store = new Store(dir);
    const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' }), other = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'other' });
    await store.writeWorkspaces([{ id: 'ws', path: dir }]);
    await store.writeAgents([atlas, other]);
    cleanups.push(async () => { await rmHome(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    return { dir, store, atlas, other };
}
type Home = Awaited<ReturnType<typeof home>>;

/** One Genie on that home. */
async function genie({ dir, store, atlas, other }: Home, options: { refuse?: () => StartRefused | null; tree?: ProcessTree; starts?: () => void; stops?: () => Promise<unknown> } = {}) {
    const said: string[] = [], log: string[] = [], runs: { id: AgentId; prompts: string[]; events: DriverEvents }[] = [];
    const driverFor: DriverFor = (record) => ((o) => {
        const run = { id: record.id, prompts: [] as string[], events: o.events };
        runs.push(run);
        return { start: () => { options.starts?.(); }, ...(options.stops ? { stop: options.stops } : {}), prompt: (content: unknown) => { run.prompts.push(typeof content === 'string' ? content : JSON.stringify(content)); }, kill: () => {}, cliSessionId: null };
    }) as SessionDriverFactory;
    const registry = new HostRegistry(store);
    await registry.refresh();
    const settings = await SettingsStore.open(dir), marks = StoppedByPerson.open(dir, (line) => { said.push(line); });
    const host = new SessionHost({ userData: dir, driverFor, processTree: options.tree ?? noProcessTree, stopGraceMs: 20 });
    const rows = new Registry(store); await rows.load({ name: 'this', healthy: true });
    rows.setProbe((id) => host.probe(id)); rows.setStoppedByPerson((id) => marks.has(id)); rows.setEnding((id) => host.endingOf(id));
    const inbox = await InboxStore.open(dir, undefined, (id) => (marks.has(id) ? { stoppedByPerson: true } : host.probe(id)));
    const drain = new AgentShutdownDrain({ agents: () => [], notify: () => undefined, hold: () => undefined, release: () => undefined, end: () => undefined, restart: () => undefined } as never);
    const back = new ComesBack({ host, lists: store, drain: () => drain, find: (id) => registry.find(id), start: async (r) => host.start(r, dir), goOn: 'GO ON', say: (l) => { said.push(l); }, log: (l) => { log.push(l); }, changed: () => undefined, marks });
    const start = async (record: AgentRecord, _cwd: string, how?: { why?: StartWhy }) => back.startedHere(record.id, how?.why, () => options.refuse?.() ?? host.start(record, dir, how));
    const stoppedByPerson = (id: string) => marks.has(id);
    const off = wireHostMailWake({ inbox, host, startSession: start, registry, settings, osaDir: dir, log: (l) => log.push(l), stoppedByPerson });
    const wake = hostAgentWake({ host: { probe: (id) => host.probe(id), start }, registry, settings, osaDir: dir, stoppedByPerson });
    const nudge = (text: string, task = 'nightly check') => nudgeOnRoster({
        resolve: (a) => resolveAddress(a, registry.listAgents(), registry.workspaceSlugs()), deliver: (id, t, by) => host.deliver(id, t, by), wake, keep: (id, t, by) => host.keepFlowPrompt(id, t, by),
    }, atlas.id, text, task);
    const offKept = deliverKeptOnNextRun({
        session: (id: string) => host.probe(id as AgentId), subscribe: (l: (id: AgentId) => void) => host.subscribe(l),
        deliverKept: (id: string, only: (by: string | null) => boolean) => host.deliverOwed(id as AgentId, undefined, only),
    } as never);
    let ended = false;
    const end = async () => { if (ended) return; ended = true; off(); offKept(); await host.stopAll(); await host.settled(); };
    cleanups.push(end);
    const given = async (id = atlas.id) => {
        for (let i = 0; i < 6; i += 1) { runs.filter((r) => r.id === id).at(-1)?.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); await host.settled(); await settle(); }
        return runs.filter((r) => r.id === id).flatMap((r) => r.prompts).join('\n');
    };
    return {
        dir, host, inbox, registry, marks, back, said, log, runs, start, wake, nudge, end, given,
        row: (id = atlas.id) => rows.snapshot().agents.find((a) => a.id === id)!,
        running: (id = atlas.id) => host.probe(id)?.running === true,
        started: (id = atlas.id) => runs.filter((r) => r.id === id).length,
        mail: (text: string) => inbox.send({ from: other.id, to: atlas.id, text }),
        async stop() { await start(atlas, dir); expect(host.probe(atlas.id)?.running).toBe(true); back.stopForPerson(atlas.id); await host.ended(atlas.id); await settle(); expect(host.probe(atlas.id)?.running === true).toBe(false); },
    };
}
const times = (text: string, all: string) => all.split(text).length - 1;

describe('nothing but the person starts an agent the person stopped', () => {
    it('mail starts nothing and stays unread; the person starts it, and it gets that mail once', async () => {
        const h = await home(), g = await genie(h);
        await g.stop();
        await g.mail('the build is red');
        await settle();
        expect([g.running(), g.started(), g.inbox.unread(h.atlas.id).map((m) => m.text)]).toEqual([false, 1, ['the build is red']]);
        expect(g.log.join('\n')).toMatch(/a notice for atlas waits: the person stopped it/);
        await g.start(h.atlas, g.dir, { why: 'restart' });
        await expect.poll(() => g.given(), { timeout: 8_000 }).toContain('the build is red');
        expect([g.running(), g.marks.has(h.atlas.id)]).toEqual([true, false]);
    });

    it('CONTROL: one stopped by Genie itself is started for its mail, as before', async () => {
        const h = await home(), g = await genie(h);
        await g.start(h.atlas, g.dir);
        g.host.stop(h.atlas.id); await g.host.ended(h.atlas.id);
        await g.mail('the build is red');
        await expect.poll(() => g.started(), { timeout: 5_000 }).toBe(2);
        expect(g.row().stoppedByYou).toBeUndefined();
    });

    it('a restart of Genie changes nothing: it stays stopped, its row says who stopped it, and its mail still waits', async () => {
        const h = await home(), first = await genie(h);
        await first.stop();
        expect(first.row()).toMatchObject({ state: 'stopped', stoppedByYou: true });
        await first.end();
        const next = await genie(h);
        expect(next.row()).toMatchObject({ state: 'stopped', stoppedByYou: true });
        await next.mail('are you there?');
        await settle();
        expect([next.running(), next.started()]).toEqual([false, 0]);
    });

    it('a schedule’s nudge starts nothing; the newest one of each task is kept, and it gets that when the person starts it', async () => {
        const h = await home(), g = await genie(h);
        await g.stop();
        expect(await g.nudge('look at the queue, 1')).toEqual({ ok: false, kept: true, reason: expect.stringMatching(/the person stopped it/) });
        await g.nudge('look at the queue, 2'); await g.nudge('count the tickets', 'weekly count');
        await settle();
        expect([g.running(), g.started()]).toEqual([false, 1]);
        await g.start(h.atlas, g.dir);
        await expect.poll(() => g.given(), { timeout: 8_000 }).toContain('look at the queue, 2');
        const all = await g.given();
        expect([times('look at the queue, 1', all), times('look at the queue, 2', all), times('count the tickets', all)]).toEqual([0, 1, 1]);
    });

    it('a flow is told no by the one rule every sender of work shares; the person’s message, which does not ask it, is not', async () => {
        const h = await home(), started: string[] = [];
        const ports = { probe: () => null, start: (r: AgentRecord) => { started.push(r.name); return { ok: true as const }; }, cwdFor: () => h.dir, startRefusal: () => null };
        expect(await startForWork({ ...ports, stoppedByPerson: () => true }, h.atlas)).toEqual({ ok: false, reason: expect.stringMatching(/the person stopped it/) });
        expect(started).toEqual([]);
        expect([await startForWork({ ...ports, stoppedByPerson: () => false }, h.atlas), await startForWork(ports, h.atlas), started]).toEqual([{ ok: true, started: true }, { ok: true, started: true }, ['atlas', 'atlas']]);
    });

    it('a start of Genie’s own (a sign-in, a switch of the account) does not bring it back either', async () => {
        const h = await home(), g = await genie(h);
        await g.stop();
        for (const why of ['signed-in', 'account-move', 'boot-restore'] as const) expect(await g.start(h.atlas, g.dir, { why }), why).toMatchObject({ ok: false, reason: expect.stringMatching(/the person stopped it/) });
        expect([g.running(), g.started(), g.marks.has(h.atlas.id)]).toEqual([false, 1, true]);
    });

    it('the person’s own mail to it, from the AgentInbox, starts it and brings what waited; one that was not sent leaves it stopped, and so does putting its question aside', async () => {
        const h = await home(), g = await genie(h);
        await g.stop();
        await g.mail('the build is red');
        // Genie writes this in the person’s name when a question is put aside: nobody wrote to the agent.
        await g.inbox.send({ from: 'human', to: h.atlas.id, text: 'Which order?: dismissed by the person, without an answer.' }); await settle();
        const services = { inbox: g.inbox, mailRefusal: () => null, resolveAddress: () => ({ kind: 'one', id: h.atlas.id }), personWrites: (id: string) => { g.marks.clear(id); return () => { g.marks.mark(id); }; } };
        const write = (text: string, inbox: unknown = g.inbox) => applyPersonalFeatureAction({ ...services, inbox } as never, { kind: 'inbox.send', to: h.atlas.id, text } as never, {} as never, {} as never, {} as never, 'host' as never);
        await expect(write('see this file', { send: () => Promise.reject(new Error('the disk is full')) })).rejects.toThrow('the disk is full'); await g.mail('still red'); await settle();
        expect([g.running(), g.marks.has(h.atlas.id)]).toEqual([false, true]);
        await write('go on, please');
        await expect.poll(() => g.given(), { timeout: 8_000 }).toContain('go on, please');
        expect([await g.given(), g.marks.has(h.atlas.id)]).toEqual([expect.stringContaining('the build is red'), false]);
    });

    it('a start by the person that is refused leaves it as it was: its mail does not start it afterwards', async () => {
        const h = await home(); let refuse = false;
        const g = await genie(h, { refuse: () => (refuse ? { ok: false, reason: 'Claude Code is not installed.' } : null) });
        await g.stop();
        refuse = true;
        expect(await g.start(h.atlas, g.dir)).toMatchObject({ ok: false });
        refuse = false;
        await g.mail('hello?'); await settle();
        expect([g.running(), g.marks.has(h.atlas.id)]).toEqual([false, true]);
    });

    it('every start for work in genie-host asks whether the person stopped it', () => {
        const source = readFileSync(join(process.cwd(), 'src/main/genie-host.ts'), 'utf8'), asks: [string, boolean][] = [];
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) { for (const n of node) walk(n); return; }
            if (typeof node !== 'object' || node === null) return;
            const n = node as { type?: string; callee?: { name?: string }; arguments?: { properties?: { key?: { name?: string } }[] }[] };
            if (n.type === 'CallExpression' && ['startForWork', 'hostAgentWake', 'wireHostMailWake', 'wireHostPlanKeepalive'].includes(n.callee?.name ?? '')) asks.push([n.callee!.name!, n.arguments?.[0]?.properties?.some((p) => p.key?.name === 'stoppedByPerson') === true]);
            for (const v of Object.values(node)) walk(v);
        };
        walk(parseAst(source, { lang: 'ts' } as never));
        expect(asks.map(([name]) => name).sort()).toEqual(['hostAgentWake', 'startForWork', 'wireHostMailWake', 'wireHostPlanKeepalive']);
        expect(asks.filter(([, asked]) => !asked)).toEqual([]);
    });
});

describe('whoever writes to it knows', () => {
    it('the sender gets Genie’s automatic reply once per message, and the mail is kept', async () => {
        const h = await home(), g = await genie(h);
        await g.stop();
        const sent = await g.mail('I need your decision.');
        expect(sent.pauseNotice).toMatch(/^Automatic reply from Genie: the person stopped this agent/);
        const reply = g.inbox.stored.filter((m) => m.automaticReply !== undefined);
        expect(reply).toEqual([expect.objectContaining({ from: h.atlas.id, text: sent.pauseNotice, automaticReply: { kind: 'stopped', inReplyTo: sent.id } })]);
        expect(reply[0]!.text).toMatch(/kept.*starts it again/);
        expect(reply[0]!.text).not.toMatch(/paused/);
    });

    it('one that wrote before the stop and waits for an answer reads it as stopped by the person, not as on its way', () => {
        const at = (stopped: boolean) => helperAt({ host: { probe: () => null } as never, known: () => 'here', asked: () => false, toCome: () => true, stoppedByPerson: () => stopped }, 'agent_x' as AgentId);
        expect([at(true), at(false)]).toEqual(['stopped', 'works']);
    });
});

describe('it is over when its programs are', () => {
    it('one of them does not end: the row says which, and Stop pressed again ends it', async () => {
        const t = processTable(process.pid), h = await home(), g = await genie(h, { tree: t.tree, starts: () => { t.spawn(970_001, process.pid, 'claude.exe'); t.spawn(970_002, 970_001, 'node.exe'); } });
        await g.start(h.atlas, g.dir);
        t.unkillable(970_002);
        expect(g.back.stopForPerson(h.atlas.id)).toBe(true);
        expect(g.row()).toMatchObject({ state: 'stopped', ending: {} });
        await g.host.ended(h.atlas.id); await settle();
        expect(g.row()).toMatchObject({ state: 'stopped', stoppedByYou: true, ending: { left: 'node.exe (970002)' } });
        t.killable(970_002);
        expect(g.back.stopForPerson(h.atlas.id)).toBe(true);
        await expect.poll(() => g.row().ending, { timeout: 5_000 }).toBeUndefined();
        expect([t.alive(970_001), t.alive(970_002), g.back.stopForPerson(h.atlas.id)]).toEqual([false, false, false]);
    });

    it('its provider never says that it has ended: Genie ends the programs itself, so a stop always has an end', async () => {
        const t = processTable(process.pid), h = await home(), g = await genie(h, { tree: t.tree, stops: () => new Promise(() => undefined), starts: () => { t.spawn(971_001, process.pid, 'claude.exe'); } });
        await g.start(h.atlas, g.dir);
        g.back.stopForPerson(h.atlas.id);
        await expect.poll(() => g.row().ending, { timeout: 6_000 }).toBeUndefined();
        expect([t.alive(971_001), g.row().state]).toEqual([false, 'stopped']);
    });

    it('while its helpers work: it is stopped with them, and what comes of them afterwards starts nothing', async () => {
        const h = await home(), g = await genie(h);
        await g.start(h.atlas, g.dir);
        const run = g.runs[0]!, task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
        const helper = { taskId: 'a336841d170a4a15b', toolUseId: 'toolu_sub', taskType: 'local_agent', description: 'Fix the links', ambient: false, isBackgrounded: true };
        run.events.onUpdate?.({ sessionUpdate: 'tool_call', toolCallId: 'toolu_sub', name: 'Agent', title: 'Agent', kind: 'other', status: 'completed', rawInput: { description: 'Fix the links', run_in_background: true } } as never);
        run.events.onUpdate?.(task({ event: 'started', ...helper }) as never);
        run.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
        await expect.poll(() => g.host.probe(h.atlas.id)?.background).toBe(1);
        g.back.stopForPerson(h.atlas.id); await g.host.ended(h.atlas.id);
        run.events.onUpdate?.(task({ event: 'ended', ...helper, status: 'completed' }) as never);
        await g.mail('are you done?'); await settle();
        expect([g.running(), g.started(), g.row().state, g.row().stoppedByYou]).toEqual([false, 1, 'stopped', true]);
    });
});

describe('the mark on disk', () => {
    it('none, or one that cannot be read, is nobody: every agent behaves as before, and the second is said', async () => {
        const { dir } = await home(), said: string[] = [];
        expect(StoppedByPerson.open(dir, (l) => { said.push(l); }).has('agent_x')).toBe(false);
        expect(said).toEqual([]);
        const marks = StoppedByPerson.open(dir); marks.mark('agent_x'); marks.mark('agent_y'); marks.clear('agent_y');
        const again = StoppedByPerson.open(dir);
        expect([again.has('agent_x'), again.has('agent_y')]).toEqual([true, false]);
        writeFileSync(join(dir, 'stopped-by-person.json'), '{ half');
        expect(StoppedByPerson.open(dir, (l) => { said.push(l); }).has('agent_x')).toBe(false);
        expect(said).toHaveLength(1);
    });
});
