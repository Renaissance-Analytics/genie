import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { OS_WORKSPACE } from '../src/core/os-agent.js';
import { agentStart, type AgentStartPorts } from '../src/main/agent-start.js';

/** Every session starts on what Tynn has for its agent (Tynn #1277), and a start is never refused or held because of it. */
const agent = (over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), threadId: 'thread-1', ...over });
function rig(record: AgentRecord, came: Partial<AgentRecord> | null = {}) {
    const state = { now: record as AgentRecord | null, running: false, stopping: false }, started: unknown[][] = [], asked: string[] = [];
    const ports: AgentStartPorts = {
        start: (...a) => { started.push(a); return { ok: true }; }, running: () => state.running, find: () => state.now, stopping: () => state.stopping,
        beforeStart: async (id) => { asked.push(id); state.now = came === null ? null : { ...record, ...came }; },
    };
    return { state, started, asked, ports, start: agentStart(ports).start };
}

describe('a session starts on what Tynn has', () => {
    it('Tynn is asked first, and the session starts with what came, on its own conversation', async () => {
        const a = agent(), r = rig(a, { model: 'opus' });
        expect(await r.start(a, '/work', { why: 'boot-restore' } as never)).toEqual({ ok: true });
        expect(r.asked).toEqual([a.id]);
        expect(r.started).toEqual([[{ ...a, model: 'opus' }, '/work', { why: 'boot-restore' }]]);
    });
    it('another provider came: its own conversation, never the other one’s', async () => {
        const a = agent(), r = rig(a, { provider: 'codex', threadId: null });
        await r.start(a, '/work');
        expect(r.started[0]![0]).toMatchObject({ provider: 'codex', threadId: null });
    });
    it('a start asked for with no conversation stays one', async () => {
        const a = agent(), r = rig(a, { model: 'opus' });
        await r.start({ ...a, threadId: null }, '/work');
        expect(r.started[0]![0]).toMatchObject({ model: 'opus', threadId: null });
    });
    it('the caller knows a newer conversation than the registry: that one', async () => {
        const a = agent(), r = rig(a);
        await r.start({ ...a, threadId: 'thread-2' }, '/work');
        expect(r.started[0]![0]).toMatchObject({ threadId: 'thread-2' });
    });
    it('asked for again meanwhile with a newer conversation: one start, on that one', async () => {
        const a = agent(), r = rig(a), first = r.start(a, '/work'), second = r.start({ ...a, threadId: 'thread-2' }, '/work');
        expect([await first, await second]).toEqual([{ ok: true }, { ok: true }]);
        expect(r.started.map(([record]) => (record as AgentRecord).threadId)).toEqual(['thread-2']);
    });
    it('one that runs, and Genie’s own agent, ask nothing', async () => {
        const a = agent(), r = rig(a); r.state.running = true;
        await r.start(a, '/work');
        const os = agent({ workspaceId: OS_WORKSPACE as never }), o = rig(os);
        await o.start(os, '/work');
        expect([...r.asked, ...o.asked]).toEqual([]);
        expect([r.started.length, o.started.length]).toEqual([1, 1]);
    });
    it('the question fails: the session starts with what is here', async () => {
        const a = agent(), r = rig(a); r.ports.beforeStart = async () => { throw new Error('no answer'); };
        expect(await r.start(a, '/work')).toEqual({ ok: true });
        expect(r.started).toEqual([[a, '/work', undefined]]);
    });
    it('taken off this computer meanwhile, or Genie is closing: said, and not started', async () => {
        const a = agent(), gone = rig(a, null);
        expect(await gone.start(a, '/work')).toEqual({ ok: false, reason: 'atlas is no longer open on this computer.' });
        const closing = rig(a); closing.state.stopping = true;
        expect(await closing.start(a, '/work')).toMatchObject({ ok: false });
        expect([...gone.started, ...closing.started]).toEqual([]);
    });
});

it('genie-host starts no session past it', () => {
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(host.split('host.start(').length - 1, 'the one inside agentStart').toBe(1);
    expect(host).toMatch(/agentStart\(\{\s*start: \(record, cwd, how\) => comesBack\.startedHere\(record\.id, how\?\.why, \(\) => host\.start\(record, cwd, how\)\)/);
    expect(host).toMatch(/new SessionEngineServer\(\{\s*startSession:/);
    expect(host).toMatch(/wireHostMailWake\(\{[^}]*startSession: startAgent/);
    expect(host).toMatch(/startSession: startAgent,\s*stopForPerson: \(id\) => comesBack\.stopForPerson\(id\),\s*tynnSync:/);
});
