import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { privateKind } from '../src/core/agent-sync.js';
import { agentSyncFile } from '../src/main/agent-sync-file.js';
import { agentTynnPrep } from '../src/main/agent-tynn-prep.js';
import { startWait } from '../src/main/start-wait.js';

/** The list on disk, and what the host tells the queue about an agent (Tynn #1005). */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-sync-1005-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('the list’s file', () => {
    it('none yet is null, and what is written is read back whole', async () => {
        const file = agentSyncFile(join(dir, 'agent-sync', 'changes.json'));
        expect(await file.read()).toBeNull();
        await file.write('{"a":1}'); await file.write('{"b":2}');
        expect(await agentSyncFile(join(dir, 'agent-sync', 'changes.json')).read()).toBe('{"b":2}');
        expect(await readdir(join(dir, 'agent-sync')), 'nothing half-written stays').toEqual(['changes.json']);
    });

    it('one that is there and cannot be read throws, and never counts as none', async () => {
        await mkdir(join(dir, 'agent-sync', 'changes.json'), { recursive: true });
        await expect(agentSyncFile(join(dir, 'agent-sync', 'changes.json')).read()).rejects.toThrow();
    });

    it('put aside, it is kept, and a new list is begun beside it, also after a restart', async () => {
        const path = join(dir, 'agent-sync', 'changes.json');
        const file = agentSyncFile(path, () => 1_700_000_000_000);
        await file.write('{ broken');
        await file.setAside();
        expect(await file.read()).toBeNull();
        expect(await readFile(join(dir, 'agent-sync.json.corrupt-1700000000000'), 'utf8')).toBe('{ broken');
        await file.write('{"new":1}');
        expect(await agentSyncFile(path).read()).toBe('{"new":1}');
    });
});

describe('what the host says of an agent', () => {
    const PROJECT = 'project-42';
    const rig = async (project: unknown = { tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Keeps the maps.' } } }, waitMs?: number) => {
        const agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' });
        await writeFile(join(dir, 'project.json'), JSON.stringify(project));
        const agents: Array<Record<string, unknown>> = [];
        const held = new Map<string, string>();
        const asleep = { on: false };
        const asked: Array<Promise<unknown>> = [];
        const during: { adopt: null | (() => Promise<void>) } = { adopt: null };
        const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
        const tynn = {
            status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => 'user-7',
            request: async (path: string, init: { method: string; body?: any }) => {
                if (path.endsWith('/agents') && init.method === 'GET') return answer({ project_id: PROJECT, agents });
                if (path.includes('/home')) return answer({});
                if (path.endsWith('/agent-token')) { const id = '1'.padStart(26, '0'); return answer({ token: `rpk_${id}.${'1'.repeat(64)}`, agent: { id: 'remote-1' }, mcp_url: 'https://tynn.ai/mcp/tynn' }); }
                return answer({});
            },
        };
        agents.push({ id: 'remote-1', name: 'atlas', external_id: 'agent_elsewhere', status: 'active', config: { provider: 'claude', mode: 'automated' }, tokens: [] });
        const prep = agentTynnPrep({
            vaultFile: join(dir, 'vault', 'agents.json'),
            secrets: { probe: async () => ({ ok: true }), get: async (n: string) => (held.has(n) ? { kind: 'value', value: held.get(n)! } : { kind: 'missing' }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true }; } } as never,
            tynn: () => tynn as never, workspaces: () => [{ id: 'ws', path: dir, asleep: asleep.on }], whereabouts: () => false, ...(waitMs === undefined ? {} : { starts: startWait({ ms: waitMs }) }),
            onAdopted: async () => { await during.adopt?.(); },
            onTakeOverAsked: () => { asked.push(prep.bindings(agent)); },
        });
        return { agent, prep, asleep, during, asked };
    };

    it('its purpose comes from project.json, and its Tynn agent from the vault, for the project the workspace is linked to', async () => {
        const { agent, prep } = await rig();
        expect(await prep.bindings(agent)).toEqual([]);
        await prep.prepare(agent, new AbortController().signal);
        expect(await prep.bindings(agent)).toEqual([{ userId: 'user-7', projectId: PROJECT, remoteId: 'remote-1' }]);
        expect(await prep.purposeOf(agent)).toBe('Keeps the maps.');
        await writeFile(join(dir, 'project.json'), JSON.stringify({ tynn: { projectId: 'another-project' } }));
        expect(await prep.bindings(agent), 'linked to another project now').toEqual([]);
        expect(await prep.purposeOf(agent)).toBeNull();
    });

    it('while it is mounted, and before it has the settings Tynn holds, there is no answer yet', async () => {
        const { agent, prep, during } = await rig();
        const heard: unknown[] = [];
        during.adopt = async () => { heard.push(await prep.bindings(agent)); };
        await prep.prepare(agent, new AbortController().signal);
        expect(heard).toEqual([null]);
        expect(await prep.bindings(agent)).toHaveLength(1);
    });

    it('mounted by a Take Over: no answer while it mounts, and one look once it has, also when the person no longer waited', async () => {
        const { agent, prep, during, asked } = await rig(undefined, 20);
        const heard: unknown[] = [];
        let go = () => {};
        const held = new Promise<void>((r) => { go = r; });
        const mounting = new Promise<void>((r) => { during.adopt = async () => { heard.push(await prep.bindings(agent)); r(); await held; }; });
        await prep.takeOver(agent);
        await mounting;
        expect([heard, asked.length], 'the TUI is up, and Tynn’s settings are not here yet').toEqual([[null], 0]);
        go();
        await expect.poll(() => asked.length).toBe(1);
        expect(await asked[0]).toHaveLength(1);
    });

    it('a hibernated workspace’s folder is not read', async () => {
        const { agent, prep, asleep } = await rig();
        await prep.prepare(agent, new AbortController().signal);
        asleep.on = true;
        await rm(join(dir, 'project.json'));
        expect(await prep.bindings(agent)).toEqual([]);
        expect(await prep.purposeOf(agent)).toBeNull();
    });
});

describe('what never leaves this computer', () => {
    const back = String.fromCharCode(92);
    it.each([
        ['a folder', `D:${back}work${back}maps`], ['a folder', 'D:/work/maps'], ['a folder', `${back}${back}server${back}share`], ['a folder', '~/maps'], ['a folder', '/Users/someone/maps'],
    ])('%s: %s', (_what, value) => { expect(privateKind([value])).toBe('a folder of this computer'); });
    it.each([['ghp_', 'a1B2'.repeat(6)], ['rpk_', 'a1b2'.repeat(6)], ['', 'a1b2c3d4'.repeat(4)], ['AKIA', 'ABCD1234EFGH5678']])('a key that begins with "%s"', (start, rest) => {
        expect(privateKind({ kinds: [`${start}${rest}`] })).toBe('a key');
    });
    it.each(['.agents/atlas/AGENT.md', 'claude-opus-4-1-20250805', 'Reads and/or writes the docs.', 'https://tynn.ai/home/someone', 'plugin:maps', 'Skill/sub-skill', 'gpt-5.1-codex'])('ordinary words are none: %s', (value) => {
        expect(privateKind(value)).toBeNull();
    });
});
