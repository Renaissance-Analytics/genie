import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpRows } from '../src/core/agent-mcp.js';
import { APP_MCP_WORDS, type AppMcpView } from '../src/core/app-mcp.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { McpServerReport } from '../src/core/mcp-missing.js';
import type { DriverEvents } from '../src/core/session.js';
import { agentDetailFor } from '../src/main/agent-detail.js';
import { lookAppMcp, setAppMcp, setMcpServer, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { codexGiven } from '../src/main/codex-server-names.js';
import { Registry } from '../src/main/registry.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import { AppMcpServers, type AppMcpProps } from '../src/renderer/components/AppMcpServers.js';
import { markupText } from './helpers/markup-text.js';

/**
 * AN AGENT'S APP MCP SERVERS REACH ITS SESSION, AND THE PERSON SETS THEM IN ITS SETTINGS (Tynn #1033): handed through the same
 * per-session way as genie and tynn, after Genie's own and never in their place, and kept on that agent's record alone.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-app-mcp-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const GENIE: McpServer = { type: 'http', name: 'genie', url: 'http://127.0.0.1:12345/mcp', headers: [] };
const FANCY: McpServer = { type: 'http', name: 'fancy-ui', url: 'https://ui.example/mcp', headers: [] };
const SHOP: McpServer = { type: 'http', name: 'shop', url: 'http://127.0.0.1:41001/mcp', headers: [] };
const SITES = [{ id: 's1', name: 'shop', host: 'shop.gen' }];

describe('a session is handed them', () => {
    const launch = async (app: readonly McpServer[], over: { deferred?: boolean; untrusted?: boolean; offMeanwhile?: readonly string[] } = {}) => {
        let off: readonly string[] = [];
        const disabled: Array<readonly string[]> = [];
        const handed: Array<readonly McpServer[]> = [], asked: AgentRecord[] = [], learnt: string[][] = [];
        let events: DriverEvents | null = null;
        const driverFor: DriverFor = (_r, _c, _s, extras) => { handed.push(extras?.mcpServers ?? []); disabled.push(extras?.workspaceMcpOff ?? []); return ({ events: own }) => { events = own; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ready: new Promise<void>(() => {}) }; }; };
        const host = new SessionHost({
            userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0,
            mcpServersFor: () => [GENIE], builtInMcpServers: [FANCY],
            appMcpServersFor: (record) => { asked.push(record); return app; },
            workspaceMcpOffFor: () => off,
            onMcpServers: (_id, reports) => { learnt.push(reports.map((r) => r.name)); },
            ...(over.deferred ? { prepareMcpServers: async () => { off = over.offMeanwhile ?? []; return [GENIE]; } } : {}),
            ...(over.untrusted ? { untrustedFilesFor: async () => ({ promptFile: join(dir, 'p.md'), pluginDir: dir }) as never } : {}),
        });
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'scout' });
        expect(host.start(record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(handed).toHaveLength(1); expect(events).not.toBeNull(); });
        const report = (name: string): McpServerReport => ({ name, status: 'connected', toolCount: null });
        events!.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'info', message: 'started' }, _meta: { 'particle.academy/mcp_servers': [report('genie'), report('shop'), report('slack')] } });
        await vi.waitFor(() => expect(learnt).toHaveLength(1));
        const out = { names: handed[0]!.map((s) => s.name), servers: handed[0]!, disabled: disabled[0]!, asked, learnt: learnt[0]! };
        host.stopAll(); await host.drained(0); await host.settled();
        return out;
    };

    for (const deferred of [false, true]) {
        const how = deferred ? 'prepared' : 'direct';
        it(`${how} start: after Genie’s own and those it provides; asked once, for this agent`, async () => {
            const got = await launch([SHOP], { deferred });
            expect(got.servers).toEqual([GENIE, FANCY, SHOP]);
            expect(got.asked).toHaveLength(1);
        });

        it(`${how} start: never in the place of one of Genie’s own, by its name or by its address`, async () => {
            expect((await launch([{ ...SHOP, name: 'genie' }, { ...SHOP, name: 'fancy-ui' }, { ...SHOP, url: 'http://127.0.0.1:12345/mcp' } as McpServer], { deferred })).servers).toEqual([GENIE, FANCY]);
        });

        it(`${how} start, CONTROL: an agent with none gets Genie’s alone`, async () => {
            expect((await launch([], { deferred })).names).toEqual(['genie', 'fancy-ui']);
        });
    }

    it('one that is switched off for the workspace while the start is prepared is not handed over and disabled at once: the agent starts', async () => {
        const got = await launch([SHOP], { deferred: true, offMeanwhile: ['shop', 'fancy-ui'] });
        expect(got.disabled).toEqual(['shop', 'fancy-ui']);
        expect(got.names).toEqual(['genie']);
    });

    it('none in a run that is not trusted, whatever was said before it', async () => {
        expect((await launch([SHOP], { deferred: true, untrusted: true })).names).not.toContain('shop');
    });

    it('a session’s word that it is there does not make it one of the agent’s other servers: once taken away it is gone', async () => {
        expect((await launch([SHOP])).learnt).toEqual(['genie', 'slack']);
        // CONTROL: one of that name that Genie did not hand over is learnt as before.
        expect((await launch([])).learnt).toEqual(['genie', 'shop', 'slack']);
    });

    it('Codex, whose own file has a server of that name: the app’s goes beside it under another name', () => {
        const file = '[mcp_servers.shop]\nurl = "https://elsewhere.example/mcp"\n';
        const got = codexGiven([GENIE, SHOP], ['config.toml'], () => file);
        expect(got.servers).toEqual([GENIE, { ...SHOP, name: 'shop-own' }]);
        expect(got.ours.get('shop-own')).toBe('shop');
        // The person's own stays on.
        expect(got.off).toEqual([]);
        // No name twice, whatever the apps are called: prism-acp refuses the start over it. Genie's own keeps the name its words tell.
        const all = (servers: McpServer[], text: string | null) => codexGiven(servers, ['config.toml'], () => text).servers.map((s) => s.name);
        const genies = '[mcp_servers.genie]\nurl = "https://elsewhere.example/mcp"\n';
        expect(all([GENIE, { ...SHOP, name: 'genie-own' }], genies)).toEqual(['genie-own', 'genie-own-own']);
        expect(all([GENIE, SHOP, { ...SHOP, name: 'shop-own' }], file)).toEqual(['genie', 'shop-own', 'shop-own-own']);
        expect(all([GENIE, { ...SHOP, name: 'shop-own' }, SHOP], file)).toEqual(['genie', 'shop-own', 'shop-own-2']);
        // Nor one that is switched off for this agent: handed and disabled at once is refused too.
        expect(codexGiven([SHOP], ['config.toml'], () => file, null, ['shop-own']).servers.map((s) => s.name)).toEqual(['shop-own-2']);
        // CONTROL: one Genie only provides gives way to the file's own, as before.
        expect(codexGiven([FANCY], ['config.toml'], () => '[mcp_servers.fancy-ui]\nurl = "https://mine.example/mcp"\n').servers).toEqual([]);
        expect(codexGiven([SHOP], ['config.toml'], () => null).servers).toEqual([SHOP]);
    });
});

describe('the person’s change, kept on the agent’s record', () => {
    const VIEW: AppMcpView = { trusted: true, servers: [], found: [], silent: [] };
    const world = async () => {
        const open = async () => { const r = new Registry(new Store(dir)); await r.load({ name: 'test', healthy: true }); return r; };
        const registry = await open();
        await registry.addWorkspace({ id: 'ws', path: join(dir, 'ws') });
        const scout = await registry.register({ workspaceId: 'ws', provider: 'claude', name: 'scout' });
        const wren = await registry.register({ workspaceId: 'ws', provider: 'claude', name: 'wren' });
        const ports = { registry, appMcp: { sites: () => SITES, look: async () => VIEW } } as unknown as AgentOpsPorts;
        return { registry, ports, scout, wren, open };
    };

    it('added it is on that agent’s record, and no other’s; it is there after a restart of Genie', async () => {
        const w = await world();
        expect(await setAppMcp(w.ports, w.scout.id, { add: { site: 'shop' } })).toMatchObject({ ok: true });
        const again = await w.open();
        expect(again.find(w.scout.id)?.appMcp).toEqual([{ name: 'shop', site: 's1', path: '/mcp' }]);
        expect(again.find(w.wren.id)?.appMcp).toBeUndefined();
    });

    it('switched off and taken away, nothing of it is left: added again it is on', async () => {
        const w = await world();
        await setAppMcp(w.ports, w.scout.id, { add: { site: 'shop' } });
        await setMcpServer(w.ports, w.scout.id, 'shop', false);
        expect(w.registry.find(w.scout.id)?.mcpOff).toEqual(['shop']);
        await setAppMcp(w.ports, w.scout.id, { remove: 'shop' });
        const gone = (await w.open()).find(w.scout.id)!;
        expect([gone.appMcp, gone.mcpOff]).toEqual([[], []]);
        expect(mcpRows(gone).map((r) => r.name)).not.toContain('shop');
    });

    it('two changes at once both stay', async () => {
        const w = await world();
        await Promise.all([setAppMcp(w.ports, w.scout.id, { add: { site: 'shop' } }), setAppMcp(w.ports, w.scout.id, { add: { url: 'http://127.0.0.1:7100/mcp' } })]);
        expect((await w.open()).find(w.scout.id)?.appMcp?.map((e) => e.name).sort()).toEqual(['app-7100', 'shop']);
    });

    it('two of one name at once: one is there, and the other is told that the name is taken', async () => {
        const w = await world();
        const said = await Promise.all([7100, 7200].map((port) => setAppMcp(w.ports, w.scout.id, { add: { name: 'shop', url: `http://127.0.0.1:${port}/mcp` } })));
        expect(said.map((r) => r.ok)).toEqual([true, false]);
        expect(said[1]).toEqual({ ok: false, reason: APP_MCP_WORDS.taken('shop') });
        expect(w.registry.find(w.scout.id)?.appMcp).toEqual([{ name: 'shop', url: 'http://127.0.0.1:7100/mcp' }]);
    });

    it('what is not local, or no change at all, is refused in words and nothing is kept', async () => {
        const w = await world();
        expect(await setAppMcp(w.ports, w.scout.id, { add: { url: 'https://mcp.example.com/mcp' } })).toEqual({ ok: false, reason: APP_MCP_WORDS.localOnly });
        for (const none of [{}, null, 'shop']) expect(await setAppMcp(w.ports, w.scout.id, none)).toEqual({ ok: false, reason: APP_MCP_WORDS.change });
        expect((await setAppMcp(w.ports, 'agent_nobody', { remove: 'shop' })).ok).toBe(false);
        expect(w.registry.find(w.scout.id)?.appMcp).toBeUndefined();
    });

    it('a second address on one site gets a name of its own, also when both come at once', async () => {
        const w = await world();
        const said = await Promise.all(['/mcp', '/admin/mcp'].map((path) => setAppMcp(w.ports, w.scout.id, { add: { url: `https://shop.gen${path}` } })));
        expect(said.map((r) => r.ok)).toEqual([true, true]);
        expect((await w.open()).find(w.scout.id)?.appMcp).toEqual([{ name: 'shop', site: 's1', path: '/mcp' }, { name: 'shop-2', site: 's1', path: '/admin/mcp' }]);
    });

    it('a damaged list does not stop its page', async () => {
        const w = await world();
        await w.registry.setAppMcp(w.scout.id, (now) => ({ ...now, appMcp: [null, { name: 'shop', site: 's1', path: '/mcp' }] as never }));
        const base = { registry: w.registry, engine: { probe: () => null, ledgerFor: () => [], turnsFor: () => 0, recentStderrFor: () => [], rowsFor: () => [], refusals: new Map() }, cwdFor: () => dir, appSites: () => SITES } as unknown as Parameters<typeof agentDetailFor>[0];
        expect((await agentDetailFor(base, w.scout.id) as { agent: { appMcp?: unknown } }).agent.appMcp).toEqual([{ name: 'shop', address: 'shop.gen/mcp' }]);
        await w.registry.setAppMcp(w.scout.id, (now) => ({ ...now, appMcp: 'x' as never }));
        expect((await agentDetailFor(base, w.scout.id) as { agent: { appMcp?: unknown } }).agent.appMcp).toEqual([]);
    });

    it('a Genie that runs no sites says so', async () => {
        const w = await world(), none = { registry: w.registry } as unknown as AgentOpsPorts;
        expect(await lookAppMcp(none, w.scout.id)).toMatchObject({ ok: false, reason: expect.stringContaining('runs no sites') });
        expect((await setAppMcp(none, w.scout.id, { add: { site: 'shop' } })).ok).toBe(false);
        expect(await lookAppMcp(w.ports, w.scout.id)).toEqual(VIEW);
    });

    it('its page lists each with its address as a person reads it; a host without sites gives no such list', async () => {
        const w = await world();
        await setAppMcp(w.ports, w.scout.id, { add: { site: 'shop' } });
        const base = { registry: w.registry, engine: { probe: () => null, ledgerFor: () => [], turnsFor: () => 0, recentStderrFor: () => [], rowsFor: () => [], refusals: new Map() }, cwdFor: () => dir } as unknown as Parameters<typeof agentDetailFor>[0];
        const withSites = await agentDetailFor({ ...base, appSites: () => SITES }, w.scout.id);
        expect((withSites as { agent: { appMcp?: unknown } }).agent.appMcp).toEqual([{ name: 'shop', address: 'shop.gen/mcp' }]);
        expect((await agentDetailFor(base, w.scout.id) as { agent: { appMcp?: unknown } }).agent.appMcp).toBeUndefined();
    });
});

describe('what the host is wired to', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8');
    it('each launch reads the agent’s record as it is then, the router, and the workspace’s trust', () => {
        expect(host).toMatch(/appMcpServersFor\(hostRegistry\.find\(record\.id\) \?\? record, \{ sites: appSites\(record\.workspaceId\), routes: [^}]*trusted: !hostUntrustedNow\(record\)/);
    });
    it('of a process only what its run of now printed is read, and the other workspaces’ processes are known', () => {
        expect(host).toMatch(/said: processSupervisor\.saidThisRun\(p\.id\)/);
        expect(host).toMatch(/elsewhere: \(workspaceId\) => appProcesses\(\(p\) => p\.workspaceId !== workspaceId\)/);
    });
    it('a yes that came to nothing is said in the chat of the agent that asked', () => {
        expect(host).toMatch(/tell: \(id: string, text: string\) => \{ host\.notice\(id as AgentId, text, \{ chat: true \}\); \}/);
    });
    it('an agent made through createAgent is kept as the one’s that asked', () => {
        expect(host).toMatch(/createAgent: createThroughAddAgent\(.*setCreatedBy\(/);
    });
});

describe('the list in the agent’s settings', () => {
    const seen: AppMcpView = {
        trusted: true,
        servers: [{ name: 'shop', address: 'shop.gen/mcp', state: 'answers' }, { name: 'docs', address: 'docs.gen/mcp', state: 'not-running' }],
        found: [
            { kind: 'process', label: 'api', url: 'http://127.0.0.1:7000/mcp', add: { name: 'api', url: 'http://127.0.0.1:7000/mcp' }, state: 'answers' },
            { kind: 'process', label: 'books', url: 'http://127.0.0.1:7200/mcp', add: { name: 'books', url: 'http://127.0.0.1:7200/mcp' }, state: 'locked' },
        ],
        silent: ['blog.gen'],
    };
    const draw = (over: Partial<AppMcpProps> = {}) => renderToStaticMarkup(
        <AppMcpServers agentId="a1" agentName="scout" servers={[{ name: 'shop', address: 'shop.gen/mcp' }, { name: 'docs', address: 'docs.gen/mcp' }]} choices={{ mcpOff: ['docs'] }} seen={seen} look={async () => seen} onChange={async () => ({ ok: true })} onSwitch={async () => ({ ok: true })} {...over} />,
    );
    const part = (html: string, mark: string) => html.split(mark)[1]?.split('</li>')[0] ?? '';

    it('what it has: on or off, how it is now, its address, and Remove', () => {
        const html = draw(), shop = part(html, 'data-app-mcp="shop"'), docs = part(html, 'data-app-mcp="docs"');
        expect(shop).toContain('data-mcp-state="on"');
        expect(shop).toContain(APP_MCP_WORDS.state.answers);
        expect(shop).toContain('shop.gen/mcp');
        expect(shop).toContain('data-action="app-mcp-remove"');
        expect(docs).toContain('data-mcp-state="off"');
        expect(docs).toContain(APP_MCP_WORDS.state['not-running']);
        expect(html).toContain(APP_MCP_WORDS.note('scout'));
    });

    it('what a state means is words on the page, for a keyboard and a screen reader too, and no title; of one that runs nothing more is said', () => {
        const html = draw(), docs = part(html, 'data-app-mcp="docs"');
        expect(markupText(`<li${docs}</li>`, ' ')).toContain(APP_MCP_WORDS.about['not-running']);
        expect(html).not.toMatch(/data-app-mcp-state="[^"]*" title=/);
        expect(part(html, 'data-app-mcp="shop"')).not.toContain('data-app-mcp-about');
    });

    it('what was found: one press adds it; one that wants a key says so and cannot be added', () => {
        const html = draw();
        expect(part(html, 'data-app-mcp-offer="api"')).toContain('data-action="app-mcp-add"');
        const books = part(html, 'data-app-mcp-offer="books"');
        expect(books).not.toContain('data-action="app-mcp-add"');
        expect(books).toContain(APP_MCP_WORDS.about.locked);
        expect(html).toContain('blog.gen');
        expect(html).toContain('data-field="app-mcp-url"');
    });

    it('a workspace that is not trusted, and one where nothing runs, say so', () => {
        expect(draw({ seen: { trusted: false, servers: [], found: [], silent: [] } })).toContain(APP_MCP_WORDS.untrusted);
        expect(draw({ seen: { trusted: true, servers: [], found: [], silent: [] } })).toContain(APP_MCP_WORDS.nothingRuns);
        // CONTROL: before the first look it says that it looks, and neither of the two.
        const first = draw({ seen: undefined });
        expect(first).toContain(APP_MCP_WORDS.looking);
        expect(first).not.toContain(APP_MCP_WORDS.nothingRuns);
    });
});
