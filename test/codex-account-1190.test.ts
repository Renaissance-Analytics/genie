import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsActionOf } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { isCodexSignInUrl } from '../src/core/codex-accounts.js';
import { tomlStatements, withOwnStores, withTrustedFolder } from '../src/core/codex-config.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { type ProcessInfo, type ProcessTree } from '../src/core/process-tree.js';
import { ownTree } from './helpers/own-tree.js';
import { AccountsHost, type AccountsOptions } from '../src/main/accounts-host.js';
import { ClaudeSignIns, CODEX_SIGN_IN, type ClaudeLoginOptions } from '../src/main/claude-sign-ins.js';
import { claudeSignedInNow } from '../src/main/claude-accounts-live.js';
import { accountStartRefusal, prepareCodexAccountDir, removeCodexAccountDir, trustFolderInCodexAccount } from '../src/main/codex-account-dirs.js';
import { codexAccountEnv, describeCodexAccount, readCodexUsage, signInCodexAccount, signOutCodexAccount } from '../src/main/codex-accounts.js';
import { checkProviderHealth, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { codexDriverAccountOptions, listModelsOptionsFor, realDriverFor, SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * A SECOND CODEX ACCOUNT, IN A FOLDER OF ITS OWN (Tynn #1190). Its sign-in, its limits and its settings are its own; the main account's
 * conversations are shared by two links, `sessions` and `archived_sessions`. A stand-in Codex answers here; fixtures name no person.
 */
const WINDOWS = process.platform === 'win32';
let dir: string, main: string, own: string;
beforeEach(() => {
    dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'codex-1190-'));
    main = join(dir, 'home', '.codex'); own = join(dir, 'accounts', 'codex', `account_${'1'.repeat(32)}`);
    mkdirSync(main, { recursive: true });
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); };
const config = () => readFileSync(join(own, 'config.toml'), 'utf8');
const CLI = { binary: process.execPath, binaryArgs: [resolve('test/fixtures/codex-account-cli.mjs')] };
const asked = (home = own) => readFileSync(join(home, 'standin-asked.log'), 'utf8').trim().split('\n');
const standin = (name: string, value: unknown, home = own) => put(join(home, `standin-${name}.json`), JSON.stringify(value));

describe('the folder: both of the main account\'s stores linked, its own sign-in store', () => {
    it('a conversation of the main account is in it, and one it archives is still the main account\'s', () => {
        put(join(main, 'sessions', '2026', 'a.jsonl'), 'turns');
        expect(prepareCodexAccountDir(own, main)).toEqual({ ok: true });
        for (const name of ['sessions', 'archived_sessions']) {
            expect(lstatSync(join(own, name)).isSymbolicLink()).toBe(true);
            expect(realpathSync.native(join(own, name))).toBe(realpathSync.native(join(main, name)));
        }
        renameSync(join(own, 'sessions', '2026', 'a.jsonl'), join(own, 'archived_sessions', 'a.jsonl'));
        expect(readFileSync(join(main, 'archived_sessions', 'a.jsonl'), 'utf8')).toBe('turns');
        if (!WINDOWS) expect(statSync(own).mode & 0o777).toBe(0o700);
    });

    it('its sign-ins stay in the folder, and a second time changes nothing', () => {
        prepareCodexAccountDir(own, main);
        expect(config()).toBe('cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "file"\n');
        if (!WINDOWS) expect(statSync(join(own, 'config.toml')).mode & 0o777).toBe(0o600);
        writeFileSync(join(own, 'config.toml'), `${config()}model = "chosen"\n`);
        const before = config();
        expect(prepareCodexAccountDir(own, main)).toEqual({ ok: true });
        expect(config()).toBe(before);
    });

    it('an empty store Codex made by itself becomes the link', () => {
        mkdirSync(join(own, 'sessions'), { recursive: true });
        expect(prepareCodexAccountDir(own, main)).toEqual({ ok: true });
        expect(lstatSync(join(own, 'sessions')).isSymbolicLink()).toBe(true);
    });

    it.each(['sessions', 'archived_sessions'])('its own %s with something in it is refused, and nothing is touched', (name) => {
        put(join(own, name, 'mine.jsonl'), 'mine');
        expect(prepareCodexAccountDir(own, main)).toMatchObject({ ok: false, code: 'realFolder' });
        expect(readFileSync(join(own, name, 'mine.jsonl'), 'utf8')).toBe('mine');
        expect(existsSync(join(own, name === 'sessions' ? 'archived_sessions' : 'sessions'))).toBe(false);
    });

    it('a link that points somewhere else is refused and left', () => {
        mkdirSync(own, { recursive: true }); mkdirSync(join(dir, 'other'));
        symlinkSync(join(dir, 'other'), join(own, 'archived_sessions'), WINDOWS ? 'junction' : 'dir');
        expect(prepareCodexAccountDir(own, main)).toMatchObject({ ok: false, code: 'linkedElsewhere' });
        expect(realpathSync.native(join(own, 'archived_sessions'))).toBe(join(dir, 'other'));
    });

    it('the main home itself, or a link to it, is never an account\'s folder', () => {
        put(join(main, 'sessions', 'a.jsonl'), 'turns');
        expect(prepareCodexAccountDir(main, main)).toMatchObject({ ok: false, code: 'configDirInvalid' });
        const alias = join(dir, 'alias'); symlinkSync(main, alias, WINDOWS ? 'junction' : 'dir');
        expect(prepareCodexAccountDir(alias, main)).toMatchObject({ ok: false, code: 'configDirInvalid' });
        expect(lstatSync(join(main, 'sessions')).isSymbolicLink()).toBe(false);
        expect(readFileSync(join(main, 'sessions', 'a.jsonl'), 'utf8')).toBe('turns');
    });
});

describe('removing it: the links go as links first, and nothing of the main account\'s with them', () => {
    const accounts = () => join(dir, 'accounts', 'codex');
    const history = { 'sessions/2026/a.jsonl': 'turns', 'archived_sessions/b.jsonl': 'old' };
    const mainHas = () => Object.fromEntries(Object.keys(history).map((name) => [name, existsSync(join(main, name)) ? readFileSync(join(main, name), 'utf8') : null]));
    beforeEach(() => {
        for (const [name, text] of Object.entries(history)) put(join(main, name), text);
        expect(prepareCodexAccountDir(own, main)).toEqual({ ok: true });
        put(join(own, 'log', 'deep', 'own.log'), 'its own');
    });

    it('the folder goes, the main account keeps every conversation', async () => {
        expect(await removeCodexAccountDir(own, accounts())).toEqual({ ok: true });
        expect(existsSync(own)).toBe(false);
        expect(mainHas()).toEqual(history);
        // Again: nothing left to do.
        expect(await removeCodexAccountDir(own, accounts())).toEqual({ ok: true });
    });

    it('a link that did not come off: nothing at all is deleted, and it can be finished later', async () => {
        const tried: string[] = [];
        expect(await removeCodexAccountDir(own, accounts(), (path) => { tried.push(path); })).toMatchObject({ ok: false, partial: true });
        expect(tried).toEqual([join(own, 'sessions'), join(own, 'archived_sessions')]);
        expect(readFileSync(join(own, 'log', 'deep', 'own.log'), 'utf8')).toBe('its own');
        expect(mainHas()).toEqual(history);
        expect(await removeCodexAccountDir(own, accounts())).toEqual({ ok: true });
    });

    it.each(['sessions', 'archived_sessions'])('its own conversations in %s are the person\'s: the folder stays, both links too', async (name) => {
        rmSync(join(own, name)); put(join(own, name, 'mine.jsonl'), 'mine');
        const other = name === 'sessions' ? 'archived_sessions' : 'sessions';
        const answer = await removeCodexAccountDir(own, accounts());
        expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/^There are chats in this account's folder that are nowhere else/) });
        expect(answer).not.toHaveProperty('partial');
        expect(readFileSync(join(own, name, 'mine.jsonl'), 'utf8')).toBe('mine');
        expect(lstatSync(join(own, other)).isSymbolicLink()).toBe(true);
        expect(mainHas()).toEqual(history);
    });

    it('any other link in it goes as a link', async () => {
        put(join(dir, 'elsewhere', 'kept.txt'), 'kept');
        symlinkSync(join(dir, 'elsewhere'), join(own, 'log', 'elsewhere'), WINDOWS ? 'junction' : 'dir');
        expect(await removeCodexAccountDir(own, accounts())).toEqual({ ok: true });
        expect(readFileSync(join(dir, 'elsewhere', 'kept.txt'), 'utf8')).toBe('kept');
    });

    it('a folder Genie did not make is never touched: the main one, another place, or a link', async () => {
        for (const place of [main, join(dir, 'accounts', 'codex', 'mine'), join(dir, `account_${'1'.repeat(32)}`)]) {
            put(join(place, 'x.txt'), 'x');
            const answer = await removeCodexAccountDir(place, accounts());
            expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/not a folder Genie made/) });
            expect(readFileSync(join(place, 'x.txt'), 'utf8')).toBe('x');
        }
        const alias = join(accounts(), `account_${'2'.repeat(32)}`); symlinkSync(main, alias, WINDOWS ? 'junction' : 'dir');
        expect(await removeCodexAccountDir(alias, accounts())).toMatchObject({ ok: false, reason: expect.stringMatching(/not a plain folder/) });
        expect(mainHas()).toEqual(history);
    });
});

describe('an account that could not be added leaves no folder behind', () => {
    const options = (): AccountsOptions => ({ root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'home', '.claude'), codex: main } });
    const left = () => readdirSync(join(dir, 'genie', 'accounts', 'codex'));

    it('its second link fails: the folder and its first link go, the main account keeps its files', async () => {
        put(join(main, 'sessions', 'a.jsonl'), 'turns');
        const made: string[] = [];
        const book = await AccountsHost.open({ ...options(), linkFolder: (target, path) => { if (made.length === 1) throw new Error('refused'); symlinkSync(target, path, WINDOWS ? 'junction' : 'dir'); made.push(path); } });
        await expect(book.addCodex({ label: 'Second' })).rejects.toThrow(/refused to link/);
        expect(made).toHaveLength(1);
        expect(left()).toEqual([]);
        expect(readFileSync(join(main, 'sessions', 'a.jsonl'), 'utf8')).toBe('turns');
        expect(book.list().filter((a) => a.provider === 'codex')).toHaveLength(1);
    });

    it('the book cannot be written: the same', async () => {
        put(join(main, 'sessions', 'a.jsonl'), 'turns');
        const book = await AccountsHost.open(options());
        const file = join(dir, 'genie', 'runtime', 'accounts.json');
        rmSync(file); put(join(file, 'in-the-way'), 'x');
        await expect(book.addCodex({ label: 'Second' })).rejects.toThrow();
        expect(left()).toEqual([]);
        expect(readFileSync(join(main, 'sessions', 'a.jsonl'), 'utf8')).toBe('turns');
        expect(book.list().filter((a) => a.provider === 'codex')).toHaveLength(1);
    }, 30_000);
});

describe('its config.toml is edited, never replaced', () => {
    const written = (text: string, folder = '/w/app', windows = false) => { const next = withTrustedFolder(text, folder, windows); return typeof next === 'string' ? next : next.text; };

    it('a folder is trusted after everything that was there', () => {
        const text = '# mine\nmodel = "x"\n\n[mcp_servers.notes]\ncommand = "notes" # it\nargs = [\n  "[projects.\\"/w/app\\"]", # not a table\n]\n';
        expect(written(text)).toBe(`${text}\n[projects."/w/app"]\ntrust_level = "trusted"\n`);
        expect(written('')).toBe('[projects."/w/app"]\ntrust_level = "trusted"\n');
        expect(written('model = "x"')).toBe('model = "x"\n\n[projects."/w/app"]\ntrust_level = "trusted"\n');
    });

    it.each([
        ['a table', '[projects."/w/app"]\ntrust_level = "untrusted"\n'],
        ['a literal key', "[ projects . '/w/app' ]\ntrust_level = \"trusted\"\n"],
        ['a dotted key', 'projects."/w/app".trust_level = "untrusted"\n'],
        ['a key in [projects]', '[projects]\n"/w/app" = { trust_level = "trusted" }\n'],
    ])('what it says of that folder already stays: %s', (_name, text) => { expect(written(text)).toBe('there'); });

    it.each([
        ['an inline projects table, which TOML closes', 'projects = { "/w/other" = { trust_level = "trusted" } }\n'],
        ['a text that is not TOML', 'model = "x\n'],
        ['a half-written table', '[projects."/w/app"\n'],
    ])('left alone where Genie cannot tell: %s', (_name, text) => { expect(written(text)).toBe('unsure'); });

    it('a path inside a text that spans lines is no table', () => {
        expect(written('notes = """\n[projects."/w/app"]\n"""\n')).toContain('"""\n\n[projects."/w/app"]\ntrust_level');
        expect(written("notes = '''\n[projects.\"/w/app\"]\n'''\n")).toContain("'''\n\n[projects.\"/w/app\"]\ntrust_level");
    });

    it('on Windows the same folder in another case is the same; elsewhere it is another', () => {
        const text = '[projects."C:\\\\Work\\\\App"]\ntrust_level = "trusted"\n';
        expect(written(text, 'c:\\work\\app', true)).toBe('there');
        expect(written(text, 'c:\\work\\app', false)).toContain('[projects."c:\\\\work\\\\app"]');
    });

    it('the sign-in stores go above the first table, and one the person set stays', () => {
        expect(withOwnStores('[tui]\ntheme = "x"\n')).toBe('cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "file"\n[tui]\ntheme = "x"\n');
        expect(withOwnStores('mcp_oauth_credentials_store = "keyring"\n')).toBe('cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "keyring"\n');
        expect(withOwnStores('a = \n')).toBeNull();
    });

    it('every kind of value is read past', () => {
        expect(tomlStatements('a.b = 1979-05-27 07:32:00Z # when\r\nc = { d = [1, { e = \'x\' }], f = "}" }\n[[g]]\nh = """x"""""\n')?.map((s) => s.path.join('/'))).toEqual(['a/b', 'c', 'g', 'g/h']);
    });

    it('in the account\'s folder: added once, and what Codex wrote meanwhile is kept', () => {
        const work = join(dir, 'work'); mkdirSync(work);
        prepareCodexAccountDir(own, main);
        writeFileSync(join(own, 'config.toml'), `${config()}\n[tui]\ntheme = "x"\n`);
        expect(trustFolderInCodexAccount(own, main, work)).toBe('written');
        expect(config()).toContain('[tui]\ntheme = "x"\n');
        expect(tomlStatements(config())!.some((s) => s.path[0] === 'projects' && s.path[1] === realpathSync.native(work))).toBe(true);
        const once = config();
        expect(trustFolderInCodexAccount(own, main, work)).toBe('there');
        expect(config()).toBe(once);
        expect(existsSync(join(main, 'config.toml'))).toBe(false);
    });

    it('the main account\'s own config.toml is never written, by its name or through a link', () => {
        put(join(main, 'config.toml'), 'model = "mine"\n');
        const alias = join(dir, 'alias'); symlinkSync(main, alias, WINDOWS ? 'junction' : 'dir');
        for (const home of [main, alias]) expect(trustFolderInCodexAccount(home, main, dir)).toBe('left');
        expect(readFileSync(join(main, 'config.toml'), 'utf8')).toBe('model = "mine"\n');
    });

    it('a file Genie cannot read is left byte for byte', () => {
        prepareCodexAccountDir(own, main);
        const odd = Buffer.from([0x61, 0x20, 0x3d, 0x20, 0x22, 0xff, 0x22, 0x0a]);
        writeFileSync(join(own, 'config.toml'), odd);
        expect(trustFolderInCodexAccount(own, main, dir)).toBe('left');
        expect(readFileSync(join(own, 'config.toml')).equals(odd)).toBe(true);
    });
});

describe('the book', () => {
    const options = (): AccountsOptions => ({ root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'home', '.claude'), codex: main } });

    it('a Codex account has a folder of its own and no method, and is there after a restart', async () => {
        const book = await AccountsHost.open(options());
        const added = await book.addCodex({ label: 'Second' });
        expect(added).toMatchObject({ provider: 'codex', label: 'Second', configDir: join(dir, 'genie', 'accounts', 'codex', added.id) });
        expect(added).not.toHaveProperty('method');
        expect((await AccountsHost.open(options())).get(added.id)).toEqual(added);
        expect(lstatSync(join(added.configDir!, 'archived_sessions')).isSymbolicLink()).toBe(true);
        expect(book.activeFor('codex').id).not.toBe(added.id);
    });

    it('conversations that cannot be shared: no account', async () => {
        writeFileSync(join(main, 'archived_sessions'), 'not a folder');
        const book = await AccountsHost.open(options());
        const before = book.list();
        await expect(book.addCodex({ label: 'Second' })).rejects.toThrow(/could not be made ready/);
        expect(book.list()).toEqual(before);
    });

    it('a lost link is made again at the start, and a folder it does not know is refused', async () => {
        const book = await AccountsHost.open(options());
        const added = await book.addCodex();
        rmSync(join(added.configDir!, 'sessions'));
        expect(book.syncCodexDirs()).toEqual([]);
        expect(lstatSync(join(added.configDir!, 'sessions')).isSymbolicLink()).toBe(true);
        expect(book.prepareCodexDir(own).ok).toBe(false);
        expect([book.trustInCodexDir(own, dir), book.trustInCodexDir(main, dir), book.trustInCodexDir(added.configDir!, dir)]).toEqual(['left', 'left', 'written']);
        expect(existsSync(join(main, 'config.toml'))).toBe(false);
        expect(existsSync(own)).toBe(false);
    });
});

describe('what runs on the account runs in its folder', () => {
    const account = (over: Partial<AccountRecord> = {}): AccountRecord => ({ id: `account_${'1'.repeat(32)}`, provider: 'codex', label: 'Second', labelEdited: true, home: main, legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-22T00:00:00Z', configDir: own, ...over });
    const homes = (env: Readonly<Record<string, string | undefined>> | undefined) => Object.entries(env ?? {}).filter(([k]) => /^codex_home$/i.test(k));
    const { configDir: _none, ...rest } = account();
    const mainAccount: AccountRecord = rest;

    it('a launch and the models: CODEX_HOME is its folder, whatever the host\'s environment says', () => {
        vi.stubEnv('Codex_Home', '/elsewhere');
        expect(homes(codexDriverAccountOptions(account(), {}).parentEnv)).toEqual([['CODEX_HOME', own]]);
        expect(codexDriverAccountOptions(account(), { parentEnv: { DB_PORT: '1' } }).parentEnv).toEqual({ DB_PORT: '1', CODEX_HOME: own });
        expect(codexDriverAccountOptions(mainAccount, {})).toEqual({});
        const models = (a: AccountRecord) => homes(listModelsOptionsFor('codex', { GENIE2_CODEX_BINARY: '/bin/codex' }, { execPath: '/node', electron: false }, undefined, a).parentEnv);
        expect(models(account())).toEqual([['CODEX_HOME', own]]);
        expect(models(mainAccount).flat()).not.toContain(own);
        expect(homes(codexAccountEnv(own, { allowEnv: ['CODEX_HOME'] }))).toEqual([['CODEX_HOME', own]]);
    });

    it('the real driver starts Codex in it', async () => {
        standin('silent', true);
        vi.stubEnv('GENIE2_CODEX_BINARY', CLI.binaryArgs[0]!);
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        const events = new Proxy({}, { get: () => () => {} });
        const driver = realDriverFor(record, dir, null, { account: account() })!({ events } as never) as unknown as { start(): unknown; stop(options: { graceMs: number }): Promise<unknown> };
        try {
            void Promise.resolve(driver.start()).catch(() => {});
            await vi.waitFor(() => expect(asked()[0]).toMatch(/^app-server/), { timeout: 20_000 });
        } finally {
            // `kill` only asks. `stop` settles once Codex and its supervisor, whose folder this is, have ended.
            expect(await driver.stop({ graceMs: 0 })).toMatchObject({ treeVerified: true, treeEmpty: true });
        }
        expect(existsSync(join(main, 'standin-asked.log'))).toBe(false);
    }, 60_000);

    it('an agent Genie stopped leaves no process in the workspace: the folder can go at once', async () => {
        const work = join(dir, 'work');
        mkdirSync(work); standin('silent', true);
        vi.stubEnv('GENIE2_CODEX_BINARY', CLI.binaryArgs[0]!);
        const tree = ownTree();
        const verdicts: unknown[] = [];
        const host = new SessionHost({ userData: dir, driverFor: realDriverFor, processTree: tree, stopGraceMs: 0, mcpServersFor: () => [], prepareMcpServers: async () => [], activeAccount: () => account(),
            lifecycle: { spawned: () => {}, ended: (_id, _run, verdict) => { verdicts.push(verdict); }, straggler: () => {} } });
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        try {
            expect(host.start(record, work)).toEqual({ ok: true });
            await vi.waitFor(() => expect(asked()[0]).toMatch(/^app-server in .*work$/), { timeout: 30_000 });
            expect(host.runningIn(own)).toBe(1);
            expect((await tree.read!())?.filter((p) => p.pid !== process.pid), 'CONTROL: the tree shows what this run started').not.toHaveLength(0);
        } finally { host.stopAll(); await host.drained(10_000); }
        expect(verdicts).toEqual([expect.objectContaining({ verified: true })]);
        expect(host.runningIn(own)).toBe(0);
        // Once, with no second try.
        rmSync(work, { recursive: true });
        expect(existsSync(work)).toBe(false);
    }, 120_000);

    it('its health is asked there', async () => {
        const seen: Array<Record<string, string> | undefined> = [];
        const ports: ProviderHealthPorts = { platform: 'linux', arch: 'x64', env: { PATH: '/bin', HOME: '/h' }, isFile: (p) => p.replaceAll('\\', '/').endsWith('/bin/codex'), readText: () => '', readHead: () => null, realpath: (p) => p, chosen: () => null, now: () => 0,
            run: async (_b, args, o) => { if (args.includes('status')) seen.push(o?.env as Record<string, string>); return { exitCode: 0, stdout: 'codex-cli 0.180.0' }; } };
        await checkProviderHealth('codex', ports, account());
        await checkProviderHealth('codex', ports, mainAccount);
        expect(seen).toEqual([{ CODEX_HOME: own }, undefined]);
    });

    describe('a start', () => {
        const hosts: SessionHost[] = [];
        afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } });
        const start = async (over: { untrustedFilesFor?: () => Promise<null>; untrustedNow?: () => boolean }) => {
            const trusted: Array<[string, string]> = [];
            let spawned = 0;
            let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
            const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
            const driverFor: DriverFor = () => () => {
                spawned += 1;
                const pid = process.pid + 1_000_000;
                return { start: () => { processes.push({ pid, ppid: process.pid, started: 3, name: 'codex-fixture' }); }, prompt: () => {}, kill: () => { processes = processes.filter((p) => p.pid !== pid); }, cliSessionId: null, ready: Promise.resolve() } as never;
            };
            const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, mcpServersFor: () => [], prepareMcpServers: async () => [], activeAccount: () => account(),
                trustedLaunch: (a, cwd) => { trusted.push([a.id, cwd]); }, lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {} }, ...over });
            hosts.push(host);
            const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
            expect(host.start(record, dir)).toEqual({ ok: true });
            await vi.waitFor(() => expect(spawned > 0 || Boolean(host.probe(record.id)?.failure)).toBe(true), { timeout: 10_000 });
            return { trusted, spawned, host };
        };

        it('in a trusted workspace passes the trust on, and holds the account\'s folder', async () => {
            const { trusted, spawned, host } = await start({ untrustedFilesFor: async () => null, untrustedNow: () => false });
            expect(spawned).toBe(1);
            expect(trusted).toEqual([[`account_${'1'.repeat(32)}`, dir]]);
            expect(host.runningIn(own)).toBe(1);
        });

        it('passes nothing on in one that is not trusted, or was not asked about', async () => {
            const untrusted = await start({ untrustedFilesFor: async () => null, untrustedNow: () => true });
            expect([untrusted.trusted, untrusted.spawned]).toEqual([[], 0]);
            const unasked = await start({});
            expect([unasked.trusted, unasked.spawned]).toEqual([[], 1]);
        });
    });
});

describe('nothing starts on an account that no longer shares the conversations', () => {
    const hosts: SessionHost[] = [];
    afterEach(async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } });
    const rig = async (whileItPrepares?: (home: string) => void) => {
        const book = await AccountsHost.open({ root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'home', '.claude'), codex: main } });
        const added = await book.addCodex({ label: 'Second' });
        let spawned = 0;
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
        const driverFor: DriverFor = () => () => {
            spawned += 1;
            const pid = process.pid + 1_000_000;
            return { start: () => { processes.push({ pid, ppid: process.pid, started: 3, name: 'codex-fixture' }); }, prompt: () => {}, kill: () => { processes = processes.filter((p) => p.pid !== pid); }, cliSessionId: null, ready: Promise.resolve() } as never;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, mcpServersFor: () => [], activeAccount: () => book.get(added.id),
            prepareMcpServers: async () => { whileItPrepares?.(added.configDir!); return []; },
            accountReady: (a) => accountStartRefusal(a, (home) => book.prepareCodexDir(home)), lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {} } });
        hosts.push(host);
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        return { host, record, home: added.configDir!, spawned: () => spawned };
    };
    /** The archive is the account's own folder with a file in it: what it archives would be taken from the main account. */
    const break_ = (home: string) => { rmSync(join(home, 'archived_sessions')); put(join(home, 'archived_sessions', 'mine.jsonl'), 'mine'); };

    it('its archive became a folder of its own: refused with what helps, and every file is where it was', async () => {
        put(join(main, 'sessions', 'a.jsonl'), 'turns'); put(join(main, 'archived_sessions', 'b.jsonl'), 'old');
        const r = await rig();
        break_(r.home);
        const started = r.host.start(r.record, dir);
        expect(started).toMatchObject({ ok: false, reason: expect.stringMatching(/^Second: .*this account's folder has some of its own.*Switch to another Codex account, then start this agent again\.$/) });
        expect(r.host.refusals.get(r.record.id)).toBe((started as { reason: string }).reason);
        await new Promise((done) => setTimeout(done, 100));
        expect(r.spawned()).toBe(0);
        expect(readFileSync(join(r.home, 'archived_sessions', 'mine.jsonl'), 'utf8')).toBe('mine');
        expect([readFileSync(join(main, 'sessions', 'a.jsonl'), 'utf8'), readFileSync(join(main, 'archived_sessions', 'b.jsonl'), 'utf8')]).toEqual(['turns', 'old']);
        expect(existsSync(join(main, 'archived_sessions', 'mine.jsonl'))).toBe(false);
    });

    it('it became one while the start was being prepared: still nothing is started', async () => {
        const r = await rig(break_);
        expect(r.host.start(r.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(r.spawned() > 0 || Boolean(r.host.probe(r.record.id)?.failure)).toBe(true), { timeout: 10_000 });
        expect(r.spawned()).toBe(0);
        expect(JSON.stringify(r.host.probe(r.record.id)?.failure)).toMatch(/no longer leads to the chats on this computer/);
    });

    it('a link that is only gone is made again, and it starts', async () => {
        const r = await rig();
        rmSync(join(r.home, 'sessions'));
        expect(r.host.start(r.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(r.spawned()).toBe(1), { timeout: 10_000 });
        expect(realpathSync.native(join(r.home, 'sessions'))).toBe(realpathSync.native(join(main, 'sessions')));
    });

    it('the main account, and a Claude one, are not asked', () => {
        const prepare = vi.fn(() => ({ ok: false as const, code: 'unknown' as const, reason: 'no' }));
        expect(accountStartRefusal({ provider: 'codex', label: 'Main' }, prepare)).toBeNull();
        expect(accountStartRefusal({ provider: 'claude', label: 'C', configDir: own }, prepare)).toBeNull();
        expect(prepare).not.toHaveBeenCalled();
    });
});

describe('asked in its own folder', () => {
    beforeEach(() => { mkdirSync(own, { recursive: true }); vi.stubEnv('CODEX_HOME', main); standin('account', { type: 'chatgpt', email: 'first@example.invalid', planType: 'pro' }, main); });

    it('who is signed in: that account, not the main one, and nothing is refreshed', async () => {
        expect(await describeCodexAccount(own, CLI)).toEqual({ signedIn: false });
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        expect(await describeCodexAccount(own, CLI)).toEqual({ signedIn: true, email: 'second@example.invalid', subscriptionType: 'plus' });
        expect(asked()[0]).toBe(`app-server in ${own}`);
        expect(asked()).not.toContain('REFRESH');
        expect(existsSync(join(main, 'standin-asked.log'))).toBe(false);
    }, 30_000);

    it('its limits, with no turn; signed out and no reading are said as such', async () => {
        await expect(readCodexUsage(own, CLI)).rejects.toMatchObject({ code: 'signed-out' });
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        const resetsAt = 1_800_000_000;
        standin('limits', { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt }, secondary: { usedPercent: 10, windowDurationMins: 10_080, resetsAt }, planType: 'plus' } });
        expect(await readCodexUsage(own, CLI)).toMatchObject({ plan: 'plus', leftPct: 60, resetsAtMs: resetsAt * 1000 });
        standin('limits', { rateLimits: {} });
        await expect(readCodexUsage(own, CLI)).rejects.toMatchObject({ code: 'no-reading' });
    }, 60_000);

    it('a saved sign-in Codex was refused is signed out, for who is there and for the limits (Tynn #1325)', async () => {
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        standin('refused', 'at-once');
        expect(await describeCodexAccount(own, CLI)).toEqual({ signedIn: false });
        await expect(readCodexUsage(own, CLI)).rejects.toMatchObject({ code: 'signed-out' });
        expect(asked()).not.toContain('REFRESH');
        // Refused only when its limits are asked for.
        standin('refused', 'at-limits');
        expect(await describeCodexAccount(own, CLI)).toMatchObject({ signedIn: true });
        await expect(readCodexUsage(own, CLI)).rejects.toMatchObject({ code: 'signed-out' });
    }, 60_000);

    it('with no network it is not known, never signed out (Tynn #1325)', async () => {
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        standin('offline', true);
        await expect(describeCodexAccount(own, CLI)).rejects.toMatchObject({ code: 'failed', message: 'workspace routing discovery failed' });
        await expect(readCodexUsage(own, CLI)).rejects.toMatchObject({ code: 'failed' });
        rmSync(join(own, 'standin-offline.json'));
        // Signed in, and only its limits are an error: that is what is said, and it stays signed in.
        const why = await readCodexUsage(own, CLI).catch((error: unknown) => error);
        expect(why).toMatchObject({ code: 'failed', message: 'no limits here' });
    }, 60_000);

    it('sign in: Codex\'s own page is handed on, and it answers with who came in', async () => {
        standin('login', { end: 'success' });
        const urls: string[] = [];
        expect(await signInCodexAccount(own, { onUrl: (u) => { urls.push(u); } }, CLI)).toEqual({ signedIn: true, email: 'second@example.invalid', subscriptionType: 'plus' });
        expect(urls).toEqual(['https://auth.openai.com/oauth/authorize?client_id=standin']);
        standin('login', { end: 'success', together: true });
        expect(await signInCodexAccount(own, { onUrl: () => {} }, CLI)).toMatchObject({ signedIn: true });
    }, 60_000);

    it('Codex is not cut off once it answered: its input is closed and it ends by itself; a sign-in the person cancels ends at once (Tynn #1378)', async () => {
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        standin('saves', true);
        const saved = () => asked().filter((l) => l === 'saved').length;
        expect(await describeCodexAccount(own, CLI)).toMatchObject({ signedIn: true });
        expect(saved()).toBe(1);
        standin('login', { end: 'success' });
        expect(await signInCodexAccount(own, { onUrl: () => {} }, CLI)).toMatchObject({ signedIn: true });
        expect(saved()).toBe(2);
        standin('login', {});
        const stop = new AbortController();
        await expect(signInCodexAccount(own, { onUrl: () => { stop.abort(); }, signal: stop.signal }, CLI)).rejects.toMatchObject({ code: 'aborted' });
        expect(saved()).toBe(2);
    }, 60_000);

    it('sign in refused, cancelled, too long, or on a page that is not OpenAI\'s: said, and nobody is signed in', async () => {
        standin('login', { end: 'refused' });
        await expect(signInCodexAccount(own, { onUrl: () => {} }, CLI)).rejects.toMatchObject({ code: 'failed', message: 'The sign-in was refused.' });
        standin('login', {});
        const stop = new AbortController();
        await expect(signInCodexAccount(own, { onUrl: () => { stop.abort(); }, signal: stop.signal }, CLI)).rejects.toMatchObject({ code: 'aborted' });
        await expect(signInCodexAccount(own, { onUrl: () => {}, timeoutMs: 4_000 }, CLI)).rejects.toMatchObject({ code: 'timeout' });
        standin('login', { url: 'https://auth.openai.com.example.invalid/x', end: 'success' });
        const urls: string[] = [];
        await expect(signInCodexAccount(own, { onUrl: (u) => { urls.push(u); } }, CLI)).rejects.toMatchObject({ code: 'page' });
        expect(urls).toEqual([]);
    }, 90_000);

    it('sign out: that account only; a failure is said', async () => {
        standin('account', { type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' });
        await signOutCodexAccount(own, CLI);
        expect(existsSync(join(own, 'standin-account.json'))).toBe(false);
        expect(existsSync(join(main, 'standin-account.json'))).toBe(true);
        standin('login', { logoutFails: true });
        await expect(signOutCodexAccount(own, CLI)).rejects.toMatchObject({ code: 'failed' });
        await expect(signOutCodexAccount(join(dir, 'gone'), CLI)).rejects.toMatchObject({ code: 'missingDirectory' });
    }, 60_000);

    it('a Codex that is not there, or ends, is said as such', async () => {
        await expect(describeCodexAccount(own, { binary: join(dir, 'no-codex') })).rejects.toMatchObject({ code: 'cannot-ask' });
        await expect(describeCodexAccount(own, { binary: process.execPath, binaryArgs: ['-e', 'process.exit(0)', '--'] })).rejects.toMatchObject({ code: 'ended' });
    }, 60_000);

    it('only OpenAI\'s own page', () => {
        expect(isCodexSignInUrl('https://auth.openai.com/oauth/authorize?x=1')).toBe(true);
        for (const url of ['http://auth.openai.com/x', 'https://auth.openai.com:8443/x', 'https://me@auth.openai.com/x', 'https://openai.com/x', 'https://auth.openai.com/ x', null]) expect(isCodexSignInUrl(url)).toBe(false);
    });
});

describe('signing in, with the steps and words of a Claude account', () => {
    const rig = () => {
        const book = new Map<string, AccountRecord>();
        const said: Array<{ words: string; retry: unknown }> = [], opened: string[] = [], told: string[] = [];
        const logins: Array<{ options: ClaudeLoginOptions; resolve: (s: { signedIn: boolean; email?: string }) => void; reject: (e: unknown) => void }> = [];
        const s = new ClaudeSignIns({
            cli: CODEX_SIGN_IN, get: (id) => book.get(id) ?? null, activeId: () => 'account_legacy_codex',
            addClaude: async ({ label }) => { const id = `account_${String(book.size + 1).padStart(32, '0')}`; const a: AccountRecord = { id, provider: 'codex', label: label ?? 'Account 2', labelEdited: true, home: main, legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-22T00:00:00Z', configDir: join(dir, id) }; book.set(id, a); return a; },
            setActive: async () => {}, activated: (p) => { told.push(`activated ${p}`); }, recordIdentity: async () => {}, forget: async (id) => { book.delete(id); }, removeDir: () => ({ ok: true }),
            open: async (u) => { opened.push(u); }, changed: () => {}, tell: (words, retry) => { said.push({ words, retry }); }, platform: 'linux',
            login: (_d, options) => new Promise((res, rej) => { logins.push({ options, resolve: res, reject: rej }); }),
            logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, signedInNow: async () => false, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: (id) => { told.push(`signed in ${id}`); },
        });
        return { s, book, said, opened, told, logins };
    };

    it('a second one is refused and names the account being signed in; the same one is joined; after it, the next goes', async () => {
        const r = rig();
        expect(await r.s.useAnother('subscription', undefined, { label: 'Second', activate: false })).toEqual({ ok: true });
        expect(await r.s.useAnother('subscription', undefined, { label: 'Third', activate: false })).toEqual({ ok: false, reason: 'Second is being signed in right now. Finish or cancel that first.' });
        expect(await r.s.useAnother('subscription', undefined, { label: 'Second', activate: false })).toEqual({ ok: true });
        expect([r.logins.length, r.book.size]).toEqual([1, 1]);
        r.logins[0]!.options.onUrl('https://auth.openai.com/oauth/authorize?x=1');
        r.logins[0]!.options.onUrl('https://claude.ai/oauth/authorize?x=1');
        expect(r.opened).toEqual(['https://auth.openai.com/oauth/authorize?x=1']);
        r.logins[0]!.resolve({ signedIn: true });
        await vi.waitFor(() => expect(r.told).toEqual([`signed in ${[...r.book.keys()][0]}`]));
        expect(r.said.at(-1)!.words).toBe('Second is signed in.');
        expect(await r.s.useAnother('subscription', undefined, { label: 'Third', activate: false })).toEqual({ ok: true });
    });

    it('switching back to the main account: asked in the main home, active at once, no sign-in; another person there is not it', async () => {
        const second = `account_${'1'.repeat(32)}`;
        const person = (id: string, label: string, email: string, extra: Partial<AccountRecord> = {}): AccountRecord => ({ id, provider: 'codex', label, labelEdited: true, home: main, legacy: false, identity: { name: null, email, plan: null }, createdAt: '2026-12-22T00:00:00Z', ...extra });
        const book = [person('account_legacy_codex', 'Main', 'first@example.invalid', { legacy: true }), person(`account_${'3'.repeat(32)}`, 'Earlier', 'earlier@example.invalid'), person(second, 'Second', 'second@example.invalid', { configDir: own })];
        standin('account', { type: 'chatgpt', email: 'First@example.invalid', planType: 'pro' }, main);
        let active = second;
        const told: string[] = [], login = vi.fn();
        const s = new ClaudeSignIns({
            cli: CODEX_SIGN_IN, get: (id) => book.find((a) => a.id === id) ?? null, activeId: () => active, addClaude: async () => { throw new Error('no account is made'); },
            setActive: async (id) => { active = id; }, activated: (p, id) => { told.push(`${p} ${id}`); }, recordIdentity: async () => {}, forget: async () => {}, removeDir: () => ({ ok: true }), open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux',
            login, logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0, payment: async () => ({ payment: 'subscription', billedTo: null }), agents: () => 0, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {},
            signedInNow: (a) => claudeSignedInNow(a, { accounts: () => book, describe: (home) => describeCodexAccount(home ?? '', CLI), defaultDir: () => main }),
        });
        expect(await s.switchTo('account_legacy_codex')).toEqual({ ok: true });
        expect([active, told]).toEqual(['account_legacy_codex', ['codex account_legacy_codex']]);
        expect(login).not.toHaveBeenCalled();
        active = second;
        expect(await s.switchTo(`account_${'3'.repeat(32)}`, undefined, { signIn: false })).toEqual({ ok: false, reason: 'Earlier is not signed in.' });
        expect(active).toBe(second);
    }, 60_000);

    it('two asked in the same moment are still one', async () => {
        const r = rig();
        const [a, b] = await Promise.all([r.s.useAnother('subscription', undefined, { label: 'Second' }), r.s.useAnother('subscription', undefined, { label: 'Third' })]);
        expect([a.ok, b.ok, r.logins.length]).toEqual([true, false, 1]);
    });

    it('one that failed can be tried again as what it was', async () => {
        const r = rig();
        await r.s.useAnother('subscription', undefined, { label: 'Second', activate: false });
        r.logins[0]!.reject(new Error('no answer'));
        await vi.waitFor(() => expect(r.said).toHaveLength(1));
        expect(accountsActionOf(r.said[0]!.retry)).toEqual({ kind: 'use-another', method: 'subscription', provider: 'codex', label: 'Second', activate: false });
        expect(accountsActionOf({ kind: 'use-another', method: 'subscription', provider: 'other' })).toEqual({ kind: 'use-another', method: 'subscription' });
    });
});

it('the host is wired to it', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8');
    expect(host).toMatch(/accounts\.syncCodexDirs\(\)/);
    expect(host).toMatch(/cli: CODEX_SIGN_IN,\s+addClaude: \(\{ label \}\) => accounts\.addCodex/);
    expect(host).toMatch(/claudeSignIns\.busy\(account\.configDir\) \|\| codexSignIns\.busy\(account\.configDir\)/);
    expect(host).toMatch(/account\.provider === 'codex' \? readCodexUsage\(account\.configDir \?\? legacyProviderHomes\(\)\.codex/);
    expect(host).toMatch(/removeDir: \(configDir\) => removeCodexAccountDir\(configDir, join\(home, 'accounts', 'codex'\)\)/);
    expect(host).toMatch(/accountReady: \(account\) => accountStartRefusal\(account, \(dir\) => accounts\.prepareCodexDir\(dir\)\)/);
    // Every Codex account's actions go to Codex's sign-ins, the main one's too: switching back to it is one of them.
    expect(host).toMatch(/accounts\.get\(id\)\?\.provider === 'codex' \? codexSignIns : claudeSignIns/);
    expect(host).toMatch(/defaultDir: \(\) => legacyProviderHomes\(\)\.codex/);
    expect(host).toMatch(/accounts\.trustInCodexDir\(account\.configDir, cwd\)/);
});
