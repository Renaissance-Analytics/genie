import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { AgentShutdownDrain } from '../src/core/agent-shutdown-drain.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { ComesBack } from '../src/main/comes-back.js';
import { SessionHost } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';

/**
 * AN UPDATE WHILE HELPERS HOLD A MOVE TO ANOTHER ACCOUNT (Tynn #1542 with #1535). During the update nothing starts and nothing is sent; a move
 * waits for helpers at work. So the held move does not begin in the update, is still there when that is called off, and after it the agent
 * starts on the new account with what it had at work. The host, the wait, the lists and the chats are the real ones; only the provider's
 * process is made up.
 */
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');
const HELPER = 'a336841d170a4a15b';
/** The conversation both runs are of: helpers live in it, so an agent without one is not asked for any. */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': { taskId: HELPER, toolUseId: 'toolu_sub', ...payload } } });
const begins = task({ event: 'started', taskType: 'local_agent', description: 'Fix the links', ambient: false });
const done = task({ event: 'ended', status: 'completed', summary: 'Done.' });
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

let dir: string, hosts: SessionHost[], drains: AgentShutdownDrain[], atlas: AgentRecord, busy: AgentRecord;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1542-update-')); hosts = []; drains = [];
    atlas = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' }), threadId: THREAD };
    busy = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'busy', provider: 'claude' });
});
afterEach(async () => {
    for (const d of drains) d.force();
    for (const h of hosts) { await h.stopAll(); await h.drained(1_000); }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** One Genie: its host, the wait before an update, and the lists of who comes back. */
function genie(first: AccountRecord) {
    const accounts = { active: first, free: (): Promise<void> => Promise.resolve() };
    const runs: { id: AgentId; account: string | undefined; prompts: string[]; events: DriverEvents }[] = [];
    let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
    const tree: ProcessTree = {
        snapshot: () => [...processes],
        killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
    };
    const host = new SessionHost({
        userData: dir, processTree: tree, stopGraceMs: 0, activeAccount: () => accounts.active, threadInAccount: () => 'present' as const, folderFree: () => accounts.free(),
        driverFor: (record, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 7_000_000 + runs.length + 1, run = { id: record.id, account: extras?.account?.label, prompts: [] as string[], events };
            let running = false;
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { run.prompts.push(typeof content === 'string' ? content : JSON.stringify(content)); }, cancel: () => Promise.resolve(),
                kill: () => { if (!running) return; running = false; setImmediate(() => { events.onExit?.(0, null); }); }, get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        },
    });
    hosts.push(host);
    const store = new Store(dir), records = [atlas, busy];
    const drain: AgentShutdownDrain = new AgentShutdownDrain({
        agents: () => records.map(({ id, name }) => { const s = host.probe(id); return { id, name, running: s?.running === true, inTurn: s?.inTurn === true, ...host.drainFacts(id) }; }),
        notify: () => undefined, hold: () => host.holdForShutdown(), release: () => host.releaseAfterShutdown(),
        end: (id, interrupted) => back.end(id, interrupted), restart: (list) => back.restart(list),
    });
    drains.push(drain);
    const back = new ComesBack({
        host, lists: store, drain: () => drain, find: (id) => records.find((r) => r.id === id) ?? null, goOn: 'GO ON', say: () => undefined, log: () => undefined, changed: () => undefined,
        start: async (record) => host.start(record, dir, { why: 'called-off' }),
    });
    const of = (id: AgentId) => runs.filter((r) => r.id === id), last = () => of(atlas.id).at(-1)!;
    const to = () => host.probe(atlas.id)?.account?.movesTo;
    return {
        host, store, drain, accounts, of, last, to, all: () => of(atlas.id).flatMap((r) => r.prompts).join('\n'),
        on: () => of(atlas.id).map((r) => r.account),
        /** Both at work, atlas with a helper; then the person switches to the other account. The update waits for the other agent all along. */
        async held() {
            for (const r of records) { host.start(r, dir); host.prompt(r.id, 'the work'); last().events.onUpdate?.(says('On it.')); }
            of(atlas.id)[0]!.events.onUpdate?.(begins);
            accounts.active = B; host.accountChanged('claude'); host.accountSwitched('claude', { account: B, headroom: null });
            await expect.poll(() => to()?.holds).toEqual({ helpers: 1, commands: 0, until: null });
        },
        begin: () => { void drain.begin('upgrade', () => undefined); },
        /** The update goes on: this Genie ends as it does for one. */
        async ends() { await back.written(); drain.force(); await host.stopAll(); await host.drained(5_000); },
    };
}
type Genie = ReturnType<typeof genie>;
/** The Genie the update brought: it starts who is on the list, and gives each what was kept. */
async function next(): Promise<Genie> {
    const g = genie(B);
    for (const id of await g.store.readRunningAtQuit()) if (id === atlas.id) { g.host.start(atlas, dir, { why: 'boot-restore' }); await g.host.deliverKept(atlas.id); }
    return g;
}
const times = (text: string, all: string) => all.split(text).length - 1;
/** The new run is asked for its helper first; that runs again, and then what was sent comes, once. */
async function goesOnThere(g: Genie, sent: string): Promise<void> {
    await expect.poll(() => times(HELPER, g.last().prompts.join('\n')), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(times(sent, g.last().prompts.join('\n'))).toBe(0);
    g.last().events.onUpdate?.(begins); g.last().events.onUpdate?.(says('It runs again.')); g.last().events.onTurnEnd?.(END);
    // Told to go on in a turn of its own, when what was sent is not there yet: it answers that one too.
    let answered = g.last().prompts.length;
    await expect.poll(() => {
        const { prompts, events } = g.last();
        if (prompts.length > answered && times(sent, g.all()) === 0) { answered = prompts.length; events.onUpdate?.(says('I go on.')); events.onTurnEnd?.(END); }
        return times(sent, g.all());
    }, { timeout: 10_000 }).toBe(1);
    expect(g.last().account).toBe(B.label);
    expect(g.to()).toBeUndefined();
}

describe('an update while helpers hold the move', { timeout: 60_000 }, () => {
    it('the helper is done in the middle of the update: the move does not begin then, and comes by itself when the update is called off', async () => {
        const g = genie(A);
        await g.held();
        g.begin();
        g.last().events.onUpdate?.(says('Nearly there.'));
        g.of(atlas.id)[0]!.events.onUpdate?.(done);
        await wait(1_500);
        expect(g.on()).toEqual([A.label]);
        expect(g.to()?.label).toBe(B.label);
        g.drain.release();
        await expect.poll(g.on, { timeout: 5_000 }).toEqual([A.label, B.label]);
    });

    it('called off while the helper works on: the move is still held, and comes once the helper is done', async () => {
        const g = genie(A);
        await g.held();
        g.begin();
        await wait(600);
        g.drain.release();
        await wait(1_500);
        expect(g.on()).toEqual([A.label]);
        expect(g.to()?.holds).toEqual({ helpers: 1, commands: 0, until: null });
        g.of(atlas.id)[0]!.events.onUpdate?.(done);
        await expect.poll(g.on, { timeout: 5_000 }).toEqual([A.label, B.label]);
    });

    it('"Move now" in the update moves nothing; called off, the helper still holds the move', async () => {
        const g = genie(A);
        await g.held();
        g.begin();
        expect(g.host.moveNow('claude', atlas.id)).toBe(0);
        await wait(600);
        g.drain.release();
        await wait(1_500);
        expect(g.on()).toEqual([A.label]);
        expect(g.to()?.holds).toEqual({ helpers: 1, commands: 0, until: null });
        expect(g.host.moveNow('claude', atlas.id)).toBe(1);
        await expect.poll(g.on, { timeout: 5_000 }).toEqual([A.label, B.label]);
    });

    it('and it is told why nothing was moved, only while the update waits', async () => {
        const g = genie(A);
        await g.held();
        expect(g.host.moveRefused()).toBeNull();
        g.begin();
        expect(g.host.moveRefused()).toBe('Genie is about to stop, so nothing was moved. Try again once it is back.');
        g.drain.release();
        expect(g.host.moveRefused()).toBeNull();
    });

    it('every agent says from the start of the wait that Genie waits, and at its end that it does not', async () => {
        const g = genie(A);
        await g.held();
        const told: (true | undefined)[] = [];
        g.host.subscribe((id) => { if (id === atlas.id) told.push(g.host.probe(id)?.waitsForUpdate); });
        g.host.holdForShutdown();
        expect(told.at(-1)).toBe(true);
        g.host.releaseAfterShutdown();
        expect(told.at(-1)).toBeUndefined();
    });

    it('the update goes on: the next Genie starts it on the new account, its helper first and then what was sent, each once', async () => {
        const g = genie(A);
        await g.held();
        g.begin();
        g.of(atlas.id)[0]!.events.onTurnEnd?.(END);
        await expect.poll(() => g.drain.ended().map((e) => e.id), { timeout: 5_000 }).toEqual([atlas.id]);
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        await g.ends();
        expect(g.on()).toEqual([A.label]);
        const n = await next();
        await goesOnThere(n, 'rename the folder');
        expect(n.on()).toEqual([B.label]);
    });

    it('called off after it was stopped: it comes back on the new account in the same way, and moves no second time', async () => {
        const g = genie(A);
        await g.held();
        g.begin();
        g.of(atlas.id)[0]!.events.onTurnEnd?.(END);
        await expect.poll(() => g.drain.ended().map((e) => e.id), { timeout: 5_000 }).toEqual([atlas.id]);
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        g.drain.release();
        await expect.poll(g.on, { timeout: 5_000 }).toEqual([A.label, B.label]);
        await goesOnThere(g, 'rename the folder');
        await wait(2_000);
        expect(g.on()).toEqual([A.label, B.label]);
    });

    for (const how of ['goes on', 'is called off'] as const) it(`it begins between the two runs of the move, and ${how}: nothing starts in it, and the agent comes back on the new account with what it had and what was sent`, async () => {
        const g = genie(A);
        await g.held();
        let go: (() => void) | undefined;
        g.accounts.free = () => new Promise<void>((resolve) => { go = resolve; });
        expect(g.host.moveNow('claude', atlas.id)).toBe(1);
        await expect.poll(() => typeof go, { timeout: 5_000 }).toBe('function');
        g.begin();
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        g.accounts.free = () => Promise.resolve(); go!();
        await wait(1_500);
        expect(g.on()).toEqual([A.label]);
        expect(g.host.refusals.get(atlas.id)).toBeUndefined();
        expect(g.host.probe(atlas.id)?.failure ?? null).toBeNull();
        if (how === 'is called off') { g.drain.release(); await expect.poll(g.on, { timeout: 5_000 }).toEqual([A.label, B.label]); await goesOnThere(g, 'rename the folder'); return; }
        await g.ends();
        expect(await g.store.readRunningAtQuit()).toContain(atlas.id);
        await goesOnThere(await next(), 'rename the folder');
    });
});
