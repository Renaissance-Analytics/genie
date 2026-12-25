import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { AgentSyncView, SyncAnswer, SyncedHere } from '../src/core/agent-sync-state.js';
import { agentDetailFor } from '../src/main/agent-detail.js';
import { settleTynnSync } from '../src/main/agent-ops-host.js';
import { agentOpsPorts } from '../src/main/agent-ops-api.js';

/*
 * TWO PEOPLE CHOSE DIFFERENTLY, AND THE PERSON SAYS WHICH ON THE AGENT'S PAGE (Tynn #1005). What is taken from Tynn goes through
 * the doors the agent's own settings have; the first that is refused ends it with its reason.
 */
let atlas: AgentRecord;
let kept: Array<[string, ...unknown[]]>;
let settled: unknown[][];
let taken: SyncedHere;
beforeEach(() => {
    atlas = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' }), mcpOn: ['maps', 'mail'] } as AgentRecord;
    kept = []; settled = []; taken = {};
});
/** The registry, noting each write and keeping it. */
const registry = () => {
    const put = (door: string, over: (...a: any[]) => Partial<AgentRecord>) => async (_id: string, ...a: unknown[]) => { kept.push([door, ...a]); atlas = { ...atlas, ...over(...a) }; return atlas; };
    return {
        find: (id: string) => (id === atlas.id ? atlas : null),
        setMode: put('mode', (mode) => ({ mode })), setAutoApprove: put('autoApprove', (autoApprove) => ({ autoApprove })), setAccessScope: put('accessScope', (accessScope) => ({ accessScope })),
        setPermissions: put('permissions', (permissions) => ({ permissions })), setSkillsOff: put('skillsOff', (skillsOff) => ({ skillsOff })),
        setMcpOff: put('mcpOff', (mcpOff, mcpOn) => ({ mcpOff, mcpOn })), setIssueWatch: put('issueWatch', (issueWatch) => ({ issueWatch })),
    };
};
const ports = (over: Record<string, unknown> = {}) => ({
    registry: registry(), host: { probe: () => null },
    providerInstalled: () => false, signedIn: () => true,
    setPurpose: async (record: AgentRecord, purpose: string) => { kept.push(['purpose', record.name, purpose]); return { ok: true }; },
    tynnSync: {
        resolve: async (record: AgentRecord, key: string, choice: string, seen: string, apply: (s: SyncedHere) => Promise<SyncAnswer>) => { settled.push([record.id, key, choice, seen]); return Object.keys(taken).length ? apply(taken) : { ok: true }; },
        startAnew: async () => { settled.push(['anew']); return { ok: true }; },
    },
    ...over,
}) as never;

describe('the door', () => {
    it('hands on the agent, the setting, whose value and what the page showed', async () => {
        expect(await settleTynnSync(ports(), atlas.id, 'mine', 'mode', 'automated')).toEqual({ ok: true });
        expect(settled).toEqual([[atlas.id, 'mode', 'mine', 'automated']]);
        expect(kept).toEqual([]);
    });
    it('begins a new list, and refuses an agent it does not know, no setting, and a Genie without a list', async () => {
        expect(await settleTynnSync(ports(), atlas.id, 'anew', null, '')).toEqual({ ok: true });
        expect(settled).toEqual([['anew']]);
        expect(await settleTynnSync(ports(), 'agent_nobody', 'mine', 'mode', '')).toMatchObject({ ok: false });
        expect(await settleTynnSync(ports(), atlas.id, 'mine', null, '')).toMatchObject({ ok: false });
        expect(await settleTynnSync(ports({ tynnSync: undefined }), atlas.id, 'mine', 'mode', '')).toMatchObject({ ok: false });
        expect(settled).toHaveLength(1);
    });
});

describe('what is taken from Tynn', () => {
    it.each<[string, SyncedHere, unknown[]]>([
        ['mode', { mode: 'automated' }, ['mode', 'automated']],
        ['auto-approve', { autoApprove: true }, ['autoApprove', true]],
        ['what it may reach', { accessScope: 'all' } as SyncedHere, ['accessScope', 'all']],
        ['its tools', { permissions: 'ask' } as SyncedHere, ['permissions', 'ask']],
        ['skills switched off', { skillsOff: ['draw'] }, ['skillsOff', ['draw']]],
        ['what it is for', { purpose: 'Keeps the maps' }, ['purpose', 'atlas', 'Keeps the maps']],
        ['no IssueWatch choice of its own', { issueWatch: null } as SyncedHere, ['issueWatch', null]],
        ['an IssueWatch choice', { issueWatch: { delivery: 'off', kinds: [] } } as SyncedHere, ['issueWatch', { delivery: 'off', kinds: [] }]],
    ])('%s is put here by its own door', async (_name, put, call) => {
        taken = put;
        expect(await settleTynnSync(ports(), atlas.id, 'tynn', 'mode', 'x')).toEqual({ ok: true });
        expect(kept).toEqual([call]);
    });
    it('an MCP server Tynn has off is off here, also when this machine had it on against its workspace', async () => {
        taken = { mcpOff: ['maps'] };
        expect(await settleTynnSync(ports(), atlas.id, 'tynn', 'mcp_off', 'maps')).toEqual({ ok: true });
        expect(kept).toEqual([['mcpOff', ['maps'], ['mail']]]);
    });
    it('a provider that is not installed here refuses in its own words, and nothing after it is put', async () => {
        taken = { provider: 'codex', model: 'gpt-5', mode: 'automated' };
        const answer = await settleTynnSync(ports(), atlas.id, 'tynn', 'provider', 'codex');
        expect(answer).toMatchObject({ ok: false, reason: expect.stringContaining('not installed on this machine') });
        expect(kept).toEqual([]);
    });
    it('a mode this Genie does not know is refused, never kept', async () => {
        taken = { mode: 'dreaming' as never };
        expect(await settleTynnSync(ports(), atlas.id, 'tynn', 'mode', 'dreaming')).toMatchObject({ ok: false });
        expect(kept).toEqual([]);
    });
});

describe('what an agent is for is written to project.json', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-sync-choice-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    const wired = (locks: string[] = []) => agentOpsPorts({
        registry: () => ({ find: () => atlas, snapshot: () => ({ workspaces: [{ id: 'ws', path: dir }] }) }), engine: () => null, finished: () => [],
        withConfig: async (path: string, run: () => Promise<unknown>) => { locks.push(path); return run(); },
    } as never);
    it('with everything else in the file and in its entry left as it was, under the one writer’s lock', async () => {
        await writeFile(join(dir, 'project.json'), JSON.stringify({ name: 'maps', extra: { a: 1 } }));
        const locks: string[] = [], set = wired(locks).setPurpose!;
        expect(await set(atlas, 'Draws')).toEqual({ ok: true });
        const first = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Record<string, any>;
        expect(await set(atlas, 'Keeps the maps')).toEqual({ ok: true });
        const text = await readFile(join(dir, 'project.json'), 'utf8');
        expect(first).toMatchObject({ name: 'maps', extra: { a: 1 } });
        expect(text).toContain('Keeps the maps');
        expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(first).replace('Draws', 'Keeps the maps')));
        expect(locks).toEqual([dir, dir]);
    });
    it('an entry without a purpose keeps its provider and its model', async () => {
        await writeFile(join(dir, 'project.json'), JSON.stringify({ name: 'maps', agents: { atlas: { provider: 'claude', model: 'opus' } } }));
        expect(await wired().setPurpose!(atlas, 'Draws')).toEqual({ ok: true });
        expect((JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { agents: unknown }).agents).toEqual({ atlas: { purpose: 'Draws', provider: 'claude', model: 'opus' } });
    });
    it('a file that cannot be read as JSON is left alone, and that is said', async () => {
        await writeFile(join(dir, 'project.json'), '{ not json');
        expect(await wired().setPurpose!(atlas, 'Draws')).toMatchObject({ ok: false, reason: expect.stringContaining('project.json') });
        expect(await readFile(join(dir, 'project.json'), 'utf8')).toBe('{ not json');
    });
});

describe('the agent’s page is told how its settings stand', () => {
    const engine = { probe: () => null, ledgerFor: () => [], turnsFor: () => 0, recentStderrFor: () => [], rowsFor: () => [], refusals: new Map() };
    const detail = (view: AgentSyncView | null) => agentDetailFor({ registry: { find: () => atlas, listAgents: () => [atlas], defaultAgentOf: () => null }, engine, cwdFor: () => '/w', tynnSync: () => view } as never, atlas.id) as unknown as Record<string, unknown>;
    it('and nothing when there is nothing to say', () => {
        expect(detail({ state: 'waiting' }).tynnSync).toEqual({ state: 'waiting' });
        expect(detail(null)).not.toHaveProperty('tynnSync');
    });
});
