import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import * as words from '../src/core/tynn-key-state.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';

/*
 * GENIE'S RECORD OF THIS COMPUTER'S TYNN KEYS IS DAMAGED (Tynn #1277). No agent has its Tynn tools, and no click helped: every
 * request read the same record first. The person can start a new one: the damaged one is put aside, never written over, and each
 * agent asks for a new key. The old keys go on working in Tynn, and that is said.
 */
const PROJECT = 'project-42';
let dir: string, atlas: AgentRecord, bolt: AgentRecord, held: Map<string, string>;
let t: { agents: any[]; minted: number; signedIn: boolean; posts: number };
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-record-1277-')); held = new Map(); t = { agents: [], minted: 0, signedIn: true, posts: 0 };
    for (const d of ['workspace', 'agent-credentials']) mkdirSync(join(dir, d));
    writeFileSync(join(dir, 'workspace', 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
    [atlas, bolt] = ['atlas', 'bolt'].map((name) => agentRecord({ id: mintAgentId(), workspaceId: 'ws', name, provider: 'claude' })) as [AgentRecord, AgentRecord];
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const vault = () => join(dir, 'agent-credentials', 'agents.json');
const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
const tynn = {
    status: () => ({ signedIn: t.signedIn }), userId: () => (t.signedIn ? 'user-7' : null), savedUserId: () => 'user-7',
    request: async (path: string, init: { method: string; body?: any }) => {
        if (path.endsWith('/agents') && init.method === 'GET') return answer(200, { project_id: PROJECT, agents: t.agents });
        if (path.endsWith('/agents') && init.method === 'POST') { t.posts++; const row = { id: `remote-${t.agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] }; t.agents.push(row); return answer(201, { agent: row }); }
        if (path === '/api/v1/projects/agent-token') {
            const row = t.agents.find((a) => a.name === init.body.agent_name); if (!row) return answer(404, {});
            const id = String(++t.minted).padStart(26, '0'); row.tokens.push({ id: `key-${t.minted}`, public_id: id, active: true, last_used_at: null });
            return answer(200, { token: `rpk_${id}.${'a'.repeat(64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        }
        return answer(404, {});
    },
};
const roster = () => [atlas, bolt];
const host = () => hostAgentKeys({
    vaultFile: vault(), tynn: () => tynn as never, workspaces: () => [{ id: 'ws', path: join(dir, 'workspace') }], agents: roster,
    current: (id: string) => roster().find((a) => a.id === id) ?? null,
    keychain: {
        probe: async () => ({ ok: true }), get: async (n: string) => (held.has(n) ? { kind: 'value', value: held.get(n) } : { kind: 'missing' }),
        set: async (n: string, v: string) => { held.set(n, v); return { ok: true }; }, delete: async (n: string) => { held.delete(n); return { ok: true }; },
    } as never,
} as never) as any;
const start = async (keys: any, agent: AgentRecord) => (await keys(agent, join(dir, 'workspace'))).servers.length as number;
/** Both had their keys, and the record is damaged since. */
async function damaged(text = '{"version":1,"records":{"half') {
    const before = host();
    expect([await start(before, atlas), await start(before, bolt)]).toEqual([1, 1]);
    writeFileSync(vault(), text);
    return host();
}

describe('the record of this computer’s Tynn keys is damaged', () => {
    it.each(['{"version":1,"records":{"half', '[]', '{"version":9,"records":{}}'])('%s: the agent’s page says so, and nothing is written over', async (text) => {
        const keys = await damaged(text);
        expect(await start(keys, atlas)).toBe(0);
        expect(keys.keyState(atlas.id)).toBe('damaged');
        expect(readFileSync(vault(), 'utf8')).toBe(text);
        expect(t.minted).toBe(2);
    });
    it('what it says: what is the matter, that the old keys still work, and one button of its own', () => {
        expect(words.tynnKeyWords('damaged' as never)).toBe('Genie’s record of this computer’s Tynn keys is damaged, so its agents have no Tynn tools. A new record asks Tynn for new keys. The old ones still work in Tynn until you revoke them there: Genie no longer knows which were its own.');
        expect(words.renewLabel('damaged' as never)).toBe('Start a new record');
        expect(words.renewable('damaged' as never)).toBe(true);
        expect(words.tynnKeyNote('damaged' as never)).toContain('“Start a new record”');
    });
    it('the click puts the damaged one aside, and every agent gets a new key, each its own Tynn agent as before', async () => {
        const keys = await damaged();
        await start(keys, atlas);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        await keys.recovery();
        expect([t.minted, t.posts, t.agents.map((a) => a.tokens.length)]).toEqual([4, 2, [2, 2]]);
        const aside = readdirSync(dir).filter((n) => n.startsWith('agent-credentials.json.corrupt-'));
        expect(aside).toHaveLength(1);
        expect(readFileSync(join(dir, aside[0]!), 'utf8')).toBe('{"version":1,"records":{"half');
        expect([await start(keys, atlas), await start(keys, bolt), keys.keyState(atlas.id)]).toEqual([1, 1, null]);
        expect(t.minted, 'one new key each').toBe(4);
    });
    it('no old key was revoked by it', async () => {
        const keys = await damaged(); await start(keys, atlas); await keys.renew(atlas);
        expect(t.agents.flatMap((a) => a.tokens).every((k: any) => k.active)).toBe(true);
    });
    it('without the click nothing is put aside, over starts, recoveries and a restart of Genie', async () => {
        let keys = await damaged();
        for (let i = 0; i < 2; i++) { await start(keys, atlas); await keys.recovery(); keys = host(); }
        expect([t.minted, readFileSync(vault(), 'utf8')]).toEqual([2, '{"version":1,"records":{"half']);
    });
    it('signed out it is left alone, and says to sign in', async () => {
        const keys = await damaged(); await start(keys, atlas); t.signedIn = false;
        expect(await keys.renew(atlas)).toMatchObject({ ok: false, reason: expect.stringMatching(/Sign in to Tynn first/) });
        expect(readFileSync(vault(), 'utf8')).toBe('{"version":1,"records":{"half');
    });
    it('it can be read again by the time of the click: it is kept', async () => {
        const keys = host(); await start(keys, atlas); const good = readFileSync(vault(), 'utf8');
        writeFileSync(vault(), 'x'); await start(keys, atlas); writeFileSync(vault(), good);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: false });
        expect([readFileSync(vault(), 'utf8'), t.minted]).toEqual([good, 1]);
    });
    it('a renewal of a revoked key puts no record aside', async () => {
        const keys = host(); await start(keys, atlas); t.agents[0].tokens[0].active = false; await start(keys, atlas);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        expect(readdirSync(dir).filter((n) => n.includes('corrupt'))).toEqual([]);
    });
});

describe('an agent that was renamed before Tynn heard of it here', () => {
    it('is the shared agent of its old name, not a second one', async () => {
        t.agents.push({ id: 'remote-9', name: 'atlas', external_id: 'agent-of-another-computer', status: 'active', config: null, tokens: [] });
        atlas = { ...atlas, name: 'nova', formerNames: ['atlas'] } as AgentRecord;
        expect(await start(host(), atlas)).toBe(1);
        expect([t.posts, t.agents.length, t.agents[0].tokens.length]).toEqual([0, 1, 1]);
    });
    it('a Tynn agent of its new name goes first', async () => {
        for (const [id, name] of [['remote-8', 'nova'], ['remote-9', 'atlas']]) t.agents.push({ id, name, external_id: `of-${id}`, status: 'active', config: null, tokens: [] });
        atlas = { ...atlas, name: 'nova', formerNames: ['atlas'] } as AgentRecord;
        await start(host(), atlas);
        expect(t.agents.map((a) => a.tokens.length)).toEqual([1, 0]);
    });
});
