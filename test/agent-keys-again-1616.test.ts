import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { noticeClass, waitsOnPerson, type DeckItem } from '../src/core/deck.js';
import { AttachHost } from '../src/main/attach-host.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';

/*
 * ONE PRESS FOR EVERY AGENT WHOSE TYNN KEY IS GONE (Tynn #1616). Signed in to Tynn again on a computer whose agents' keys were
 * revoked: one line says how many agents need a new key, and one press makes them all. The one that could not be made is named
 * with the reason. Genie looks, and makes nothing, until the person presses.
 */
const PROJECT = 'project-42';
const ITEM = 'genie:attach:agent-keys', PRESS = 'agent-keys';
type Remote = { id: string; name: string; external_id: string; status: string; config: null; tokens: { id: string; public_id: string; active: boolean; last_used_at: string | null }[] };

/** Tynn, with what it was asked. `refuse`: the names it makes no key for. `hold`: a mint waits for this. */
function fakeTynn() {
    const agents: Remote[] = [];
    const state = { signedIn: true, user: 'user-7', away: false, minted: 0, refuse: new Set<string>(), refuseWith: 422, hold: null as Promise<void> | null, holdList: null as Promise<void> | null, asked: [] as string[] };
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
    const base = `/api/v1/projects/${PROJECT}/agents`;
    const tynn = {
        status: () => ({ signedIn: state.signedIn }), userId: () => (state.signedIn ? state.user : null), savedUserId: () => state.user,
        request: async (path: string, init: { method: string; body?: any }) => {
            state.asked.push(`${init.method} ${path}`);
            if (state.away) throw new Error('socket closed');
            if (path === base && init.method === 'GET') { const body = JSON.parse(JSON.stringify({ project_id: PROJECT, agents })); await state.holdList; return answer(200, body); }
            if (path === base && init.method === 'POST') {
                const row: Remote = { id: `remote-${agents.length + 1}`, name: init.body.name, external_id: init.body.external_id, status: 'active', config: null, tokens: [] };
                agents.push(row);
                return answer(201, { created: true, agent: row });
            }
            if (path === '/api/v1/projects/agent-token' && init.method === 'POST') {
                await state.hold;
                const row = agents.find((a) => a.name === init.body.agent_name);
                if (!row || state.refuse.has(row.name)) return answer(state.refuseWith, {});
                const publicId = String(state.minted += 1).padStart(26, '0');
                row.tokens.push({ id: `key-${state.minted}`, public_id: publicId, active: true, last_used_at: null });
                return answer(200, { token: `rpk_${publicId}.${'a'.repeat(64)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            return answer(404, {});
        },
    };
    return { agents, state, tynn };
}

let dir: string;
let held: Map<string, string>;
let t: ReturnType<typeof fakeTynn>;
let crew: AgentRecord[];
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-keys-again-1616-'));
    mkdirSync(join(dir, 'workspace')); mkdirSync(join(dir, 'agent-credentials'));
    writeFileSync(join(dir, 'workspace', 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
    held = new Map();
    t = fakeTynn();
    crew = ['atlas', 'birch', 'cedar'].map((name) => agentRecord({ id: mintAgentId(), workspaceId: 'ws', name, provider: 'claude' }));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const keychain = {
    probe: async () => ({ ok: true as const }),
    get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
    set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
    delete: async (n: string) => { held.delete(n); return { ok: true as const }; },
};
/** This machine's host, started (again): its vault and keychain are the ones on disk. */
const host = (onKeyState: (id: string) => void = () => {}): any => hostAgentKeys({
    onKeyState, vaultFile: join(dir, 'agent-credentials', 'agents.json'), keychain: keychain as never, tynn: () => t.tynn as never,
    current: (id: string) => crew.find((a) => a.id === id) ?? null,
    workspaces: () => [{ id: 'ws', path: join(dir, 'workspace') }],
} as never);
const nameOf = (id: string) => crew.find((a) => a.id === id)!.name;
/** Every agent has had its key; then the computer was taken out of Tynn, which ends them. */
async function allRevoked() {
    const keys = host();
    for (const a of crew) await keys(a, join(dir, 'workspace'));
    for (const a of t.agents) for (const k of a.tokens) { k.active = false; k.last_used_at = '2026-12-01T00:00:00Z'; }
    t.state.asked.length = 0;
}
const mints = () => t.state.asked.filter((a) => a.startsWith('POST')).length;

/** The Deck's line over the real keys, wired as genie-host does. */
async function line(signedIn: () => boolean = () => t.state.signedIn) {
    let attach: AttachHost | null = null;
    const keys = host(() => { void attach?.refresh(); });
    attach = await AttachHost.open({ file: join(dir, 'attach-report.json'), attach: { kind: 'same', notRemoved: [] }, secrets: keychain as never, mailInboxIds: async () => [], now: () => 5 });
    const drawn: (DeckItem | undefined)[] = [];
    /** Whom the press asked a key for, one entry for each time. */
    const askedFor: string[] = [];
    const item = () => attach!.items().find((i) => i.id === ITEM);
    attach.onChange(() => { drawn.push(item()); });
    await attach.wire({
        tynn: () => ({ onRecord: true, signedIn: signedIn() }), githubLogin: () => null,
        agentKeys: async () => (await keys.onRecord()).map((r: any) => ({ ...r, name: nameOf(r.agentId), state: keys.keyState(r.agentId) })),
        workstation: async () => ({ id: null, secret: 'workstation/x' }), deviceUrls: () => [], sites: () => 0, engines: () => 0, tynnWorkstationsUrl: 'https://tynn.ai/account/workstations',
        act: { tynnSignIn: async () => {}, githubSignIn: async () => {}, agentKey: (id: string) => { askedFor.push(nameOf(id)); return keys.renew(crew.find((a) => a.id === id)!); }, workstationRegister: async () => ({ ok: false, reason: 'no' }) },
    } as never);
    held.set('tynn/pairing', 'held');
    await keys.look(); await attach.refresh();
    return { keys, attach, item, drawn, askedFor };
}
const options = (item: DeckItem | undefined) => (item?.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : null);

describe('Genie looks at every agent’s key after a sign-in', () => {
    it('finds the revoked ones, also of agents that were not started, and makes none', async () => {
        await allRevoked();
        const keys = host();
        await keys.look();
        expect(crew.map((a) => keys.keyState(a.id))).toEqual(['revoked', 'revoked', 'revoked']);
        expect(mints(), 'only read').toBe(0);
        expect(t.state.minted).toBe(3);
    });

    it('CONTROL: keys that work are said nothing about; an agent that never had one is not registered', async () => {
        const keys = host();
        await keys(crew[0], join(dir, 'workspace'));
        t.state.asked.length = 0;
        await keys.look();
        expect(crew.map((a) => keys.keyState(a.id))).toEqual([null, null, null]);
        expect(t.agents.map((a) => a.name)).toEqual(['atlas']);
        expect(mints()).toBe(0);
    });

    it('the sign-in itself starts it: a recovery after signed out looks once, and one more changes nothing', async () => {
        await allRevoked();
        const keys = host();
        t.state.signedIn = false; await keys.recovery();
        expect(t.state.asked).toEqual([]);
        t.state.signedIn = true; await keys.recovery(); await keys.looked();
        expect(crew.map((a) => keys.keyState(a.id))).toEqual(['revoked', 'revoked', 'revoked']);
        const asked = t.state.asked.length;
        await keys.recovery(); await keys.looked();
        expect(t.state.asked.length).toBe(asked);
    });

    it('Tynn did not answer: it is waited for, and looked at again', async () => {
        await allRevoked();
        const keys = host();
        t.state.away = true;
        await keys.look();
        expect(keys.waiting()).toBe(true);
        expect(crew.map((a) => keys.keyState(a.id))).toEqual([null, null, null]);
        t.state.away = false;
        await keys.recovery(); await keys.looked();
        expect(keys.waiting()).toBe(false);
        expect(keys.keyState(crew[2]!.id)).toBe('revoked');
    });
});

describe('another account is another sign-in, also with no signed-out moment that the look could see', () => {
    /** Two people have keys on this computer for the same agents; those of the second one are revoked. */
    async function twoPeople() {
        const keys = host();
        for (const a of crew) await keys(a, join(dir, 'workspace'));
        const first = new Set(t.agents.flatMap((a) => a.tokens.map((k) => k.id)));
        t.state.user = 'user-8';
        for (const a of crew) await keys(a, join(dir, 'workspace'));
        for (const a of t.agents) for (const k of a.tokens) if (!first.has(k.id)) { k.active = false; k.last_used_at = '2026-12-01T00:00:00Z'; }
        t.state.user = 'user-7';
        const again = host();
        await again.recovery(); await again.looked();
        expect(crew.map((a) => again.keyState(a.id)), 'CONTROL: the first one’s keys work').toEqual([null, null, null]);
        return again;
    }

    it('the keys of the one who is signed in now are looked at', async () => {
        const keys = await twoPeople();
        t.state.user = 'user-8';
        await keys.recovery(); await keys.looked();
        expect(crew.map((a) => keys.keyState(a.id))).toEqual(['revoked', 'revoked', 'revoked']);
        const asked = t.state.asked.length;
        await keys.recovery(); await keys.looked();
        expect(t.state.asked.length, 'once for each sign-in').toBe(asked);
    });

    it('changed while the look for the first one is under way: it goes on for the new one, all of them', async () => {
        const keys = await twoPeople();
        let go = () => {};
        t.state.holdList = new Promise((r) => { go = r; });
        const before = t.state.asked.length, looking = keys.look();
        await expect.poll(() => t.state.asked.length).toBeGreaterThan(before);
        t.state.user = 'user-8';
        t.state.holdList = null; go();
        await looking;
        expect(crew.map((a) => keys.keyState(a.id))).toEqual(['revoked', 'revoked', 'revoked']);
    });

    it('signed out and in again while a look is under way: what it had already looked at is looked at again', async () => {
        const keys = host();
        for (const a of crew) await keys(a, join(dir, 'workspace'));
        let go = () => {};
        t.state.holdList = new Promise((r) => { go = r; });
        const again = host(), before = t.state.asked.length, looking = again.look();
        await expect.poll(() => t.state.asked.length).toBeGreaterThan(before);
        t.state.signedIn = false; await again.recovery();
        // Taken out of Tynn in between: all keys ended.
        for (const a of t.agents) for (const k of a.tokens) { k.active = false; k.last_used_at = '2026-12-01T00:00:00Z'; }
        t.state.signedIn = true; t.state.holdList = null; go();
        await looking; await again.looked();
        expect(crew.map((a) => again.keyState(a.id))).toEqual(['revoked', 'revoked', 'revoked']);
    });
});

describe('what Tynn did not accept is said in words', () => {
    it.each([
        [422, 'Tynn did not accept the request for this agent’s key (422). Try again in a few minutes. If it stays, report it with that number at github.com/Renaissance-Analytics/genie/issues.'],
        [429, 'Tynn cannot take the request for this agent’s key just now (429). Try again in a few minutes. If it stays, report it with that number at github.com/Renaissance-Analytics/genie/issues.'],
        [503, 'Tynn cannot take the request for this agent’s key just now (503). Try again in a few minutes. If it stays, report it with that number at github.com/Renaissance-Analytics/genie/issues.'],
    ])('answered %i, on the agent’s own page too', async (status, words) => {
        await allRevoked();
        const keys = host();
        await keys.look();
        t.state.refuse.add('birch'); t.state.refuseWith = status;
        expect(await keys.renew(crew[1])).toMatchObject({ ok: false, reason: words });
    });
});

describe('the one line', () => {
    it('says how many agents need a new key and which, asks for one press, and counts as waiting on the person', async () => {
        await allRevoked();
        const { item } = await line();
        const it = item()!;
        expect(it.title).toBe('3 agents need a new Tynn key');
        expect(it.why).toContain('no longer work');
        // Pressed, it restarts agents (host-tynn-recovery.ts): said before, not after.
        expect(it.why).toContain('An agent that is running then restarts as soon as it is idle, which ends what it still runs in the background.');
        for (const a of crew) expect(it.why).toContain(a.name);
        expect(options(it)).toEqual(['Make new keys']);
        expect((it as any).press).toEqual({ option: PRESS });
        expect(noticeClass(it)).toBe('action');
        expect(waitsOnPerson(it)).toBe(true);
        expect(t.state.minted, 'and nothing was made').toBe(3);
    });

    it('ONE PRESS makes them all: how far it is is said, and then the line is gone', async () => {
        await allRevoked();
        const { attach, item, drawn, keys } = await line();
        await attach.answer(ITEM, PRESS);
        expect(t.state.minted).toBe(6);
        expect(crew.map((a) => keys.keyState(a.id))).toEqual([null, null, null]);
        const words = drawn.map((i) => (i as any)?.press?.words).filter((w) => w !== undefined);
        expect([...new Set(words)]).toEqual(['Making new keys… 0 of 3', 'Making new keys… 1 of 3', 'Making new keys… 2 of 3', 'Making new keys… 3 of 3']);
        expect(item()).toBeUndefined();
    });

    it('A KEY THE KEYCHAIN LOST is on the same line and made by the same press; each agent is counted once', async () => {
        const keys = host();
        for (const a of crew) await keys(a, join(dir, 'workspace'));
        held.delete(`tynn/agent/${t.agents[0]!.tokens[0]!.public_id}`);
        t.agents[1]!.tokens[0]!.active = false; held.delete(`tynn/agent/${t.agents[1]!.tokens[0]!.public_id}`);
        const { attach, item } = await line();
        expect(item()!.title).toBe('2 agents need a new Tynn key');
        expect(item()!.why).toContain('keychain');
        await attach.answer(ITEM, PRESS);
        expect(t.state.minted).toBe(5);
        expect(item()).toBeUndefined();
        // The lost one still works in Tynn: Genie does not revoke it by itself.
        expect(t.agents[0]!.tokens.map((k) => k.active)).toEqual([true, true]);
    });

    it('a keychain that cannot read an entry has not lost it: no second key is made for it', async () => {
        const keys = host();
        await keys(crew[0], join(dir, 'workspace'));
        const get = keychain.get;
        keychain.get = async () => ({ kind: 'unavailable', reason: 'busy' }) as never;
        try { expect(await keys.renew(crew[0])).toMatchObject({ ok: false }); } finally { keychain.get = get; }
        expect(t.state.minted).toBe(1);
    });

    it('THE ONE THAT FAILED is named with the reason, the others have theirs, and the press is there again for it', async () => {
        await allRevoked();
        const { attach, item, keys } = await line();
        t.state.refuse.add('birch');
        await attach.answer(ITEM, PRESS);
        expect(crew.map((a) => keys.keyState(a.id))).toEqual([null, 'revoked', null]);
        expect(item()!.title).toBe('1 agent needs a new Tynn key');
        expect(item()!.lines).toEqual([{ label: 'birch', text: 'Tynn did not accept the request for this agent’s key (422). Try again in a few minutes. If it stays, report it with that number at github.com/Renaissance-Analytics/genie/issues.' }]);
        expect((item() as any).press).toEqual({ option: PRESS });
        t.state.refuse.clear();
        await attach.answer(ITEM, PRESS);
        expect(t.state.minted).toBe(6);
        expect(item()).toBeUndefined();
    });

    it('AN AGENT PUT AWAY IN TYNN is not counted and asked nothing for; one put away meanwhile is named, with nothing left to press', async () => {
        await allRevoked();
        t.agents[0]!.status = 'archived';
        const { attach, item } = await line();
        expect(item()!.title).toBe('2 agents need a new Tynn key');
        expect(item()!.why).not.toContain('atlas');
        t.agents[1]!.status = 'suspended';
        await attach.answer(ITEM, PRESS);
        expect(t.state.minted).toBe(4);
        expect(item()!.title).toBe('1 agent got no new Tynn key');
        expect(item()!.lines).toEqual([{ label: 'birch', text: expect.stringContaining('suspended') }]);
        expect((item() as any).press).toBeUndefined();
        expect(options(item())).toEqual(['Dismiss']);
        await attach.answer(ITEM, 'dismiss');
        expect(item()).toBeUndefined();
    });

    it('AN UNUSED KEY IS NEVER REVOKED BY THIS PRESS: the agent is named and its own page asks', async () => {
        await allRevoked();
        const { attach, item, keys, askedFor } = await line();
        t.state.minted += 1;
        // A request whose answer was lost, and a key nobody used: whose it is Tynn does not say.
        const vault = join(dir, 'agent-credentials', 'agents.json');
        const { readFileSync } = await import('node:fs');
        const kept = JSON.parse(readFileSync(vault, 'utf8'));
        const mine: any = Object.values(kept.records).find((r: any) => r.genieId === crew[0]!.id);
        mine.state = 'pending'; mine.listed = []; delete mine.publicId;
        writeFileSync(vault, JSON.stringify(kept));
        t.agents[0]!.tokens = [{ id: 'key-x', public_id: 'X'.padStart(26, '0'), active: true, last_used_at: null }];
        await keys.look(); await attach.refresh();
        expect(item()!.lines).toEqual([{ label: 'atlas', text: expect.stringContaining('unused key') }]);
        await attach.answer(ITEM, PRESS);
        expect(askedFor, 'nothing is asked for the one its own page asks about').toEqual(['birch', 'cedar']);
        expect(t.agents[0]!.tokens).toHaveLength(1);
        expect(t.agents[0]!.tokens[0]!.active).toBe(true);
        expect(item()!.title).toBe('1 agent needs a new Tynn key');
        expect((item() as any).press, 'nothing this button can do').toBeUndefined();
        expect(options(item())).toEqual([]);
    });

    it('IT STAYS UNTIL DONE: no Dismiss, one asked for by an older window is refused, and one kept from before hides nothing', async () => {
        await allRevoked();
        writeFileSync(join(dir, 'attach-report.json'), JSON.stringify({ attach: 'same', at: 1, dismissed: [ITEM], said: [] }));
        const { attach, item } = await line();
        expect(item()).toBeDefined();
        await expect(attach.answer(ITEM, 'dismiss')).rejects.toThrow(/no such action/);
        expect(item()).toBeDefined();
    });

    it('one put away with an older Genie does not hide who got no key, either', async () => {
        await allRevoked();
        // Lost here, so the line is there at the first look and what was put away is not forgotten before.
        for (const name of [...held.keys()]) held.delete(name);
        writeFileSync(join(dir, 'attach-report.json'), JSON.stringify({ attach: 'same', at: 1, dismissed: [ITEM], said: [] }));
        const { attach, item } = await line();
        expect(item()!.title).toBe('3 agents need a new Tynn key');
        t.agents[1]!.status = 'suspended';
        await attach.answer(ITEM, PRESS);
        expect(item()?.title).toBe('1 agent got no new Tynn key');
    });

    it('signed out it says to sign in first and has no button', async () => {
        await allRevoked();
        const { attach, item } = await line();
        t.state.signedIn = false; await attach.refresh();
        expect(item()!.why).toContain('Sign in to Tynn first');
        expect(item()!.why, 'nothing to press, nothing restarts').not.toContain('restarts');
        expect((item() as any).press).toBeUndefined();
        await expect(attach.answer(ITEM, PRESS)).rejects.toThrow(/no such action/);
        expect(t.state.minted).toBe(3);
    });

    it('pressed in two windows it is one piece of work', async () => {
        await allRevoked();
        const { attach, askedFor } = await line();
        await Promise.all([attach.answer(ITEM, PRESS), attach.answer(ITEM, PRESS)]);
        expect(askedFor).toEqual(['atlas', 'birch', 'cedar']);
        expect(t.state.minted).toBe(6);
    });

    it('the line is still there, and says so, while it is at it', async () => {
        await allRevoked();
        const { attach, item } = await line();
        let go = () => {};
        t.state.hold = new Promise((r) => { go = r; });
        const pressed = attach.answer(ITEM, PRESS);
        await expect.poll(() => (item() as any)?.press?.words).toBe('Making new keys… 0 of 3');
        go(); await pressed;
        expect(item()).toBeUndefined();
    });

    it('made on the agent’s own page it leaves the count at once', async () => {
        await allRevoked();
        const { keys, attach, item } = await line();
        await keys.renew(crew[0]); await attach.refresh();
        expect(item()!.title).toBe('2 agents need a new Tynn key');
    });
});
