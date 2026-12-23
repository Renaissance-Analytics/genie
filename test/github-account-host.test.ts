import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GithubAccount, githubSealedSources, type GithubAccountPorts } from '../src/main/github-account.js';
import { GithubAccountService, type GithubGitPorts } from '../src/main/github-account-service.js';
import type { HostVault, MigrationBook, MigrationState } from '../src/main/keychain-migration.js';
import { moveAll } from './helpers/move-secrets.js';
import { fakeKeychain } from './helpers/tynn-storage.js';

/**
 * GITHUB'S ACCOUNT IS THE HOST'S, AND ITS TOKENS NEVER CROSS TO THE WINDOW (P3.4 cut c; plan §13). They are in the keychain as `github/access` and
 * `github/refresh`, the file says who is signed in and holds no token, and a window reads a replica and asks the host to act. Authenticated git runs in the
 * host too: a window asks for a clone or a push and hears the outcome. There is no call that returns a token, and no fallback that passes one over the link.
 */

const TOKEN = 'ghu_exampletoken0000000000000000000000';
const REFRESH = 'ghr_examplerefresh00000000000000000000';
const NEW_TOKEN = 'ghu_freshtoken11111111111111111111111';
const NEW_REFRESH = 'ghr_freshrefresh111111111111111111111';
const NOW = Date.UTC(2026, 10, 2);
const SECRETS = [TOKEN, REFRESH, NEW_TOKEN, NEW_REFRESH];

let dir: string;
let file: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'github-host-')); file = join(dir, 'github.json'); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

type Lockable = ReturnType<typeof fakeKeychain> & { locked: boolean; setFails: boolean };
function keychain(seed: Record<string, string> = {}): Lockable {
    const base = fakeKeychain(seed);
    const k: Lockable = {
        ...base, locked: false, setFails: false,
        probe: async () => (k.locked ? { ok: false as const, reason: 'locked' } : { ok: true as const }) as never,
        get: async (name: string) => (k.locked ? { kind: 'unavailable' as const, reason: 'locked' } : base.get(name)) as never,
        set: async (name: string, value: string) => (k.locked || k.setFails ? { ok: false as const, reason: 'locked' } : base.set(name, value)) as never,
        delete: async (name: string) => (k.locked ? { ok: false as const, reason: 'locked' } : base.delete(name)) as never,
    };
    return k;
}

function fakeGithub() {
    const gh = {
        calls: [] as string[], polls: [] as Array<Record<string, unknown>>, accepts: new Set([TOKEN, NEW_TOKEN]),
        fetch: (async (url, init) => {
            gh.calls.push(url);
            const answer = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
            if (url === 'https://github.com/login/device/code') return answer(200, { device_code: 'dev-1', user_code: 'WDJB-MJHT', verification_uri: 'https://github.com/login/device', expires_in: 899, interval: 5 });
            if (url === 'https://github.com/login/oauth/access_token') {
                if (init.body?.includes('grant_type=refresh_token')) return answer(200, { access_token: NEW_TOKEN, refresh_token: NEW_REFRESH, expires_in: 28800, refresh_token_expires_in: 15811200, token_type: 'bearer' });
                return answer(200, gh.polls.shift() ?? { error: 'authorization_pending' });
            }
            const token = init.headers.Authorization?.replace(/^Bearer /, '') ?? '';
            if (!gh.accepts.has(token)) return answer(401, { message: 'Bad credentials' });
            if (url === 'https://api.github.com/user') return answer(200, { login: 'ada', name: 'Ada' });
            if (url === 'https://api.github.com/user/installations?per_page=100') return answer(200, { total_count: 1, installations: [{ id: 11, account: { login: 'ada', type: 'User' }, repository_selection: 'all', permissions: { metadata: 'read', contents: 'write' } }] });
            if (url.startsWith('https://api.github.com/user/installations/11/repositories')) return answer(200, { total_count: 1, repositories: [{ full_name: 'ada/one' }] });
            return answer(404, { message: 'Not Found' });
        }) as GithubAccountPorts['fetch'],
    };
    return gh;
}
const portsWith = (k: Lockable, gh: ReturnType<typeof fakeGithub>): GithubAccountPorts => ({
    file, secrets: k, fetch: gh.fetch, now: () => NOW,
    sleep: async () => {},
});
const record = (over: Record<string, unknown> = {}) => JSON.stringify({ version: 1, state: 'signed-in', login: 'ada', name: 'Ada', source: 'sign-in', ...over });

describe('the tokens are in the keychain', () => {
    it('a sign-in puts both there, and the file holds who it is and no token, sealed or not', async () => {
        const k = keychain();
        const gh = fakeGithub();
        gh.polls.push({ access_token: TOKEN, refresh_token: REFRESH, expires_in: 28800, refresh_token_expires_in: 15811200, token_type: 'bearer' });
        const account = await GithubAccount.open(portsWith(k, gh));
        await account.startSignIn();
        await account.signInSettled();
        expect(account.view()).toMatchObject({ status: 'signed-in', user: { login: 'ada' } });
        expect(k.held.get('github/access')).toBe(TOKEN);
        expect(k.held.get('github/refresh')).toBe(REFRESH);
        const text = readFileSync(file, 'utf8');
        for (const secret of SECRETS) expect(text).not.toContain(secret);
        expect(JSON.parse(text).tokenEnc).toBeUndefined();
        expect(JSON.parse(text).refreshEnc).toBeUndefined();
        expect(JSON.parse(text)).toMatchObject({ state: 'signed-in', login: 'ada', accessExpiresAt: NOW + 28_800_000 });
    });

    it('a new launch restores them', async () => {
        writeFileSync(file, record());
        const account = await GithubAccount.open(portsWith(keychain({ 'github/access': TOKEN }), fakeGithub()));
        expect(account.view().status).toBe('signed-in');
    });

    it('a renewal replaces both in the keychain', async () => {
        writeFileSync(file, record({ accessExpiresAt: NOW - 1, refreshExpiresAt: NOW + 1e9 }));
        const k = keychain({ 'github/access': TOKEN, 'github/refresh': REFRESH });
        const gh = fakeGithub();
        gh.accepts.delete(TOKEN);
        const account = await GithubAccount.open(portsWith(k, gh));
        await account.refresh();
        expect(k.held.get('github/access')).toBe(NEW_TOKEN);
        expect(k.held.get('github/refresh')).toBe(NEW_REFRESH);
        expect(readFileSync(file, 'utf8')).not.toContain(NEW_TOKEN);
    });

    it('a sign-out removes both, and says so on disk', async () => {
        writeFileSync(file, record());
        const k = keychain({ 'github/access': TOKEN, 'github/refresh': REFRESH });
        const account = await GithubAccount.open(portsWith(k, fakeGithub()));
        await account.signOut();
        expect(k.held.has('github/access')).toBe(false);
        expect(k.held.has('github/refresh')).toBe(false);
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, state: 'signed-out' });
    });

    it('no keychain: a sign-in is refused BEFORE GitHub is asked, so no token is minted that could not be kept', async () => {
        const k = keychain();
        k.locked = true;
        const gh = fakeGithub();
        const account = await GithubAccount.open(portsWith(k, gh));
        await account.startSignIn();
        expect(gh.calls).toEqual([]);
        expect(account.view().message).toMatch(/keyring|keychain/i);
    });

    it('a keychain that takes nothing as the sign-in lands: not signed in, and said', async () => {
        const k = keychain();
        k.setFails = true;
        const gh = fakeGithub();
        gh.polls.push({ access_token: TOKEN, token_type: 'bearer' });
        const account = await GithubAccount.open(portsWith(k, gh));
        await account.startSignIn();
        await account.signInSettled();
        expect(account.view().status).not.toBe('signed-in');
        expect(existsSync(file)).toBe(false);
    });
});

describe('a locked keychain is never read as signed out', () => {
    it('the record stands, the entries stand, it says why, and a reload signs in with no device flow', async () => {
        writeFileSync(file, record());
        const before = readFileSync(file, 'utf8');
        const k = keychain({ 'github/access': TOKEN });
        k.locked = true;
        const gh = fakeGithub();
        const account = await GithubAccount.open(portsWith(k, gh));
        expect(account.view()).toMatchObject({ status: 'expired', user: { login: 'ada' }, message: expect.stringMatching(/keyring|keychain/i) });
        expect(readFileSync(file, 'utf8')).toBe(before);
        expect(k.held.get('github/access')).toBe(TOKEN);
        k.locked = false;
        await account.reload();
        expect(account.view().status).toBe('signed-in');
        expect(gh.calls.filter((c) => c.includes('/login/device'))).toEqual([]);
    });

    it('CONTROL: an entry that is really gone needs a sign-in, in words, and a reload changes nothing', async () => {
        writeFileSync(file, record());
        const account = await GithubAccount.open(portsWith(keychain(), fakeGithub()));
        expect(account.view()).toMatchObject({ status: 'expired', user: { login: 'ada' }, message: expect.stringMatching(/sign in again/i) });
        await account.reload();
        expect(account.view().status).toBe('expired');
    });
});

// Since Tynn #961 (2g-3c) no window reaches this service over the engine link: genie-host's own workspace lifecycle asks it.
describe('git runs in the host: the service is asked, and says the outcome', () => {
    function gitFake() {
        const calls: Array<{ op: string; args: unknown[]; auth: unknown }> = [];
        let fail: string | null = null;
        const git: GithubGitPorts = {
            clone: async (url, into, auth, branch) => { calls.push({ op: 'clone', args: [url, into, branch], auth }); if (fail) throw new Error(fail); },
            addSubmodule: async (envelope, url, at, branch, auth, local) => { calls.push({ op: 'addSubmodule', args: [envelope, url, at, branch, local], auth }); if (fail) throw new Error(fail); return 'main'; },
            pushMain: async (path, auth) => { calls.push({ op: 'pushMain', args: [path], auth }); if (fail) throw new Error(fail); },
        };
        return { git, calls, failWith: (text: string) => { fail = text; } };
    }
    async function linked(fake = gitFake()) {
        writeFileSync(file, record());
        const account = await GithubAccount.open(portsWith(keychain({ 'github/access': TOKEN }), fakeGithub()));
        await account.refresh();
        const service = new GithubAccountService(account, { git: fake.git });
        // What asks it: the service's own methods, by name, as genie-host's lifecycle does.
        const replica = {
            gitClone: async (url: string, into: string, branch: string | null) => { await service.call('gitClone', [url, into, branch]); },
            gitAddSubmodule: (envelope: string, url: string, at: string, branch: string | null, local: boolean) => service.call('gitAddSubmodule', [envelope, url, at, branch, local]),
            gitPushMain: async (path: string, url: string) => { await service.call('gitPushMain', [path, url]); },
        };
        return { account, service, replica, ...fake };
    }

    it('a clone of a repository the App can read: the host carries the credential', async () => {
        const { replica, calls } = await linked();
        await replica.gitClone('https://github.com/ada/one.git', '/work/one', 'main');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ op: 'clone', args: ['https://github.com/ada/one.git', '/work/one', 'main'] });
        expect(JSON.stringify(calls[0]!.auth)).toContain(TOKEN);
    });

    it('a submodule and a push, the same way', async () => {
        const { replica, calls } = await linked();
        expect(await replica.gitAddSubmodule('/env', 'https://github.com/ada/one.git', 'repos/one', null, false)).toBe('main');
        await replica.gitPushMain('/work/one', 'https://github.com/ada/one.git');
        expect(calls.map((c) => c.op)).toEqual(['addSubmodule', 'pushMain']);
        for (const call of calls) expect(JSON.stringify(call.auth)).toContain(TOKEN);
    });

    it('a repository the App does not reach: no credential, so the person’s own helper answers, as before', async () => {
        const { replica, calls } = await linked();
        await replica.gitClone('https://github.com/someone-else/x.git', '/work/x', null);
        expect(calls[0]!.auth).toBeUndefined();
    });

    it('git’s failure comes back in git’s words, and the host’s error is scrubbed by git-ports, not by the window', async () => {
        const fake = gitFake();
        fake.failWith('fatal: repository not found');
        const { replica } = await linked(fake);
        await expect(replica.gitClone('https://github.com/ada/one.git', '/work/one', null)).rejects.toThrow('fatal: repository not found');
    });

    it('NOTHING IT SAYS HOLDS A TOKEN: the dump, the view, each outcome; and CONTROL, the gauge reads what it says', async () => {
        const { replica, service } = await linked();
        const said = [JSON.stringify(await replica.gitClone('https://github.com/ada/one.git', '/work/one', null) ?? null), JSON.stringify(await replica.gitPushMain('/work/one', 'https://github.com/ada/one.git') ?? null)];
        await service.call('refresh', []);
        said.push(JSON.stringify(service.dump()));
        const text = said.join('\n');
        expect(text).toContain('ada');
        for (const secret of SECRETS) expect(text).not.toContain(secret);
    });

    it.each(['cloneAuth', 'pushAuth', 'token', 'credential'])('no method it answers returns a credential: %s', async (method) => {
        const { service } = await linked();
        const asked = await service.call(method, ['https://github.com/ada/one.git']).then((value) => ({ ok: true, value }), (error: unknown) => ({ ok: false, reason: String(error) }));
        expect(asked.ok).toBe(false);
        expect(JSON.stringify(asked)).not.toContain(TOKEN);
    });

    it('a real git, end to end through the default port: a local repository clones through the host', async () => {
        const source = join(dir, 'source');
        mkdirSync(source);
        const git = (...args: string[]) => execFileSync('git', args, { cwd: source, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
        git('init', '-q', '-b', 'main');
        writeFileSync(join(source, 'a.txt'), 'hello\n');
        git('add', 'a.txt');
        git('commit', '-q', '-m', 'one');
        writeFileSync(file, record());
        const account = await GithubAccount.open(portsWith(keychain({ 'github/access': TOKEN }), fakeGithub()));
        const service = new GithubAccountService(account);
        const into = join(dir, 'cloned');
        await service.call('gitClone', [source, into, null]);
        // The commit's own bytes, and a clean tree. What a checkout writes is git's setting on this machine (core.autocrlf on Windows), so the file on disk cannot say whether the clone altered anything.
        const inClone = (...args: string[]) => execFileSync('git', args, { cwd: into, encoding: 'utf8' });
        expect(inClone('show', 'HEAD:a.txt')).toBe('hello\n');
        expect(inClone('status', '--porcelain')).toBe('');
        expect(readFileSync(join(into, 'a.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('hello\n');
    });

    it('main.ts holds no credential and runs no authenticated git, with a host', () => {
        const strip = (text: string) => text.split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
        const main = strip(readFileSync('src/main/main.ts', 'utf8'));
        expect(main).not.toMatch(/\.cloneAuth\(|\.pushAuth\(/);
        for (const file of ['src/main/session-engine-client.ts', 'src/main/session-engine-server.ts']) {
            expect(strip(readFileSync(file, 'utf8')), file).not.toMatch(/cloneAuth|pushAuth/);
        }
    });
});

describe('what an older Genie sealed moves to the keychain', () => {
    const cipher = { decrypt: (bytes: Buffer) => { const text = bytes.toString(); if (!text.startsWith('sealed:')) throw new Error('another OS user'); return text.slice('sealed:'.length); } };
    const seal = (text: string) => Buffer.from(`sealed:${text}`).toString('base64');
    const memoryBook = (): MigrationBook => { const states: Record<string, MigrationState> = {}; return { read: async () => ({ ...states }), write: async (name, state) => { states[name] = state; } }; };
    const vaultOver = (k: Lockable): HostVault => ({ store: (name, value) => k.set(name, value) as never, compare: async (name, value) => (!k.held.has(name) ? 'missing' : k.held.get(name) === value ? 'same' : 'different') });

    it('both tokens move; the file keeps who it is and the expiries; a reload signs in', async () => {
        writeFileSync(file, record({ tokenEnc: seal(TOKEN), refreshEnc: seal(REFRESH), accessExpiresAt: NOW + 1000 }));
        const k = keychain();
        const account = await GithubAccount.open(portsWith(k, fakeGithub()));
        expect(account.view().status).toBe('expired');
        const moved = await moveAll(await githubSealedSources({ file, cipher }), vaultOver(k), memoryBook());
        expect(moved).toEqual([{ name: 'github/access', status: 'moved' }, { name: 'github/refresh', status: 'moved' }]);
        expect(k.held.get('github/access')).toBe(TOKEN);
        expect(k.held.get('github/refresh')).toBe(REFRESH);
        const after = JSON.parse(readFileSync(file, 'utf8'));
        expect(after.tokenEnc).toBeUndefined();
        expect(after.refreshEnc).toBeUndefined();
        expect(after).toMatchObject({ login: 'ada', accessExpiresAt: NOW + 1000 });
        await account.reload();
        expect(account.view().status).toBe('signed-in');
    });

    it('a seal that will not open is not moved and not deleted', async () => {
        writeFileSync(file, record({ tokenEnc: Buffer.from('other:x').toString('base64') }));
        const k = keychain();
        const moved = await moveAll(await githubSealedSources({ file, cipher }), vaultOver(k), memoryBook());
        expect(moved[0]).toEqual({ name: 'github/access', status: 'old-copy-unreadable' });
        expect(JSON.parse(readFileSync(file, 'utf8')).tokenEnc).toBeDefined();
    });

    it('GENIE 1’S LOGIN carries over the same way, with no file yet: tokens moved, and the record says whose and from where', async () => {
        const v1Settings = () => ({ github_token_enc: seal(TOKEN), github_user: 'ada', github_refresh_enc: seal(REFRESH), github_token_exp_ms: String(NOW + 1000), github_refresh_exp_ms: String(NOW + 9000) });
        const k = keychain();
        const moved = await moveAll(await githubSealedSources({ file, cipher, v1Settings }), vaultOver(k), memoryBook());
        expect(moved.map((m) => m.status)).toEqual(['moved', 'moved']);
        expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ state: 'signed-in', login: 'ada', source: 'genie-1', accessExpiresAt: NOW + 1000, refreshExpiresAt: NOW + 9000 });
        const account = await GithubAccount.open(portsWith(k, fakeGithub()));
        expect(account.view()).toMatchObject({ status: 'signed-in', user: { login: 'ada' } });
    });

    it('this Genie’s own file wins; after a sign-out, Genie 1’s is NOT carried over again', async () => {
        writeFileSync(file, JSON.stringify({ version: 1, state: 'signed-out' }));
        const v1Settings = () => ({ github_token_enc: seal(TOKEN), github_user: 'ada' });
        expect(await githubSealedSources({ file, cipher, v1Settings })).toEqual([]);
    });

    it('nothing sealed, and no Genie 1: nothing to move', async () => {
        expect(await githubSealedSources({ file, cipher })).toEqual([]);
        writeFileSync(file, record());
        expect(await githubSealedSources({ file, cipher })).toEqual([]);
    });
});

describe('whether a repository is private (Tynn #511)', () => {
    it('is GitHub\'s word on the sign-in there is; signed out, not visible or no answer is null, never a guess', async () => {
        writeFileSync(file, record());
        const gh = fakeGithub(), base = gh.fetch;
        const says: Record<string, unknown> = { 'ada/one': { private: true }, 'ada/two': { private: false }, 'ada/odd': { private: 'yes' } };
        gh.fetch = (async (url, init) => {
            const name = /^https:\/\/api\.github\.com\/repos\/(.+)$/.exec(url)?.[1];
            if (name === 'ada/down') throw new Error('offline');
            return name !== undefined && name in says ? { ok: true, status: 200, text: async () => JSON.stringify(says[name]) } as never : base(url, init);
        }) as GithubAccountPorts['fetch'];
        const account = await GithubAccount.open(portsWith(keychain({ 'github/access': TOKEN }), gh));
        const asked = async (a: GithubAccount) => Promise.all(['one', 'two', 'odd', 'none', 'down'].map((r) => a.repoIsPrivate('ada', r)));
        expect(await asked(account)).toEqual([true, false, null, null, null]);
        await rm(file);
        expect(await asked(await GithubAccount.open(portsWith(keychain(), gh)))).toEqual([null, null, null, null, null]);
    });
});
