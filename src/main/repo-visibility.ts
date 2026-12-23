import type { RepoSeen } from '../core/compliance/consent.js';

export interface RepoVisibilityPorts {
    /** The addresses, as git would use them; null when git may not run there or did not answer. */
    readonly remotes: (dir: string) => Promise<readonly string[] | null>;
    readonly isPrivate: (owner: string, repo: string) => Promise<boolean | null>;
}

export const gitRemotes = async (_dir: string): Promise<readonly string[] | null> => null;
export const repoVisibility = async (_dir: string, _ports: RepoVisibilityPorts): Promise<RepoSeen> => ({ visibility: 'not_known', repo: '' });
