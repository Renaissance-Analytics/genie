import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpServer } from '@particle-academy/prism-acp';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { agentDetailFor } from '../src/main/agent-detail.js';
import { renewTynnKey } from '../src/main/agent-ops-host.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';

/*
 * A REVOKED TYNN KEY IS MADE NEW FROM THE AGENT'S PAGE (Tynn #1289). Tynn lists this machine's key for an agent as not active:
 * the agent starts without its Tynn tools, and only the person's click makes another key. Suspended and archived agents get
 * none. A request whose answer was lost is said, and is never turned into a second key.
 */
const PROJECT = 'project-42';
type Token = { id: string; public_id: string; active: boolean; last_used_at: string | null };
type Remote = { id: string; name: string; external_id: string | null; status: string; config: Record<string, unknown> | null; tokens: Token[] };
type Answer = 'ok' | 'lost' | 'lost-before' | 'refused' | 'down';

function fakeTynn() {
    const agents: Remote[] = [];
    const state = { signedIn: true, minted: 0, mint: 'ok' as Answer, other: [] as string[] };
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const tynn = {
        status: () => ({ signedIn: state.signedIn }), userId: () => (state.signedIn ? 'user-7' : null), savedUserId: () => 'user-7',
        request: async (path: string, init: { method: string; body?: any }) => {
            if (path === base && init.method === 'GET') return answer(200, { project_id: PROJECT, agents });
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] };
                agents.push(row);
                return answer(201, { created: true, agent: row });
            }
            if (path === '/api/v1/projects/agent-token' && init.method === 'POST') {
                const row = agents.find((a) => a.name === init.body.agent_name);
                if (!row) return answer(404, {});
                if (state.mint === 'refused') return answer(404, {});
                if (state.mint === 'lost-before') throw new Error('socket closed');
                state.minted++;
                const publicId = String(state.minted).padStart(26, '0');
                row.tokens.push({ id: `key-${state.minted}`, public_id: publicId, active: true, last_used_at: null });
                if (state.mint === 'lost') throw new Error('socket closed');
                return answer(200, { token: `rpk_${publicId}.${state.minted.toString(16).repeat(64).slice(0, 64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            state.other.push(`${init.method} ${path}`);
            return answer(404, {});
        },
    };
    return { agents, state, tynn };
}

let dir: string;
let held: Map<string, string>;
let t: ReturnType<typeof fakeTynn>;
let atlas: AgentRecord;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-key-renew-1289-'));
    mkdirSync(join(dir, 'workspace'));
    mkdirSync(join(dir, 'agent-credentials'));
    writeFileSync(join(dir, 'workspace', 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
    held = new Map();
    t = fakeTynn();
    atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const vaultFile = () => join(dir, 'agent-credentials', 'agents.json');
/** This machine's host, started (again): its vault and keychain are the ones on disk. */
const host = (told: string[] = []) => hostAgentKeys({
    onKeyState: (id: string) => { told.push(id); },
    vaultFile: vaultFile(),
    keychain: {
        probe: async () => ({ ok: true as const }),
        get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
        set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
    } as never,
    tynn: () => t.tynn as never, workspaces: () => [{ id: 'ws', path: join(dir, 'workspace') }],
} as never) as any;
const bearer = (servers: readonly McpServer[]) => (servers.find((s) => s.name === 'tynn') as { headers?: { value: string }[] } | undefined)?.headers?.[0]?.value ?? null;
const start = async (keys: any) => { const r = await keys(atlas, join(dir, 'workspace')); return { key: bearer(r.servers), note: r.note as string | null }; };
const lastKey = () => `Bearer rpk_${String(t.state.minted).padStart(26, '0')}.${t.state.minted.toString(16).repeat(64).slice(0, 64)}`;
/** Its first key is made, and somebody revokes it in Tynn. */
async function revoked() {
    const keys = host();
    expect((await start(keys)).key).toBe(lastKey());
    t.agents[0]!.tokens[0]!.active = false;
    t.agents[0]!.tokens[0]!.last_used_at = '2026-12-01T00:00:00Z';
    return keys;
}

describe('a key somebody revoked in Tynn', () => {
    it('the page hears that this computer’s key no longer works, and the chat points at the button there', async () => {
        const keys = await revoked();
        const without = await start(keys);
        expect(without.key).toBeNull();
        expect(keys.keyState(atlas.id)).toBe('revoked');
        expect(without.note).toContain('Tynn key on this computer no longer works');
        expect(without.note).toContain('“Make a new key”');
        expect(without.note).not.toMatch(/in Tynn, then restart/);
    });

    it('without the click no key is made: over many starts, recoveries and a restart of Genie', async () => {
        let keys = await revoked();
        for (let i = 0; i < 3; i++) { await start(keys); await keys.recovery(); }
        keys = host();
        for (let i = 0; i < 3; i++) { expect((await start(keys)).key).toBeNull(); await keys.recovery(); }
        expect(t.state.minted).toBe(1);
        expect(keys.keyState(atlas.id)).toBe('revoked');
    });

    it('one click makes one new key, and the next session has its tools; the old and the others’ keys stay as they are', async () => {
        const keys = await revoked();
        t.agents[0]!.tokens.push({ id: 'key-other', public_id: 'OTHER'.padStart(26, '0'), active: true, last_used_at: null });
        const before = JSON.stringify(t.agents[0]!.tokens);
        await start(keys);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        expect(t.state.minted).toBe(2);
        expect(keys.keyState(atlas.id)).toBeNull();
        const next = await start(keys);
        expect(next).toEqual({ key: lastKey(), note: null });
        expect(JSON.stringify(t.agents[0]!.tokens.slice(0, 2)), 'nothing was revoked or changed').toBe(before);
        expect(t.state.other).toEqual([]);
        // It is the key a restarted Genie finds too.
        expect((await start(host())).key).toBe(lastKey());
        expect(t.state.minted).toBe(2);
    });

    it('a running agent is named once for a restart at its idle, so it need not be restarted by hand', async () => {
        const keys = await revoked();
        await start(keys);
        await keys.renew(atlas);
        expect(await keys.recovery()).toEqual([atlas.id]);
        await start(keys);
        expect(await keys.recovery()).toEqual([]);
    });

    it('pressed twice at once, or again after it worked: still one new key', async () => {
        const keys = await revoked();
        await start(keys);
        const both = await Promise.all([keys.renew(atlas), keys.renew(atlas)]);
        expect(both).toEqual([{ ok: true, made: true }, { ok: true, made: true }]);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: false });
        expect(t.state.minted).toBe(2);
    });

    it('a click for an agent whose key works makes none', async () => {
        const keys = host();
        await start(keys);
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: false });
        expect(t.state.minted).toBe(1);
        expect(await keys.recovery(), 'and restarts nothing').toEqual([]);
    });

    it('a click for an agent with no key here yet makes none and registers nothing: its first start does that', async () => {
        const keys = host();
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(t.state.minted).toBe(0);
        expect(t.agents).toEqual([]);
    });

    it('signed out: no key, and it says to sign in', async () => {
        const keys = await revoked();
        await start(keys);
        t.state.signedIn = false;
        expect(await keys.renew(atlas)).toEqual({ ok: false, reason: 'Sign in to Tynn first (Settings → Accounts), then make the key.' });
        expect(t.state.minted).toBe(1);
        expect(keys.keyState(atlas.id)).toBe('revoked');
    });

    it('Tynn says no: it is said, nothing is left half done, and the next click works', async () => {
        const keys = await revoked();
        await start(keys);
        t.state.mint = 'refused';
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(keys.keyState(atlas.id)).toBe('revoked');
        t.state.mint = 'ok';
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        expect(t.state.minted).toBe(2);
    });
});

describe.each(['suspended', 'archived'])('an agent that is %s in Tynn', (status) => {
    it('the page and the chat say which it is, and a click makes no key', async () => {
        const keys = await revoked();
        t.agents[0]!.status = status;
        const without = await start(keys);
        expect(without.key).toBeNull();
        expect(keys.keyState(atlas.id)).toBe(status);
        expect(without.note).toContain(`This agent is ${status} in Tynn`);
        expect(without.note).not.toContain('Make a new key');
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(t.state.minted).toBe(1);
        expect(keys.keyState(atlas.id)).toBe(status);
    });
});

describe('a request whose answer was lost', () => {
    it('Tynn made the key: the page says so, and no click makes another while that one is there', async () => {
        const keys = await revoked();
        await start(keys);
        t.state.mint = 'lost';
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(keys.keyState(atlas.id)).toBe('unconfirmed');
        t.state.mint = 'ok';
        for (const again of [keys, host()]) {
            const without = await start(again);
            expect(without.key).toBeNull();
            expect(without.note).toContain('unconfirmed');
            expect(again.keyState(atlas.id)).toBe('unconfirmed');
            const pressed = await again.renew(atlas);
            expect(pressed).toMatchObject({ ok: false });
            expect(pressed.reason).toMatch(/Revoke it in Tynn/);
        }
        expect(t.state.minted).toBe(2);
        // The person revoked the one that never arrived: now a click makes one.
        t.agents[0]!.tokens.at(-1)!.active = false;
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        expect(t.state.minted).toBe(3);
        expect((await start(keys)).key).toBe(lastKey());
    });

    it('Tynn never got it: a click makes the one key; another person’s unused key from before does not stand in the way', async () => {
        const keys = await revoked();
        t.agents[0]!.tokens.push({ id: 'key-other', public_id: 'OTHER'.padStart(26, '0'), active: true, last_used_at: null });
        await start(keys);
        t.state.mint = 'lost-before';
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(keys.keyState(atlas.id)).toBe('unconfirmed');
        t.state.mint = 'ok';
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
        expect(t.state.minted).toBe(2);
    });

    it('a first key whose answer was lost is said and settled the same way', async () => {
        t.state.mint = 'lost';
        const keys = host();
        await start(keys);
        expect(keys.keyState(atlas.id)).toBe('unconfirmed');
        t.state.mint = 'ok';
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(t.state.minted).toBe(1);
    });

    it('a record an older Genie left, with no list of what was there: any unused key stands in the way', async () => {
        const keys = await revoked();
        const file = JSON.parse(readFileSync(vaultFile(), 'utf8'));
        const [id, row] = Object.entries(file.records)[0] as [string, Record<string, unknown>];
        const { publicId: _gone, ...left } = row;
        writeFileSync(vaultFile(), JSON.stringify({ version: 1, records: { [id]: { ...left, state: 'pending' } } }));
        t.agents[0]!.tokens.push({ id: 'key-other', public_id: 'OTHER'.padStart(26, '0'), active: true, last_used_at: null });
        await start(keys);
        expect(await keys.renew(atlas)).toMatchObject({ ok: false });
        expect(t.state.minted).toBe(1);
        t.agents[0]!.tokens.at(-1)!.last_used_at = '2026-12-02T00:00:00Z';
        expect(await keys.renew(atlas)).toEqual({ ok: true, made: true });
    });
});

describe('the key itself stays on this machine', () => {
    it('no answer, message or page detail carries it, so none reaches another window', async () => {
        const keys = await revoked();
        const said: unknown[] = [(await start(keys)).note, keys.keyState(atlas.id), await keys.renew(atlas)];
        const key = lastKey().replace('Bearer ', '');
        said.push((await start(keys)).note, keys.keyState(atlas.id), await keys.renew(atlas));
        expect([...held.values()], 'CONTROL: it was made, and is in this machine’s keychain').toContain(key);
        expect(JSON.stringify(said)).not.toMatch(/rpk_|[0-9a-f]{64}/);
    });
    it('the host’s door passes on only whether a key was made, or why not', async () => {
        const ops = (answer: object) => ({ registry: { find: () => atlas }, renewTynnKey: async () => answer }) as never;
        expect(await renewTynnKey(ops({ ok: true, made: true, token: 'not-to-be-sent' }), atlas.id)).toEqual({ ok: true, made: true });
        expect(await renewTynnKey(ops({ ok: false, reason: 'No.', token: 'not-to-be-sent' }), atlas.id)).toEqual({ ok: false, reason: 'No.' });
    });
});

describe('the agent’s page is told', () => {
    it('the moment what is the matter changes: at a start, after a lost answer, after the new key; and only then', async () => {
        await revoked();
        const told: string[] = [];
        const keys = host(told);
        await start(keys);
        expect(told).toEqual([atlas.id]);
        await start(keys);
        expect(told, 'the same again is no news').toEqual([atlas.id]);
        t.state.mint = 'lost';
        await keys.renew(atlas);
        expect(told).toHaveLength(2);
        t.state.mint = 'ok';
        t.agents[0]!.tokens.at(-1)!.active = false;
        await keys.renew(atlas);
        expect(told).toHaveLength(3);
        await start(keys);
        expect(told).toHaveLength(3);
        // The page reads an agent's detail when its record is said to have changed, never at a new snapshot alone.
        expect(readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8')).toMatch(/onKeyState: \(id\) => phoneRegistryNow\?\.touchAgent\(id as AgentId\)/);
    });
    const engine = { probe: () => null, ledgerFor: () => [], turnsFor: () => 0, recentStderrFor: () => [], rowsFor: () => [], refusals: new Map() };
    const detail = (state: string | null) => agentDetailFor({ registry: { find: () => atlas, listAgents: () => [atlas], defaultAgentOf: () => null }, engine, cwdFor: () => '/w', tynnKeyState: () => state } as never, atlas.id) as unknown as Record<string, unknown>;
    it('with what is the matter, and nothing when nothing is', () => {
        expect(detail('revoked').tynnKey).toBe('revoked');
        expect(detail(null)).not.toHaveProperty('tynnKey');
    });
    it('the running Genie hands the host’s answer and the button’s door to it', () => {
        const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
        expect(src('src/main/genie-host.ts')).toMatch(/tynnKeyState: \(id\) => agentKeys\.keyState\(id\)/);
        expect(src('src/main/genie-host.ts')).toMatch(/agentKeys\.renew\(agent\)[\s\S]{0,200}tynnRecovery\?\.recover\(\)/);
        expect(src('src/renderer/Shell.tsx')).toContain('tynnKey={agentDetail.tynnKey}');
        // The phone's page of an agent has it too: its own detail, and the same door.
        expect(src('src/renderer/components/MobileShell.tsx')).toContain('state={detail.tynnKey}');
        expect(src('src/renderer/App.tsx').match(/onRenewTynnKey/g)).toHaveLength(2);
    });
});
