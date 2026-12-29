import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { LoadAnswer, LoadOwner, LoadStep, OwnerLoad } from '../src/core/computer-load.js';
import type { AgentId } from '../src/core/identity.js';
import { ENDED_UNSEEN } from '../src/core/load-attribution.js';
import { OS_AGENT_NAME, OS_WORKSPACE } from '../src/core/os-agent.js';
import { COMPUTER_LOAD_TOOL, computerLoadTools } from '../src/main/mcp-tools-computer-load.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { ProcessBook } from '../src/main/process-book.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import type { SpawnFrame } from '../src/main/spawn-host-protocol.js';
import { startSpawnRelay, type RelayChild } from '../src/main/spawn-relay.js';
import type { PtyPort } from '../src/main/terminal-host.js';

/** `computerLoad` (Tynn #1439): what it says, and to whom. */

type Answer = Record<string, any>;
const NOVA: LoadOwner = { kind: 'agent', id: 'a1', name: 'nova', workspace: 'shop', agent: 'a1' };
const TERM: LoadOwner = { kind: 'terminal', id: 't1', name: 'Terminal bash', workspace: 'shop', agent: 'a1' };
const ORLA: LoadOwner = { kind: 'agent', id: 'a2', name: 'orla', workspace: 'bakery', agent: 'a2' };
const load = (owner: LoadOwner, more: Partial<OwnerLoad> = {}): OwnerLoad => ({ owner, cores: 1.234, cpuMs: 12_340, started: 300, atLeast: false, memoryBytes: 5 * 1_048_576, processes: [{ pid: 7, parent: 1, name: 'node', command: `node ${owner.name}.js`, startedAtMs: 0, cpuMs: 1500, memoryBytes: 1_048_576 }], programs: [{ name: 'git', count: 299, cpuMs: 9000, example: 'git status' }], notCounted: null, ...more });
const NOW: LoadAnswer = {
    fromMs: 3_590_000, toMs: 3_600_000, cores: 8, busyCores: 4, memoryBytes: 1e10, memoryUsedBytes: 5e9, owners: [load(NOVA), load(TERM, { cores: 0.5 }), load(ORLA, { notCounted: 'two were there before' })],
    others: [{ name: 'browser', count: 9, cores: 1, memoryBytes: 1e9 }], orphans: [{ pid: 90, parent: 1, name: 'lost', command: 'lost --server', startedAtMs: 0, cpuMs: 10, memoryBytes: 1 }], notAssignedCores: 0.25, notCounted: ['orla: two were there before', 'never seen: a'],
};
const STEPS: LoadStep[] = [
    { fromMs: 0, toMs: 10_000, busyCores: 8, owners: [{ key: 'agent:a1', cores: 7, started: 1 }] },
    { fromMs: 3_000_000, toMs: 3_010_000, busyCores: 3, owners: [{ key: 'agent:a1', cores: 2, started: 5 }, { key: 'agent:a2', cores: 3, started: 2 }] },
    { fromMs: 3_010_000, toMs: 3_020_000, busyCores: 3, owners: [{ key: 'agent:a1', cores: 1, started: 5 }] },
];
const caller = (agentId: string, agentName: string, workspaceId: string, kind?: 'flow'): Caller => ({ agentId: agentId as AgentId, agentName, workspaceId, workspacePath: '/x', ...(kind ? { kind } : {}) });
const CALLERS: Record<string, Caller> = {
    genie: caller('g', OS_AGENT_NAME, OS_WORKSPACE), nova: caller('a1', 'nova', 'w1'), idle: caller('a3', 'idle', 'w1'),
    // The name alone is nobody.
    named: caller('a4', OS_AGENT_NAME, 'w1'), flow: caller('g', OS_AGENT_NAME, OS_WORKSPACE, 'flow'),
};
const ask = async (who: string, args: Answer = {}, now: LoadAnswer | null = NOW): Promise<Answer> => {
    const tool = computerLoadTools({ resolveCaller: (id) => CALLERS[id] ?? null, load: { now: () => now, history: () => ({ steps: STEPS, names: new Map([['agent:a1', NOVA], ['agent:a2', ORLA]]) }) } })[0]!;
    const r = await tool.handler(args as never, { server: 'genie', tool: 'computerLoad', headers: { 'genie-session': who } });
    return { ...(JSON.parse(r.text) as Answer), isError: r.isError };
};

describe('the genie agent', () => {
    it('gets every agent with its workspace, commands and numbers, everybody else’s programs, and what is missing, in one call', async () => {
        const a = await ask('genie');
        expect(a.isError).toBe(false);
        expect(a).toMatchObject({ processors: 8, inUse: 4, inUseByNobodyNamed: 0.25, notCounted: NOW.notCounted, others: [{ name: 'browser', running: 9, processors: 1 }], notAssignedToAnAgent: [{ pid: 90, command: 'lost --server' }] });
        expect(a.owners.map((o: Answer) => [o.kind, o.name, o.workspace, o.processors, o.started])).toEqual([['agent', 'nova', 'shop', 1.23, 300], ['terminal', 'Terminal bash', 'shop', 0.5, 300], ['agent', 'orla', 'bakery', 1.23, 300]]);
        expect(a.owners[0]).toMatchObject({ memoryMb: 5, programs: [{ name: 'git', count: 299, cpuSeconds: 9, example: 'git status' }], running: [{ pid: 7, command: 'node nova.js', cpuSeconds: 1.5 }] });
        expect(a.owners[1].agent).toBe('a1');
        expect(a.owners[2].notCounted).toBe('two were there before');
    });

    it('sees how many more there are where a list is cut', async () => {
        const processes = Array.from({ length: 25 }, (_, i) => ({ pid: i, parent: 1, name: 'n', command: null, startedAtMs: 0, cpuMs: i, memoryBytes: 0 }));
        const a = await ask('genie', {}, { ...NOW, owners: [load(NOVA, { processes, atLeast: true })] });
        expect([a.owners[0].running.length, a.owners[0].runningNotShown, a.owners[0].running[0].pid, a.owners[0].started]).toEqual([20, 5, 24, 'at least 300']);
    });

    it('is told where the number of the ended ones is not known, never none', async () => {
        const a = await ask('genie', {}, { ...NOW, owners: [load(NOVA, { programs: [{ name: ENDED_UNSEEN, count: 0, cpuMs: 9000 }, { name: 'node', count: 0, cpuMs: 5 }] })] });
        expect(a.owners[0].programs.map((p: Answer) => p.count)).toEqual(['not known', 0]);
    });

    it('asks for the last minutes too: who used how much, and when the most', async () => {
        const a = await ask('genie', { minutes: 15 });
        expect(a.earlier.owners).toEqual([{ kind: 'agent', name: 'nova', workspace: 'shop', id: 'a1', cpuSeconds: 30, started: 10, mostProcessors: 2, mostAt: new Date(3_000_000).toISOString() }, { kind: 'agent', name: 'orla', workspace: 'bakery', id: 'a2', cpuSeconds: 30, started: 2, mostProcessors: 3, mostAt: new Date(3_000_000).toISOString() }]);
        for (const minutes of [0, 61, 'all']) expect((await ask('genie', { minutes })).error).toMatch(/1 to 60/);
    });

    it('is told when there is nothing yet', async () => {
        expect((await ask('genie', {}, null)).error).toMatch(/only begun/);
    });
});

describe('any other agent', () => {
    it('gets its own programs and its terminals’, and nobody else’s name, command or number', async () => {
        for (const args of [{}, { minutes: 60 }]) {
            const a = await ask('nova', args), text = JSON.stringify(a);
            expect(a.owners.map((o: Answer) => o.name)).toEqual(['nova', 'Terminal bash']);
            for (const word of ['orla', 'bakery', 'browser', 'lost', 'never seen', 'inUse']) expect(text, word).not.toContain(word);
        }
        expect((await ask('idle')).owners).toEqual([]);
        expect((await ask('named')).owners).toEqual([]);
    });

    it('is an agent of this computer: a flow, an app and an unknown caller get nothing', async () => {
        for (const who of ['flow', 'nobody']) { const a = await ask(who); expect(a.isError, who).toBe(true); expect(a.owners).toBeUndefined(); }
    });

    it('is told by the tool’s own words what it is for and what it does not do', () => {
        expect(COMPUTER_LOAD_TOOL.description).toMatch(/^What uses this computer’s CPU and memory right now, and who started it[.] Read only/);
        expect(COMPUTER_LOAD_TOOL.description).toMatch(/every other agent sees its own programs only/);
    });
});

describe('who started what', () => {
    it('is kept with a process an agent adds, also after Genie starts again', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-1439-'));
        const pty = { open: () => ({ id: 'x', pid: 5, shell: 's', scrollback: '' }), write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {} } as unknown as PtyPort;
        const open = () => ProcessBook.open(dir, { supervisor: new ProcessSupervisor(pty, { now: () => 0, schedule: () => () => {} }), envFor: () => ({}), asleep: () => false });
        const book = await open(), input = { workspaceId: 'w1', workspacePath: dir, command: 'serve', restart: 'always' as const };
        await book.create({ ...input, name: 'theirs', by: 'a1' });
        await book.create({ ...input, name: 'mine' });
        expect(book.list().map((p) => [p.name, p.by])).toEqual([['theirs', 'a1'], ['mine', undefined]]);
        expect((await open()).list().map((p) => [p.name, p.by])).toEqual([['theirs', 'a1'], ['mine', undefined]]);
        await rm(dir, { recursive: true, force: true });
    });

    it('is told of each spawn host the moment it is forked, before it is sent anything', () => {
        const said: string[] = [];
        class Child extends EventEmitter { connected = true; constructor(readonly pid: number) { super(); } send(_f: SpawnFrame): boolean { said.push('sent'); return true; } kill(): boolean { return true; } }
        let pid = 100;
        const relay = startSpawnRelay({ entry: 'x', fork: () => new Child(pid++) as unknown as RelayChild, send: () => { /* no window */ }, onChildStart: (profile, p) => { said.push(`${profile} ${p}`); } });
        expect(said).toHaveLength(pid - 100);
        expect(said).toContain('terminals ' + (100 + said.findIndex((s) => s.startsWith('terminals'))));
        void relay.stop();
    });
});
