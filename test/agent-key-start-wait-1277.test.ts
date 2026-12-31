import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';
import { hostTynnRecovery } from '../src/main/host-tynn-recovery.js';
import { startWait } from '../src/main/start-wait.js';
import { TynnAccount } from '../src/main/tynn-account.js';
import type { TynnSessionPort } from '../src/main/tynn-agent-token.js';
import { fakeKeychain, fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';

/*
 * A START'S SECOND QUESTION TO TYNN IS ITS KEY (Tynn #1277), and it has no wait of its own: the settings and the key, for all
 * agents, are waited for once. Then an agent runs on the key it has here, which is checked when Tynn answers; one that has none
 * starts without its Tynn tools and gets them later.
 */
const PROJECT = 'project-42';
/** The wait all starts share, short here. */
const WAIT = 3_000;
/** One wait and what this computer needs for itself; two waits are more. */
const SOON = 2 * WAIT;
/** Windows writes a private file slowly. */
const TIME = 60_000;
let dir = '', workspace = '';
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'key-wait-'));
    workspace = join(dir, 'workspace');
    mkdirSync(workspace); mkdirSync(join(dir, 'agent-credentials'));
    writeFileSync(join(workspace, 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

function computer() {
    const remote: Array<{ id: string; name: string; external_id: string | null; status: string; tokens: Array<{ public_id: string; active: boolean }> }> = [];
    const state = { signedIn: true, silent: false, minted: 0, asked: 0 };
    const unanswered: Array<() => void> = [];
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
    const port: TynnSessionPort = {
        status: () => ({ signedIn: state.signedIn }), userId: () => (state.signedIn ? 'user-7' : null), savedUserId: () => 'user-7',
        request: async (path, init) => {
            state.asked += 1;
            if (state.silent) return new Promise((_ok, no) => { unanswered.push(() => no(new Error('no answer'))); });
            if (path === `/api/v1/projects/${PROJECT}/agents` && init.method === 'GET') return answer(200, { project_id: PROJECT, agents: remote });
            if (path === `/api/v1/projects/${PROJECT}/agents`) {
                const body = init.body as { name: string; external_id: string }, row = { id: `remote-${remote.length + 1}`, name: body.name, external_id: body.external_id, status: 'active', tokens: [] };
                remote.push(row);
                return answer(201, { agent: row });
            }
            if (path === '/api/v1/projects/agent-token') {
                const row = remote.find((r) => r.name === (init.body as { agent_name: string }).agent_name)!, publicId = String(++state.minted).padStart(26, '0');
                row.tokens.push({ public_id: publicId, active: true });
                return answer(200, { token: `rpk_${publicId}.${'ab'.repeat(32)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            return answer(404, {});
        },
    };
    const chain = fakeKeychain(), vaultFile = join(dir, 'agent-credentials', 'agents.json');
    /** Genie, started anew: nothing of its last run is remembered but what is on disk. */
    const genie = (ready?: () => Promise<unknown>, wait = WAIT, onAdopted?: () => Promise<void>) => {
        const starts = startWait({ ms: wait });
        const keys = hostAgentKeys({ vaultFile, keychain: chain, tynn: () => port, workspaces: () => [{ id: 'ws', path: workspace }], starts, ...(ready ? { ready } : {}), ...(onAdopted ? { onAdopted } : {}) });
        const start = async (agent: AgentRecord) => {
            const from = Date.now(), { servers, note } = await keys(agent, workspace);
            return { tools: servers.map((s) => s.name), note, took: Date.now() - from };
        };
        /** The click on Take Over. */
        const open = async (agent: AgentRecord) => {
            const from = Date.now(), { server, why } = await keys.takeOver(agent);
            return { tool: server?.name ?? null, why, took: Date.now() - from };
        };
        const usedUp = async () => { while (starts.left() > 0) await starts.within(new Promise<never>(() => {})); };
        return { keys, starts, start, open, usedUp };
    };
    const agent = (name: string): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'codex', name });
    return { state, remote, genie, agent, answers: () => { state.silent = false; for (const no of unanswered.splice(0)) no(); } };
}
const settled = () => new Promise((done) => setTimeout(done, 50));

describe('an agent that has a key here', () => {
    it('Tynn never answers: it starts after the wait, with its own key', async () => {
        const c = computer(), atlas = c.agent('atlas');
        await c.genie().start(atlas);
        c.state.silent = true;
        const started = await c.genie().start(atlas);
        expect(started).toMatchObject({ tools: ['tynn'], note: null });
        expect(started.took).toBeLessThan(SOON);
        expect(c.state.minted).toBe(1);
    }, TIME);
    it('that key is checked once Tynn answers, and only a key Tynn refuses restarts the agent', async () => {
        const c = computer(), keep = c.agent('atlas'), lose = c.agent('bolt');
        await c.genie().start(keep); await c.genie().start(lose);
        c.state.silent = true;
        const g = c.genie();
        await g.start(keep); await g.start(lose);
        expect(g.keys.waiting(), 'Tynn is asked again by itself').toBe(true);
        c.answers(); await settled();
        c.remote.find((r) => r.name === 'bolt')!.tokens[0]!.active = false;
        expect(await g.keys.recovery()).toEqual([lose.id]);
        expect(g.keys.waiting()).toBe(false);
        expect(c.state.minted).toBe(2);
    }, TIME);
    it('four at once, and four one after another: the waits do not add up', async () => {
        const c = computer(), agents = Array.from({ length: 4 }, (_, i) => c.agent(`agent-${i}`));
        for (const agent of agents) await c.genie().start(agent);
        c.state.silent = true;
        const together = c.genie(), from = Date.now();
        expect((await Promise.all(agents.map((a) => together.start(a)))).map((s) => s.tools)).toEqual(agents.map(() => ['tynn']));
        expect(Date.now() - from).toBeLessThan(SOON);
        const inTurn = c.genie(), then = Date.now();
        for (const agent of agents) expect((await inTurn.start(agent)).tools).toEqual(['tynn']);
        expect(Date.now() - then).toBeLessThan(SOON);
    }, TIME);
    it('the question for its settings used the wait: the key adds none', async () => {
        const c = computer(), atlas = c.agent('atlas');
        await c.genie().start(atlas);
        c.state.silent = true;
        const g = c.genie();
        expect(await g.starts.within(new Promise<never>(() => {}))).toBeNull();
        expect(g.starts.left()).toBeLessThanOrEqual(0);
        const started = await g.start(atlas);
        expect(started.tools).toEqual(['tynn']);
        expect(started.took).toBeLessThan(WAIT);
    }, TIME);
    it('the account is still being opened: it starts with its own key', async () => {
        const c = computer(), atlas = c.agent('atlas');
        await c.genie().start(atlas);
        c.state.signedIn = false;
        const started = await c.genie(() => new Promise(() => {})).start(atlas);
        expect(started).toMatchObject({ tools: ['tynn'], note: null });
        expect(started.took).toBeLessThan(SOON);
    }, TIME);
    it('signed out, with the wait used up: its own key all the same, and Tynn is not asked', async () => {
        const c = computer(), atlas = c.agent('atlas');
        await c.genie().start(atlas);
        c.state.signedIn = false;
        const g = c.genie(), asked = c.state.asked;
        while (g.starts.left() > 0) await g.starts.within(new Promise<never>(() => {}));
        expect(await g.start(atlas)).toMatchObject({ tools: ['tynn'], note: null });
        expect(c.state.asked).toBe(asked);
    }, TIME);
});

describe('the key it started on is refused later', () => {
    const revoke = (c: ReturnType<typeof computer>) => { c.remote[0]!.tokens[0]!.active = false; };
    it('in the middle of a turn it is not restarted; when the turn has ended it is, once, without that key', async () => {
        const c = computer(), atlas = c.agent('atlas');
        await c.genie().start(atlas);
        c.state.silent = true;
        const g = c.genie(), runs: Array<{ tools: string[]; note: string | null }> = [], said: string[] = [];
        const live = { inTurn: false }, heard: Array<(id: AgentRecord['id']) => void> = [];
        const begin = async () => { const { tools, note } = await g.start(atlas); runs.push({ tools, note }); };
        const recovery = hostTynnRecovery({
            names: (asked) => g.keys.recovery(asked), waiting: () => g.keys.waiting(), account: () => 'user-7', recheck: async () => {}, schedule: () => () => {},
            host: {
                probe: () => ({ running: true, inTurn: live.inTurn }), subscribe: (listener) => { heard.push(listener); return () => {}; }, notice: () => true,
                stop: () => { said.push('stopped'); return true; }, ended: async () => ({ verified: true, ended: 1 }) as never,
                start: async () => { await begin(); return { ok: true }; }, deliverOwed: async () => 0, againTry: () => ({ over: () => undefined, wanted: () => true }),
            },
            record: () => ({ ...atlas, threadId: 'thread-1' }), cwdFor: () => workspace,
        });
        await begin();
        expect(runs).toEqual([{ tools: ['tynn'], note: null }]);
        live.inTurn = true;
        c.answers(); await settled(); revoke(c);
        const asked = c.state.asked;
        await recovery.recover();
        expect(c.state.asked, 'Tynn was asked, and said no').toBeGreaterThan(asked);
        for (const tell of heard) tell(atlas.id);
        await recovery.recover(); await settled();
        expect(said, 'its turn goes on').toEqual([]);
        expect(runs).toHaveLength(1);
        live.inTurn = false;
        for (const tell of heard) tell(atlas.id);
        for (let i = 0; i < 200 && runs.length < 2; i++) await settled();
        await recovery.recover(); await settled();
        expect(said).toEqual(['stopped']);
        expect(runs).toHaveLength(2);
        expect(runs[1]).toMatchObject({ tools: [], note: expect.stringContaining('This agent’s Tynn key on this computer no longer works') as unknown });
        expect(c.state.minted, 'no other key is made by itself').toBe(1);
    }, TIME);
    it.each(['never answers', 'is not signed in to'] as const)('it is not used again at a later start: Tynn %s', async (how) => {
        const c = computer(), atlas = c.agent('atlas'), g = c.genie();
        await g.start(atlas);
        revoke(c);
        expect((await g.start(atlas)).tools).toEqual([]);
        if (how === 'never answers') c.state.silent = true; else c.state.signedIn = false;
        const again = await g.start(atlas);
        expect(again.tools).toEqual([]);
        expect(again.note).toContain('This agent’s Tynn key on this computer no longer works');
    }, TIME);
});

describe('Take Over shares that wait (Tynn #1356)', () => {
    const withKey = async () => { const c = computer(), atlas = c.agent('atlas'); await c.genie().start(atlas); return { c, atlas }; };
    const revoke = (c: ReturnType<typeof computer>) => { c.remote[0]!.tokens[0]!.active = false; };
    /** Its asking goes on behind the window that is open, and reads the disk before it ends: that takes as long as it takes. */
    const asksAgain = (g: ReturnType<ReturnType<typeof computer>['genie']>) => expect.poll(() => g.keys.waiting(), { message: 'Tynn is asked again by itself', timeout: 20_000 }).toBe(true);
    it('Tynn never answers: it opens after the wait, with the key the agent has', async () => {
        const { c, atlas } = await withKey();
        c.state.silent = true;
        const opened = await c.genie().open(atlas);
        expect(opened).toMatchObject({ tool: 'tynn', why: null });
        expect(opened.took).toBeLessThan(SOON);
        expect(c.state.minted).toBe(1);
    }, TIME);
    it('starts have used the wait: it adds none', async () => {
        const { c, atlas } = await withKey();
        c.state.silent = true;
        const g = c.genie();
        await g.usedUp();
        const opened = await g.open(atlas);
        expect(opened).toMatchObject({ tool: 'tynn', why: null });
        expect(opened.took).toBeLessThan(WAIT);
    }, TIME);
    it('the account is still being opened: it opens with that key as well', async () => {
        const { c, atlas } = await withKey();
        c.state.signedIn = false;
        const opened = await c.genie(() => new Promise(() => {})).open(atlas);
        expect(opened).toMatchObject({ tool: 'tynn', why: null });
        expect(opened.took).toBeLessThan(SOON);
    }, TIME);
    it('that key is checked once Tynn answers; nobody is restarted for it', async () => {
        const { c, atlas } = await withKey();
        c.state.silent = true;
        const g = c.genie();
        await g.open(atlas);
        c.answers(); await asksAgain(g);
        expect(await g.keys.recovery()).toEqual([]);
        expect(g.keys.waiting()).toBe(false);
        expect(g.keys.keyState(atlas.id)).toBeNull();
    }, TIME);
    it('Tynn refuses it then: the agent’s page says so, and nobody is restarted', async () => {
        const { c, atlas } = await withKey();
        c.state.silent = true;
        const g = c.genie();
        await g.open(atlas);
        c.answers(); await asksAgain(g); revoke(c);
        expect(await g.keys.recovery()).toEqual([]);
        expect(g.keys.keyState(atlas.id)).toBe('revoked');
        expect(g.keys.waiting()).toBe(false);
    }, TIME);
    it.each(['never answers', 'is not signed in to'] as const)('a key Tynn has refused is not used: Tynn %s', async (how) => {
        const { c, atlas } = await withKey(), g = c.genie();
        revoke(c);
        expect((await g.start(atlas)).tools).toEqual([]);
        if (how === 'never answers') c.state.silent = true; else c.state.signedIn = false;
        expect(await g.open(atlas)).toMatchObject({ tool: null, why: 'inactive' });
        c.answers(); await settled();
        expect(g.keys.keyState(atlas.id), 'its page still says it').toBe('revoked');
    }, TIME);
    it('it has none yet: it opens without Tynn and says why, and nobody is restarted when Tynn answers', async () => {
        const c = computer(), atlas = c.agent('atlas'), g = c.genie();
        c.state.silent = true;
        const opened = await g.open(atlas);
        expect(opened).toMatchObject({ tool: null, why: 'offline' });
        expect(opened.took).toBeLessThan(SOON);
        c.answers(); await settled();
        expect(await g.keys.recovery()).toEqual([]);
    }, TIME);
    it('signed out, with the wait used up: it says that, not that Tynn is away', async () => {
        const c = computer(), g = c.genie();
        c.state.signedIn = false;
        await g.usedUp();
        expect(await g.open(c.agent('atlas'))).toMatchObject({ tool: null, why: 'refused' });
    }, TIME);
    it('Tynn was silent and answers again: one that has no key yet opens with its Tynn, though starts have used the wait', async () => {
        const c = computer(), g = c.genie();
        c.state.silent = true;
        await g.open(c.agent('atlas'));
        c.answers(); await settled();
        expect(g.starts.left(), 'nothing of the wait is left').toBeLessThanOrEqual(0);
        expect(await g.open(c.agent('bolt'))).toMatchObject({ tool: 'tynn', why: null });
    }, TIME);
    it('Tynn stays silent: each of those opens after a moment, not after a wait of its own', async () => {
        const c = computer(), g = c.genie();
        c.state.silent = true;
        await g.usedUp();
        for (const name of ['atlas', 'bolt']) {
            const opened = await g.open(c.agent(name));
            expect(opened).toMatchObject({ tool: null, why: 'offline' });
            expect(opened.took).toBeLessThan(WAIT);
        }
    }, TIME);
    it('signed out, and the account is still being opened when the window can wait no longer: it says that, not that Tynn is away', async () => {
        const c = computer();
        c.state.signedIn = false;
        expect(await c.genie(() => new Promise(() => {}), 4 * WAIT).open(c.agent('atlas'))).toMatchObject({ tool: null, why: 'refused' });
    }, TIME);
    it('it is just being mounted: its key is not used before it has the settings Tynn holds for it', async () => {
        const c = computer(), atlas = c.agent('atlas');
        c.remote.push({ id: 'remote-1', name: 'atlas', external_id: 'on-another-computer', status: 'active', tokens: [] });
        let put = (): void => {}, putting = false;
        const g = c.genie(undefined, WAIT, () => new Promise((done) => { putting = true; put = done; }));
        expect(await g.open(atlas)).toMatchObject({ tool: null, why: 'offline' });
        expect(putting, 'the key is made and the settings are being put in place').toBe(true);
        expect(c.state.minted).toBe(1);
        put(); await settled();
        expect(await g.open(atlas)).toMatchObject({ tool: 'tynn', why: null });
    }, TIME);
    it('genie-host begins to ask again when one opened on a key nobody has checked', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/onTakeOverAsked: \(\) => \{ tynnRecovery\?\.kick\(\);/);
    });
});

it('a wait that has ended is used up, also when its timer rings a moment before the clock says so', async () => {
    const starts = startWait({ ms: WAIT, schedule: (_ms, ring) => { const early = setTimeout(ring, 0); return () => clearTimeout(early); } });
    expect(await starts.within(Promise.resolve('here')), 'CONTROL: an answer ends no wait').toBe('here');
    expect(starts.left()).toBeGreaterThan(0);
    expect(await starts.within(new Promise<never>(() => {}))).toBeNull();
    expect(starts.left()).toBeLessThanOrEqual(0);
});

describe('an agent that has none yet', () => {
    it('Tynn never answers: it starts without its Tynn tools, says so, and gets them once Tynn answers', async () => {
        const c = computer(), atlas = c.agent('atlas'), g = c.genie();
        c.state.silent = true;
        const started = await g.start(atlas);
        expect(started.tools).toEqual([]);
        expect(started.note).toContain('Tynn could not be reached');
        expect(started.took).toBeLessThan(SOON);
        expect(g.keys.waiting()).toBe(true);
        c.answers(); await settled();
        expect(await g.keys.recovery()).toEqual([atlas.id]);
        expect((await g.start(atlas)).tools).toEqual(['tynn']);
        expect(c.state.minted).toBe(1);
    }, TIME);
    it('signed out, with the wait used up: it says that, not that Tynn is away', async () => {
        const c = computer(), g = c.genie();
        c.state.signedIn = false;
        while (g.starts.left() > 0) await g.starts.within(new Promise<never>(() => {}));
        const started = await g.start(c.agent('atlas'));
        expect(started.tools).toEqual([]);
        expect(started.note).toContain('Genie is not signed in to Tynn');
    }, TIME);
});

it('who is signed in here is known before Tynn has answered who that is', async () => {
    const storage = fakeTynnStorage(), saved = { version: 1, state: 'signed-in', host: 'https://tynn.example', userId: 'user-7', scopes: PAIRING_SCOPES, usedCodes: [] };
    writeFileSync(storage.file, JSON.stringify(saved));
    await storage.secrets.set('tynn/pairing', PAIRING_TOKEN);
    let known: string | null = null;
    void TynnAccount.open({ ...storage, credentials: plainCredentialStore, host: () => 'https://tynn.example', cookies: { set: async () => {}, get: async () => null, clear: async () => {} }, fetch: () => new Promise(() => {}) } as never, (account) => { known = account.savedUserId(); });
    for (let i = 0; i < 100 && known === null; i++) await new Promise((done) => setTimeout(done, 20));
    expect(known).toBe('user-7');
});
