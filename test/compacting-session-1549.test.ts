import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { statusOf } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { agentRowFor } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriver, type SessionDriverFactory } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/** THE HOST SAYS SINCE WHEN AN AGENT COMPACTS (Tynn #1549), from the updates of its provider, and never longer than its turn or its run. */
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
let events: DriverEvents, dir: string, host: SessionHost, record: AgentRecord;
const driverFor: DriverFor = () => {
    const factory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, cancel: () => {}, cliSessionId: null }; };
    return factory;
};
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-compacting-'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree });
    record = agentRecord({ id: mintAgentId(), workspaceId: 'pa', provider: 'claude', name: 'atlas' });
    expect(host.start(record, dir)).toEqual({ ok: true });
    expect(host.prompt(record.id, 'go', 'you')).toBe(true);
});
afterEach(async () => {
    if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
    vi.useRealTimers();
    host.stopAll();
    await host.settled();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});
const say = (status: string, compactionId = 'c-1') => events.onUpdate?.({ sessionUpdate: 'compaction_update', compactionId, status });
const since = () => host.probe(record.id)?.compactingSince ?? null;
const word = () => statusOf(agentRowFor(record, host.probe(record.id), Date.now)).word;

it('from the beginning to the end of it, whatever the end is', () => {
    expect(word()).toBe('Working');
    for (const end of ['completed', 'cancelled', 'failed', 'a word of a later version']) {
        say('in_progress', end);
        const first = since();
        expect(first).toEqual(expect.any(Number));
        expect(word()).toBe('Compacting');
        // The clock goes on, so a second beginning would show.
        while (Date.now() === first);
        say('in_progress', end);
        expect(since()).toBe(first);
        say(end, end);
        expect(since()).toBeNull();
        expect(word()).toBe('Working');
    }
});

it('its turn ends without a word of it: it does not compact any more', () => {
    say('in_progress');
    events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
    expect(since()).toBeNull();
    expect(host.prompt(record.id, 'and now?', 'you')).toBe(true);
    expect(word()).toBe('Working');
});

it.each<[string, (s: AgentSession, e: DriverEvents) => void]>([
    ['its process ends', (_s, e) => e.onExit?.(1, null)],
    ['it is stopped', (s) => { void s.stop('SIGTERM'); }],
])('%s: the same, asked of the session itself', async (_how, end) => {
    let own: DriverEvents = {};
    const driverFactory: SessionDriverFactory = (options) => { own = options.events; return { start: () => {}, prompt: () => 'p1', kill: () => {}, cancel: () => {}, running: true, cliSessionId: null } as unknown as SessionDriver; };
    const session = new AgentSession({ agentId: record.id, cwd: dir, store: openDurableStore(dir), driverFactory, processTree: noProcessTree, turnsBefore: 0, onEvent: () => {} });
    session.start();
    session.prompt('go', 'you');
    own.onUpdate?.({ sessionUpdate: 'compaction_update', compactionId: 'c-1', status: 'in_progress' });
    expect(session.compactingSince).toEqual(expect.any(Number));
    end(session, own);
    expect(session.compactingSince).toBeNull();
    vi.useRealTimers();
    await session.stop('SIGTERM');
    await session.settled();
});
