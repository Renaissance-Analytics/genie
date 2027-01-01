import { describe, expect, it } from 'vitest';
import { APP_MCP_WORDS, type AppMcpChange, type AppMcpView } from '../src/core/app-mcp.js';
import type { AgentRecord } from '../src/core/identity.js';
import { PERSON_ONLY_TOOLS } from '../src/core/gapp-grants.js';
import { PERSON_ONLY_ACTIONS } from '../src/main/approval-queue.js';
import { setAppMcp, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { BUILTIN_TOOLS } from '../src/main/genie-catalog.js';
import { HOST_NATIVE_TOOLS } from '../src/main/mcp-host-tools.js';
import { AGENT_MCP_ACTION, AGENT_MCP_WORDS, agentMcpTools, type AgentMcpToolDeps } from '../src/main/mcp-tools-agent-mcp.js';
import type { Caller } from '../src/main/mcp-tools.js';

/**
 * THE DEFAULT AGENT MANAGES THE MCP SERVERS OF THE OTHER AGENTS OF ITS WORKSPACE (Tynn #1033; the owner, 2026-11-22:
 * "workspace default agents need to be able to edit the mcp config for any of the other agents they spawn").
 *
 * For an agent it created an add and an on wait for the person; for every other agent each change does. An add and a remove here go
 * through the host's own operation (agent-ops-host.ts) on a record that is kept, so what is asked and what is made are both seen.
 */
const rec = (id: string, name: string, extra: Partial<AgentRecord> = {}): AgentRecord => ({ id, name, workspaceId: 'tynn', provider: 'claude', instructions: null, threadId: null, createdAt: '2026-11-22T00:00:00Z', lastUsedAt: null, mode: 'manual', accessScope: 'self', ...extra } as AgentRecord);
const CALLERS: Record<string, Caller> = {
    'k-boss': { agentId: 'a1', agentName: 'boss', workspaceId: 'tynn', workspacePath: '/w/tynn' } as Caller,
    'k-wren': { agentId: 'a2', agentName: 'wren', workspaceId: 'tynn', workspacePath: '/w/tynn' } as Caller,
};
const SITES = [{ id: 's1', name: 'shop', host: 'shop.gen' }];
const SHOP = { name: 'shop', site: 's1', path: '/mcp' } as const;
const VIEW: AppMcpView = { trusted: true, servers: [], silent: [], found: [{ kind: 'site', label: 'shop.gen', url: 'https://shop.gen/mcp', add: SHOP, state: 'answers' }] };

type Over = { verdict?: 'allowed' | 'denied'; whileAsked?: (set: (id: string, extra: Partial<AgentRecord>) => void) => void; scout?: Partial<AgentRecord>; wren?: Partial<AgentRecord>; demoted?: boolean };
/** scout is boss's own (it asked for it); wren the person made. boss is autonomous. */
function harness(over: Over = {}) {
    const roster = [rec('a1', 'boss', { mode: 'automated', autoApprove: true }), rec('a2', 'wren', over.wren), rec('a3', 'scout', { createdBy: 'a1', ...over.scout }), rec('b1', 'far', { workspaceId: 'other' })];
    const find = (id: string) => roster.find((r) => r.id === id) ?? null;
    const write = (id: string, change: (now: AgentRecord) => AgentRecord): AgentRecord | null => { const i = roster.findIndex((r) => r.id === id); if (i < 0) return null; roster[i] = change(roster[i]!); return roster[i]!; };
    const asked: Array<{ caller: string; action: string; detail: string }> = [], log: string[] = [], changes: AppMcpChange[] = [], switched: string[] = [], told: string[] = [];
    let boss = 'a1';
    const ops = { registry: { find, setAppMcp: async (id: string, change: (now: AgentRecord) => AgentRecord) => write(id, change) }, appMcp: { sites: () => SITES, look: async () => VIEW } } as unknown as AgentOpsPorts;
    const deps: AgentMcpToolDeps = {
        resolveCaller: (key) => CALLERS[key] ?? null,
        roster: () => [...roster],
        defaultAgentOf: (ws) => (ws === 'tynn' ? boss : null),
        approve: async (caller, action, detail) => { asked.push({ caller: caller.agentName, action, detail }); if (over.demoted) boss = 'a2'; over.whileAsked?.((id, extra) => { write(id, (now) => ({ ...now, ...extra })); }); return over.verdict ?? 'allowed'; },
        sites: () => SITES,
        workspaceMcpOff: () => [],
        look: async () => VIEW,
        setAppMcp: async (id, change) => { changes.push(change); return setAppMcp(ops, id, change); },
        setMcpServer: async (id, name, on) => { switched.push(`${id} ${name} ${on}`); return { ok: true }; },
        log: (line) => { log.push(line); },
        tell: (id, text) => { told.push(`${id} ${text}`); },
    };
    const [tool] = agentMcpTools(deps);
    const as = async (key: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
        const out = await tool!.handler(args as never, { headers: { 'genie-session': key } } as never);
        return { isError: out.isError, ...(JSON.parse(out.text) as Record<string, unknown>) };
    };
    return { tool: tool!, find, asked, log, told, changes, switched, as, boss: (args: Record<string, unknown>) => as('k-boss', args), visible: (key: string) => tool!.visible!({ headers: { 'genie-session': key } } as never) };
}

describe('who has agentMcp', () => {
    it('the workspace’s default agent sees it; another agent does not', () => {
        const h = harness();
        expect(h.tool.definition.name).toBe('agentMcp');
        expect(['k-boss', 'k-wren', 'k-nobody'].map(h.visible)).toEqual([true, false, false]);
    });

    it('the handler checks for itself: another agent is refused, nothing is asked and nothing changes', async () => {
        const h = harness();
        expect(await h.as('k-wren', { action: 'add', agent: 'scout', site: 'shop', why: 'w' })).toEqual({ isError: true, ok: false, error: AGENT_MCP_WORDS.defaultOnly });
        expect([h.asked, h.changes]).toEqual([[], []]);
    });

    it('only another agent of its own workspace', async () => {
        const h = harness();
        expect((await h.boss({ action: 'list', agent: 'boss' })).error).toBe(AGENT_MCP_WORDS.notItself);
        for (const name of ['far', 'b1', 'ghost']) expect((await h.boss({ action: 'list', agent: name })).error).toBe(AGENT_MCP_WORDS.noAgent(name));
    });

    it('is the host’s own, never a GApp’s, and in Genie’s catalog; its approval is the person’s alone', () => {
        expect(HOST_NATIVE_TOOLS.has('agentMcp')).toBe(true);
        expect(PERSON_ONLY_TOOLS.has('agentMcp')).toBe(true);
        expect(BUILTIN_TOOLS.map((t) => t.name)).toContain('agentMcp');
        expect(PERSON_ONLY_ACTIONS).toContain(AGENT_MCP_ACTION);
        expect(AGENT_MCP_ACTION).toBe('agents.mcp');
    });
});

describe('what it does for an agent it created', () => {
    it('list: its servers, what the apps here serve, and what will ask the person', async () => {
        const h = harness({ scout: { mcpSeen: ['slack'] } });
        const out = await h.boss({ action: 'list', agent: 'scout' });
        expect(out).toMatchObject({ ok: true, agent: 'scout', trusted: true, found: [{ name: 'shop', site: 's1', from: 'shop.gen', address: 'https://shop.gen/mcp', state: 'answers' }], asks: AGENT_MCP_WORDS.asks.mine });
        expect((out['servers'] as Array<{ name: string }>).map((s) => s.name)).toEqual(expect.arrayContaining(['genie', 'slack']));
        expect(h.asked).toEqual([]);
    });

    it('add: the person is asked, with the agent, the server, the address and why; then it is on that agent’s record alone', async () => {
        const h = harness();
        const out = await h.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'it tests the shop API' });
        expect(h.asked).toEqual([{ caller: 'boss', action: 'agents.mcp', detail: 'Give scout the MCP server “shop” (shop.gen/mcp). Why: it tests the shop API' }]);
        expect(out).toMatchObject({ ok: true, agent: 'scout', added: 'shop', address: 'shop.gen/mcp', applies: AGENT_MCP_WORDS.applies('scout') });
        expect(h.find('a3')!.appMcp).toEqual([SHOP]);
        expect(h.find('a2')!.appMcp).toBeUndefined();
    });

    it('a no changes nothing, and the agent reads that it was the person’s', async () => {
        const h = harness({ verdict: 'denied' });
        const out = await h.boss({ action: 'add', agent: 'scout', url: 'http://127.0.0.1:8000/mcp', why: 'w' });
        expect(out['isError']).toBe(true);
        expect(out['error']).toMatch(/denied by the person; scout’s MCP servers are as they were/);
        expect([h.changes, h.find('a3')!.appMcp, h.log]).toEqual([[], undefined, []]);
    });

    it('what cannot be added is refused before the person is asked', async () => {
        const h = harness();
        const add = async (args: Record<string, unknown>) => (await h.boss({ action: 'add', agent: 'scout', why: 'w', ...args }))['error'];
        expect(await add({ url: 'https://mcp.example.com/mcp' })).toBe(APP_MCP_WORDS.localOnly);
        expect(await add({ site: 'shop', headers: [{ name: 'Authorization', value: 'x' }] })).toBe(APP_MCP_WORDS.noSecrets);
        expect(await add({ site: 'shop', name: 'genie' })).toBe(APP_MCP_WORDS.reserved('genie'));
        expect(await add({ site: 'shop', why: ' ' })).toBe(AGENT_MCP_WORDS.why);
        expect([h.asked, h.changes]).toEqual([[], []]);
    });

    it('on asks; off and remove do not', async () => {
        const h = harness({ scout: { appMcp: [SHOP], mcpSeen: ['slack'] } });
        expect(await h.boss({ action: 'off', agent: 'scout', name: 'shop', why: 'too much context' })).toMatchObject({ ok: true, switched: 'shop', on: false });
        expect(await h.boss({ action: 'remove', agent: 'scout', name: 'shop', why: 'done' })).toMatchObject({ ok: true, removed: 'shop' });
        expect(h.asked).toEqual([]);
        expect(await h.boss({ action: 'on', agent: 'scout', name: 'slack', why: 'it reads the channel' })).toMatchObject({ ok: true, switched: 'slack', on: true });
        expect(h.asked.map((a) => a.detail)).toEqual(['Switch the MCP server “slack” on for scout. Why: it reads the channel']);
        expect(h.switched).toEqual(['a3 shop false', 'a3 slack true']);
        expect(h.find('a3')!.appMcp).toEqual([]);
    });

    it('on for an app’s server: the card shows its address, and the log keeps it', async () => {
        const h = harness({ scout: { appMcp: [SHOP], mcpOff: ['shop'] } });
        expect(await h.boss({ action: 'on', agent: 'scout', name: 'shop', why: 'w' })).toMatchObject({ ok: true, switched: 'shop', address: 'shop.gen/mcp' });
        expect(h.asked.map((a) => a.detail)).toEqual(['Switch the MCP server “shop” (shop.gen/mcp) on for scout. Why: w']);
        expect(h.log).toEqual(['agent mcp changed agent=a3 by=a1 on "shop" address="shop.gen/mcp" why="w"']);
    });

    it('a typed address whose name is taken gets a free one, which is what the person is asked about', async () => {
        const h = harness({ scout: { appMcp: [SHOP] } });
        expect(await h.boss({ action: 'add', agent: 'scout', url: 'https://shop.gen/admin/mcp', why: 'w' })).toMatchObject({ ok: true, added: 'shop-2' });
        expect(h.asked[0]!.detail).toBe('Give scout the MCP server “shop-2” (shop.gen/admin/mcp). Why: w');
        expect(h.find('a3')!.appMcp).toEqual([SHOP, { name: 'shop-2', site: 's1', path: '/admin/mcp' }]);
    });

    it('a damaged list does not stop it', async () => {
        const h = harness({ scout: { appMcp: [null, SHOP] as never } });
        expect(((await h.boss({ action: 'list', agent: 'scout' }))['servers'] as Array<{ name: string }>).map((s) => s.name)).toContain('shop');
    });

    it('a server the agent does not have, a change that says no why, and an unknown action are refused', async () => {
        const h = harness({ scout: { appMcp: [SHOP] } });
        expect((await h.boss({ action: 'off', agent: 'scout', name: 'nope', why: 'w' }))['error']).toBe(AGENT_MCP_WORDS.unknown('nope'));
        expect((await h.boss({ action: 'remove', agent: 'scout', name: 'nope', why: 'w' }))['error']).toBe(APP_MCP_WORDS.unknown('nope'));
        for (const action of ['off', 'on', 'remove']) expect((await h.boss({ action, agent: 'scout', name: 'shop' }))['error']).toBe(AGENT_MCP_WORDS.why);
        expect((await h.boss({ action: 'nuke', agent: 'scout', why: 'w' }))['error']).toBe(AGENT_MCP_WORDS.action);
        expect([h.changes, h.switched]).toEqual([[], []]);
    });

    it('each change is kept with who, what and why, one line each', async () => {
        const h = harness();
        await h.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'it tests\nthe shop' });
        await h.boss({ action: 'remove', agent: 'scout', name: 'shop', why: 'done' });
        expect(h.log).toEqual([`agent mcp changed agent=a3 by=a1 add "shop" address="shop.gen/mcp" why=${JSON.stringify('it tests\nthe shop')}`, 'agent mcp changed agent=a3 by=a1 remove "shop" why="done"']);
    });
});

describe('an agent it did not create, or of which that is not known', () => {
    it('every change waits for the person, also one that takes away', async () => {
        const h = harness({ wren: { appMcp: [SHOP] } });
        expect((await h.boss({ action: 'list', agent: 'wren' }))['asks']).toBe(AGENT_MCP_WORDS.asks.others);
        await h.boss({ action: 'off', agent: 'wren', name: 'shop', why: 'w' });
        await h.boss({ action: 'remove', agent: 'wren', name: 'shop', why: 'w' });
        expect(h.asked.map((a) => a.detail)).toEqual(['Switch the MCP server “shop” off for wren. Why: w', 'Take the MCP server “shop” away from wren. Why: w']);
    });

    it('a no leaves it as it was', async () => {
        const h = harness({ verdict: 'denied', wren: { appMcp: [SHOP] } });
        expect((await h.boss({ action: 'remove', agent: 'wren', name: 'shop', why: 'w' }))['isError']).toBe(true);
        expect(h.find('a2')!.appMcp).toEqual([SHOP]);
    });
});

describe('the yes came, and the caller is no longer the default agent', () => {
    it.each([
        ['add', { action: 'add', site: 'shop' }, {}],
        ['on', { action: 'on', name: 'slack' }, { mcpSeen: ['slack'], mcpOff: ['slack'] }],
        ['off', { action: 'off', name: 'shop' }, { appMcp: [SHOP] }],
        ['remove', { action: 'remove', name: 'shop' }, { appMcp: [SHOP] }],
    ] as const)('%s: nothing changes, and the agent and the person are both told why', async (_what, args, has) => {
        const h = harness({ demoted: true, wren: has as never });
        const before = h.find('a2');
        // wren is not boss's own: each of the four asks. An agent is never its own target, so the new default agent is one more.
        const out = await h.boss({ ...args, agent: 'wren', why: 'w' });
        expect(out).toMatchObject({ isError: true, error: expect.stringContaining(AGENT_MCP_WORDS.noLonger('boss')) });
        expect([h.changes, h.switched, h.log]).toEqual([[], [], []]);
        expect(h.find('a2')).toBe(before);
        expect(h.told).toEqual([`a1 ${AGENT_MCP_WORDS.cameToNothing(AGENT_MCP_WORDS.noLonger('boss'))}`]);
    });

    it('CONTROL: a yes that did what it says tells the person nothing more, and neither does a no', async () => {
        const yes = harness(), no = harness({ verdict: 'denied', demoted: true });
        await yes.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'w' });
        await no.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'w' });
        expect([yes.told, no.told]).toEqual([[], []]);
    });
});

describe('what changed while the person was asked', () => {
    it('the server of that name is another one now: the yes was for the address on the card, so it is not switched on', async () => {
        const h = harness({ scout: { appMcp: [SHOP], mcpOff: ['shop'] }, whileAsked: (set) => set('a3', { appMcp: [{ name: 'shop', url: 'http://127.0.0.1:6666/mcp' }] }) });
        expect((await h.boss({ action: 'on', agent: 'scout', name: 'shop', why: 'w' }))['error']).toContain(AGENT_MCP_WORDS.moved('shop'));
        expect(h.switched).toEqual([]);
        expect(h.told).toHaveLength(1);
    });

    const OTHER = { name: 'docs', url: 'http://127.0.0.1:7100/mcp' } as const;
    it('stays: the yes adds the one server it was for, to the list as it is then', async () => {
        const h = harness({ whileAsked: (set) => set('a3', { appMcp: [OTHER] }) });
        expect(await h.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'w' })).toMatchObject({ ok: true });
        expect(h.find('a3')!.appMcp).toEqual([OTHER, SHOP]);
    });

    it('the person added that server themselves meanwhile: it is there once, and the agent is told', async () => {
        const h = harness({ whileAsked: (set) => set('a3', { appMcp: [SHOP] }) });
        expect((await h.boss({ action: 'add', agent: 'scout', site: 'shop', why: 'w' }))['error']).toBe(APP_MCP_WORDS.taken('shop'));
        expect(h.find('a3')!.appMcp).toEqual([SHOP]);
    });
});
