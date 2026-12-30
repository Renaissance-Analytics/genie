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

export async function newestCommitAt(repo: BranchAt, folder: string, ask: GitAsk = withGit): Promise<Reply<{ readonly commit: string }>> {
    let url: URL;
    try { url = new URL(repo.url); } catch { return no('refused', 'The repository has no address that Genie can read.'); }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return no('refused', 'The repository\'s address is not plain https.');
    const ref = `refs/heads/${repo.branch}`;
    let text: string;
    try {
        await mkdir(folder, { recursive: true });
        // ssh too: a person's own git config may send an https address there. Nothing else, so no helper program is started by an address.
        text = await ask(['ls-remote', '--', url.href, ref], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_CEILING_DIRECTORIES: dirname(folder) } });
    } catch (error) {
        return no('unreachable', error instanceof GitDidNotAnswer ? 'The repository did not answer.' : 'Genie could not read the branch at the repository.');
    }
    // git takes the name as a pattern, so only the line of exactly this branch counts.
    const found = text.split('\n').map((line) => line.trim().split('\t')).filter(([, name]) => name === ref).map(([commit]) => commit ?? '');
    return found.length === 1 && COMMIT.test(found[0]!) ? { ok: true, commit: found[0]! } : no('refused', 'The branch is not at the repository.');
}
