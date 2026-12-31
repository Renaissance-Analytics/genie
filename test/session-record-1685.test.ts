import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { restartAgent, type AgentRestartPorts } from '../src/main/agent-ops-host.js';
import { watchRegistryRefresh } from '../src/main/registry-refresh.js';
import { Registry } from '../src/main/registry.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import { openWindowRegistryStore } from '../src/main/window-registry-store.js';

/**
 * WHAT A SESSION TELLS IS WRITTEN BY GENIE-HOST, AND BY IT ALONE (Tynn #1685). An agent's conversation, its last turn, its plan and
 * what was already sent to it were written on its record by a window only: with no window (every cloud workstation) each start of
 * Genie began every agent's conversation anew. A window beside it would be a second writer, always a step behind the first: it is
 * not told these any more, whatever its version.
 *
 * Loaded by a computed path, so before the module exists these are red by assertion.
 */
const MODULE = '../src/main/session-record.js';
const loaded: Record<string, unknown> = await import(/* @vite-ignore */ MODULE).catch(() => ({}));
type Carry = NonNullable<AgentRecord['carryOver']>;
interface Tells {
    onThreadId(id: AgentId, threadId: string, provider: string): void;
    onCarryOverSent(id: AgentId, sent: Carry): void;
    onRedockSent(id: AgentId, at: string): void;
    markGenieWords(id: AgentId): void;
    onPlan(id: AgentId, steps: readonly { content: string; status: string }[]): void;
    onTurnNumbered(id: AgentId, n: number): void;
}
interface Kept { readonly tells: Tells; readonly ready: (registry: Registry) => void }
let said: string[] = [];
const record = (): Kept => {
    const Made = loaded['SessionRecord'] as (new (say: (line: string) => void) => Kept) | undefined;
    expect(Made, 'SessionRecord in main/session-record.ts').toBeTypeOf('function');
    return new Made!((line) => { said.push(line); });
};

let dir = '';
const open = async (): Promise<Registry> => { const r = new Registry(new Store(dir)); await r.load({ name: 'here', healthy: true }); return r; };
/** The record as the next start of Genie reads it from the disk. */
const kept = async (id: AgentId): Promise<AgentRecord | undefined> => (await new Store(dir).readAgents()).find((a) => a.id === id);
const until = async (what: string, is: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; i < 150; i += 1) { if (await is()) return; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error(`never: ${what}`);
};
/** Every write asked for so far has landed. */
const settled = async (registry: Registry): Promise<void> => { for (let i = 0; i < 5; i += 1) { await new Promise((r) => setTimeout(r, 20)); await registry.refresh(); } };
const agent = (extra: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'codex', name: 'atlas' }), ...extra });
const CARRY: Carry = { from: 'claude', text: 'before', turns: 1, of: 1, plan: false };
const AT = '2026-12-30T10:00:00.000Z';

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'session-record-')); said = []; });
afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('what a session tells is on the agent’s record with no window', () => {
    it('the conversation, the last turn, the plan and what was already sent', async () => {
        const a = agent({ redockAt: AT, carryOver: CARRY });
        await new Store(dir).changeAgents({ add: [a] });
        const before = await kept(a.id);
        expect([before?.threadId, before?.redockAt, before?.carryOver?.text]).toEqual([null, AT, 'before']);

        const { tells, ready } = record();
        ready(await open());
        tells.onThreadId(a.id, 'thread-0001', 'codex');
        tells.onTurnNumbered(a.id, 7);
        tells.onPlan(a.id, [{ content: 'Read the file', status: 'completed' }]);
        tells.onCarryOverSent(a.id, CARRY);
        tells.onRedockSent(a.id, AT);
        tells.markGenieWords(a.id);

        await until('all of it on the record', async () => (await kept(a.id))?.genieWordsInThread === true);
        const after = await kept(a.id);
        expect(after).toMatchObject({ threadId: 'thread-0001', lastTurn: 7, genieWordsInThread: true });
        expect(after?.plan?.map((s) => s.content)).toEqual(['Read the file']);
        expect(after?.carryOver).toBeUndefined();
        expect(after?.redockAt).toBeUndefined();
        expect(said).toEqual([]);
    });

    it('told before Genie has read its agents, it is written once they are read, in order', async () => {
        const a = agent();
        await new Store(dir).changeAgents({ add: [a] });
        const { tells, ready } = record();
        tells.onThreadId(a.id, 'thread-0002', 'codex');
        tells.onThreadId(a.id, 'thread-0003', 'codex');
        tells.onTurnNumbered(a.id, 4);
        ready(await open());
        await until('the last turn', async () => (await kept(a.id))?.lastTurn === 4);
        expect((await kept(a.id))?.threadId).toBe('thread-0003');
    });

    it('an agent somebody else has just added is found too', async () => {
        const registry = await open();
        const a = agent();
        await new Store(dir).changeAgents({ add: [a] });
        expect(registry.find(a.id) ?? null).toBeNull();
        const { tells, ready } = record();
        ready(registry);
        tells.onThreadId(a.id, 'thread-0004', 'codex');
        tells.onThreadId(a.id, 'thread-0005', 'codex');
        await until('the conversation', async () => (await kept(a.id))?.threadId === 'thread-0005');
        await settled(registry);
        expect((await kept(a.id))?.threadId).toBe('thread-0005');
    });

    it('told while the first still waits to find the agent, the later conversation stands', async () => {
        const registry = await open(), a = agent();
        await new Store(dir).changeAgents({ add: [a] });
        const refresh = registry.refresh.bind(registry);
        let go = (): void => {};
        registry.refresh = async () => { await new Promise<void>((r) => { go = r; }); };
        const { tells, ready } = record();
        ready(registry);
        tells.onThreadId(a.id, 'thread-0006', 'codex');
        await refresh();
        tells.onThreadId(a.id, 'thread-0007', 'codex');
        await until('the later one', async () => (await kept(a.id))?.threadId === 'thread-0007');
        registry.refresh = refresh;
        go();
        await settled(registry);
        expect((await kept(a.id))?.threadId).toBe('thread-0007');
    });

    it('what could not be written is said, and what comes after it is written', async () => {
        const a = agent();
        await new Store(dir).changeAgents({ add: [a] });
        const registry = await open();
        const setLastTurn = registry.setLastTurn.bind(registry);
        let first = true;
        registry.setLastTurn = (id, n) => { if (first) { first = false; return Promise.reject(new Error('the disk is full')); } return setLastTurn(id, n); };
        const { tells, ready } = record();
        ready(registry);
        tells.onTurnNumbered(a.id, 1);
        tells.onTurnNumbered(a.id, 2);
        await until('the turn after it', async () => (await kept(a.id))?.lastTurn === 2);
        expect(said).toHaveLength(1);
        expect(said[0]).toContain('the disk is full');
        expect(said[0]).toContain(a.id);
    });
});

describe('what comes late undoes nothing newer', () => {
    it('a chat that was cleared does not come back, at once or on the disk', async () => {
        const a = agent({ threadId: 'the-old-one' });
        await new Store(dir).changeAgents({ add: [a] });
        const registry = await open(), { tells, ready } = record();
        ready(registry);
        tells.onThreadId(a.id, 'the-old-one', 'codex');
        // In the same moment: what was told first is on the record first, so the clear is the last word.
        tells.onThreadId(a.id, 'its-last-name', 'codex');
        const cleared = registry.clearThread(a.id);
        expect(registry.find(a.id)?.threadId).toBeNull();
        await cleared; await settled(registry);
        expect((await kept(a.id))?.threadId).toBeNull();
    });

    it('the conversation of the provider the agent has left is not put on its record as the new one’s', async () => {
        const a = agent({ provider: 'claude', threadId: 'claude-1' });
        await new Store(dir).changeAgents({ add: [a] });
        const registry = await open(), { tells, ready } = record();
        ready(registry);
        await registry.setProvider(a.id, 'codex', { keepModel: false });
        tells.onThreadId(a.id, 'claude-2', 'claude');
        await settled(registry);
        expect((await kept(a.id))?.threadId).toBeNull();
        expect((await kept(a.id))?.threadIds?.['claude']).toBe('claude-1');
    });

    it('that an earlier carry-over was sent does not take the one of a switch after it', async () => {
        const a = agent({ carryOver: CARRY });
        await new Store(dir).changeAgents({ add: [a] });
        const registry = await open(), { tells, ready } = record();
        ready(registry);
        await registry.setProvider(a.id, 'claude', { keepModel: false, carryOver: { ...CARRY, from: 'codex', text: 'newer' } });
        tells.onCarryOverSent(a.id, CARRY);
        await settled(registry);
        expect((await kept(a.id))?.carryOver?.text).toBe('newer');
        tells.onCarryOverSent(a.id, { ...CARRY, from: 'codex', text: 'newer' });
        await until('it is gone', async () => (await kept(a.id))?.carryOver === undefined);
    });

    it('a session that has ended says its conversation after the agent was started afresh: the new one stands', async () => {
        const a = agent({ threadId: 'the-old-one' });
        await new Store(dir).changeAgents({ add: [a] });
        const registry = await open(), { tells, ready } = record();
        ready(registry);
        const runs: { events: DriverEvents; id: string | null }[] = [];
        const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
        const host = new SessionHost({
            userData: dir, processTree: tree, ...tells,
            driverFor: () => ((o: { events: DriverEvents }) => {
                const run = { events: o.events, id: null as string | null };
                runs.push(run);
                return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return run.id; } };
            }) as unknown as SessionDriverFactory,
        } as never);
        const speaks = (n: number, id: string): void => { runs[n]!.id = id; runs[n]!.events.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'x' } } as never); };
        const ports = { registry, host: { start: (r: AgentRecord, cwd: string) => host.start(r, cwd), stop: (id: AgentId) => host.stop(id, { graceful: false }), ended: (id: AgentId) => host.ended(id), probe: () => null, deliverOwed: async () => 0 }, startRefusal: () => null, cwdFor: () => dir } as unknown as AgentRestartPorts;
        expect(host.start(a, dir)).toEqual({ ok: true });

        expect(await restartAgent(ports, a.id, 'fresh', 'fresh')).toMatchObject({ ok: true, kind: 'fresh' });
        expect(runs).toHaveLength(2);
        speaks(0, 'the-old-ones-last-word');
        await settled(registry);
        expect((await kept(a.id))?.threadId).toBeNull();
        speaks(1, 'the-new-one');
        await until('the new conversation', async () => (await kept(a.id))?.threadId === 'the-new-one');
        speaks(0, 'the-old-ones-very-last-word');
        await settled(registry);
        expect((await kept(a.id))?.threadId).toBe('the-new-one');
        host.stop(a.id, { graceful: false }); await host.ended(a.id);
    });
});

/**
 * A window beside the host, over the real link and with its own model of the registry, re-read when the host says it was written.
 * What it does with what a session tells is what main.ts does, and did before: it writes it.
 */
describe('a window of another version than its host', () => {
    const beside = async (hostWrites: boolean) => {
        const store = new Store(dir), a = agent({ carryOver: CARRY });
        await store.changeAgents({ add: [a] });
        let written = (): void => {};
        const ofWindow: string[] = [], heard: string[] = [];
        const own = { call: async (method: string, args: unknown[]) => {
            const [name, given] = args as [string, unknown[] | undefined];
            const value = name === 'dropped' ? [] : await (store as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name]!(...(given ?? []));
            if (method === 'registry.write') { ofWindow.push(name); written(); }
            return { ok: true as const, value };
        } };
        const hostRegistry = new Registry(Object.assign(Object.create(store) as Store, { dropped: [], readAgents: () => store.readAgents(), readWorkspaces: () => store.readWorkspaces(), readRunningAtQuit: () => store.readRunningAtQuit(), readInterruptedAtQuit: () => store.readInterruptedAtQuit(), changeAgents: async (change: never) => { const after = await store.changeAgents(change); written(); return after; }, changeWorkspaces: (change: never) => store.changeWorkspaces(change) }));
        await hostRegistry.load({ name: 'here', healthy: true });
        const inWindow = new Registry(await openWindowRegistryStore(own as never));
        await inWindow.load({ name: 'here', healthy: true });
        watchRegistryRefresh({ onRegistryChanged: (l) => { written = l; return () => {}; } }, inWindow, (error) => { throw error; });

        let events: DriverEvents = {}, id: string | null = null;
        const server = new SessionEngineServer({ token: 'a-token', build: 'test', schedule: (_ms, fn) => { const t = setImmediate(fn); return () => clearImmediate(t); } });
        const { tells, ready } = hostWrites ? record() : { tells: {}, ready: () => {} };
        const host = new SessionHost({
            userData: dir, processTree: { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) }, ...server.hostOptions(), ...tells,
            driverFor: () => ((o: { events: DriverEvents }) => { events = o.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return id; } }; }) as unknown as SessionDriverFactory,
        } as never);
        server.attach(host);
        ready(hostRegistry);
        const client = new SessionEngineClient({
            onThreadId: (who, threadId) => { heard.push('conversation'); void inWindow.recordThread(who, threadId); },
            onTurnNumbered: (who, n) => { heard.push('turn'); void inWindow.setLastTurn(who, n); },
            onPlan: (who, steps) => { heard.push('plan'); void inWindow.setPlan(who, steps); },
            onCarryOverSent: (who) => { heard.push('carry-over'); void inWindow.clearCarryOver(who); },
        });
        const [h, w] = memoryPair(); server.accept(h);
        expect(await client.connect(w, 'a-token')).toMatchObject({ ok: true });
        expect(await client.start(a, dir)).toEqual({ ok: true });
        await until('it takes a prompt', async () => client.promptable(a.id) !== null);
        expect(await client.prompt(a.id, 'Read the file', 'you')).toBe(true);
        await until('its turn has begun', async () => host.inTurn(a.id));
        id = 'thread-0009';
        events.onUpdate?.({ sessionUpdate: 'plan', entries: [{ content: 'Read the file', status: 'in_progress' }, { content: 'Say what it holds', status: 'pending' }] } as never);
        events.onTurnEnd?.({ stopReason: 'end_turn' } as never);
        const end = async (): Promise<void> => { client.disconnect(); host.stopAll(); await host.settled(); };
        return { a, client, inWindow, heard, ofWindow, end };
    };
    const whole = (r: AgentRecord | null | undefined) => [r?.threadId, r?.lastTurn, r?.plan?.map((s) => s.content), r?.carryOver];
    const WHOLE = ['thread-0009', 1, ['Read the file', 'Say what it holds'], undefined];

    it('an older window with this host: it shows them without being loaded again, is told nothing, and writes nothing', async () => {
        const g = await beside(true);
        try {
            await until('the window has them', async () => JSON.stringify(whole(g.inWindow.find(g.a.id))) === JSON.stringify(WHOLE));
            expect(g.client.probe(g.a.id)?.plan).toMatchObject({ of: 2 });
            expect(whole(await kept(g.a.id))).toEqual(WHOLE);
            expect(g.heard).toEqual([]);
            expect(g.ofWindow).toEqual([]);
        } finally { await g.end(); }
    });

    it('this window with an older host, which writes nothing itself: the window writes, as before', async () => {
        const g = await beside(false);
        try {
            await until('they are on the disk', async () => JSON.stringify(whole(await kept(g.a.id))) === JSON.stringify(WHOLE));
            expect(new Set(g.heard)).toEqual(new Set(['conversation', 'turn', 'plan', 'carry-over']));
            expect(g.ofWindow.length).toBeGreaterThan(0);
        } finally { await g.end(); }
    });

    it('and main.ts does write what an older host tells it', () => {
        const main = readFileSync(resolve(__dirname, '../src/main/main.ts'), 'utf8');
        for (const wired of [/onThreadId: [^\n]*\n\s*void theRegistry\.recordThread\(/, /onTurnNumbered: [^\n]*setLastTurn\(/, /onPlan: [^\n]*setPlan\(/, /onCarryOverSent: [^\n]*clearCarryOver\(/, /onRedockSent: [^\n]*clearRedock\(/, /markGenieWords: [^\n]*markGenieWords\(/]) expect(main).toMatch(wired);
    });
});

describe('wired in genie-host', () => {
    const src = readFileSync(resolve(__dirname, '../src/main/genie-host.ts'), 'utf8');
    it('it writes, and no window is told: a second writer is always a step behind', () => {
        expect(src).toContain('...sessionRecord.tells,');
        expect(src).toContain('sessionRecord.ready(phoneRegistry);');
        expect(src).not.toMatch(/engineHostOptions\.(onThreadId|onCarryOverSent|onRedockSent|markGenieWords|onPlan|onTurnNumbered)/);
        expect(src.indexOf('...sessionRecord.tells,')).toBeGreaterThan(src.indexOf('        ...engineHostOptions,'));
    });
    it('and nothing beside the record says which conversation an agent is in', () => { expect(src).not.toContain('threadsHeard'); });
});
