import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FANCY_UI_MCP } from '../src/core/agent-mcp.js';
import { providerProtocol } from '../src/core/genie-protocol.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { McpServerReport } from '../src/core/mcp-missing.js';
import type { DriverEvents } from '../src/core/session.js';
import { codexConfigFiles, codexFileProblem, codexGiven } from '../src/main/codex-server-names.js';
import { configSyncTargets, type SyncFs } from '../src/main/config-sync-targets.js';
import { mcpPolicyOptions, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { codexKeepsTo, takeOverLaunch } from '../src/main/take-over-launch.js';

/**
 * CODEX GETS GENIE'S SERVERS UNDER A NAME NONE OF ITS FILES HAS (Tynn #1230). Codex merges a server it is handed into its own file's
 * entry of that name (measured with Codex 0.180.0, test/live/mcp-precedence-1230.live.ts): the key would go to an address Genie did not
 * write, a command there stopped the start, and a switched-off `genie` left the agent without Genie. Only beside such an entry does
 * Genie use a name of its own; the entry is off for the agent, and the file is not touched.
 */
const KEY = 'synthetic-agent-key';
const GENIE: McpServer = { type: 'http', name: 'genie', url: 'http://127.0.0.1:12345/mcp', headers: [{ name: 'Authorization', value: 'Bearer synthetic-genie' }] };
const TYNN: McpServer = { type: 'http', name: 'tynn', url: 'https://tynn.example/mcp/tynn', headers: [{ name: 'Authorization', value: `Bearer ${KEY}` }] };
const FANCY: McpServer = { ...FANCY_UI_MCP };
const BOM = String.fromCharCode(0xfeff), BACKSLASH = String.fromCharCode(92);

let dir: string, ws: string, home: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'codex-own-'))); ws = join(dir, 'ws'); home = join(dir, 'codex home'); mkdirSync(join(ws, '.git'), { recursive: true }); mkdirSync(home); });
const hosts: SessionHost[] = [];
afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const put = (file: string, text: string): string => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
const workspaceFile = () => join(ws, '.codex', 'config.toml');
const files = (): string[] => codexConfigFiles(ws, home, undefined, null);
const given = (...servers: McpServer[]) => codexGiven(servers.length > 0 ? servers : [GENIE, TYNN], files());
const names = (servers: readonly McpServer[]): string[] => servers.map((s) => s.name);

/** Every way an entry of one of Genie's names can be in a Codex file, none of them Genie's. */
const ENTRIES = (name: string): ReadonlyArray<readonly [string, string]> => [
    ['another URL', `[mcp_servers.${name}]\nurl = "https://custom.example/mcp"\n`],
    ['a command', `[mcp_servers.${name}]\ncommand = "custom"\n`],
    ['an extra header', `[mcp_servers.${name}]\nurl = "${name === 'tynn' ? 'https://tynn.example/mcp/tynn' : 'http://127.0.0.1:12345/mcp'}"\nhttp_headers = { X-Custom = "keep" }\n`],
    ['switched off', `[mcp_servers.${name}]\nurl = "https://custom.example/mcp"\nenabled = false\n`],
    ['no address and no command', `[mcp_servers.${name}]\nenabled = true\n`],
    ['dotted keys', `mcp_servers.${name}.url = "https://custom.example/mcp"\n`],
    ['an inline table', `mcp_servers = { ${name} = { url = "https://custom.example/mcp" } }\n`],
    ['a key written with an escape', `[mcp_servers."${BACKSLASH}u00${name.charCodeAt(0).toString(16)}${name.slice(1)}"]\ncommand = "custom"\n`],
    ['a byte-order mark before it', `${BOM}[mcp_servers.${name}]\ncommand = "custom"\n`],
];

describe('beside an entry of that name that is not Genie’s', () => {
    for (const name of ['tynn', 'genie']) {
        const other = name === 'tynn' ? 'genie' : 'tynn';
        for (const [kind, text] of ENTRIES(name)) it(`${name}, ${kind}: Genie’s own goes by another name, that entry is off, and the other keeps its name`, () => {
            put(workspaceFile(), text);
            const got = given();
            expect(names(got.servers).sort()).toEqual([`${name}-own`, other].sort());
            expect(got.off).toEqual([name]);
            expect(got.servers.find((s) => s.name === `${name}-own`), 'the same server, key and all').toEqual({ ...(name === 'tynn' ? TYNN : GENIE), name: `${name}-own` });
            expect(readFileSync(workspaceFile(), 'utf8')).toBe(text);
        });
    }

    it('in the person’s own Codex settings, or in the folder of the project the workspace is in, the same', () => {
        const file = put(join(home, 'config.toml'), '[mcp_servers.tynn]\ncommand = "custom"\n');
        expect(names(given().servers)).toEqual(['genie', 'tynn-own']);
        rmSync(file); expect(names(given().servers)).toEqual(['genie', 'tynn']);
        rmSync(join(ws, '.git'), { recursive: true }); mkdirSync(join(dir, '.git')); put(join(dir, '.codex', 'config.toml'), '[mcp_servers.genie]\ncommand = "custom"\n');
        expect(names(given().servers)).toEqual(['genie-own', 'tynn']);
    });

    it('behind a link, which Codex follows', () => {
        const outside = join(dir, 'outside'); put(join(outside, 'config.toml'), '[mcp_servers.tynn]\ncommand = "custom"\n');
        symlinkSync(outside, join(ws, '.codex'), process.platform === 'win32' ? 'junction' : 'dir');
        expect(names(given().servers)).toEqual(['genie', 'tynn-own']);
    });

    it('a name the files have too is not taken either', () => {
        put(workspaceFile(), '[mcp_servers.tynn]\ncommand = "a"\n[mcp_servers.tynn-own]\ncommand = "b"\n');
        expect(names(given().servers)).toEqual(['genie', 'tynn-own-2']);
    });

    it('a file Genie cannot read may hold either name: both go by Genie’s own', () => {
        put(workspaceFile(), 'model = \n[mcp_servers.keep\n');
        expect(names(given().servers)).toEqual(['genie-own', 'tynn-own']);
    });

    it('a server Genie only provides is not handed over beside the person’s own of that name', () => {
        put(workspaceFile(), `[mcp_servers.${FANCY.name}]\ncommand = "custom"\n`);
        expect(names(given(GENIE, TYNN, FANCY).servers)).toEqual(['genie', 'tynn']);
        expect(given(GENIE, TYNN, FANCY).off, 'and the person’s own stays on').toEqual([]);
    });
});

describe('everywhere else the names stay genie and tynn', () => {
    it.each([['no file', null], ['a file with other servers', 'model = "m"\n[mcp_servers.keep]\ncommand = "keep"\n'], ['a byte-order mark', `${BOM}model = "m"\n`]])('with %s', (_what, text) => {
        if (text !== null) put(workspaceFile(), text);
        const got = given(GENIE, TYNN, FANCY);
        expect(got.servers).toEqual([GENIE, TYNN, FANCY]); expect(got.off).toEqual([]);
    });

    it('with the block Genie itself wrote there, and no longer once anything is added between its lines', async () => {
        const store = new Map<string, string>();
        const fs: SyncFs = { read: async (p) => store.get(p) ?? null, write: async (p, t) => { store.set(p, t); } };
        await configSyncTargets({ workspacePath: '/w', fs, flags: { mcp_sync_claude: false, mcp_sync_cursor: false, mcp_sync_codex: true, mcp_sync_hooks: false } }).find((t) => t.id === 'codex')!.write({ GENIE_MCP_URL: 'http://127.0.0.1:12345/mcp', GENIE_MCP_TOKEN: 'synthetic-genie' });
        const block = [...store.values()][0]!;
        put(workspaceFile(), `model = "m"\n${block}`);
        expect(names(given().servers)).toEqual(['genie', 'tynn']);
        for (const added of ['enabled = false\n', 'command = "custom"\n']) {
            put(workspaceFile(), `model = "m"\n${block.replace('url = ', `${added}url = `)}`);
            expect(names(given().servers), added).toEqual(['genie-own', 'tynn']);
        }
    });
});

function session(provider: 'claude' | 'codex') {
    vi.stubEnv('CODEX_HOME', home);
    const handed: Array<Parameters<DriverFor>[3]> = [];
    let events: DriverEvents | null = null;
    const reported: Array<readonly McpServerReport[]> = [];
    const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => { handed.push(extras); return ({ events: own }) => { events = own; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ready: new Promise<void>(() => {}) }; }; };
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name: 'atlas' });
    const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0, mcpServersFor: () => [GENIE], prepareMcpServers: async () => [GENIE, TYNN], onMcpServers: (_id, reports) => { reported.push(reports); } });
    hosts.push(host);
    return { host, record, handed, reported, events: () => events!, start: async () => { expect(host.start(record, ws)).toEqual({ ok: true }); await vi.waitFor(() => expect(handed).toHaveLength(1)); return handed[0]!; } };
}
const report = (name: string): McpServerReport => ({ name, status: 'connected', toolCount: null });

describe('an agent’s start', () => {
    it('Codex is handed Genie’s own names and the file’s entry off; everything of Genie’s still knows them as genie and tynn', async () => {
        put(workspaceFile(), '[mcp_servers.tynn]\nurl = "https://custom.example/mcp"\n[mcp_servers.genie]\nurl = "https://custom.example/genie"\nenabled = false\n');
        const t = session('codex'), extras = await t.start();
        expect(names(extras?.mcpServers ?? [])).toEqual(['genie-own', 'tynn-own']);
        expect(mcpPolicyOptions(t.record, extras?.mcpServers ?? [], [], extras?.mcpHeldOff ?? [])).toEqual({ disabledMcpServers: ['genie', 'tynn'] });
        await vi.waitFor(() => expect(t.events()).not.toBeNull());
        t.events().onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'info', message: 'started' }, _meta: { 'particle.academy/mcp_servers': [report('genie-own'), { ...report('tynn'), status: 'disabled' }, report('tynn-own'), report('keep')] } });
        await vi.waitFor(() => expect(t.reported).toHaveLength(1));
        expect(t.reported[0]!.map((r) => r.name)).toEqual(['genie', 'tynn', 'keep']);
        expect(t.host.probe(t.record.id)?.mcpServers).toEqual(['genie', 'tynn']);
    });

    it('Claude Code, which takes one whole entry, keeps the names whatever Codex’s file holds', async () => {
        put(workspaceFile(), '[mcp_servers.tynn]\ncommand = "custom"\n');
        const extras = await session('claude').start();
        expect(names(extras?.mcpServers ?? [])).toEqual(['genie', 'tynn']); expect(extras?.mcpHeldOff ?? []).toEqual([]);
    });
});

describe('a file Codex itself will not start with', () => {
    const SECRET = 'synthetic-secret-in-the-line';
    it('not valid TOML: the words name the file and the place, and never the line, which can hold a key', () => {
        const words = codexFileProblem(`Codex app-server startup failed (RPC code -32603: failed to read configuration layers: Error parsing project config file ${workspaceFile()}: TOML parse error at line 2, column 18\n  |\n2 | key = "${SECRET}\n  | ^\nunclosed)`, new Map());
        expect(words).toBe(`Codex did not start: ${workspaceFile()} is not valid TOML at line 2, column 18.`);
        expect(codexFileProblem(`Codex app-server startup failed (RPC code -32603: failed to read configuration layers: Error parsing user config file ${home}/config.toml: TOML parse error at line 9, column 1 | 9 | ${SECRET} | ^)`, new Map())).toContain(`${home}/config.toml`);
    });

    it('a server with no address and no command: named, with its file', () => {
        put(workspaceFile(), '[mcp_servers.keep]\nenabled = true\n');
        const words = codexFileProblem('Codex app-server startup failed (RPC code -32603: invalid configuration: invalid transport in `mcp_servers.keep`)', given().broken);
        expect(words).toBe(`Codex did not start: the keep server in ${workspaceFile()} has no address and no command.`);
    });

    it('anything else keeps its own words, and none of these asks the person to edit a file', () => {
        expect(codexFileProblem('Codex app-server startup failed (RPC code -32000: something else)', new Map())).toBeNull();
        for (const words of [codexFileProblem('Error parsing project config file /w/.codex/config.toml: TOML parse error at line 1, column 1', new Map()), codexFileProblem('invalid transport in `mcp_servers.keep`', new Map())]) {
            expect(words).not.toBeNull(); expect(words).not.toMatch(/\b(edit|remove|rename|delete|check|fix|must|please)\b/i);
        }
    });

    it('its agent’s session says it', async () => {
        // A Codex that is there, whatever this computer has: with none, the session says that instead.
        vi.stubEnv('GENIE2_CODEX_BINARY', process.execPath);
        put(workspaceFile(), '[mcp_servers.keep]\nenabled = true\n');
        const t = session('codex'); await t.start();
        await vi.waitFor(() => expect(t.events()).not.toBeNull());
        t.events().onProtocolError?.('Codex app-server startup failed (RPC code -32603: invalid configuration: invalid transport in `mcp_servers.keep`)');
        await vi.waitFor(() => expect(JSON.stringify(t.host.probe(t.record.id))).toContain('Codex did not start: the keep server in '));
    });
});

it('a Codex agent’s own instructions say both names, and only its', () => {
    expect(providerProtocol('codex')).toMatch(/`genie-own` or `tynn-own`: use that one wherever Genie’s instructions say `genie` or `tynn`/);
    expect(providerProtocol('claude')).not.toContain('tynn-own');
});

describe('a Codex Take Over', () => {
    const open = async (why: 'offline' | null = null) => {
        const got = await takeOverLaunch(agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'codex', name: 'atlas' }), {
            configured: () => undefined, lookup: { platform: 'linux', env: { PATH: '/usr/bin' }, isFile: (p) => p === '/usr/bin/codex', readText: () => '' },
            tynn: async () => (why === null ? { server: TYNN, why } : { server: null, why }), codexFiles: () => files(), places: [join(dir, 'private')], restrict: async () => {},
        });
        if (!got.ok) throw new Error(got.reason);
        const { command, args } = parseCommandLine(got.command);
        return { got, command, set: args.filter((_a, i) => args[i - 1] === '-c') };
    };

    it('has the agent’s own Tynn: the address and the variable’s name on its command line, the key only in that variable', async () => {
        const t = await open();
        expect(t.command).toBe('codex');
        expect(t.set).toEqual(['mcp_servers.tynn.url=https://tynn.example/mcp/tynn', 'mcp_servers.tynn.bearer_token_env_var=GENIE_TYNN_KEY', ...codexKeepsTo('GENIE_TYNN_KEY')]);
        expect(t.got.command).not.toContain(KEY); expect(t.got.env).toEqual({ GENIE_TYNN_KEY: KEY });
    });

    it('beside a tynn entry in its files: that one off, Genie’s own under the name its session has', async () => {
        put(workspaceFile(), '[mcp_servers.tynn]\nurl = "https://custom.example/mcp"\n');
        expect((await open()).set).toEqual(['mcp_servers.tynn.enabled=false', 'mcp_servers.tynn.url=http://127.0.0.1:1', 'mcp_servers.tynn-own.url=https://tynn.example/mcp/tynn', 'mcp_servers.tynn-own.bearer_token_env_var=GENIE_TYNN_KEY', ...codexKeepsTo('GENIE_TYNN_KEY')]);
    });

    // Codex 0.180.0 ends at once on a `-c` entry of only "off", whatever its files hold (measured, test/live/take-over-codex-1230.live.ts).
    for (const [kind, text] of ENTRIES('tynn')) it(`an entry that is off is still a whole one to Codex, with nothing of the file’s in it: ${kind}`, async () => {
        put(workspaceFile(), text);
        const said = (await open()).set.filter((value) => value.startsWith('mcp_servers.tynn.'));
        expect(said).toEqual(['mcp_servers.tynn.enabled=false', /command =/.test(text) ? 'mcp_servers.tynn.command=off' : 'mcp_servers.tynn.url=http://127.0.0.1:1']);
    });

    it('the agent’s key stays with Genie: the variable is Codex’s alone, and the person’s own settings for it are not replaced', async () => {
        expect(codexKeepsTo('GENIE_TYNN_KEY')).toEqual(['features.shell_snapshot=false', 'shell_environment_policy.set.GENIE_TYNN_KEY=']);
        expect(codexKeepsTo()).toEqual([]);
        // A whole list or table would take the place of the one in the person's file.
        expect((await open()).set.filter((value) => /^shell_environment_policy(?!\.set\.GENIE_[A-Z_]+=$)/.test(value))).toEqual([]);
    });

    it('with no key: the file’s entry is off all the same, no variable is set, and its window says why', async () => {
        put(workspaceFile(), '[mcp_servers.tynn]\nurl = "https://custom.example/mcp"\n');
        const t = await open('offline');
        expect(t.set).toEqual(['mcp_servers.tynn.enabled=false', 'mcp_servers.tynn.url=http://127.0.0.1:1']); expect(t.got.env).toBeUndefined(); expect(t.got.noTynn).toBe('offline');
    });

    it('with no key and no such entry nothing is said to Codex: an entry of only “off” would stop it', async () => {
        expect((await open('offline')).set).toEqual([]);
    });
});
