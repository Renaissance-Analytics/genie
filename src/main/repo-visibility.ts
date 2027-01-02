import { createHash } from 'node:crypto';
import type { RepoSeen } from '../core/compliance/consent.js';
import { githubRepoOf } from '../core/github.js';
import { resolveProgram } from '../core/program-lookup.js';
import { gitArgs } from './git-read-policy.js';
import { execFileRunner } from './toolchain-runner.js';

/**
 * WHETHER A REPO IS PUBLIC (Tynn #511): GitHub's answer, on the sign-in Genie has, about every place this repo is fetched
 * from or pushed to. One that is public makes it public; all of them private makes it private. No remote yet, a host that
 * is not GitHub, no sign-in, a repo the sign-in does not see: not known, which whoever asks treats as public. Asked anew
 * each time, so a repo that turned public is seen at the next write.
 */
export interface RepoVisibilityPorts {
    /** The addresses, as git would use them; null when git may not run there or did not answer. */
    readonly remotes: (dir: string) => Promise<readonly string[] | null>;
    readonly isPrivate: (owner: string, repo: string) => Promise<boolean | null>;
}

/** `git remote -v` runs nothing and applies the config's `insteadOf`, so these are the addresses a push really goes to. */
export async function gitRemotes(dir: string): Promise<readonly string[] | null> {
    const given = await gitArgs(dir, ['remote', '-v']).catch(() => null);
    if (!given) return null;
    const r = await execFileRunner(resolveProgram('git'), given[0], { cwd: dir, timeoutMs: 10_000 }).catch(() => null);
    if (r?.exitCode !== 0) return null;
    return [...new Set(r.stdout.split(/\r?\n/).filter((l) => l !== '').map((l) => l.replace(/^[^\t]*\t/, '').replace(/ \((?:fetch|push)\)(?: \[[^\]]*\])?$/, '')))].sort();
}

export async function repoVisibility(dir: string, ports: RepoVisibilityPorts): Promise<RepoSeen> {
    const remotes = await ports.remotes(dir);
    // A digest: an address can carry a token.
    const repo = createHash('sha256').update(JSON.stringify(remotes)).digest('hex');
    if (remotes === null || remotes.length === 0) return { visibility: 'not_known', repo };
    const answers = await Promise.all(remotes.map(async (url) => {
        const at = githubRepoOf(url);
        return at === null ? null : ports.isPrivate(at.owner, at.repo).catch(() => null);
    }));
    return { visibility: answers.includes(false) ? 'public' : answers.every((a) => a === true) ? 'private' : 'not_known', repo };
}
