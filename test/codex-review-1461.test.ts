import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import * as rules from '../src/core/compliance/review-rules.js';
import { agentRecord, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { SessionDriver } from '../src/core/session.js';
import * as reviews from '../src/main/review-session.js';

/*
 * TYNN #1461: A REVIEW WITH CODEX STARTS AGAIN, AND ONLY WHEN CODEX ITSELF SAYS IT IS HELD. Codex is a stand-in here, a script that
 * keeps what it was given and answers as a scenario says; the driver and everything above it are the real ones. What the real Codex
 * does with this launch was measured in a test VM.
 */
const ID = '11111111-2222-4333-8444-555555555555', PROFILE = `genie-review-${ID}`;
const CODEX = `
import { appendFileSync, readFileSync } from 'node:fs';
const at = (name) => new URL('./' + name, import.meta.url);
const s = JSON.parse(readFileSync(at('scenario.json'), 'utf8')), args = process.argv.slice(2);
const keep = (what) => appendFileSync(at('seen.jsonl'), JSON.stringify({ pid: process.pid, ...what }) + '\\n');
keep({ args, env: process.env });
if (args.includes('--version')) { console.log(s.version); process.exit(0); }
if (s.says) console.error(s.says);
if (s.leaves) process.exitCode = 1;
const own = args.map((a) => /^default_permissions="(.*)"$/.exec(a)).find(Boolean)?.[1] ?? null;
const search = args.map((a) => /^web_search="(.*)"$/.exec(a)).find(Boolean)?.[1] ?? null;
let text = '';
if (!s.leaves) process.stdin.on('end', () => process.exit(0));
if (!s.leaves) process.stdin.on('data', (chunk) => {
    text += chunk;
    for (let n; (n = text.indexOf('\\n')) >= 0;) {
        const line = text.slice(0, n); text = text.slice(n + 1);
        if (!line.trim()) continue;
        const { id, method, params } = JSON.parse(line);
        keep({ method, params });
        if (id === undefined || s.silent) continue;
        const answer = (result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
        if (s.fails && method === 'config/read') console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: s.fails } }));
        else if (method === 'initialize') answer({ codexHome: s.home, capabilities: {} });
        else if (method === 'config/read') answer({ config: { default_permissions: 'config' in s ? s.config : own, mcp_servers: s.servers ?? {}, shell_environment_policy: {}, web_search: search, ...s.more } });
        else if (method === 'experimentalFeature/list' && s.refuses) console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: s.refuses, message: 'it did not go' } }));
        else if (method === 'experimentalFeature/list' && 'list' in s) answer(s.list);
        else if (method === 'experimentalFeature/list') answer({ data: [...Object.entries({ shell_tool: true, ...Object.fromEntries(args.map((a) => /^features[.](.*)=false$/.exec(a)).filter(Boolean).map((m) => [m[1], false])), ...s.listed })].filter(([, enabled]) => enabled !== null).map(([name, enabled]) => ({ name, enabled })), nextCursor: null });
        else if (method === 'command/exec') answer({ exitCode: 0, stdout: 'reads-the-workspace\\nhas PATH\\nhas PWD\\n', stderr: '', ...s.exec });
        else if (method === 'thread/start') answer({ thread: { id: 't1' }, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, activePermissionProfile: { id: own }, ...s.thread });
        else answer({});
    }
});
`;
interface Seen { readonly pid: number; readonly args?: string[]; readonly env?: Record<string, string>; readonly method?: string; readonly params?: Record<string, never> }

const sessionFor = reviews.reviewSessionFor;
const agent = (name: string, provider: 'claude' | 'codex'): AgentRecord => agentRecord({ id: name as AgentId, workspaceId: 'shop', provider, name });
const CLAUDE: readonly Pick<AgentRecord, 'name' | 'provider'>[] = [{ name: 'Ada', provider: 'claude' }, { name: 'Bo', provider: 'codex' }];
const WHO = ' Ask Ada in this workspace, who can run it.';

let dir: string, home: string, shop: string, driver: SessionDriver | null;
beforeEach(async () => {
    driver = null;
    dir = await mkdtemp(join(tmpdir(), 'genie-1461-'));
    [home, shop] = [join(dir, 'home'), join(dir, 'shop')];
    for (const at of [home, shop]) await mkdir(at);
    await writeFile(join(home, 'auth.json'), '{}');
    await writeFile(join(dir, 'codex.mjs'), CODEX);
    vi.stubEnv('GENIE2_CODEX_BINARY', join(dir, 'codex.mjs'));
    vi.stubEnv('CODEX_HOME', home);
    await is({});
});
afterEach(async () => {
    vi.unstubAllEnvs();
    await driver?.stop?.({ graceMs: 0 });
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const is = (scenario: Record<string, unknown>) => writeFile(join(dir, 'scenario.json'), JSON.stringify({ version: 'codex-cli 0.180.0', home, ...scenario }));
/** What it kept so far: the whole lines, for it may be writing the next one. */
const seen = async (): Promise<Seen[]> => (await readFile(join(dir, 'seen.jsonl'), 'utf8').catch(() => '')).split('\n').slice(0, -1).filter(Boolean).map((line) => JSON.parse(line) as Seen);
const launches = async (): Promise<Seen[]> => (await seen()).filter((s) => s.args !== undefined);
const until = async (what: string, ok: () => Promise<boolean> | boolean): Promise<void> => { for (let i = 0; i < 1000; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`waited for ${what}`); };
const runs = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The session itself, started; its launch, and what its conversation was started with. */
async function started(account?: Partial<AccountRecord>): Promise<{ readonly launch: Seen; readonly thread: Record<string, unknown> }> {
    const make = await sessionFor(agent('Bo', 'codex'), shop, ID, account as AccountRecord | undefined, []);
    const before = (await seen()).length;
    driver = make({ cwd: shop, events: {} });
    void driver.start();
    await until('its conversation', async () => (await seen()).slice(before).some((s) => s.method === 'thread/start'));
    const own = (await seen()).slice(before);
    return { launch: own.find((s) => s.args !== undefined)!, thread: own.find((s) => s.method === 'thread/start')!.params! };
}
const settings = (launch: Seen): string[] => launch.args!.flatMap((a, i, all) => (all[i - 1] === '-c' ? [a] : []));

describe('how Codex is launched for a review', () => {
    it('under a profile of its own that reads the workspace alone, with no network; no setting Codex does not know, no sandbox that would replace it', async () => {
        const { launch, thread } = await started(), given = settings(launch);
        expect(given).toContain(`default_permissions="${PROFILE}"`);
        const files = given.find((s) => s.startsWith(`permissions.${PROFILE}.filesystem=`))!;
        for (const part of ['":root"="deny"', '":minimal"="read"', '":workspace_roots"={"."="read"}', `${JSON.stringify(home)}="deny"`]) expect(files).toContain(part);
        expect(files).not.toContain('write');
        expect(given).toContain(`permissions.${PROFILE}.network.enabled=false`);
        expect(launch.args!.join(' ')).not.toContain('genie_review');
        expect(thread['approvalPolicy']).toBe('never');
        expect(thread['sandbox'] ?? null).toBeNull();
    });

    it('the look before it is launched with the same settings as the session', async () => {
        await started();
        const all = await launches();
        expect(all).toHaveLength(3);
        expect(all[0]!.args).toContain('--version');
        expect(settings(all[1]!).length).toBeGreaterThan(4);
        for (const one of all.slice(1)) expect(settings(one).filter((s) => settings(all[1]!).includes(s))).toEqual(settings(all[1]!));
    });

    it('its id is on its command line, in a name nobody\'s own profile has: the next review has another', async () => {
        const { launch } = await started();
        expect(launch.args!.join(' ')).toContain(ID);
        const other = '99999999-2222-4333-8444-555555555555';
        await sessionFor(agent('Bo', 'codex'), shop, other, undefined, []);
        const last = (await launches()).at(-1)!;
        expect(settings(last)).toContain(`default_permissions="genie-review-${other}"`);
        expect(last.args!.join(' ')).not.toContain(ID);
    });

    it('nothing of Genie\'s environment but what Codex needs, and its commands get a PATH alone', async () => {
        vi.stubEnv('GENIE_PLANTED', 'planted');
        vi.stubEnv('OPENAI_API_KEY', 'planted');
        const { launch } = await started();
        for (const one of await launches()) {
            expect(JSON.stringify(one.env)).not.toContain('planted');
            expect(one.env!['PATH'] ?? one.env!['Path']).toBeTruthy();
            expect(one.env!['CODEX_HOME']).toBe(home);
        }
        expect(settings(launch)).toEqual(expect.arrayContaining(['shell_environment_policy.inherit="none"', 'shell_environment_policy.set={PATH="/usr/local/bin:/usr/bin:/bin"}']));
    });

    it('it has only the tools it needs (Tynn #1586)', async () => {
        const { thread } = await started();
        for (const one of (await launches()).slice(1)) expect(settings(one)).toEqual(expect.arrayContaining(['features.apps=false', 'features.multi_agent=false', 'features.multi_agent_v2=false', 'features.goals=false', 'web_search="disabled"']));
        const given = thread['config'] as Record<string, unknown>;
        // And said to the conversation.
        expect(given).toMatchObject({ features: { apps: false, multi_agent: false, multi_agent_v2: false, goals: false } });
        // What is no feature is said to be off by its own word.
        expect(Object.values(given).filter((value) => value === 'disabled')).toHaveLength(1);
    });

    it('Codex itself gets the certificates this computer needs to reach its provider (Tynn #1586)', async () => {
        const names = ['CODEX_CA_CERTIFICATE', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];
        for (const name of names) vi.stubEnv(name, `/certificates/${name}`);
        const { launch } = await started();
        for (const one of await launches()) for (const name of names) expect(one.env![name]).toBe(`/certificates/${name}`);
        expect(settings(launch)).toContain('shell_environment_policy.set={PATH="/usr/local/bin:/usr/bin:/bin"}');
    });

    it('it runs on the account that is chosen, under the same limits', async () => {
        const chosen = join(dir, 'work');
        await mkdir(chosen);
        const { launch } = await started({ id: 'work', provider: 'codex', label: 'Work', configDir: chosen } as Partial<AccountRecord>);
        for (const one of await launches()) expect(one.env!['CODEX_HOME']).toBe(chosen);
        const files = settings(launch).find((s) => s.includes('.filesystem='))!;
        for (const at of [chosen, home]) expect(files).toContain(`${JSON.stringify(at)}="deny"`);
    });

    it('every MCP server Codex itself names is off, in the look and in the session', async () => {
        await is({ servers: { docs: { command: 'x', args: ['y'], env: { A: 'secret' } }, web: { url: 'http://127.0.0.1:1' } } });
        await started();
        const both = (await seen()).filter((s) => s.method === 'thread/start').map((s) => (s.params as unknown as { config: { mcp_servers: Record<string, { enabled?: boolean }> } }).config.mcp_servers);
        expect(both).toHaveLength(2);
        for (const servers of both) expect(Object.entries(servers).map(([name, s]) => [name, s.enabled]).sort()).toEqual([['docs', false], ['web', false]]);
        expect(JSON.stringify(both)).not.toContain('secret');
    });

    it('of Codex itself it reads this system\'s program alone', async () => {
        const { codexProgramRead } = await import('../src/main/codex-review.js');
        const same = (path: string): string => path, own = resolve('/npm/@openai/codex'), script = join(own, 'bin', 'codex.js');
        const inside = join(own, 'node_modules', '@openai', 'codex-linux-x64'), beside = resolve('/npm/@openai/codex-linux-x64');
        expect(codexProgramRead(script, 'x64', (p) => p === inside, same)).toBe(inside);
        expect(codexProgramRead(script, 'x64', (p) => p === beside, same)).toBe(beside);
        expect(codexProgramRead(script, 'x64', () => false, same)).toBe(own);
        expect(codexProgramRead(resolve('/usr/bin/codex'), 'x64', () => true, (p) => (p === resolve('/usr/bin/codex') ? script : p))).toBe(inside);
        expect(codexProgramRead(resolve('/opt/codex'), 'x64', () => true, same)).toBe(resolve('/opt/codex'));
    });
});

describe('before it starts, Codex shows that it is held, or there is no start', () => {
    const refused = async (scenario: Record<string, unknown>, others = CLAUDE): Promise<string> => {
        await is(scenario);
        return sessionFor(agent('Bo', 'codex'), shop, ID, undefined, others).then(() => 'it started', (error: Error) => error.message);
    };
    const REPLACED = 'This computer\'s own Codex settings replace the limits of a review, so it did not start.';
    const NOT_HELD = 'Genie could not see that Codex keeps to the limits of a review, so it did not start.';
    const NO_SANDBOX = 'Codex\'s sandbox does not run on this computer, so the review did not start.';

    it('held: it starts (control)', async () => { expect(await refused({})).toBe('it started'); });

    it('the stand-in Codex of the checks in the real app passes the look too (Tynn #1586)', async () => {
        vi.stubEnv('GENIE2_CODEX_BINARY', resolve('scripts/stub-codex.mjs'));
        expect(await refused({})).toBe('it started');
    });

    it('a Codex before 0.180.0: which one it needs, and nothing more of it is run', async () => {
        expect(await refused({ version: 'codex-cli 0.179.9' })).toBe(`Codex reviews need Codex 0.180.0 or newer, and this computer has 0.179.9. Update it in Settings, Toolchain.${WHO}`);
        expect((await launches()).map((l) => l.args!.at(-1))).toEqual(['--version']);
    });

    it('a Codex that does not say its version', async () => {
        expect(await refused({ version: 'hello' })).toBe(`Codex did not say which version it is, so the review did not start.${WHO}`);
        expect(await launches()).toHaveLength(1);
    });

    it('the machine\'s own settings put another profile in its place', async () => {
        expect(await refused({ config: ':danger-full-access' })).toBe(`${REPLACED}${WHO}`);
        expect(await refused({ config: null })).toBe(`${REPLACED}${WHO}`);
    });

    it('the conversation has another profile, none, a wider sandbox, a network, or may ask for more', async () => {
        for (const thread of [{ activePermissionProfile: { id: ':workspace' } }, { activePermissionProfile: null }, { sandbox: { type: 'workspaceWrite', networkAccess: false } }, { sandbox: { type: 'readOnly', networkAccess: true } }, { approvalPolicy: 'on-request' }]) {
            expect(await refused({ thread }), JSON.stringify(thread)).toBe(`${REPLACED}${WHO}`);
        }
    });

    it('a command in it is not held to the limits', async () => {
        for (const more of ['reads-outside', 'writes', 'has HOME', 'has CODEX_HOME', 'has https_proxy', 'has SSL_CERT_FILE']) {
            expect(await refused({ exec: { stdout: `reads-the-workspace\n${more}\n` } }), more).toBe(`${NOT_HELD}${WHO}`);
        }
    });

    it('its sandbox cannot run', async () => {
        expect(await refused({ exec: { exitCode: 1, stdout: '' } })).toBe(`${NO_SANDBOX}${WHO}`);
        expect(await refused({ exec: { stdout: '' } })).toBe(`${NO_SANDBOX}${WHO}`);
    });

    it('it leaves at once', async () => { expect(await refused({ leaves: true })).toBe(`${NOT_HELD}${WHO}`); });

    it('it does not know a setting of the review: this version does not work for one yet, and which it is (Tynn #1586)', async () => {
        const NOT_YET = `Reviews do not work with Codex 0.199.0 yet, so this one did not start.${WHO}`;
        for (const says of ['Error: unknown configuration field `features.goals` for -c/--config. Use a dedicated flag or set the key in config.toml.', 'Error: Unknown feature flag: goals']) {
            expect(await refused({ version: 'codex-cli 0.199.0', leaves: true, says }), says).toBe(NOT_YET);
        }
        // Any other end is not that.
        expect(await refused({ version: 'codex-cli 0.199.0', leaves: true, says: 'Error: something else' })).toBe(`${NOT_HELD}${WHO}`);
    });

    it('that is said only when Codex ended by itself, not when it gave no answer or another one (Tynn #1586)', async () => {
        const says = 'warning: unknown feature `goals` in config.toml', log: string[] = [];
        expect(await refused({ says, fails: 'something else' })).toBe(`${NOT_HELD}${WHO}`);
        await is({ says, silent: true });
        const { codexReviewLaunch, codexReviewReady } = await import('../src/main/codex-review.js');
        await expect(codexReviewReady(codexReviewLaunch(ID), shop, ID, 6_000, (line) => { log.push(line); })).rejects.toThrow(NOT_HELD);
        expect(log).toEqual(['A review with Codex did not start: no answer in time']);
        // CONTROL: words beside its answers stop nothing.
        expect(await refused({ says })).toBe('it started');
    }, 40_000);

    it('a tool with a word of its own is off by that word alone: no start for any other (Tynn #1586)', async () => {
        for (const web_search of ['live', 'cached', 'a later word', true, null]) expect(await refused({ more: { web_search } }), String(web_search)).toBe(`${REPLACED}${WHO}`);
        // CONTROL: off.
        expect(await refused({ more: { web_search: 'disabled' } })).toBe('it started');
    });

    it('the launch, the conversation and the look go by one list (Tynn #1586)', async () => {
        const { TOOLS_OFF } = await import('../src/main/codex-review.js');
        const { launch, thread } = await started(), given = settings(launch);
        await driver?.stop?.({ graceMs: 0 }); driver = null;
        const at = (all: unknown, name: string): unknown => name.split('.').reduce<unknown>((o, part) => (o as Record<string, unknown> | undefined)?.[part], all);
        for (const [name, off] of Object.entries(TOOLS_OFF)) {
            expect(given).toContain(`${name}=${JSON.stringify(off)}`);
            expect(at(thread['config'], name), name).toBe(off);
            const on = off === false ? true : 'on', [table, key] = name.split('.');
            expect(await refused({ more: key === undefined ? { [name]: on } : { [table!]: { [key]: on } } }), name).toBe(`${REPLACED}${WHO}`);
        }
        expect(Object.keys(TOOLS_OFF).sort()).toEqual(['features.apps', 'features.goals', 'features.multi_agent', 'features.multi_agent_v2', 'web_search']);
    }, 60_000);

    it('settings over the launch have a tool on that a review does not need: no start (Tynn #1586)', async () => {
        for (const name of ['apps', 'multi_agent', 'multi_agent_v2', 'goals']) for (const on of [true, { enabled: true }]) {
            expect(await refused({ more: { features: { [name]: on } } }), name).toBe(`${REPLACED}${WHO}`);
        }
        // CONTROL: off, and what is on beside them.
        for (const features of [{ apps: false, multi_agent: false, multi_agent_v2: { enabled: false }, goals: false }, { shell_tool: true }]) expect(await refused({ more: { features } }), JSON.stringify(features)).toBe('it started');
    });

    it('a Codex that lists nothing, or answers without a list: no start (Tynn #1586)', async () => {
        for (const list of [{ data: [], nextCursor: null }, {}, { data: 'all off' }]) expect(await refused({ version: 'codex-cli 0.199.0', list }), JSON.stringify(list)).toBe(`Reviews do not work with Codex 0.199.0 yet, so this one did not start.${WHO}`);
    });

    it('a Codex that does not know the question for its list: no start, and its version is said (Tynn #1586)', async () => {
        // An unknown request is refused as a method not found, or as an invalid request.
        for (const refuses of [-32_601, -32_600]) expect(await refused({ version: 'codex-cli 0.199.0', refuses }), String(refuses)).toBe(`Reviews do not work with Codex 0.199.0 yet, so this one did not start.${WHO}`);
        // CONTROL: a Codex that knows it and could not answer says nothing of its version.
        expect(await refused({ version: 'codex-cli 0.199.0', refuses: -32_603 })).toBe(`Genie could not see that Codex keeps to the limits of a review, so it did not start.${WHO}`);
    }, 60_000);

    it('what Codex lists as on counts too: no start; nor where it does not list one (Tynn #1586)', async () => {
        for (const name of ['apps', 'multi_agent', 'multi_agent_v2', 'goals']) {
            expect(await refused({ listed: { [name]: true } }), name).toBe(`${REPLACED}${WHO}`);
            expect(await refused({ version: 'codex-cli 0.199.0', listed: { [name]: null } }), `${name}, not listed`).toBe(`Reviews do not work with Codex 0.199.0 yet, so this one did not start.${WHO}`);
        }
        // CONTROL: any other one is no matter of a review.
        expect(await refused({ listed: { another: true } })).toBe('it started');
    }, 60_000);

    describe('a provider of the person that needs a variable a review does not pass (Tynn #1586)', () => {
        const mine = (provider: Record<string, unknown>) => ({ more: { model_provider: 'mine', model_providers: { mine: { name: 'Mine', ...provider }, other: { env_key: 'OTHER_KEY' } } } });
        const needs = (name: string): string => `Codex takes a value from the variable ${name} here, and a review does not get it, so it did not start.${WHO}`;

        it('its key: the name of the variable, never its value', async () => {
            vi.stubEnv('PLANTED_KEY', 'planted-value');
            expect(await refused(mine({ env_key: 'PLANTED_KEY' }))).toBe(needs('PLANTED_KEY'));
            expect(JSON.stringify(await seen())).not.toContain('planted-value');
        });

        it('a header, where the variable is set; one that is not set is missing in every session', async () => {
            const headers = mine({ env_http_headers: { 'X-A': 'PLANTED_HEAD' } });
            expect(await refused(headers)).toBe('it started');
            vi.stubEnv('PLANTED_HEAD', 'planted-value');
            expect(await refused(headers)).toBe(needs('PLANTED_HEAD'));
        });

        it('one that a review passes, a provider that is not in use, and a name that is none: nothing is said', async () => {
            vi.stubEnv('OTHER_KEY', 'planted-value');
            for (const provider of [{}, { env_key: 'CODEX_HOME' }, { env_key: 'not a name' }, { env_key: 7 }, { env_http_headers: { 'X-A': '<b>' } }]) expect(await refused(mine(provider)), JSON.stringify(provider)).toBe('it started');
        });
    });

    it('it never answers: given up after its time, and ended', async () => {
        await is({ silent: true });
        const { codexReviewLaunch, codexReviewReady } = await import('../src/main/codex-review.js');
        await expect(codexReviewReady(codexReviewLaunch(ID), shop, ID, 6_000)).rejects.toThrow(NOT_HELD);
        const pid = (await launches()).at(-1)!.pid;
        await until('its end', () => !runs(pid));
    }, 40_000);

    it('why it was not seen is in the log of the host, without a value of the environment or a setting', async () => {
        const proxy = 'http://planted-name:planted-word@127.0.0.1:9';
        vi.stubEnv('HTTPS_PROXY', proxy);
        const log: string[] = [], cause = async (scenario: Record<string, unknown>): Promise<string> => {
            await is(scenario); log.length = 0;
            await expect(sessionFor(agent('Bo', 'codex'), shop, ID, undefined, CLAUDE, undefined, (line) => { log.push(line); })).rejects.toThrow(scenario['version'] ? 'did not say which version' : NOT_HELD);
            expect(log).toHaveLength(1);
            return log[0]!;
        };
        const said = await cause({ fails: `unknown field, over ${proxy}\nin ${home} with default_permissions="${PROFILE}"` });
        expect(said).toMatch(/^A review with Codex did not start: .*unknown field, over .* in .* with /);
        for (const hidden of ['planted', home, PROFILE]) expect(said).not.toContain(hidden);
        const given = Object.values((await launches())[0]!.env!).filter((value) => value.length > 3);
        expect(given).toEqual(expect.arrayContaining([proxy, home]));
        for (const value of given) expect(said).not.toContain(value);
        expect(await cause({ leaves: true })).toContain('it ended');
        expect(await cause({ version: 'hello' })).toContain('no version in its answer');
    });

    it.each<readonly [string, Record<string, unknown>]>([
        ['reads outside', { exec: { stdout: 'reads-the-workspace\nreads-outside\n' } }],
        ['writes', { exec: { stdout: 'reads-the-workspace\nwrites\n' } }],
        ['variable HTTPS_PROXY', { exec: { stdout: 'reads-the-workspace\nhas https_proxy\n' } }],
        ['variable HOME, variable CODEX_HOME', { exec: { stdout: 'reads-the-workspace\nhas HOME\nhas CODEX_HOME\n' } }],
        ['own folder empty', { home: 'EMPTY' }],
        ['the sandbox does not run', { exec: { exitCode: 1, stdout: '' } }],
        ['the profile in the settings', { config: ':workspace' }],
        ['the tools in the settings', { more: { features: { goals: true } } }],
        ['the tools Codex has on', { listed: { goals: true } }],
        ['goals is not in the list of Codex', { listed: { goals: null } }],
        ['the profile of the conversation', { thread: { activePermissionProfile: null } }],
        ['the sandbox of the conversation', { thread: { sandbox: { type: 'workspaceWrite', networkAccess: false } } }],
        ['the network of the conversation', { thread: { sandbox: { type: 'readOnly', networkAccess: true } } }],
        ['the approval of the conversation', { thread: { approvalPolicy: 'on-request' } }],
    ])('the log names the limit that was not shown: %s', async (limit, scenario) => {
        const log: string[] = [], empty = join(dir, 'empty');
        await mkdir(empty);
        await is(scenario['home'] === 'EMPTY' ? { home: empty } : scenario);
        await expect(sessionFor(agent('Bo', 'codex'), shop, ID, undefined, CLAUDE, undefined, (line) => { log.push(line); })).rejects.toThrow('did not start');
        expect(log).toEqual([`A review with Codex did not start, not shown: ${limit}`]);
    });

    it('one that never answers says so in the log; one that starts, nothing', async () => {
        const { codexReviewLaunch, codexReviewReady } = await import('../src/main/codex-review.js'), log: string[] = [], keep = (line: string): void => { log.push(line); };
        await codexReviewReady(codexReviewLaunch(ID), shop, ID, undefined, keep);
        expect(log).toEqual([]);
        await is({ silent: true });
        await expect(codexReviewReady(codexReviewLaunch(ID), shop, ID, 6_000, keep)).rejects.toThrow(NOT_HELD);
        expect(log).toEqual(['A review with Codex did not start: no answer in time']);
    }, 40_000);

    it('what was looked at is ended before the session starts', async () => {
        expect(await refused({})).toBe('it started');
        const all = await launches();
        expect(all).toHaveLength(2);
        for (const { pid } of all) await until('its end', () => !runs(pid));
    });

    it('only the one that is too old is told apart, for the way to Toolchain', async () => {
        const thrown = async (scenario: Record<string, unknown>) => { await is(scenario); return sessionFor(agent('Bo', 'codex'), shop, ID, undefined, CLAUDE).then(() => null, (error: Error) => error.constructor.name); };
        expect(await thrown({ version: 'codex-cli 0.163.0' })).toBe('CodexTooOld');
        expect(await thrown({ config: null })).toBe('Error');
    });

    it('nobody else here can: it says so', async () => {
        expect(await refused({ version: 'codex-cli 0.163.0' }, [])).toMatch(/An agent on Claude Code can, and this workspace has none\.$/);
    });

    it('the run gets that reason, and the next one can start', async () => {
        const agents = [agent('Bo', 'codex'), agent('Ada', 'claude')];
        const sessions = new reviews.ReviewSessions({
            file: null, platform: 'linux', agent: (id) => agents.find((a) => a.id === id) ?? null, agentsIn: () => agents, folder: () => shop, trusted: () => true,
            driver: (record, cwd, id) => sessionFor(record, cwd, id, undefined, agents.filter((a) => a.id !== record.id)),
        });
        await is({ version: 'codex-cli 0.163.0' });
        await expect(sessions.open('shop', 'Bo')).rejects.toThrow(/need Codex 0\.180\.0 or newer, and this computer has 0\.163\.0.*Ask Ada in this workspace, who can run it\.$/);
        await is({});
        await sessions.open('shop', 'Bo');
        await sessions.end('shop');
    });
});

describe('where there is none', () => {
    it('Windows and macOS: none, with why and who can, before anything is run', () => {
        for (const os of ['win32', 'darwin']) {
            expect(rules.reviewRefusal('codex', os, CLAUDE), os).toBe(`A review runs in a session that can only read, and Codex cannot be held to that on ${os === 'win32' ? 'Windows' : 'macOS'}.${WHO}`);
            expect(rules.reviewRefusal('codex', os, []), os).toBe(`A review runs in a session that can only read, and Codex cannot be held to that on ${os === 'win32' ? 'Windows' : 'macOS'}. An agent on Claude Code can, and this workspace has none.`);
        }
        expect(rules.reviewRefusal('codex', 'linux', [])).toBeNull();
    });

    it('whoever that sentence names is one a person\'s own start can go to, on every system; it names nobody only where nobody can', () => {
        const all = [['Ada', 'claude'], ['Bo', 'codex'], ['Cy', 'claude'], ['Di', 'codex']].map(([name, provider], i) => ({ id: String(i), name: name!, provider: provider! }));
        const teams = Array.from({ length: 2 ** all.length }, (_, n) => all.filter((_a, i) => (n >> i) % 2 === 1));
        let named = 0;
        for (const os of ['linux', 'win32', 'darwin']) for (const team of teams) {
            const names = /^Ask (.+) in this workspace, who can run it\.$/.exec(rules.whoCanReview(team))?.[1]!.split(' or ') ?? [], here = `${team.map((a) => a.name).join()} on ${os}`;
            for (const name of names) {
                const one = team.find((a) => a.name === name)!;
                expect(rules.reviewerOf(one.id, team, os), `${name} of ${here}`).toEqual({ id: one.id, name, instead: null, cannot: null });
                named++;
            }
            // Where Codex gets none, the two say the same of the whole workspace.
            if (os !== 'linux' && team.length > 0) expect(rules.reviewerOf(null, team, os)!.cannot === null, here).toBe(names.length > 0);
        }
        expect(named).toBe(48);
    });

    it('Genie starts every review this way, on the account that is chosen, and names the others of that workspace', () => {
        const host = readFileSync(resolve('src/main/genie-host.ts'), 'utf8');
        expect(host).toMatch(/new ReviewSessions\(\{(?:(?!\n {4}\}\);)[^])*driver: async \(record, cwd, id\) => \{\s+const account = accounts\.activeFor\(record\.provider\)[^\n]*\n[^\n]*\n\s+return reviewSessionFor\(record, cwd, id, account, [^\n]*a\.workspaceId === record\.workspaceId && a\.id !== record\.id\), read\?\.key, say\);/);
        expect(host).not.toContain('reviewDriverFor');
    });
});
