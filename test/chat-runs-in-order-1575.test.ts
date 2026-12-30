import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents, type SessionDriver, type SessionDriverFactory } from '../src/core/session.js';
import { readWholeHistory, setThreadStoreSlowLog, ThreadStore } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * A CHAT'S FILE HAS ITS RUNS ONE AFTER THE OTHER (Tynn #1575). A run that is started right after another was stopped writes to the same file,
 * and on a busy machine the one before still has rows to write. The order the two get the file's lock in is not left to chance: the write of
 * the old run is held here, before it asks for the lock, while the new one works.
 */
class Held extends ThreadStore {
    #hold: Promise<void> | null = null;
    /** The next write waits, before it asks for the file's lock, until this is called. */
    holdNext(): () => void { let go!: () => void; this.#hold = new Promise((ok) => { go = ok; }); return go; }
    override async withLock<T>(key: string, callback: () => T | Promise<T>, ttlSeconds?: number, waitSeconds?: number): Promise<T> {
        const hold = this.#hold; this.#hold = null;
        if (hold !== null) await hold;
        return super.withLock(key, callback, ttlSeconds, waitSeconds);
    }
}
const slow = { timeout: 10_000 };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let dir = '';
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1575-')); });
afterEach(async () => { setThreadStoreSlowLog(null); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

describe('a run and the one before it', () => {
    const id = mintAgentId();
    const none: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
    /** `exits`: its process says that it ended as it is killed. Otherwise the test says it. `stays`: it is still seen after the stop. */
    function run(store: ThreadStore, { exits = true, stays = false, runBeforeMs, agentId = id }: { exits?: boolean; stays?: boolean; runBeforeMs?: number; agentId?: typeof id } = {}) {
        let events: DriverEvents = {}, up = false, processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { ...none, snapshot: () => [...processes] };
        const driverFactory: SessionDriverFactory = (options) => {
            events = options.events;
            return { start: () => { up = true; processes = [...processes, { pid: process.pid + 5_000_000, ppid: process.pid, started: 3, name: 'claude-fixture' }]; }, prompt: () => {}, kill: () => { up = false; if (exits) events.onExit?.(0, null); }, get running() { return up; }, get cliSessionId() { return null; } } as SessionDriver;
        };
        const session = new AgentSession({ agentId, cwd: dir, store, driverFactory, processTree: stays ? tree : none, ...(runBeforeMs === undefined ? {} : { runBeforeMs }) });
        session.start();
        const says = (text: string) => { events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } as never); };
        return { session, says, exit: (code: number) => { up = false; events.onExit?.(code, null); }, turn: (text: string) => { session.prompt(text, 'you'); says(`answer to ${text}`); events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null } as never); } };
    }
    const texts = async (store: ThreadStore, of = id) => (await readWholeHistory(store, of)).rows.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));

    it.each([
        ['was stopped', (first: ReturnType<typeof run>) => { void first.session.stop('SIGTERM', { graceMs: 0 }); }],
        ['ended by itself, with an error', (first: ReturnType<typeof run>) => { first.exit(1); }],
    ] as const)('the one before %s and still writes: the new one’s rows are behind its last', async (_how, end) => {
        const store = new Held(dir), first = run(store);
        first.turn('one'); await first.session.settled();
        const go = store.holdNext();
        first.turn('two'); first.says('the last words'); end(first);
        const second = run(store); second.turn('three');
        await sleep(500);
        expect(await texts(store)).toEqual(['one', 'answer to one']);
        go();
        await Promise.all([first.session.settled(), second.session.settled()]);
        expect(await texts(store)).toEqual(['one', 'answer to one', 'two', 'answer to two', 'the last words', 'three', 'answer to three']);
    });

    it('a third run is behind the second, not only behind the first', async () => {
        const store = new Held(dir), first = run(store);
        first.turn('one'); await first.session.stop('SIGTERM', { graceMs: 0 }); await first.session.settled();
        const second = run(store); await second.session.settled();
        const go = store.holdNext();
        second.turn('two'); void second.session.stop('SIGTERM', { graceMs: 0 });
        const third = run(store); third.turn('three');
        await sleep(300); go();
        await Promise.all([first, second, third].map((r) => r.session.settled()));
        expect(await texts(store)).toEqual(['one', 'answer to one', 'two', 'answer to two', 'three', 'answer to three']);
    });

    it('another agent’s run waits for nothing', async () => {
        const store = new Held(dir), first = run(store), other = mintAgentId(), go = store.holdNext();
        first.turn('one'); void first.session.stop('SIGTERM', { graceMs: 0 });
        const second = run(store, { agentId: other }); second.turn('two');
        await second.session.settled();
        expect([await texts(store), await texts(store, other)]).toEqual([[], ['two', 'answer to two']]);
        go(); await first.session.settled();
    });

    it('the words that its end closes are its last, also when that end is told a moment after the stop', async () => {
        const store = new Held(dir), first = run(store, { exits: false });
        first.turn('one'); first.says('half a reply'); await first.session.settled();
        await first.session.stop('SIGTERM', { graceMs: 0 });
        const second = run(store); second.turn('two');
        await sleep(100); first.exit(0);
        await Promise.all([first.session.settled(), second.session.settled()]);
        expect(await texts(store)).toEqual(['one', 'answer to one', 'half a reply', 'two', 'answer to two']);
    });

    it('one that is still seen running after its stop is waited for longer: it may still have words', async () => {
        const store = new Held(dir), first = run(store, { exits: false, stays: true });
        first.turn('one'); first.says('half a reply'); await first.session.settled();
        expect(await first.session.stop('SIGTERM', { graceMs: 0 })).toMatchObject({ verified: false, survivors: [{ name: 'claude-fixture' }] });
        const second = run(store); second.turn('two');
        await sleep(1_000); first.exit(0);
        await Promise.all([first.session.settled(), second.session.settled()]);
        expect(await texts(store)).toEqual(['one', 'answer to one', 'half a reply', 'two', 'answer to two']);
    });

    it('an end that is never told does not hold the new one', async () => {
        const store = new Held(dir), first = run(store, { exits: false });
        first.turn('one'); await first.session.stop('SIGTERM', { graceMs: 0 });
        const second = run(store); second.turn('two');
        await vi.waitFor(async () => { expect(await texts(store)).toContain('answer to two'); }, slow);
    });

    it('nor does a write that never ends: the new one writes, that is in the log, and nothing is lost when the old one ends after all', async () => {
        const log: string[] = []; setThreadStoreSlowLog((line) => { log.push(line); });
        const store = new Held(dir), first = run(store), go = store.holdNext();
        first.turn('one'); void first.session.stop('SIGTERM', { graceMs: 0 });
        const second = run(store, { runBeforeMs: 200 }); second.turn('two');
        // The agent has its answer meanwhile: only the file waits.
        expect(second.session.turns).toBe(1);
        await vi.waitFor(async () => { expect(await texts(store)).toEqual(['two', 'answer to two']); }, slow);
        expect(log.filter((line) => line.startsWith('chat rows of the run before not written in 200 ms'))).toHaveLength(1);
        go(); await first.session.settled();
        expect(await texts(store)).toEqual(['two', 'answer to two', 'one', 'answer to one']);
    });
});

describe('Genie started again after that', () => {
    const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: '8c2b9a52-3c8e-4f7a-9d61-157515751575' };
    const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
    const command = (id: string, line: string) => [
        { sessionUpdate: 'tool_call', toolCallId: `toolu_${id}`, name: 'Bash', title: 'Bash', status: 'pending' },
        { sessionUpdate: 'tool_call_update', toolCallId: `toolu_${id}`, status: 'completed', rawInput: { command: line, run_in_background: true, description: line }, rawOutput: 'started' },
        task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_bash', description: line, isBackgrounded: true }),
    ];
    const hosts: SessionHost[] = [];
    const end = async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } };
    afterEach(end);
    function genie(options: { readLater?: (ms: number, fire: () => void) => () => void } = {}) {
        const store = new Held(sessionsDir(dir)), runs: { events: DriverEvents; prompts: string[] }[] = [];
        let processes: ProcessInfo[] = [];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (gone) => { const ids = new Set(gone.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: gone.length, refused: false }; } };
        const driverFor: DriverFor = () => ({ events }) => {
            const run = { events, prompts: [] as string[] }, pid = process.pid + 5_000_000 + runs.push(run);
            let up = false;
            return {
                start: () => { up = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); },
                prompt: (content: unknown) => { run.prompts.push(JSON.stringify(content)); },
                kill: () => { if (!up) return; up = false; processes = processes.filter((p) => p.pid !== pid); events.onExit?.(0, null); },
                get running() { return up; }, get cliSessionId() { return record.threadId; },
            } as SessionDriver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, store: () => store, ...options }); hosts.push(host);
        return { host, store, runs, say: (...updates: object[]) => { for (const u of updates) runs.at(-1)!.events.onUpdate?.(u as never); }, asked: async (n: number) => { await vi.waitFor(() => { expect(runs[n]?.prompts).toHaveLength(1); }, slow); return runs[n]!.prompts[0]!; } };
    }

    it('a message that waits for the run before is one the agent is starting on, until it has it', async () => {
        const g = genie();
        expect(g.host.start(record, dir)).toEqual({ ok: true });
        await g.host.settled();
        const go = g.store.holdNext();
        g.host.prompt(record.id, 'work', 'you');
        g.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' } as never);
        g.host.stop(record.id, { graceful: false }); await g.host.ended(record.id);
        expect(g.host.start(record, dir, { why: 'restart' })).toEqual({ ok: true });
        const handed = g.host.deliverOwed(record.id, { text: 'carry on', by: 'genie' });
        await sleep(300);
        expect([g.host.probe(record.id)?.starting, g.runs[1]!.prompts]).toEqual([true, []]);
        go(); await handed;
        expect(await g.asked(1)).toContain('carry on');
        expect(g.host.probe(record.id)?.starting).toBe(false);
    }, 30_000);

    it('a write that never ends holds what waited for 30 s: then the agent is told to carry on, the chat says what may not have been sent, and the next Restart sends it', async () => {
        // The limit on the read is over when this test says so.
        const limits = new Map<() => void, number>();
        const g = genie({ readLater: (ms, fire) => { limits.set(fire, ms); return () => { limits.delete(fire); }; } });
        const notices = () => g.host.ledgerFor(record.id).flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        const told = (words: string) => g.runs.map((r) => r.prompts.filter((p) => p.includes(words)).length);
        expect(g.host.start(record, dir)).toEqual({ ok: true });
        await g.host.settled();
        await g.host.recordOwed(record.id, 'and the tests too', 'you');
        const go = g.store.holdNext();
        g.host.prompt(record.id, 'work', 'you');
        g.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' } as never);
        g.host.stop(record.id, { graceful: false }); await g.host.ended(record.id);
        expect(g.host.start(record, dir, { why: 'restart' })).toEqual({ ok: true });
        const handed = g.host.deliverOwed(record.id, { text: 'carry on', by: 'genie' });
        await vi.waitFor(() => { expect([...limits.values()]).toEqual([30_000]); }, slow);
        await sleep(300);
        expect(g.runs[1]!.prompts).toEqual([]);
        for (const fire of [...limits.keys()]) fire();
        expect(await handed).toBe(0);
        expect([told('carry on'), told('and the tests too')]).toEqual([[0, 1], [0, 0]]);
        expect(notices()).toContain('Genie could not read this chat (This chat did not answer), so a message that waited here may not have been sent. Press Restart to send it.');
        // It is still owed: the write ends after all, and the next Restart sends it, once.
        go();
        g.runs[1]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' } as never);
        g.host.stop(record.id, { graceful: false }); await g.host.ended(record.id);
        expect(g.host.start(record, dir, { why: 'restart' })).toEqual({ ok: true });
        await g.host.deliverOwed(record.id);
        await vi.waitFor(() => { expect([told('carry on'), told('and the tests too')]).toEqual([[0, 1, 0], [0, 0, 1]]); }, slow);
    }, 30_000);

    it('background work that ran again and was over is not asked for once more', async () => {
        const g = genie();
        expect(g.host.start(record, dir)).toEqual({ ok: true });
        await g.host.settled();
        const go = g.store.holdNext();
        g.host.prompt(record.id, 'work', 'you');
        g.say(...command('b0', 'bash chain.sh 0'), ...command('b1', 'bash chain.sh 1'));
        g.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' } as never);
        g.host.stop(record.id, { graceful: false }); await g.host.ended(record.id);
        expect(g.host.start(record, dir, { why: 'restart' })).toEqual({ ok: true });
        expect(await g.asked(1)).toContain('chain.sh 0');
        g.say(...command('c0', 'bash chain.sh 0'), task({ event: 'ended', taskId: 'c0', status: 'completed', summary: 'over' }));
        // Genie ends while the first run is still writing; what the second one leaves is written by then, if it may.
        const over = end(); await sleep(500); go(); await over;
        const next = genie();
        expect(next.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true });
        const words = await next.asked(0);
        expect(words).toContain('chain.sh 1');
        expect(words).not.toContain('chain.sh 0');
    }, 30_000);
});
