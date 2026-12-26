import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { McpServer } from '@particle-academy/prism-acp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FANCY_UI_MCP } from '../src/core/agent-mcp.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { leftOutWords, newlyLeftOut, type McpLeftOut } from '../src/core/codex-not-used.js';
import type { McpServerReport } from '../src/core/mcp-missing.js';
import { codexConfigFiles, codexGiven, codexLeftOutArgs, codexManagedFile, reportedAsGiven } from '../src/main/codex-server-names.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * AN MCP ENTRY CODEX WOULD NOT START WITH IS LEFT OUT (Tynn #1246): one with no address and no command, in whichever of Codex's files.
 * Genie writes nothing: the entry is off for this start, and the agent's chat says which. What Codex takes is measured with the real
 * one (0.163.0 and 0.180.0); here, which entries are left out and what the driver really sends.
 */
const GENIE: McpServer = { type: 'http', name: 'genie', url: 'http://127.0.0.1:12345/mcp', headers: [{ name: 'Authorization', value: 'Bearer synthetic-genie' }] };
const TYNN: McpServer = { type: 'http', name: 'tynn', url: 'https://tynn.example/mcp/tynn', headers: [{ name: 'Authorization', value: 'Bearer synthetic-tynn' }] };
const FANCY: McpServer = { ...FANCY_UI_MCP };

let dir: string, ws: string, home: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'left-out-'))); ws = join(dir, 'ws'); home = join(dir, 'home'); mkdirSync(join(ws, '.git'), { recursive: true }); mkdirSync(home); });
const hosts: SessionHost[] = [];
/** The stand-ins this test started, by the pid each wrote itself. The tree a test gives its host ends nothing, so the test ends its own. */
const pidFile = () => join(dir, 'pid');
const isUp = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function endStandIn(): Promise<void> {
    if (!existsSync(pidFile())) return;
    const pids = readFileSync(pidFile(), 'utf8').split(' ').filter(Boolean).map(Number);
    for (const pid of pids) if (isUp(pid)) process.kill(pid, 'SIGKILL');
    // On Windows a folder a process still stands in cannot be removed.
    await vi.waitFor(() => expect(pids.filter(isUp)).toEqual([]), { timeout: 10_000 });
}
afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(5_000); await h.settled(); } await endStandIn(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); }, 30_000);

const put = (file: string, text: string): string => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
const workspaceFile = () => join(ws, '.codex', 'config.toml'), personFile = () => join(home, 'config.toml'), overFile = () => join(dir, 'managed_config.toml');
const given = (...servers: McpServer[]) => codexGiven(servers.length > 0 ? servers : [GENIE, TYNN], codexConfigFiles(ws, home, undefined, null), undefined, overFile());
const names = (servers: readonly McpServer[]): string[] => servers.map((s) => s.name);
const entry = (name: string, body = 'enabled = true\n'): string => `[mcp_servers.${name}]\n${body}`;

describe('which entries are left out', () => {
    it.each([
        ['nothing in it', '', 'url'], ['only yes or no', 'enabled = true\n', 'url'], ['a time limit', 'startup_timeout_sec = 5\n', 'url'],
        ['headers', 'http_headers = { X-Custom = "keep" }\n', 'url'], ['the name of a variable', 'bearer_token_env_var = "NAME"\n', 'url'],
        ['arguments', 'args = ["x"]\n', 'command'], ['variables', 'env = { A = "b" }\n', 'command'], ['variables by name', 'env_vars = ["A"]\n', 'command'], ['a folder', 'cwd = "/tmp"\n', 'command'],
    ])('one with %s and neither an address nor a command', (_what, body, as) => {
        put(workspaceFile(), entry('keep', body));
        expect([...given().leftOut]).toEqual([['keep', as]]);
    });

    it('one in the person’s own file too, and several', () => {
        put(workspaceFile(), entry('keep')); put(personFile(), entry('more', 'args = ["x"]\n'));
        expect([...given().leftOut].sort()).toEqual([['keep', 'url'], ['more', 'command']]);
    });

    it('not one with an address or a command, and none where there is none', () => {
        put(workspaceFile(), `${entry('a', 'url = "https://a.example"\n')}${entry('b', 'command = "b"\n')}`);
        expect(given().leftOut.size).toBe(0);
        expect(codexLeftOutArgs(given().leftOut)).toEqual([]); expect(given().left).toEqual([]); expect(leftOutWords(given().left)).toBeNull();
    });

    it('not one that another of its files completes, whichever way round: it is judged as Codex sees it', () => {
        const half = 'startup_timeout_sec = 5\n', whole = 'url = "https://a.example"\n';
        put(workspaceFile(), entry('keep', half)); put(personFile(), entry('keep', whole));
        expect(given().leftOut.size).toBe(0);
        put(workspaceFile(), entry('keep', whole)); put(personFile(), entry('keep', half));
        expect(given().leftOut.size).toBe(0);
        put(personFile(), ''); put(workspaceFile(), entry('keep', half)); put(overFile(), entry('keep', whole));
        expect(given().leftOut.size).toBe(0);
        put(overFile(), entry('other', whole));
        expect([...given().leftOut.keys()]).toEqual(['keep']);
    });

    it('none where one of the files cannot be read: it may complete the entry', () => {
        put(workspaceFile(), entry('keep')); put(personFile(), 'model = \n');
        expect(given().leftOut.size).toBe(0);
        put(personFile(), ''); put(overFile(), 'model = \n');
        expect(given().leftOut.size).toBe(0);
    });

    it('not one Codex refuses even when it is off, nor one that is no entry, nor a name the driver cannot take: the start says it, as before', () => {
        for (const text of [entry('keep', 'args = ["x"]\nhttp_headers = { A = "b" }\n'), 'mcp_servers.keep = 5\n', entry('" keep"')]) {
            put(workspaceFile(), text);
            expect(given().broken.size, text).toBe(1); expect(given().leftOut.size, text).toBe(0);
        }
    });

    it('the file set over the others is Codex’s own', () => {
        expect(codexManagedFile('/h/.codex', 'linux')).toBe('/etc/codex/managed_config.toml');
        expect(codexManagedFile('C:/h/.codex', 'win32').replace(/[^A-Za-z_.:]/g, '/')).toBe('C:/h/.codex/managed_config.toml');
    });
});

describe('a server Genie itself supplies under that name stays', () => {
    for (const name of ['genie', 'tynn', FANCY.name]) it(name, () => {
        put(workspaceFile(), entry(name));
        const got = given(GENIE, TYNN, FANCY);
        expect([...got.leftOut.keys()]).toEqual([name]);
        expect(names(got.servers).sort()).toEqual([GENIE.name, TYNN.name, FANCY.name].map((n) => (n === name ? `${n}-own` : n)).sort());
        const mine = [GENIE, TYNN, FANCY].find((s) => s.name === name)!;
        expect(got.servers.find((s) => s.name === `${name}-own`)).toEqual({ ...mine, name: `${name}-own` });
        const report = (n: string, status: McpServerReport['status'] = 'connected'): McpServerReport => ({ name: n, status, toolCount: null });
        expect(reportedAsGiven([report(`${name}-own`), report(name, 'disabled')], got)).toEqual([report(name)]);
    });
});

describe('what is said', () => {
    it('one sentence with the entry and its file; of two, both', () => {
        const file = put(workspaceFile(), entry('keep'));
        expect(leftOutWords(given().left)).toBe(`Genie started this agent without the server "keep" in ${file}, because it has no address and no command.`);
        const other = put(personFile(), entry('more'));
        expect(leftOutWords(given().left)).toBe(`Genie started this agent without the server "more" in ${other} and the server "keep" in ${file}, because they have no address and no command.`);
    });

    it('it is another entry when what it says or where it is changes, and not when something else in the file does', () => {
        put(workspaceFile(), entry('keep'));
        const first = given().left;
        put(workspaceFile(), `model = "other"\n${entry('keep')}`);
        expect(newlyLeftOut(first, given().left)).toEqual([]);
        put(workspaceFile(), entry('keep', 'startup_timeout_sec = 5\n'));
        expect(newlyLeftOut(first, given().left).map((e) => e.name)).toEqual(['keep']);
        put(workspaceFile(), ''); put(personFile(), entry('keep'));
        expect(newlyLeftOut(first, given().left).map((e) => e.file)).toEqual([personFile()]);
        // Its value is never on the record: it can hold a key.
        put(personFile(), entry('keep', 'http_headers = { A = "synthetic-key" }\n'));
        expect(JSON.stringify(given().left)).not.toContain('synthetic-key');
    });

    it('to Codex: one table, a name with a dot whole', () => {
        put(workspaceFile(), `${entry('"my. server"')}${entry('more', 'args = ["x"]\n')}`);
        expect(codexLeftOutArgs(given().leftOut)).toEqual(['-c', 'mcp_servers={"my. server"={url="http://127.0.0.1:1",enabled=false},"more"={command="off",enabled=false}}']);
    });
});

/** Genie's real start of a Codex agent, the driver included, with a stand-in for Codex that keeps what it was started with and asked. */
describe('an agent’s start', () => {
    async function started(servers: readonly McpServer[] = [GENIE, TYNN], noteLeftOut?: (id: string, left: readonly McpLeftOut[]) => Promise<readonly McpLeftOut[]>) {
        const argv = join(dir, 'argv.json'), asked = join(dir, 'asked.jsonl');
        vi.stubEnv('CODEX_HOME', home);
        vi.stubEnv('GENIE2_CODEX_BINARY', put(join(dir, 'codex.mjs'), [
            "import { appendFileSync, writeFileSync } from 'node:fs';",
            `appendFileSync(${JSON.stringify(pidFile())}, process.pid + ' ');`,
            `writeFileSync(${JSON.stringify(argv)}, JSON.stringify(process.argv.slice(2)));`,
            `process.stdin.on('data', (data) => appendFileSync(${JSON.stringify(asked)}, data));`,
            `await import(${JSON.stringify(pathToFileURL(resolve('scripts/stub-codex.mjs')).href)});`, ''].join('\n')));
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'codex', name: 'atlas' });
        const host = new SessionHost({ userData: dir, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0, mcpServersFor: () => servers, ...(noteLeftOut ? { noteLeftOut } : {}) });
        hosts.push(host);
        expect(host.start(record, ws)).toEqual({ ok: true });
        const frames = (): Array<{ method?: string; params?: { config?: { mcp_servers?: Record<string, { url?: string; enabled?: boolean }> } } }> => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }) : []);
        await vi.waitFor(() => expect(frames().some((f) => f.method === 'thread/start')).toBe(true), { timeout: 20_000 });
        const chat = async (): Promise<string[]> => (await host.historyRows(record.id, { limit: 200, maxBytes: 1_000_000 })).rows.flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        return { argv: JSON.parse(readFileSync(argv, 'utf8')) as string[], servers: frames().find((f) => f.method === 'thread/start')!.params?.config?.mcp_servers ?? {}, chat };
    }

    it('the entry is off at Codex’s launch and in the conversation, Genie’s own are handed over, the chat says it, no file is changed', async () => {
        const text = `${entry('keep')}# mine\n`, file = put(workspaceFile(), text);
        const t = await started();
        const at = t.argv.indexOf('-c');
        expect(t.argv[at + 1]).toBe('mcp_servers={"keep"={url="http://127.0.0.1:1",enabled=false}}');
        expect(t.argv.indexOf('app-server')).toBeGreaterThan(at);
        expect(t.servers['keep']).toMatchObject({ enabled: false });
        expect([t.servers['genie']?.url, t.servers['tynn']?.url]).toEqual(['http://127.0.0.1:12345/mcp', 'https://tynn.example/mcp/tynn']);
        const words = `Genie started this agent without the server "keep" in ${file}, because it has no address and no command.`;
        await vi.waitFor(async () => expect(await t.chat()).toContain(words), { timeout: 10_000 });
        expect((await t.chat()).filter((w) => w === words)).toHaveLength(1);
        expect(readFileSync(file, 'utf8')).toBe(text);
        expect(existsSync(personFile())).toBe(false);
    }, 60_000);

    it('CONTROL: with whole entries nothing is added and nothing is said', async () => {
        put(workspaceFile(), entry('keep', 'url = "https://a.example"\n'));
        const t = await started();
        expect(t.argv).not.toContain('-c'); expect(t.servers['keep']).toBeUndefined();
        await new Promise((r) => { setTimeout(r, 1500); });
        expect((await t.chat()).join(' ')).not.toMatch(/started this agent without/);
    }, 60_000);

    it('one that is on its record already is not said again; it is still off, and a start without it takes it off the record', async () => {
        put(workspaceFile(), entry('keep'));
        const kept: (readonly McpLeftOut[])[] = [];
        const t = await started([GENIE, TYNN], async (_id, left) => { kept.push(left); return []; });
        await vi.waitFor(() => expect(kept.map((left) => left.map((e) => e.name))).toEqual([['keep']]), { timeout: 10_000 });
        expect(t.servers['keep']).toMatchObject({ enabled: false });
        await new Promise((r) => { setTimeout(r, 500); });
        expect((await t.chat()).join(' ')).not.toMatch(/started this agent without/);
        put(workspaceFile(), '');
        await started([GENIE, TYNN], async (_id, left) => { kept.push(left); return []; });
        await vi.waitFor(() => expect(kept.at(-1)).toEqual([]), { timeout: 10_000 });
    }, 90_000);

    it('a tynn entry of that kind: it is off, and Genie’s own Tynn is there', async () => {
        put(workspaceFile(), entry('tynn'));
        const t = await started();
        expect(t.servers['tynn']).toMatchObject({ enabled: false });
        expect(t.servers['tynn-own']?.url).toBe('https://tynn.example/mcp/tynn');
    }, 60_000);
});
