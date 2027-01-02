import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoAt } from '../src/core/repo-address.js';
import { submoduleAddress, workspaceRepos, type WorkspaceRepo } from '../src/main/workspace-repos.js';

/** WHICH REPOSITORIES AN AGENT MAY BRING (Tynn #875): Genie reads them with the person's git sign-in. The folders are real, and so is git. */
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@git.example', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const ENVELOPE = 'https://git.example/team/envelope.git', WEB = 'https://git.example/team/web.git', API = 'https://git.example/team/api.git';

/** A repository with this remote, whose main branch there is `main` while `work` is checked out. */
function repository(dir: string, url: string | null, main = 'main'): string {
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '--quiet', '-b', 'work'); git(dir, 'commit', '--quiet', '--allow-empty', '-m', 'x');
    if (url === null) return dir;
    git(dir, 'remote', 'add', 'origin', url); git(dir, 'update-ref', `refs/remotes/origin/${main}`, 'HEAD'); git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${main}`);
    return dir;
}
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'workspace-repos-')); dirs.push(dir); return dir; };
const modules = (all: Readonly<Record<string, string>>): string => Object.entries(all).map(([path, url]) => `[submodule "${path}"]\n\tpath = ${path}\n\turl = ${url}\n`).join('');
function envelope(text: string, url: string | null = ENVELOPE): string {
    const dir = repository(folder(), url);
    writeFileSync(join(dir, '.gitmodules'), text);
    return dir;
}
const read = async (dir: string): Promise<readonly WorkspaceRepo[]> => { const done = await workspaceRepos(dir); if (!done.ok) throw new Error(done.reason); return done.repos; };

describe('the repositories of a workspace', () => {
    it('an envelope: its submodules, each with its own main branch, and not its own folder', async () => {
        const dir = envelope(modules({ 'repos/web': WEB, 'repos/api': API }));
        repository(join(dir, 'repos', 'web'), WEB); repository(join(dir, 'repos', 'api'), API, 'trunk');
        const repos = await read(dir);
        expect(repos).toEqual([{ name: 'api', url: API, branch: 'trunk' }, { name: 'web', url: WEB, branch: 'main' }]);
        expect([repoAt(repos, ENVELOPE), repoAt(repos, 'git@git.example:team/web.git')?.name]).toEqual([null, 'web']);
    });
    it('one repository: itself', async () => {
        const dir = repository(folder(), WEB);
        expect(await read(dir)).toEqual([{ name: basename(dir), url: WEB, branch: 'main' }]);
    });
    it('a folder inside another repository is none itself: the remote of the one around it is not its own', async () => {
        const dir = join(repository(folder(), ENVELOPE), 'notes'); mkdirSync(dir);
        expect(await read(dir)).toEqual([{ name: 'notes', url: null, branch: null }]);
    });
    it('a member that is not checked out has its address, and no branch of the envelope', async () => {
        const dir = envelope(modules({ 'repos/web': WEB })); mkdirSync(join(dir, 'repos', 'web'), { recursive: true });
        expect(await read(dir)).toEqual([{ name: 'web', url: WEB, branch: null }]);
        rmSync(join(dir, 'repos'), { recursive: true });
        expect(await read(dir)).toEqual([{ name: 'web', url: WEB, branch: null }]);
    });
    it('a .gitmodules that cannot be read: nobody knows, and that is said', async () => {
        const broken = envelope('[submodule "repos/web"\n\turl'), dir = repository(folder(), ENVELOPE); mkdirSync(join(dir, '.gitmodules'));
        for (const at of [broken, dir]) expect(await workspaceRepos(at)).toEqual({ ok: false, reason: 'Genie could not read which repositories this workspace has: its file .gitmodules.' });
    });
    it.each([['empty', ''], ['with something else', '[core]\n\tx = 1\n']])('a .gitmodules that is there and names nothing (%s) is no reason to take the folder\'s own', async (_what, text) => {
        expect(await workspaceRepos(envelope(text))).toEqual({ ok: false, reason: 'The file .gitmodules of this workspace names no repository, so Genie does not know which are its own.' });
    });
    it('a sign-in in an address is not in what comes out', async () => {
        const own = await read(repository(folder(), 'https://x:canary-of-git@git.example/team/web.git')), inside = await read(envelope(modules({ 'repos/web': 'https://x:canary-of-git@git.example/team/web.git' })));
        expect([own[0]!.url, inside[0]!.url]).toEqual([WEB, WEB]);
        expect(JSON.stringify([own, inside])).not.toContain('canary');
    });
    it('an address that is relative goes from the remote of the envelope, as git has it', async () => {
        expect((await read(envelope(modules({ web: '../web.git', docs: './docs' })))).map((r) => r.url)).toEqual([`${ENVELOPE}/docs`, WEB]);
        expect((await read(envelope(modules({ web: '../web.git' }), 'git@git.example:team/envelope.git')))[0]!.url).toBe('git@git.example:team/web.git');
        expect((await read(envelope(modules({ web: '../web.git' }), null)))[0]!.url).toBeNull();
    });
});

it.each([
    ['../web.git', ENVELOPE, WEB], ['../../else/web.git', ENVELOPE, 'https://git.example/else/web.git'], ['../../../x.git', ENVELOPE, null], ['../../../../x.example/web.git', ENVELOPE, null], ['../..', ENVELOPE, null],
    ['../web.git', 'ssh://git@git.example:22/team/envelope', 'ssh://git@git.example:22/team/web.git'], ['../web.git', 'https://x:canary@git.example/team/envelope.git', WEB], ['../web.git', '/srv/envelope', null], ['/srv/web.git', ENVELOPE, null], [API, null, API],
] as const)('the address %s from %s is %s', (address, around, is) => { expect(submoduleAddress(address, around)).toBe(is); });
