import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { parseRoute } from '../src/core/route.js';
import type { SessionDriverFactory } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { describeMcpTool } from '../src/core/mcp-tool-summaries.js';
import { McpServerPanel } from '../src/renderer/components/McpServerPanel.js';

/**
 * WHAT AN AGENT'S GENIE MCP GIVES IT, ON SCREEN (the owner: "I have no way to check to see what it even should have
 * available"). Settings lists every tool Genie's MCP serves, with what each does. An agent's rail says whether its
 * session was STARTED with Genie's MCP (the servers the session host handed the driver — a fact, not a hope), with a
 * door to that list; a session started without it says so, and an agent not running says nothing.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie2-mcpvis-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const driverFor: DriverFor = () => (() => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } })) as SessionDriverFactory;

describe('the session records the servers it was started with', () => {
    it('their names on the live session; none given is an empty list (positive control)', () => {
        const r = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'claude', name: 'atlas' });
        const given = new SessionHost({ userData: dir, driverFor, processTree: tree, mcpServersFor: () => [{ type: 'http', name: 'genie', url: 'http://127.0.0.1:1/mcp', headers: [] }] });
        given.start(r, dir);
        expect(given.probe(r.id)?.mcpServers).toEqual(['genie']);
        const none = new SessionHost({ userData: dir, driverFor, processTree: tree });
        none.start(r, dir);
        expect(none.probe(r.id)?.mcpServers).toEqual([]);
    });
});

describe('an agent that is still starting', () => {
    it('is said to be starting while its servers are prepared, and has them once it is up', async () => {
        const genie = { type: 'http' as const, name: 'genie', url: 'http://127.0.0.1:1/mcp', headers: [] };
        let prepared: () => void = () => {};
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, prepareMcpServers: () => new Promise((resolve) => { prepared = () => resolve([genie]); }) });
        const r = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'claude', name: 'atlas' });
        expect(host.start(r, dir)).toEqual({ ok: true });
        expect(host.probe(r.id)).toMatchObject({ starting: true, mcpServers: [] });
        await vi.waitFor(() => { prepared(); expect(host.probe(r.id)).toMatchObject({ starting: false, mcpServers: ['genie'] }); });
        host.stopAll(); await host.settled();
    });
});

describe('the Agent view rail', () => {
    const session = (mcpServers: readonly string[] | undefined): NonNullable<Parameters<typeof AgentView>[0]['session']> => ({ running: true, turnState: 'idle' as const, startedAt: null, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, model: null, ...(mcpServers ? { mcpServers } : {}) });
    const render = (s: ReturnType<typeof session> | null) => renderToStaticMarkup(
        <AgentView agent={{ id: 'kai', name: 'kai', provider: 'claude', fidelity: 'declared', cwd: '.' }} session={s} rows={[]} tab="settings" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => 1} />,
    );

    it('says the session was given Genie\'s MCP, with the door to its tools; or that it was not', () => {
        expect(render(session(['genie']))).toMatch(/data-rail-mcp="given"[\s\S]*Genie’s MCP — given to this session[\s\S]*data-door="mcp-tools"/);
        expect(render(session([]))).toMatch(/data-rail-mcp="missing"[^>]*>[\s\S]*not given Genie’s MCP/);
        expect(render(null)).not.toContain('data-rail-mcp');
    });

    it('an agent still starting is said to be starting, not to be without the MCP', () => {
        const html = render({ ...session([]), starting: true });
        expect(html).toMatch(/data-rail-mcp="starting"[^>]*>This session is starting[.] Genie’s MCP connects with it[.]/);
        expect(html).not.toContain('data-rail-mcp="missing"'); expect(html).not.toContain('Restart it to connect');
    });

    it('one that did not come up is not blamed on the MCP; one that is up without it is warned about', () => {
        expect(render({ ...session([]), starting: false, running: false })).not.toContain('data-rail-mcp');
        expect(render({ ...session([]), starting: false })).toContain('data-rail-mcp="missing"');
    });

    it('the door is the Settings page that lists the tools', () => {
        expect(parseRoute('genie://settings/mcp')).toMatchObject({ surface: 'settings', section: 'agent-mcp' });
    });
});

describe('Settings lists what every agent gets', () => {
    const panel = (tools: ReturnType<typeof describeMcpTool>[]) => renderToStaticMarkup(<McpServerPanel url="http://127.0.0.1:1/mcp" verified={{ ok: true, versions: ['2025-06-18'] }} tools={tools} />);
    it('each tool by name with its one line; none known says so', () => {
        const html = panel([describeMcpTool('imDone', 'Tell the human you are finished.'), describeMcpTool('agentinbox', 'Send and receive agent mail.')]);
        expect(html).toMatch(/data-mcp-tool="imDone"[\s\S]*data-mcp-tool-summary/);
        expect(html).toMatch(/data-mcp-tool="agentinbox"/);
        expect(panel([])).toContain('No tools are registered.');
    });
});
