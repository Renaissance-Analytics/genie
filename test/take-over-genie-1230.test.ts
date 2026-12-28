import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { codexConfigFiles } from '../src/main/codex-server-names.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { codexKeepsTo, takeOverLaunch } from '../src/main/take-over-launch.js';
import { TerminalHost, type PtyPort, type PtySpawnOptions } from '../src/main/terminal-host.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';

/**
 * GENIE'S OWN TOOLS, WHATEVER `genie` ENTRY THE WORKSPACE HOLDS (Tynn #1230). A person's own entry of that name is left as it is, so
 * neither an agent's session nor its Take Over may depend on the files for Genie's server: one that is broken, switched off or goes
 * elsewhere would leave the agent without Genie. And what a Take Over is given stays out of everything Genie keeps of a terminal.
 */
const KEY = 'synthetic-agent-key', TOKEN = 'synthetic-genie-token', URL = 'http://127.0.0.1:12345/mcp';
const GENIE: McpServer = { type: 'http', name: 'genie', url: URL, headers: [{ name: 'Authorization', value: 'Bearer synthetic-caller' }] };
const TYNN: McpServer = { type: 'http', name: 'tynn', url: 'https://tynn.example/mcp/tynn', headers: [{ name: 'Authorization', value: `Bearer ${KEY}` }] };
const FROM_THE_ENVIRONMENT = { type: 'http', url: URL, headers: { Authorization: 'Bearer ${GENIE_MCP_TOKEN}' } };

let dir: string, ws: string, home: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'take-over-genie-'))); ws = join(dir, 'ws'); home = join(dir, 'codex home'); mkdirSync(join(ws, '.git'), { recursive: true }); mkdirSync(home); });
const hosts: SessionHost[] = [];
afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const JSON_ENTRIES: ReadonlyArray<readonly [string, unknown]> = [
    ['another address', { type: 'http', url: 'https://custom.example/mcp' }],
    ['a command that is not there', { command: 'no-such-program' }],
    ['no address and no command', { type: 'http' }],
];
const TOML_ENTRIES: ReadonlyArray<readonly [string, string]> = [
    ['another address', '[mcp_servers.genie]\nurl = "https://custom.example/mcp"\n'],
    ['a command that is not there', '[mcp_servers.genie]\ncommand = "no-such-program"\n'],
    ['switched off', '[mcp_servers.genie]\nurl = "https://custom.example/mcp"\nenabled = false\n'],
];
/** The person's own entry in the workspace, after Genie has written its files there. */
async function entry(provider: 'claude' | 'codex', text: string): Promise<void> {
    const file = provider === 'claude' ? join(ws, '.mcp.json') : join(ws, '.codex', 'config.toml');
    mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text);
    await writeWorkspaceConfig({ workspacePath: ws, flags: { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true }, endpoint: { url: URL, token: TOKEN } });
    expect(readFileSync(file, 'utf8'), 'the person’s entry is left as it is').toBe(text);
}
const record = (provider: 'claude' | 'codex') => agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name: 'atlas' });
const json = (genie: unknown): string => JSON.stringify({ mcpServers: { genie } });

async function handedTo(provider: 'claude' | 'codex'): Promise<readonly McpServer[]> {
    vi.stubEnv('CODEX_HOME', home);
    const handed: Array<Parameters<DriverFor>[3]> = [];
    const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => { handed.push(extras); return () => ({ start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ready: new Promise<void>(() => {}) }); };
    const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0, mcpServersFor: () => [GENIE], prepareMcpServers: async () => [GENIE] });
    hosts.push(host);
    expect(host.start(record(provider), ws)).toEqual({ ok: true });
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    return handed[0]?.mcpServers ?? [];
}

async function opened(provider: 'claude' | 'codex', key = true, genie: string | null = URL) {
    const got = await takeOverLaunch(record(provider), {
        configured: () => undefined, lookup: { platform: 'linux', env: { PATH: '/usr/bin' }, isFile: (p) => p === `/usr/bin/${provider}`, readText: () => '' },
        tynn: async () => (key ? { server: TYNN, why: null } : { server: null, why: 'offline' }), genie: () => genie,
        codexFiles: () => codexConfigFiles(ws, home, undefined, null), places: [join(dir, 'private')], restrict: async () => {},
    });
    if (!got.ok) throw new Error(got.reason);
    const { args } = parseCommandLine(got.command), at = args.indexOf('--mcp-config');
    const text = at < 0 ? null : readFileSync(args[at + 1]!, 'utf8');
    return { got, mcp: text === null ? null : JSON.parse(text) as { mcpServers: Record<string, unknown> }, set: args.filter((_a, i) => args[i - 1] === '-c') };
}

describe('beside a genie entry of the person’s own', () => {
    for (const [kind, value] of JSON_ENTRIES) it(`Claude Code, ${kind}: its session and its Take Over are handed Genie’s server`, async () => {
        await entry('claude', json(value));
        expect(await handedTo('claude')).toEqual([GENIE]);
        expect((await opened('claude')).mcp?.mcpServers['genie']).toEqual(FROM_THE_ENVIRONMENT);
    });

    for (const [kind, text] of TOML_ENTRIES) it(`Codex, ${kind}: both are handed Genie’s server under a name of its own, and that entry is off`, async () => {
        await entry('codex', text);
        expect(await handedTo('codex')).toEqual([{ ...GENIE, name: 'genie-own' }]);
        expect((await opened('codex')).set).toEqual([
            'mcp_servers.genie.enabled=false', /command =/.test(text) ? 'mcp_servers.genie.command=off' : 'mcp_servers.genie.url=http://127.0.0.1:1', `mcp_servers.genie-own.url=${URL}`, 'mcp_servers.genie-own.bearer_token_env_var=GENIE_MCP_TOKEN',
            'mcp_servers.tynn.url=https://tynn.example/mcp/tynn', 'mcp_servers.tynn.bearer_token_env_var=GENIE_TYNN_KEY', ...codexKeepsTo('GENIE_MCP_TOKEN', 'GENIE_TYNN_KEY'),
        ]);
    });
});

describe('a Take Over is always handed Genie’s server', () => {
    it('Claude Code: with no Tynn key too, and tynn alone is denied', async () => {
        const t = await opened('claude', false);
        expect(t.mcp).toEqual({ mcpServers: { genie: FROM_THE_ENVIRONMENT } });
        expect(t.got.command).toContain('--settings');
    });

    it('Codex: with no such entry and no key, under its own name', async () => {
        expect((await opened('codex', false)).set).toEqual([`mcp_servers.genie.url=${URL}`, 'mcp_servers.genie.bearer_token_env_var=GENIE_MCP_TOKEN', ...codexKeepsTo('GENIE_MCP_TOKEN')]);
    });

    it('CONTROL: Genie’s server is not listening: none is named', async () => {
        expect((await opened('claude', false, null)).mcp).toBeNull();
        expect((await opened('codex', false, null)).set).toEqual([]);
    });

    it('genie-host gives it the address it listens on now', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('genie: () => mcp?.endpoint()?.url ?? null,');
    });
});

describe('what Genie keeps of a Codex Take Over’s terminal', () => {
    it('the key is given to the program, and is in no record, list, tag, restored text or file of Genie’s', async () => {
        const spawned: PtySpawnOptions[] = [], said = 'Codex says hello';
        const port: PtyPort = { open: (o) => { spawned.push(o); return { id: 'term_1', pid: 4242, shell: 'codex', scrollback: said }; }, write: () => true, resize: () => true, kill: () => true, scrollback: () => said, onData: () => () => {}, onExit: () => () => {} };
        const terminals = new TerminalHost(port), host = new TakeOverHost({ terminals, openWindow: () => {}, mcp: () => ({ mcpUrl: URL, token: TOKEN }) });
        const agent = record('codex'), t = await opened('codex');
        expect(host.start(agent, ws, t.got.command, { env: t.got.env })).toMatchObject({ ok: true });
        // CONTROL: the program does get both.
        expect(spawned[0]?.env).toMatchObject({ GENIE_TYNN_KEY: KEY, GENIE_MCP_TOKEN: TOKEN });
        const { env: _given, ...asked } = spawned[0]!;
        const kept = JSON.stringify([asked, terminals.list(), terminals.attach('term_1'), terminals.scrollback('term_1'), host.live(), host.callers(), host.probe(agent.id)]);
        expect(kept).toContain('GENIE_TYNN_KEY'); expect(kept).toContain(said);
        expect(kept).not.toContain(KEY); expect(kept).not.toContain(TOKEN);
        const files = existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), 'utf8')) : [];
        expect(files.filter((text) => text.includes(KEY))).toEqual([]);
    });
});
