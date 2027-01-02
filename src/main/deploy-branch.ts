import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { branchProblem } from '../core/deploy-words.js';
import { repositoryAt, repositoryKey } from '../core/repo-address.js';
import type { Reply } from './deploy-provider.js';
import { GitDidNotAnswer, withinGitLimit } from './git-ports.js';

/**
 * THE NEWEST COMMIT OF A BRANCH, AT THE REPOSITORY ITSELF (Tynn #874). Some providers take no commit: they build the newest of the branch.
 * The person approved one commit, so the branch is read right before such a deploy, and nothing is deployed when it has moved.
 *
 * It is git with the person's own sign-in, and it never asks for one. It runs in a folder of Genie's own, so no workspace's git config is
 * read. A reason never holds the address or git's words, which may quote a password, and it is never "sign in again": that would be
 * said of the cloud account.
 */
export interface BranchAt { readonly url: string; readonly branch: string }
export type GitAsk = (args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }) => Promise<string>;

const withGit: GitAsk = (args, options) => withinGitLimit((limit) => new Promise<string>((resolve, reject) => {
    limit.git(args, { ...options, maxBuffer: 128 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
}));

const no = (why: 'refused' | 'unreachable', reason: string): Reply<{ readonly commit: string }> => ({ ok: false, why, reason });
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A provider names a repository by https, and the person may reach the same one only with a key: it is asked at the person's own address. */
export function asReached(address: string, own: string | null | undefined): string {
    const mine = own ? repositoryAt(own) : null;
    return mine !== null && repositoryKey(address) !== null && repositoryKey(mine) === repositoryKey(address) ? mine : address;
}

/** git with the person's own sign-in, which asks for none and reads no config of a workspace. ssh too: a person's own git config may send an https address there. Nothing else, so no helper program is started by an address. */
const quietly = (around: string): NodeJS.ProcessEnv => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_CEILING_DIRECTORIES: around });

/**
 * WHETHER A COMMIT IS ON THE BRANCH (Tynn #875). A host gives the commits of a pull request that nobody merged, and of a fork, by their
 * names too, so that it can be fetched says nothing. The commits of the branch are read, without any file where the host can leave those
 * out, and it is one of them or it is not. Nothing of it stays. `unknown`: it could not be read.
 */
export async function commitOnBranch(repo: BranchAt, commit: string, folder: string, ask: GitAsk = withGit, env: NodeJS.ProcessEnv = {}): Promise<'branch' | 'not' | 'unknown'> {
    if (repositoryAt(repo.url) !== repo.url || branchProblem(repo.branch) !== null || !COMMIT.test(commit)) return 'unknown';
    let cwd: string | null = null;
    try {
        await mkdir(folder, { recursive: true });
        cwd = await mkdtemp(join(folder, 'look-'));
        const git = (args: readonly string[]): Promise<string> => ask(args, { cwd: cwd!, env: { ...quietly(folder), ...env } });
        await git(['init', '--quiet', '--bare', '--template=', '.']);
        await git(['config', 'remote.origin.url', repo.url]);
        await git(['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--filter=tree:0', 'origin', `+refs/heads/${repo.branch}:refs/heads/look`]);
        return (await git(['rev-list', 'refs/heads/look'])).split('\n').some((line) => line.trim() === commit) ? 'branch' : 'not';
    } catch {
        return 'unknown';
    } finally {
        if (cwd !== null) await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    }
}

export async function newestCommitAt(repo: BranchAt, folder: string, ask: GitAsk = withGit): Promise<Reply<{ readonly commit: string }>> {
    // Only an address that is already without a sign-in: one that holds it was not made ready for a plan.
    if (repositoryAt(repo.url) !== repo.url) return no('refused', 'The repository has no address that Genie can read.');
    const ref = `refs/heads/${repo.branch}`;
    let text: string;
    try {
        await mkdir(folder, { recursive: true });
        text = await ask(['ls-remote', '--', repo.url, ref], { cwd: folder, env: quietly(dirname(folder)) });
    } catch (error) {
        return no('unreachable', error instanceof GitDidNotAnswer ? 'The repository did not answer.' : 'Genie could not read the branch at the repository.');
    }
    // git takes the name as a pattern, so only the line of exactly this branch counts.
    const found = text.split('\n').map((line) => line.trim().split('\t')).filter(([, name]) => name === ref).map(([commit]) => commit ?? '');
    return found.length === 1 && COMMIT.test(found[0]!) ? { ok: true, commit: found[0]! } : no('refused', 'The branch is not at the repository.');
}
