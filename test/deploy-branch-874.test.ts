import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repositoryAt } from '../src/core/repo-address.js';
import { asReached, commitOnBranch, newestCommitAt, type GitAsk } from '../src/main/deploy-branch.js';
import type { ApplyPorts, ProviderAdapter, ProviderSession, ProviderStep, Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';

/** DEPLOYMENT: THE APPROVED COMMIT AT A PROVIDER THAT TAKES NONE (Tynn #874). git and the provider are stand-ins; nothing is sent. */
const COMMIT = '4f2a91c0'.repeat(5), MOVED = '0b7730fd'.repeat(5), REPO = { url: 'https://git.example/team/web.git', branch: 'main' };
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'deploy-branch-')); dirs.push(dir); return join(dir, 'git'); };

describe('the newest commit of a branch', () => {
    const asked = (text: string | Error) => { const calls: { args: readonly string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []; const ask: GitAsk = async (args, o) => { calls.push({ args, ...o }); if (text instanceof Error) throw text; return text; }; return { calls, ask }; };

    it('is read from the repository, in Genie\'s own folder, and git asks nobody', async () => {
        const { calls, ask } = asked(`${COMMIT}\trefs/heads/main\n`), dir = folder();
        expect(await newestCommitAt(REPO, dir, ask)).toEqual({ ok: true, commit: COMMIT });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ args: ['ls-remote', '--', REPO.url, 'refs/heads/main'], cwd: dir, env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh' } });
    });

    it.each([
        ['another branch that git found by the pattern', `${MOVED}\trefs/heads/old/refs/heads/main\n`], ['no such branch', ''], ['a short commit', '4f2a91c\trefs/heads/main\n'], ['words', 'warning: something\n'],
    ])('%s is no answer', async (_what, text) => {
        expect(await newestCommitAt(REPO, folder(), asked(text).ask)).toMatchObject({ ok: false, why: 'refused' });
    });

    it('the exact branch is found beside another', async () => {
        expect(await newestCommitAt(REPO, folder(), asked(`${MOVED}\trefs/heads/old/refs/heads/main\n${COMMIT}\trefs/heads/main\n`).ask)).toEqual({ ok: true, commit: COMMIT });
    });

    it.each(['git@git.example:team/web.git', 'ssh://git@git.example/team/web.git', 'ssh://git@git.example:2222/team/web.git'])('%s, the remote of a person who signs in with a key, is asked as it is', async (url) => {
        const { calls, ask } = asked(`${COMMIT}\trefs/heads/main\n`);
        expect(await newestCommitAt({ url, branch: 'main' }, folder(), ask)).toEqual({ ok: true, commit: COMMIT });
        expect(calls[0]!.args).toEqual(['ls-remote', '--', url, 'refs/heads/main']);
    });

    it.each([
        ['https://name:canary-word@git.example/team/web.git', 'https://git.example/team/web.git'], ['https://canary-word@git.example/team/web.git', 'https://git.example/team/web.git'],
        ['https://git.example/team/web.git?token=canary-word#canary-word', 'https://git.example/team/web.git'], ['https://git.example/team/web', 'https://git.example/team/web'],
        ['ssh://git:canary-word@git.example/a', null], ['git@-oProxyCommand=x:a', null], ['ssh://git@-oProxyCommand=x/a', null], ['ext::sh -c x', null], ['/srv/web.git', null],
    ])('%s stands in a plan as %s', (address, stands) => { expect(repositoryAt(address)).toBe(stands); });

    it.each([
        ['https://git.example/team/web', 'git@git.example:team/web.git', true], ['https://git.example/Team/Web.git', 'ssh://git@git.example:2222/team/web.git', true],
        ['https://git.example/team/web', 'git@git.example:team/web-2.git', false], ['https://git.example/team/web', 'git@other.example:team/web.git', false], ['https://git.example/team/web', null, false], ['https://git.example/team/web', 'ext::x', false],
    ])('%s is asked at the person\'s own address %s only when that is the same repository', (named, own, same) => { expect(asReached(named, own)).toBe(same ? own : named); });

    it.each(['http://git.example/a', 'ssh://git.example/a', 'git@-oProxyCommand=x:a', 'ext::sh -c x', '--upload-pack=x', 'file:///etc', 'https://name:canary-word@git.example/a', 'https://canary-word@git.example/a'])('%s is not asked, and is not repeated', async (url) => {
        const { calls, ask } = asked(`${COMMIT}\trefs/heads/main\n`);
        const reply = await newestCommitAt({ url, branch: 'main' }, folder(), ask);
        expect([reply.ok, calls.length]).toEqual([false, 0]);
        expect(JSON.stringify(reply)).not.toContain('canary');
    });

    it('git\'s own words do not come back', async () => {
        const reply = await newestCommitAt(REPO, folder(), asked(new Error('fatal: could not read from https://x:canary-word@git.example')).ask);
        expect(reply).toEqual({ ok: false, why: 'unreachable', reason: 'Genie could not read the branch at the repository.' });
    });
});

/** A real repository, made here: a main branch, and a commit beside it as of a pull request that is not merged. */
describe('whether a commit is on the branch (Tynn #875)', () => {
    const repository = () => {
        const dir = mkdtempSync(join(tmpdir(), 'deploy-on-branch-')); dirs.push(dir);
        const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@git.example', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
        const add = (text: string): string => { writeFileSync(join(dir, 'a.txt'), text); git('add', '--all'); git('commit', '--quiet', '-m', text); return git('rev-parse', 'HEAD'); };
        git('init', '--quiet', '--initial-branch=main');
        const first = add('first'), newest = add('newest');
        git('checkout', '--quiet', '-b', 'other', first);
        const beside = add('beside'); git('update-ref', 'refs/pull/7/head', beside); git('checkout', '--quiet', 'main');
        const env = { GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `url.${dir.replaceAll(/[\\]/g, '/')}.insteadOf`, GIT_CONFIG_VALUE_0: REPO.url, GIT_CONFIG_KEY_1: 'uploadpack.allowFilter', GIT_CONFIG_VALUE_1: 'true' };
        return { first, newest, beside, env };
    };
    it('the newest and an older one are, one beside it and one that is nowhere are not; nothing stays on this disk', async () => {
        const repo = repository(), at = folder(), on = (commit: string) => commitOnBranch(REPO, commit, at, undefined, repo.env);
        expect([await on(repo.newest), await on(repo.first), await on(repo.beside), await on(MOVED)]).toEqual(['branch', 'branch', 'not', 'not']);
        expect(existsSync(at) ? readdirSync(at) : []).toEqual([]);
    });
    it('it cannot be read, or there is no such branch: nobody knows', async () => {
        const repo = repository();
        expect(await commitOnBranch({ ...REPO, branch: 'gone' }, repo.first, folder(), undefined, repo.env)).toBe('unknown');
        expect(await commitOnBranch(REPO, repo.first, folder(), async () => { throw new Error('x'); })).toBe('unknown');
    });
    it.each([[{ url: 'https://x:y@git.example/a', branch: 'main' }, COMMIT], [{ url: 'ext::sh -c x', branch: 'main' }, COMMIT], [{ ...REPO, branch: 'a:refs/heads/b' }, COMMIT], [{ ...REPO, branch: '--upload-pack=x' }, COMMIT], [REPO, '--all']])('%j at %s: git is not asked', async (repo, commit) => {
        let asked = 0;
        expect([await commitOnBranch(repo, commit, folder(), async () => { asked++; return ''; }), asked]).toEqual(['unknown', 0]);
    });
});

describe('a deploy that names its branch', () => {
    type Doing = (s: ProviderSession, p: ApplyPorts) => Promise<unknown>;
    const deploy: Doing = (s) => s.http({ method: 'POST', url: 'https://api.cloud.example/deploys' });
    const step = (wanted: ProviderStep['with']): ProviderStep => ({ kind: 'deploy', resource: { kind: 'app', name: 'web', providerId: 'app-1' }, with: wanted, gives: [], price: { known: false, why: 'x', pricesUrl: 'https://cloud.example/pricing' } });
    const run = async (doing: Doing, newest: () => Reply<{ readonly commit: string }> = () => ({ ok: true, commit: COMMIT }), of = step({ commit: COMMIT, repo: REPO })) => {
        const sent: string[] = [], read: unknown[] = [];
        const sessions = new ProviderSessions({ markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch: (async (_url: string, init: RequestInit) => { sent.push(init.method!); return new Response('{}'); }) as unknown as typeof fetch });
        const adapter = {
            provider: 'digitalocean', hosts: ['api.cloud.example'], reads: [], ways: [{ how: 'key', allows: 'x', pageUrl: 'https://cloud.example', scopes: [], open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}) }) }],
            apply: async (s: ProviderSession, _step: ProviderStep, p: ApplyPorts) => { await doing(s, p); return { ok: true, state: 'done', made: null, requestId: null }; },
        } as unknown as ProviderAdapter;
        const ports: ApplyPorts = { secret: async () => '', operationKey: 'k', made: new Map(), newestCommit: async (repo) => { read.push(repo); return newest(); } };
        const done = await sessions.apply(adapter, { accountId: 'a', how: 'key', signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: 'a-key-of-no-use' }), write: async () => ({ ok: true }) } }, of, ports, new AbortController().signal);
        return { done, sent, read };
    };
    const look: Doing = (_s, p) => p.newestCommit(REPO);

    it('CONTROL: the branch is at the approved commit: it goes', async () => {
        const { done, sent, read } = await run(async (s, p) => { await look(s, p); await deploy(s, p); });
        expect([done.ok, sent, read]).toEqual([true, ['POST'], [REPO]]);
    });

    it('CONTROL: a provider that takes the commit names no branch, and nothing is looked at', async () => {
        const { done, sent, read } = await run(deploy, undefined, step({ commit: COMMIT }));
        expect([done.ok, sent, read]).toEqual([true, ['POST'], []]);
    });

    it.each<[string, Doing, ((() => Reply<{ readonly commit: string }>) | undefined)?, ProviderStep?]>([
        ['the branch has moved', async (s, p) => { await look(s, p); await deploy(s, p); }, () => ({ ok: true, commit: MOVED })],
        ['the repository did not answer', async (s, p) => { await look(s, p); await deploy(s, p); }, () => ({ ok: false, why: 'unreachable', reason: 'x' })],
        ['the adapter did not look', deploy],
        ['it looked at another branch', async (s, p) => { await p.newestCommit({ ...REPO, branch: 'next' }); await deploy(s, p); }],
        ['it looked at another repository', async (s, p) => { await p.newestCommit({ ...REPO, url: 'https://git.example/other' }); await deploy(s, p); }],
        ['the step names a branch and no commit', async (s, p) => { await look(s, p); await deploy(s, p); }, undefined, step({ repo: REPO })],
        ['the step\'s branch cannot be read', async (s, p) => { await look(s, p); await deploy(s, p); }, undefined, step({ commit: COMMIT, repo: { url: REPO.url } })],
    ])('%s: nothing is deployed', async (_what, doing, newest, of) => {
        const { done, sent } = await run(doing, newest, of);
        expect(done).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
        expect(sent).toEqual([]);
    });

    describe('making or changing a service that builds the branch at once', () => {
        const making = (kind: 'create' | 'update', wanted: ProviderStep['with']): ProviderStep => ({ ...step(wanted), kind });
        it.each(['create', 'update'] as const)('%s: it goes when the branch is at the approved commit, and not when it has moved', async (kind) => {
            const doing: Doing = async (s, p) => { await look(s, p); await deploy(s, p); };
            expect((await run(doing, undefined, making(kind, { commit: COMMIT, repo: REPO }))).sent).toEqual(['POST']);
            const moved = await run(doing, () => ({ ok: true, commit: MOVED }), making(kind, { commit: COMMIT, repo: REPO }));
            expect([moved.done.ok, moved.sent]).toEqual([false, []]);
            expect((await run(doing, undefined, making(kind, { repo: REPO }))).sent).toEqual([]);
        });
    });

    it('a later look that fails takes the earlier one back', async () => {
        let first = true;
        const { sent } = await run(async (s, p) => { await look(s, p); await look(s, p); await deploy(s, p); }, () => { const ok = first; first = false; return ok ? { ok: true, commit: COMMIT } : { ok: false, why: 'unreachable', reason: 'x' }; });
        expect(sent).toEqual([]);
    });

    it('the repository\'s "sign in again" is never the cloud account\'s', async () => {
        const said: unknown[] = [];
        await run(async (s, p) => { said.push(await look(s, p)); }, () => ({ ok: false, why: 'sign-in-again', reason: 'x' }));
        expect(said).toMatchObject([{ ok: false, why: 'refused' }]);
    });
});
