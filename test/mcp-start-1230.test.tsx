import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerTransport } from '@particle-academy/prism-mcp-server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MCP_STARTING, mcpWaitOf, type McpProblem } from '../src/core/genie-mcp-wait.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { parseManifest } from '../src/core/plugins.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { startHostMcp, type HostMcp, type HostMcpPorts } from '../src/main/host-mcp.js';
import { GENIE_MCP, heldForMcp, holdForMcp, McpListening, McpPortError, type McpListeningPorts } from '../src/main/mcp-listening.js';
import { genieMcpServer, type GenieMcpServer, type Verification } from '../src/main/mcp-server.js';
import type { PluginToolRef } from '../src/main/mcp-tools-plugins.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { McpServerPanel } from '../src/renderer/components/McpServerPanel.js';
import { mcpRetryOf } from '../src/renderer/components/StartHeld.js';

/**
 * AN AGENT NEVER STARTS WITHOUT GENIE'S OWN MCP (Tynn #1230; the owner: "genie mcp is not optional in the agent config").
 * genie-host started its MCP server once. When its port did not open, or it did not answer, that was a line in a log: every
 * agent then started without Genie's tools until Genie was restarted. Now the server is tried until it serves, on another
 * port too, and each agent's start waits for it as a hold: neutral words, and it starts by itself.
 */
const OK: Verification = { ok: true, versions: ['2026-07-28'] };
const SILENT: Verification = { ok: false, reason: 'no answer in 10 s' };
/** The check ran out of time: a silent port, or a host too busy to answer itself. */
const LATE: Verification = { ok: false, reason: 'no answer in 10 s', timedOut: true };
const tick = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };

describe('the server is tried until it serves', () => {
    /** Each opening takes the next of `answers`; the last one stays. An Error = the port does not open. */
    function rig(answers: Array<Verification | Error>, askedAgain?: Verification) {
        const opened: boolean[] = [], asked: number[] = [], pauses: number[] = [], log: string[] = [];
        const state: { next: (() => void) | null; changes: number; gate: Promise<void> | null; now: Verification | Error } = { next: null, changes: 0, gate: null, now: answers[0]! };
        const ports: McpListeningPorts = {
            open: async (otherPort) => {
                state.now = answers[Math.min(opened.length, answers.length - 1)]!;
                opened.push(otherPort);
                if (state.gate) await state.gate;
                if (state.now instanceof Error) throw state.now;
                return { url: `http://127.0.0.1:${4000 + opened.length}/mcp` };
            },
            check: async () => {
                const times = (asked[opened.length - 1] ?? 0) + 1;
                asked[opened.length - 1] = times;
                return times > 1 && askedAgain ? askedAgain : state.now as Verification;
            },
            changed: () => { state.changes += 1; },
            log: (line) => { log.push(line); },
            later: (run, ms) => { pauses.push(ms); state.next = run; return () => { state.next = null; }; },
        };
        const listening = new McpListening(ports);
        return {
            /** How often each opening was asked. */
            asked,
            listening, opened, pauses, log, changes: () => state.changes, waiting: () => state.next !== null,
            /** The pause is over. */
            pause: async () => { const run = state.next; state.next = null; run?.(); await tick(); },
            /** The next opening takes until the returned function is called. */
            hold: () => { let go: () => void = () => {}; state.gate = new Promise((r) => { go = r; }); return async () => { state.gate = null; go(); await tick(); }; },
        };
    }

    it('one that does not answer is tried on another port at once, and serves there', async () => {
        const r = rig([SILENT, OK]);
        await r.listening.try();
        expect(r.opened).toEqual([false, true]);
        expect(r.listening.serving).toBe(true);
        expect(r.listening.wait()).toBeNull();
        expect(r.log.join('\n')).toContain('it did not answer on http://127.0.0.1:4001/mcp: no answer in 10 s; trying another port');
    });

    it('a check that only ran out of time is asked again on the same port, and the port is kept', async () => {
        const r = rig([LATE], OK);
        await r.listening.try();
        expect(r.listening.serving).toBe(true);
        expect(r.opened).toEqual([false]);
        expect(r.asked).toEqual([2]);
        expect(r.log).toEqual(['mcp: http://127.0.0.1:4001/mcp has not answered yet (no answer in 10 s); asking again on the same port']);
    });

    it('out of time twice, it goes to another port, which is asked twice too', async () => {
        const r = rig([LATE]);
        await r.listening.try();
        expect(r.opened).toEqual([false, true]);
        expect(r.asked).toEqual([2, 2]);
        expect(r.listening.serving).toBe(false);
    });

    it('a refusal or a wrong answer is not asked twice: it goes to another port', async () => {
        const r = rig([{ ok: false, reason: 'connect ECONNREFUSED' }, { ok: false, reason: 'server/discover answered 502' }]);
        await r.listening.try();
        expect(r.opened).toEqual([false, true]);
        expect(r.asked).toEqual([1, 1]);
    });

    it('a round that failed is followed by another by itself, after a pause that grows', async () => {
        const r = rig([SILENT, SILENT, SILENT, SILENT, OK]);
        await r.listening.try();
        expect(r.listening.serving).toBe(false);
        expect(r.pauses).toEqual([1_000]);
        await r.pause();
        expect(r.pauses).toEqual([1_000, 2_000]);
        await r.pause();
        expect(r.listening.serving).toBe(true);
        expect(r.waiting()).toBe(false);
        expect(r.log.join('\n')).toContain('mcp: trying again in 2 s');
    });

    it('the reason is said after three rounds that failed, with whether it is trying now, and goes when it serves', async () => {
        const r = rig([SILENT, SILENT, SILENT, SILENT, SILENT, SILENT, OK]);
        await r.listening.try();
        await r.pause();
        expect(r.listening.wait()).toEqual({ words: MCP_STARTING, problem: null });
        await r.pause();
        const words = 'Genie’s own tools for agents do not answer on this computer; a firewall or security program may be blocking them.';
        expect(r.listening.wait()).toEqual({ words: `${words} Genie keeps trying; this agent starts by itself once it works.`, problem: { words, trying: false } });
        const open = r.hold(), before = r.changes();
        const trying = r.listening.try();
        expect(r.listening.wait()?.problem?.trying).toBe(true);
        expect(r.changes()).toBe(before + 1);
        await open();
        await trying;
        expect(r.listening.wait()).toBeNull();
    });

    it('Try again does not wait for the pause, and there is never a second round beside one', async () => {
        const r = rig([SILENT, SILENT, OK]);
        await r.listening.try();
        const open = r.hold();
        const first = r.listening.try(), second = r.listening.try();
        expect(r.waiting()).toBe(false);
        await open();
        await Promise.all([first, second]);
        expect(r.opened).toEqual([false, true, false]);
        expect(r.listening.serving).toBe(true);
    });

    it('a port that does not open is said with the code the system gave, and not asked twice in one round', async () => {
        const r = rig([new McpPortError('EACCES')]);
        await r.listening.try();
        expect(r.opened).toEqual([false]);
        await r.pause();
        await r.pause();
        expect(r.listening.wait()?.problem?.words).toBe('Genie could not open a port on this computer for its agents’ tools (EACCES).');
        expect(r.listening.verified).toMatchObject({ ok: false });
    });

    it('stopped, it tries no more', async () => {
        const r = rig([SILENT]);
        await r.listening.try();
        expect(r.waiting()).toBe(true);
        await r.listening.stop();
        expect(r.waiting()).toBe(false);
        await r.listening.try();
        expect(r.opened).toEqual([false, true]);
    });
});

describe('the server itself', () => {
    let server: GenieMcpServer | null = null;
    let deaf: Server | null = null;
    const sockets = new Set<Socket>();
    afterEach(async () => {
        await server?.stop();
        server = null;
        for (const s of sockets) s.destroy();
        sockets.clear();
        await new Promise<void>((r) => { if (deaf) deaf.close(() => r()); else r(); });
        deaf = null;
    });

    it('started again it serves on another port, with the same token', async () => {
        const written: Array<{ port: number; token: string }> = [];
        server = genieMcpServer({ registrations: [], remember: { read: () => null, write: (v) => { written.push(v); } } });
        const first = await server.start();
        const second = await server.start({ otherPort: true });
        expect(second.url).not.toBe(first.url);
        expect(second.token).toBe(first.token);
        expect(await server.verify()).toMatchObject({ ok: true });
        expect(written.at(-1)).toEqual({ port: Number(new URL(second.url).port), token: first.token });
        await expect(fetch(first.url, { method: 'POST' })).rejects.toThrow();
    });

    it('a remembered token that cannot be one is replaced, instead of never serving', async () => {
        const broken = `not a token ${'x'.repeat(40)}`;
        server = genieMcpServer({ registrations: [], remember: { read: () => ({ port: 1, token: broken }), write: () => {} } });
        const at = await server.start();
        expect(at.token).not.toBe(broken);
        expect(await server.verify()).toMatchObject({ ok: true });
    });

    it('its self-check is given up when nothing answers', async () => {
        const silent = createServer((socket) => { sockets.add(socket); });
        deaf = silent;
        await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
        const { port } = silent.address() as { port: number };
        const transport: ServerTransport = { listen: async () => ({ url: `http://127.0.0.1:${port}/mcp`, token: 't' }), close: async () => {} };
        server = genieMcpServer({ registrations: [], transport, checkTimeoutMs: 200 });
        await server.start();
        expect(await Promise.race([server.verify(), new Promise((r) => setTimeout(() => r('still waiting'), 3_000))])).toEqual({ ok: false, reason: 'no answer in 0.2 s', timedOut: true });
    });
});

describe('with Genie’s host', () => {
    let dir: string;
    let mcp: HostMcp | null = null;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1230-')); });
    afterEach(async () => {
        await mcp?.stop();
        mcp = null;
        for (const h of hosts.splice(0)) { h.stopAll(); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });
    const never = () => { throw new Error('not exercised'); };
    const ports = (over: Partial<HostMcpPorts> = {}): HostMcpPorts => ({
        stores: { inbox: never, attention: never, knowledge: never, approvals: { gate: async () => 'denied' } } as never,
        settings: { snapshot: () => ({}), snapshotFor: () => ({}) } as never,
        records: () => [],
        registry: { workspace: () => null, workspaceSlugs: () => new Map(), defaultAgentOf: () => null, setNames: () => {} } as never,
        probe: never as never, lastRowAt: () => null, reportPlan: () => true,
        window: { connected: () => false, call: async () => ({ text: 'forwarded', isError: true }) },
        openFileLater: () => {}, signal: () => {},
        endpointFile: join(dir, 'mcp-endpoint.json'), osaDir: join(dir, 'osa'), log: () => {},
        ...over,
    });
    const agent = (): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' });
    const noProcesses: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
    const driverFor: DriverFor = () => () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });

    it('nobody is given a session without it: asked before it serves it throws, and then it gives Genie’s entry', async () => {
        let changes = 0;
        const own = startHostMcp(ports({ changed: () => { changes += 1; } }));
        mcp = own;
        expect(own.wait()).toEqual({ words: MCP_STARTING, problem: null });
        expect(own.endpoint()).toBeNull();
        expect(() => own.sessionServers(agent())).toThrow(/not serving yet/);
        await own.ready();
        expect(own.wait()).toBeNull();
        expect(changes).toBe(1);
        expect(own.sessionServers(agent()).map((s) => s.name)).toEqual(['genie']);
    });

    it('one that listens but does not answer is given to nobody, and Try again is the same server asked again', async () => {
        let answer: Verification = SILENT, opened = 0;
        const at = { url: 'http://127.0.0.1:4100/mcp', token: 't0k' };
        const own = startHostMcp(ports({ makeServer: () => ({ start: async () => { opened += 1; return at; }, stop: async () => {}, endpoint: () => at, verify: async () => answer, setRegistrations: () => {} }) }));
        mcp = own;
        await own.ready();
        expect(own.endpoint()).toBeNull();
        expect(own.status()).toMatchObject({ endpoint: null, verified: { ok: false, reason: 'no answer in 10 s' } });
        expect(() => own.sessionServers(agent())).toThrow(/not serving yet/);
        answer = OK;
        own.retry();
        await tick();
        expect(opened).toBe(3);
        expect(own.endpoint()).toEqual(at);
    });

    it('a host that stalls past the limit while it checks itself keeps its port', async () => {
        const urls: string[] = [], answers: Verification[] = [];
        const own = startHostMcp(ports({ makeServer: (input) => {
            const server = genieMcpServer({ ...input, checkTimeoutMs: 1_000 });
            return {
                ...server,
                start: async (options) => { const at = await server.start(options); urls.push(at.url); return at; },
                verify: async () => {
                    const asked = server.verify();
                    // The question is on its way and nothing in this process runs, the server that would answer it included.
                    if (answers.length === 0) for (const end = Date.now() + 1_300; Date.now() < end;) { /* stalled */ }
                    const answer = await asked;
                    answers.push(answer);
                    return answer;
                },
            };
        } }));
        mcp = own;
        await own.ready();
        expect(answers[0]).toMatchObject({ ok: false, reason: 'no answer in 1 s' });
        expect(urls).toHaveLength(1);
        expect(answers).toHaveLength(2);
        expect(own.endpoint()?.url).toBe(urls[0]);
    });

    /** An installed plugin's tools as Genie reads them from its genie-package.json. */
    const pluginOf = (id: string, schemas: Record<string, unknown>): PluginToolRef[] => {
        const parsed = parseManifest({ id, name: id, version: '1.0.0', publisher: { name: 'Acme', keyId: 'k' },
            mcpTools: Object.entries(schemas).map(([name, inputSchema]) => ({ name, description: `Run ${name}`, inputSchema, run: 'tools/x.js', process: 'subprocess', gated: false })) });
        if (!parsed.ok) throw new Error(parsed.reason);
        return parsed.manifest.mcpTools.map((tool) => ({ pluginId: id, dir, manifest: parsed.manifest, tool }));
    };
    const FINE = { type: 'object', properties: { path: { type: 'string' } } };
    /** Its header is the one Genie's own `terminalId` is sent in, so it cannot be registered. */
    const CLASHES = { type: 'object', properties: { id: { type: 'string', 'x-mcp-header': 'TerminalId' } } };
    const offering = (refs: () => readonly PluginToolRef[], log: string[]) => ports({ log: (line) => { log.push(line); }, plugins: { tools: refs, guard: () => null, run: never } });
    /** Over the real door, as an agent asks. */
    const listed = async (own: HostMcp): Promise<string[]> => {
        const { url, token } = own.endpoint()!;
        const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta } }) });
        return ((await res.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
    };

    it('at the start, a plugin’s tool that cannot be registered is left out and named in the log; the others are served', async () => {
        const log: string[] = [];
        const refs = pluginOf('acme.lint', { fine: FINE, clashes: CLASHES, list: { type: 'object', properties: { files: { type: 'array', 'x-mcp-header': 'Files' } } } });
        const own = startHostMcp(offering(() => refs, log));
        mcp = own;
        await own.ready();
        expect(own.wait()).toBeNull();
        // What agents are offered, what Settings lists and what a flow can call are the same tools.
        for (const names of [await listed(own), own.status().tools.map((t) => t.name), own.registrations().map((r) => r.definition.name)]) {
            expect(names).toEqual(expect.arrayContaining(['imDone', 'agentinbox', 'acme.lint.fine']));
            expect(names).not.toContain('acme.lint.clashes');
            expect(names).not.toContain('acme.lint.list');
        }
        const said = log.filter((line) => line.includes('was left out'));
        expect(said).toHaveLength(2);
        expect(said[0]).toMatch(/^mcp: the plugin tool acme\.lint\.clashes was left out: .*annotated more than once/);
        expect(said[1]).toMatch(/^mcp: the plugin tool acme\.lint\.list was left out: ./);
    });

    it('at the start, a plugin whose schema is nested far too deep does not stop Genie’s own tools', async () => {
        const log: string[] = [];
        let deep: Record<string, unknown> = { type: 'object' };
        for (let i = 0; i < 20_000; i += 1) deep = { type: 'object', properties: { a: deep } };
        const refs = [...pluginOf('acme.deep', { dig: deep }), ...pluginOf('acme.lint', { fine: FINE })];
        const own = startHostMcp(offering(() => refs, log));
        mcp = own;
        await own.ready();
        expect(own.endpoint()).not.toBeNull();
        const names = await listed(own);
        expect(names).toEqual(expect.arrayContaining(['imDone', 'acme.lint.fine']));
        expect(names).not.toContain('acme.deep.dig');
        expect(log.some((line) => line.startsWith('mcp: the plugin tool acme.deep.dig was left out: '))).toBe(true);
    });

    it('while it serves, a plugin’s tool that cannot be registered does not hold back another plugin’s', async () => {
        const log: string[] = [];
        let refs: PluginToolRef[] = [];
        const own = startHostMcp(offering(() => refs, log));
        mcp = own;
        await own.ready();
        refs = [...pluginOf('acme.lint', { clashes: CLASHES }), ...pluginOf('acme.format', { fine: FINE })];
        own.refreshTools();
        const names = await listed(own);
        expect(names).toEqual(expect.arrayContaining(['imDone', 'acme.format.fine']));
        expect(names).not.toContain('acme.lint.clashes');
        expect(log.some((line) => line.startsWith('mcp: the plugin tool acme.lint.clashes was left out: '))).toBe(true);
    });

    it('an endpoint file with a port that cannot be one does not stop it', async () => {
        await writeFile(join(dir, 'mcp-endpoint.json'), JSON.stringify({ port: 99_999, token: 'a'.repeat(64) }));
        const own = startHostMcp(ports());
        mcp = own;
        await own.ready();
        expect(own.endpoint()).not.toBeNull();
    });

    it('an agent’s start waits as a hold, its words follow the server, and it starts by itself when it serves', () => {
        const wired: { host: SessionHost | null } = { host: null };
        const hold = heldForMcp(new ProviderHold(() => wired.host?.launchUnblocked()));
        const host = new SessionHost({ userData: dir, driverFor, processTree: noProcesses, launchHeld: () => hold.words(GENIE_MCP) });
        wired.host = host;
        hosts.push(host);
        const atlas = agent();
        expect(host.start(atlas, dir)).toEqual({ ok: false, reason: MCP_STARTING, held: true });
        holdForMcp(hold, mcpWaitOf({ words: 'It does not answer.', trying: false }), () => host.launchUnblocked());
        expect(host.refusals.get(atlas.id)).toBe('It does not answer. Genie keeps trying; this agent starts by itself once it works.');
        expect(host.startHeld(atlas.id)).toBe(true);
        expect(host.probe(atlas.id)?.running ?? false).toBe(false);
        holdForMcp(hold, null, () => {});
        expect(host.probe(atlas.id)?.running).toBe(true);
        expect(host.refusals.has(atlas.id)).toBe(false);
    });

    const hostSource = () => readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    it('genie-host: a start and a Take Over wait for it', () => {
        expect(hostSource()).toMatch(/launchHeld: \(provider\) => providerHold\.words\(provider\) \?\? mcpHold\.words\(GENIE_MCP\)/);
        expect(hostSource()).toMatch(/heldNow: [^\n]* \?\? mcpHold\.words\(GENIE_MCP\),/);
    });
    it('genie-host: the agents it brings back wait for it, and their rows say so', () => {
        expect(hostSource()).toMatch(/await mcpTurn\(GENIE_MCP\);\s+await turn\(record\.provider\);/);
        expect(hostSource()).toMatch(/held: providerHold\.words\([^\n]*\) \?\? mcpHold\.words\(GENIE_MCP\), refusal:/);
    });
    it('genie-host: when it serves the agents are let go and the workspace sync is told', () => {
        expect(hostSource()).toMatch(/holdForMcp\(mcpHold, wait, \(\) => \{ if \(!shuttingDown\) sessionsForInbox\?\.launchUnblocked\(\); \}\);/);
        expect(hostSource()).toMatch(/if \(wait === null\) for \(const serving of \[\.\.\.onMcpServing\]\) serving\(\);/);
    });
});

describe('on screen', () => {
    const problem: McpProblem = { words: 'It does not answer.', trying: false };
    const held = mcpWaitOf(problem).words;
    const view = (p: McpProblem | null) => renderToStaticMarkup(
        <AgentView agent={{ id: 'kai', name: 'kai', provider: 'claude', fidelity: 'declared', cwd: '.' }} session={null} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null}
            startRefusal={held} startHeld heldRetry={mcpRetryOf(p, () => {})} onNavigate={() => {}} onSelect={() => {}} now={() => 1} />,
    );
    /** The held card alone, from its opening tag to the end of its one button. */
    const card = (html: string) => { const at = html.indexOf('data-start-held'); return at < 0 ? '' : html.slice(at, html.indexOf('</button>', at)); };

    it('a held agent whose reason stays has the reason and one button, in neutral colours', () => {
        const html = card(view(problem));
        expect(html).toContain(held);
        expect(html.match(/<button/g)).toHaveLength(1);
        expect(html).toMatch(/data-action="mcp-retry"[^>]*>[\s\S]*Try again/);
        expect(html).not.toContain('--danger');
        expect(html).not.toContain('animate-spin');
    });

    it('while it tries, the button says so and cannot be pressed; with nothing wrong there is none', () => {
        const html = card(view({ ...problem, trying: true }));
        expect(html).toContain('Trying…');
        expect(html).toMatch(/<button[^>]* disabled/);
        expect(view(null)).toContain('data-start-held');
        expect(view(null)).not.toContain('mcp-retry');
    });

    it('the button asks the host to try now; a window that may not has none', () => {
        const asked: unknown[] = [];
        mcpRetryOf(problem, (action) => { asked.push(action); })?.run();
        expect(asked).toEqual([{ kind: 'integrations.mcpRetry' }]);
        expect(mcpRetryOf(problem, undefined)).toBeUndefined();
        const shell = readFileSync(new URL('../src/renderer/Shell.tsx', import.meta.url), 'utf8');
        expect(shell).toMatch(/heldRetry=\{mcpRetryOf\(features\.integrations\?\.mcp\.problem, readOnly \? undefined : onFeature\)\}/);
    });

    it('Settings says the same reason, with the same button; without one it is starting', () => {
        const panel = (p: McpProblem | null) => renderToStaticMarkup(<McpServerPanel url={null} verified={p ? SILENT : null} tools={[]} problem={p?.words ?? null} retry={mcpRetryOf(p, () => {})} />);
        expect(panel(problem)).toMatch(/data-mcp-status-badge="off"[\s\S]*Not running[\s\S]*It does not answer\. Genie keeps trying[\s\S]*data-action="mcp-retry"/);
        expect(panel(problem)).not.toContain('--danger');
        expect(panel(null)).toContain('Starting');
        expect(panel(null)).not.toContain('mcp-retry');
    });

    it('no words about it ask the person to change a file or restart anything', () => {
        for (const path of ['core/genie-mcp-wait.ts', 'main/mcp-listening.ts', 'renderer/components/StartHeld.tsx', 'renderer/components/McpServerPanel.tsx']) {
            const code = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
            const texts = [...code.matchAll(/'[^'\n]*'|`[^`]*`|>[^<>{}]+</g)].map((m) => m[0]);
            expect(texts.length).toBeGreaterThan(0);
            expect(texts.filter((t) => /\bedit\b|\.json\b|\.toml\b|restart/i.test(t))).toEqual([]);
        }
        expect(held).toContain('starts by itself');
    });
});
