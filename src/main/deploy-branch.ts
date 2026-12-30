import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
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
    limit.git(args, { ...options, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
}));

const no = (why: 'refused' | 'unreachable', reason: string): Reply<{ readonly commit: string }> => ({ ok: false, why, reason });
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** `git@host:team/web.git` and `ssh://git@host/team/web.git`: the usual remote of a person who signs in with a key. No password can stand in it. */
const BY_KEY = /^(?:[a-z][a-z0-9_-]*@[a-z0-9][a-z0-9.-]*:(?![/:])|ssh:[/][/][a-z][a-z0-9_-]*@[a-z0-9][a-z0-9.-]*(?::[0-9]+)?[/])[^:@\s]+$/i;
/** The address as it may stand in a plan: without a sign-in, for a plan is shown and written down. Null: Genie does not read such an address. */
export function repositoryAt(address: string): string | null {
    if (BY_KEY.test(address)) return address;
    let url: URL;
    try { url = new URL(address); } catch { return null; }
    if (url.protocol !== 'https:') return null;
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return url.href;
}

/** Host and path, however it is reached: one for all the addresses of one repository. Null: Genie does not read such an address. */
export function repositoryKey(address: string): string | null {
    const at = repositoryAt(address), m = at === null ? null : /^(?:https:[/][/]|ssh:[/][/][^@]+@|[^@/]+@)([^/:]+)(?::[0-9]+(?=[/]))?[/:](.+?)(?:[.]git)?[/]?$/.exec(at);
    return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}
/** A provider names a repository by https, and the person may reach the same one only with a key: it is asked at the person's own address. */
export function asReached(address: string, own: string | null | undefined): string {
    const mine = own ? repositoryAt(own) : null;
    return mine !== null && repositoryKey(address) !== null && repositoryKey(mine) === repositoryKey(address) ? mine : address;
}

export async function newestCommitAt(repo: BranchAt, folder: string, ask: GitAsk = withGit): Promise<Reply<{ readonly commit: string }>> {
    // Only an address that is already without a sign-in: one that holds it was not made ready for a plan.
    if (repositoryAt(repo.url) !== repo.url) return no('refused', 'The repository has no address that Genie can read.');
    const ref = `refs/heads/${repo.branch}`;
    let text: string;
    try {
        await mkdir(folder, { recursive: true });
        // ssh too: a person's own git config may send an https address there. Nothing else, so no helper program is started by an address.
        text = await ask(['ls-remote', '--', repo.url, ref], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_CEILING_DIRECTORIES: dirname(folder) } });
    } catch (error) {
        return no('unreachable', error instanceof GitDidNotAnswer ? 'The repository did not answer.' : 'Genie could not read the branch at the repository.');
    }
    // git takes the name as a pattern, so only the line of exactly this branch counts.
    const found = text.split('\n').map((line) => line.trim().split('\t')).filter(([, name]) => name === ref).map(([commit]) => commit ?? '');
    return found.length === 1 && COMMIT.test(found[0]!) ? { ok: true, commit: found[0]! } : no('refused', 'The branch is not at the repository.');
}
