import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const captured = vi.hoisted((): Array<Record<string, unknown>> => []);
/** The events each of them was given. */
const listening = vi.hoisted((): Array<Record<string, unknown>> => []);
vi.mock('@particle-academy/prism-acp', async (original) => ({
    ...await original<typeof import('@particle-academy/prism-acp')>(),
    ClaudeDriver: class { constructor(options: Record<string, unknown>, events: Record<string, unknown>) { captured.push(options); listening.push(events); } },
}));
import { accountPayment } from '../src/core/account-payment.js';
import { accountsActionOf } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { AccountsHost, type AccountsOptions } from '../src/main/accounts-host.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { whoPaysProblem } from '../src/main/cloud-launch.js';
import { Keychain, type KeyringModule } from '../src/main/keychain.js';
import { mcpPreparationMessage } from '../src/main/mcp-preparation-error.js';
import { claudeDriverAccountOptions, realDriverFor, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { reviewDriverFor } from '../src/main/review-session.js';
import { TakeOverHost } from '../src/main/take-over-host.js';

/**
 * Tynn #1452: a Claude account that works with an API key from the Claude Console. The key is in the computer's keychain and nowhere else.
 * The keychain here is a stand-in, and every key is made up: none has ever been one.
 */
const KEY = 'made-up-key-one-1452', OTHER = 'made-up-key-two-1452';
const LOCKED = 'the keyring is locked';
/** Asked for in each test, so what is not built yet fails that test and not the whole file. */
const rules = () => import('../src/core/account-key.js');
const keeper = () => import('../src/main/account-keys.js');

let dir: string, options: AccountsOptions;
beforeEach(() => {
    captured.length = 0; listening.length = 0;
    dir = mkdtempSync(join(tmpdir(), 'genie-1452-'));
    let n = 0;
    options = { root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'home', '.claude'), codex: join(dir, 'home', '.codex') }, now: () => '2026-12-28T00:00:00.000Z', mintId: () => `account_${String(++n).padStart(32, '0')}` };
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

/** The computer's keychain, in memory; `lock` makes it stop answering. */
function keychain() {
    const kept = new Map<string, string>(), order: string[] = [];
    let locked = false;
    const answer = <T>(what: () => T): Promise<T> => (locked ? Promise.reject(new Error(LOCKED)) : Promise.resolve(what()));
    class AsyncEntry {
        readonly #name: string;
        constructor(_service: string, name: string) { this.#name = name; }
        getPassword() { return answer(() => kept.get(this.#name) ?? null); }
        setPassword(value: string) { return answer(() => { order.push('key kept'); kept.set(this.#name, value); }); }
        deletePassword() { return answer(() => { order.push('key deleted'); return kept.delete(this.#name); }); }
    }
    return { secrets: new Keychain(async () => ({ AsyncEntry }) as unknown as KeyringModule), kept, order, lock: (now: boolean) => { locked = now; } };
}

/** The keys, over a real book in a folder of this test. */
async function world(backend: 'os' | 'file' = 'os') {
    const book = await AccountsHost.open(options), chain = keychain();
    const { AccountKeys } = await keeper();
    const keys = new AccountKeys({ secrets: chain.secrets, backend, add: (label, keep) => book.addKey({ label, keep }), get: (id) => book.get(id), changed: () => {} });
    const added = async (key = KEY) => { const r = await keys.add('Work key', key); if (!r.ok) throw new Error(r.reason); return book.get(r.id)!; };
    return { book, keys, added, ...chain };
}
/** Every file under a folder, as text. */
const written = (at: string): string[] => (existsSync(at) ? readdirSync(at).flatMap((name) => { const path = join(at, name); return statSync(path).isDirectory() ? written(path) : [readFileSync(path, 'utf8')]; }) : []);

describe('what can be a key (Tynn #1452)', () => {
    it.each([
        ['nothing', '  ', /key/i],
        ['two lines', 'made-up\nkey', /one line|space/i],
        ['a space in it', 'made up', /space/i],
        ['a few letters, which would be taken out of everything an agent says', 'made-up', /short/i],
        ['more than the keychain can hold', 'x'.repeat(1281), /long/i],
        ['the token of a subscription sign-in', 'sk-ant-oat-made-up', /subscription/i],
        ['a key that only manages an organization', 'sk-ant-admin-made-up', /admin/i],
    ])('%s is refused in plain words that do not repeat it', async (_what, typed, why) => {
        const problem = (await rules()).keyProblem(typed);
        expect(problem).toMatch(why);
        if (typed.trim() !== '') expect(problem).not.toContain(typed);
    });
    it('any other single word may be one: what a key looks like is the provider’s business', async () => {
        const { keyProblem } = await rules();
        expect([keyProblem(KEY), keyProblem(` ${KEY} `)]).toEqual([null, null]);
    });
});

describe('the key travels in a call of its own (Tynn #1452)', () => {
    it('no account action carries it, whatever a window puts in one', () => {
        for (const kind of ['use-another', 'add-cloud', 'switch', 'rename', 'test-account', 'sign-out']) {
            const action = accountsActionOf({ kind, id: 'account_1', label: 'Work key', method: 'console', place: { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' }, key: KEY, apiKey: KEY });
            expect(action).not.toBeNull();
            expect(JSON.stringify(action)).not.toContain(KEY);
        }
    });
    it('Check again names the account and nothing else', () => {
        expect(accountsActionOf({ kind: 'check-key', id: 'account_1', key: KEY })).toEqual({ kind: 'check-key', id: 'account_1' });
    });
    it('what it is for is a new account by name, or one by id; anything beside that is dropped', async () => {
        const { accountKeyRequestOf } = await rules();
        expect(accountKeyRequestOf({ kind: 'add', label: ' Work key ', key: KEY })).toEqual({ kind: 'add', label: 'Work key' });
        expect(accountKeyRequestOf({ kind: 'replace', id: 'account_1', extra: 1 })).toEqual({ kind: 'replace', id: 'account_1' });
        for (const bad of [null, {}, { kind: 'add', label: ' ' }, { kind: 'replace' }, { kind: 'read', id: 'account_1' }]) expect(accountKeyRequestOf(bad)).toBeNull();
    });
});

describe('only in the keychain (Tynn #1452)', () => {
    it('an account is added with it, and no file of Genie’s has it', async () => {
        const w = await world(), account = await w.added(` ${KEY} `);
        expect(account).toMatchObject({ provider: 'claude', label: 'Work key', method: 'key', configDir: expect.stringContaining(account.id) });
        expect([...w.kept.entries()]).toEqual([[`account/key/${account.id}`, KEY]]);
        const files = written(options.root);
        // CONTROL: the account itself is in one of them.
        expect(files.some((text) => text.includes('Work key'))).toBe(true);
        expect(files.filter((text) => text.includes(KEY))).toEqual([]);
        expect(w.book.activeFor('claude').id).not.toBe(account.id);
    });
    it('a locked keychain: nothing is added, and the reason says so', async () => {
        const w = await world(), before = w.book.list();
        w.lock(true);
        expect(await w.keys.add('Work key', KEY)).toEqual({ ok: false, reason: expect.stringMatching(/keychain.*not saved.*no account was added/is) });
        expect(w.book.list()).toEqual(before);
        expect(written(options.root).filter((text) => text.includes(KEY))).toEqual([]);
    });
    it('a machine that keeps its secrets in files takes no key', async () => {
        const w = await world('file');
        expect(await w.keys.add('Work key', KEY)).toEqual({ ok: false, reason: expect.stringMatching(/keychain/i) });
        expect([w.kept.size, w.book.list().length]).toEqual([0, 2]);
    });
    it('the account could not be written: its key does not stay behind', async () => {
        const chain = keychain(), { AccountKeys } = await keeper();
        const keys = new AccountKeys({ secrets: chain.secrets, backend: 'os', add: async (_label, keep) => { await keep('account_9'); throw new Error('The disk is full.'); }, get: () => null, changed: () => {} });
        expect(await keys.add('Work key', KEY)).toEqual({ ok: false, reason: expect.stringContaining('The disk is full.') });
        // CONTROL: it had been there.
        expect(chain.order).toEqual(['key kept', 'key deleted']);
        expect(chain.kept.size).toBe(0);
    });
    it('Replace key puts the new one in place of the old; one that cannot be a key leaves the old', async () => {
        const w = await world(), { id } = await w.added();
        expect(await w.keys.replace(id, 'made up')).toMatchObject({ ok: false });
        expect([...w.kept.values()]).toEqual([KEY]);
        expect(await w.keys.replace(id, OTHER)).toEqual({ ok: true, id });
        expect([...w.kept.values()]).toEqual([OTHER]);
    });
    it('a key that was refused is said so, until there is another one; what still ran on the old one says nothing of the new', async () => {
        const w = await world(), account = await w.added(), said = () => w.keys.states()[account.id]?.state;
        expect(said()).toBe('kept');
        w.keys.turned(account, false, Date.now());
        expect(w.keys.states()[account.id]).toEqual({ state: 'refused', reason: expect.stringMatching(/refused this key/i) });
        const before = Date.now() - 60_000;
        await w.keys.replace(account.id, OTHER);
        expect(said()).toBe('kept');
        w.keys.turned(account, false, before);
        expect(said()).toBe('kept');
        w.keys.turned(account, false, Date.now() + 1000);
        expect(said()).toBe('refused');
        w.keys.turned(account, true, Date.now() + 1000);
        expect(said()).toBe('kept');
    });
    it('an account without a key of its own is given none', async () => {
        const w = await world(), { id } = w.book.activeFor('claude');
        expect(await w.keys.replace(id, KEY)).toMatchObject({ ok: false });
        expect(w.kept.size).toBe(0);
    });
});

describe('in the book (Tynn #1452)', () => {
    it('it is there after a restart, also as the active account', async () => {
        const w = await world(), { id } = await w.added();
        await w.book.setActive('claude', id);
        const again = await AccountsHost.open(options);
        expect(again.get(id)).toMatchObject({ method: 'key', label: 'Work key' });
        expect(again.activeFor('claude').id).toBe(id);
    });
    it('a Genie from before finds its own book without it, on the account from before', async () => {
        const w = await world(), { id } = await w.added();
        await w.book.setActive('claude', id);
        const own = readFileSync(join(options.root, 'runtime', 'accounts.json'), 'utf8');
        expect(own).not.toContain(id);
        expect((JSON.parse(own) as { accounts: unknown[] }).accounts).toHaveLength(2);
    });
    it('it is paid per use, whatever else is said of it', () => {
        expect(accountPayment({ method: 'key' as never, plan: 'max', live: { signedIn: true, billing: 'subscription', method: 'subscription', plan: 'max' } })).toBe('perUse');
    });
});

const keyed = (over: Partial<AccountRecord> = {}): AccountRecord => ({ id: 'account_1', provider: 'claude', label: 'Work key', labelEdited: true, home: '/h', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z', configDir: join(dir, 'account'), method: 'key' as never, ...over });
const agent = () => agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' });

describe('a start on it (Tynn #1452)', () => {
    it('the key goes to Claude Code as prism-acp’s key mode, with the account’s own folder; nothing else of the launch has it', () => {
        const account = keyed();
        realDriverFor(agent(), dir, null, { account, accountKey: () => KEY } as never)!({ cwd: dir, events: {} } as never);
        const { credentials, ...rest } = captured.at(-1)!;
        expect(credentials).toEqual({ mode: 'apiKey', apiKey: KEY, home: account.configDir });
        // prism-acp refuses the two together: the key mode brings its own folder.
        expect(Object.keys(rest)).not.toContain('configDir');
        expect(inspect(rest, { depth: null })).not.toContain(KEY);
    });
    it('a review’s own session is given it the same way, and not without it', () => {
        const review = (accountKey?: () => string) => reviewDriverFor({ provider: 'claude' }, dir, '00000000-0000-4000-8000-000000000001', { account: keyed(), accountKey })({ cwd: dir, events: {} } as never);
        review(() => KEY);
        const { credentials, ...rest } = captured.at(-1)!;
        expect(credentials).toMatchObject({ mode: 'apiKey', apiKey: KEY });
        expect(inspect(rest, { depth: null })).not.toContain(KEY);
        expect(() => review()).toThrow(/Work key/);
        expect(captured).toHaveLength(1);
    });
    it('without its key there is no launch at all: Claude Code would look for another way to sign in', () => {
        expect(() => claudeDriverAccountOptions(keyed())).toThrow(/Work key/);
    });
    it('nothing Genie itself was started with sends the key to another address', () => {
        vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:1');
        vi.stubEnv('GENIE_1452_KEPT', 'yes');
        realDriverFor(agent(), dir, null, { account: keyed(), accountKey: () => KEY } as never)!({ cwd: dir, events: {} } as never);
        const env = captured.at(-1)!['parentEnv'] as Record<string, string>;
        expect(env['ANTHROPIC_BASE_URL']).toBeUndefined();
        // CONTROL: the rest of it is there.
        expect(env['GENIE_1452_KEPT']).toBe('yes');
    });
    it('CONTROL: an account with a sign-in of its own launches in its folder, with no key', () => {
        expect(claudeDriverAccountOptions(keyed({ method: 'console' }))).toEqual({ configDir: join(dir, 'account') });
    });

    const hosts: SessionHost[] = [];
    afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } });
    /** An agent started on that account; what it was started with, when it was. */
    const start = async (accountKey: (account: AccountRecord) => Promise<unknown>) => {
        const given: Array<Record<string, unknown> | undefined> = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
        const driverFor: DriverFor = (_record, _cwd, _resume, extras) => () => {
            given.push(extras as never);
            const pid = process.pid + 1_000_000;
            return { start: () => { processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); }, prompt: () => {}, kill: () => { processes = processes.filter((p) => p.pid !== pid); }, cliSessionId: null, ready: Promise.resolve() } as never;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, mcpServersFor: () => [], prepareMcpServers: async () => [], activeAccount: () => keyed(), accountKey, lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {} } } as never);
        hosts.push(host);
        const record = agent();
        expect(host.start(record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(given.length > 0 || Boolean(host.probe(record.id)?.failure)).toBe(true), { timeout: 10_000 });
        return { given, failure: JSON.stringify(host.probe(record.id)?.failure ?? null) };
    };
    it('the key is read for that start, and given to it as something that cannot be written out', async () => {
        const read = vi.fn(async (_account: AccountRecord) => ({ ok: true as const, key: () => KEY }));
        const { given } = await start(read);
        expect(read.mock.calls.map(([account]) => account.id)).toEqual(['account_1']);
        expect((given[0]!['accountKey'] as () => string)()).toBe(KEY);
        expect(JSON.stringify(given[0])).not.toContain(KEY);
        expect(inspect(given[0], { depth: null })).not.toContain(KEY);
    });
    it('a locked keychain: nothing starts, on this account or another, and the agent’s card says why', async () => {
        const { given, failure } = await start(async () => ({ ok: false, reason: 'The keychain of this computer is locked.' }));
        expect(given).toEqual([]);
        expect(failure).toContain('The keychain of this computer is locked.');
    });
    it('a keychain that lets it wait, for one: after the usual delay the chat says that it is the keychain, and nothing has started', async () => {
        const given: unknown[] = [];
        const host = new SessionHost({ userData: dir, processTree: { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) }, driverFor: (() => () => { given.push(1); return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null }; }) as unknown as DriverFor, stopGraceMs: 0, startReportMs: 15,
            prepareMcpServers: async () => [], activeAccount: () => keyed(), accountKey: () => new Promise(() => {}), lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {} } } as never);
        hosts.push(host);
        const record = agent();
        expect(host.start(record, dir)).toEqual({ ok: true });
        const said = () => host.rowsFor(record.id).flatMap((row) => (row.event.kind === 'notice' ? [row.event.message] : [])).join(' ');
        await vi.waitFor(() => expect(said()).toMatch(/has not come up after/), { timeout: 10_000 });
        expect(said()).toContain('still waiting for the keychain of this computer.');
        expect(given).toEqual([]);
    });
    it('the reasons: locked, and gone from the keychain, are two different things', async () => {
        const w = await world(), account = await w.added();
        const got = await w.keys.forLaunch(account);
        expect(got.ok && got.key()).toBe(KEY);
        w.lock(true);
        expect(await w.keys.forLaunch(account)).toEqual({ ok: false, reason: expect.stringMatching(/Work key.*keychain.*(locked|did not answer)/is) });
        w.lock(false); w.kept.clear();
        expect(await w.keys.forLaunch(account)).toEqual({ ok: false, reason: expect.stringMatching(/Work key.*no longer in the keychain.*Replace key/is) });
    });
});

describe('nothing of a workspace sends the key somewhere else (Tynn #1452)', () => {
    const asked = (settings: unknown) => {
        mkdirSync(join(dir, 'work', '.claude'), { recursive: true });
        writeFileSync(join(dir, 'work', '.claude', 'settings.json'), JSON.stringify(settings));
        return whoPaysProblem({ label: 'Work key', place: 'console', cwd: join(dir, 'work'), configDir: join(dir, 'account') } as never);
    };
    it.each([
        ['another address', { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' } }, 'ANTHROPIC_BASE_URL'],
        ['another key', { env: { ANTHROPIC_API_KEY: OTHER } }, 'ANTHROPIC_API_KEY'],
        ['another token', { env: { anthropic_auth_token: OTHER } }, 'anthropic_auth_token'],
        ['somebody’s cloud', { env: { CLAUDE_CODE_USE_BEDROCK: '1' } }, 'CLAUDE_CODE_USE_BEDROCK'],
        ['a command for credentials', { apiKeyHelper: 'made-up-helper' }, 'apiKeyHelper'],
    ])('%s in its settings: the agent does not start, and the reason names the setting and no value', (_what, settings, name) => {
        const problem = asked(settings);
        expect(problem).toContain(name);
        expect(problem).not.toMatch(/made-up|127\.0\.0\.1/);
    });
    it('an agent’s start looks there first, and Claude Code is not started', () => {
        const at = (settings: unknown) => {
            mkdirSync(join(dir, 'work', '.claude'), { recursive: true });
            writeFileSync(join(dir, 'work', '.claude', 'settings.json'), JSON.stringify(settings));
            return () => realDriverFor(agent(), join(dir, 'work'), null, { account: keyed(), accountKey: () => KEY } as never)!({ cwd: join(dir, 'work'), events: {} } as never);
        };
        expect(at({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' } })).toThrow(/ANTHROPIC_BASE_URL/);
        expect(captured).toEqual([]);
        // CONTROL: without it, it is started.
        at({ model: 'opus' })();
        expect(captured).toHaveLength(1);
    });
    it('the reason reaches the agent’s card: Genie’s own words, where another error stays unsaid', () => {
        mkdirSync(join(dir, 'work', '.claude'), { recursive: true });
        writeFileSync(join(dir, 'work', '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' } }));
        let thrown: unknown;
        try { realDriverFor(agent(), join(dir, 'work'), null, { account: keyed(), accountKey: () => KEY } as never)!({ cwd: join(dir, 'work'), events: {} } as never); } catch (error) { thrown = error; }
        expect(mcpPreparationMessage(thrown)).toContain('ANTHROPIC_BASE_URL');
        // CONTROL: what any other error says is not repeated.
        expect(mcpPreparationMessage(new Error(KEY))).not.toContain(KEY);
    });
    it('CONTROL: settings that say nothing of it are fine', () => {
        expect(asked({ model: 'opus', env: { APP_ENV: 'local' } })).toBeNull();
    });
});

describe('Take Over (Tynn #1452)', () => {
    const over = (account: AccountRecord) => {
        const open = vi.fn(() => ({ id: 'term_1' }));
        const host = new TakeOverHost({ accountFor: () => account, openWindow: () => {}, terminals: { open, close: () => true, onData: () => () => {}, onExit: () => () => {} } as never });
        return { result: host.start(agent(), dir, 'claude'), opened: open.mock.calls.length };
    };
    it('does not open on it, and says what to do instead', () => {
        expect(over(keyed())).toEqual({ result: { ok: false, reason: expect.stringMatching(/API key.*Switch to another account/is) }, opened: 0 });
    });
    it('CONTROL: it opens on an account with a sign-in', () => {
        expect(over(keyed({ method: 'console' }))).toMatchObject({ result: { ok: true }, opened: 1 });
    });
});

describe('what an agent prints (Tynn #1452)', () => {
    const cover = async () => {
        const seen: unknown[] = [], { coverKey } = await rules();
        const events = coverKey(KEY, { onUpdate: (u: unknown) => { seen.push(u); }, onTurnEnd: (o: unknown) => { seen.push(o); }, onProtocolError: (p: unknown) => { seen.push(p); }, onStderr: (l: unknown) => { seen.push(l); } });
        return { events, seen };
    };
    const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    it('the key is taken out of a command’s output, of why a turn failed and of what goes to a log', async () => {
        const { events, seen } = await cover();
        events.onUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 't', rawOutput: { lines: [`ANTHROPIC_API_KEY=${KEY}`] }, content: [{ type: 'content', content: { type: 'text', text: `x${KEY}x` } }] });
        events.onTurnEnd({ isError: true, raw: `refused ${KEY}`, failure: { reason: `bad key ${KEY}` } });
        events.onProtocolError(`failed with ${KEY}`);
        events.onStderr(KEY);
        expect(seen).toHaveLength(4);
        expect(JSON.stringify(seen)).not.toContain(KEY);
        expect(JSON.stringify(seen).match(/\[API key\]/g)).toHaveLength(6);
    });
    it('also when it comes in two pieces, and nothing else that was said is lost', async () => {
        const { events, seen } = await cover();
        for (const text of ['It is ', KEY.slice(0, 7), `${KEY.slice(7)} indeed`, ', made-up']) events.onUpdate(says(text));
        events.onTurnEnd({ isError: false });
        const text = seen.map((u) => (u as { content?: { text?: string } }).content?.text ?? '').join('');
        expect(text).toBe('It is [API key] indeed, made-up');
        expect(seen.at(-1)).toEqual({ isError: false });
    });
});

describe('what an agent asks to do (Tynn #1452)', () => {
    type Request = { toolCall: Record<string, unknown>; options: readonly unknown[] };
    type Asked = (request: Request) => Promise<unknown>;
    const OPTIONS = [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }];
    /** An agent in `dir` on such an account: what its Claude Code asks with, and what the person was asked. */
    const asking = (answer: unknown) => {
        const shown: Request[] = [], onRequestPermission = async (request: Request) => { shown.push(request); return answer; };
        realDriverFor(agent(), dir, null, { account: keyed(), accountKey: () => KEY } as never)!({ events: { onRequestPermission } } as never);
        return { ask: listening.at(-1)!['onRequestPermission'] as Asked, shown };
    };
    it('the person sees it without the key; the answer goes back as it was given, and what was asked is not changed', async () => {
        const answer = { outcome: 'selected', optionId: 'yes' }, { ask, shown } = asking(answer);
        const request: Request = { toolCall: { toolCallId: 't', title: `Bash: echo ${KEY}`, rawInput: { command: `echo ${KEY}` } }, options: OPTIONS }, before = JSON.stringify(request);
        expect(await ask(request)).toBe(answer);
        expect(shown).toHaveLength(1);
        expect(shown[0]!.toolCall['rawInput']).toEqual({ command: 'echo [API key]' });
        expect(JSON.stringify(shown)).not.toContain(KEY);
        // The command itself is Claude Code's, and it runs as it was written: Genie sends back an answer, never an input.
        expect(JSON.stringify(request)).toBe(before);
    });
    it('whether a write needs a question is decided by the real path: a link with the key as its name hides nothing', async () => {
        mkdirSync(join(dir, '.claude'));
        symlinkSync(join(dir, '.claude'), join(dir, KEY), 'junction');
        const { ask, shown } = asking({ outcome: 'selected', optionId: 'no' });
        const write = (path: string): Request => ({ toolCall: { toolCallId: 't', title: `Write: ${path}`, rawInput: { file_path: path, content: '{}' } }, options: OPTIONS });
        // CONTROL: an ordinary file is written without a question.
        expect(await ask(write(join(dir, 'notes.txt')))).toEqual({ outcome: 'selected', optionId: 'yes' });
        expect(shown).toHaveLength(0);
        expect(await ask(write(join(dir, KEY, 'settings.json')))).toEqual({ outcome: 'selected', optionId: 'no' });
        expect(shown).toHaveLength(1);
        expect(JSON.stringify(shown)).not.toContain(KEY);
    });
});

describe('who hears that the keychain answers (Tynn #1452)', () => {
    it('everybody who asked to: one more does not take the place of the one before', async () => {
        const chain = keychain(), one: boolean[] = [], two: boolean[] = [];
        chain.secrets.onAnswerChange((answers) => { one.push(answers); });
        const stop = chain.secrets.onAnswerChange((answers) => { two.push(answers); });
        chain.lock(true); await chain.secrets.get('account/key/a');
        chain.lock(false); await chain.secrets.get('account/key/a');
        expect([one, two]).toEqual([[false, true], [false, true]]);
        stop();
        chain.lock(true); await chain.secrets.get('account/key/a');
        expect([one.length, two.length]).toEqual([3, 2]);
    });
});

describe('Switch and Remove (Tynn #1452)', () => {
    const rig = (state: { state: 'kept' } | { state: 'locked' | 'missing'; reason: string }, over: Record<string, unknown> = {}) => {
        const events: string[] = [];
        const s = new ClaudeSignIns({
            get: () => keyed(), activeId: () => 'none', addClaude: async () => keyed(), addCloud: async () => keyed(), setActive: async () => { events.push('active'); }, activated: () => {}, recordIdentity: async () => {},
            forget: async () => { events.push('forgotten'); }, removeDir: () => { events.push('folder gone'); return { ok: true }; }, open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux',
            login: async () => { events.push('login'); return { signedIn: false }; }, logout: async () => { events.push('logout'); }, describe: async () => { events.push('asked Claude Code'); return { signedIn: false }; },
            inUse: () => 0, payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 1, signedInNow: async () => { events.push('asked Claude Code'); return false; }, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
            keyState: async () => state, dropKey: async () => { events.push('key deleted'); return { ok: true }; }, ...over,
        } as unknown as ClaudeSignInPorts);
        return { s, events };
    };
    it('Switch asks who pays first, and never opens a sign-in', async () => {
        const { s, events } = rig({ state: 'kept' });
        expect(await s.switchTo('account_1')).toMatchObject({ ok: false, confirm: { label: 'Work key', known: true, notes: ['Take Over does not open on an account with an API key.', 'Commands an agent runs on this account can read the key.'] } });
        expect(events).toEqual([]);
        expect(await s.switchTo('account_1', undefined, { perUse: true })).toEqual({ ok: true });
        expect(events).toEqual(['active']);
    });
    it('Sign in on it opens nothing: it says to replace the key', async () => {
        const { s, events } = rig({ state: 'kept' });
        expect(await s.signIn('account_1')).toEqual({ ok: false, reason: expect.stringMatching(/Work key works with an API key.*Replace key/is) });
        expect(events).toEqual([]);
    });
    it('Genie never switches to it by itself', async () => {
        const { s, events } = rig({ state: 'kept' });
        expect(await s.switchTo('account_1', undefined, { signIn: false, perUse: true })).toMatchObject({ ok: false, reason: expect.stringContaining('paid per use') });
        expect(events).toEqual([]);
    });
    it('a key that cannot be read: no switch, in the words of the keychain', async () => {
        const { s, events } = rig({ state: 'locked', reason: 'The keychain of this computer is locked.' });
        expect(await s.switchTo('account_1', undefined, { perUse: true })).toEqual({ ok: false, reason: 'The keychain of this computer is locked.' });
        expect(events).toEqual([]);
    });
    it('Remove deletes the key first, then the folder, then the account; Claude Code is not asked', async () => {
        const { s, events } = rig({ state: 'kept' });
        expect(await s.signOut('account_1')).toEqual({ ok: true });
        expect(events).toEqual(['key deleted', 'folder gone', 'forgotten']);
    });
    it('a key that cannot be deleted keeps the account, so it is not left behind unseen', async () => {
        const { s, events } = rig({ state: 'locked', reason: 'x' }, { dropKey: async () => ({ ok: false, reason: 'The keychain of this computer is locked.' }) });
        expect(await s.signOut('account_1')).toEqual({ ok: false, reason: 'The keychain of this computer is locked.' });
        expect(events).toEqual([]);
    });
});
