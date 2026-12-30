import { basename, join, resolve } from 'node:path';
import type { PageRepo } from '../core/deploy-page.js';
import { repositoryAt, repositoryKey } from './deploy-branch.js';
import { declaredSubmodules, gitRead } from './envelope-fs.js';

/**
 * THE REPOSITORIES OF A WORKSPACE, WITH WHERE EACH IS REACHED (Tynn #883). A workspace that has repositories in it is those, and its own
 * folder is none to deploy; else it is one itself. The branch is the repository's main one as its remote names it, never the one that
 * happens to be checked out while somebody works.
 */
export type ReadGit = (cwd: string, args: readonly string[]) => Promise<string | null>;

export async function workspaceRepos(folder: string, git: ReadGit = gitRead, members: typeof declaredSubmodules = declaredSubmodules): Promise<PageRepo[]> {
    const one = async (dir: string, name: string, declared: string | null): Promise<PageRepo> => {
        const said = async (args: string[]): Promise<string | null> => (await git(dir, args).catch(() => null))?.trim() || null;
        const origin = declared ?? await said(['config', '--get', 'remote.origin.url']);
        // One that is not checked out has no git of its own: git would answer there for the folder around it.
        const itsOwn = declared === null || (await said(['rev-parse', '--show-prefix'])) === null, head = itsOwn ? await said(['rev-parse', '--abbrev-ref', 'origin/HEAD']) : null;
        return { name, url: origin === null ? null : repositoryAt(origin), branch: head === null || !head.startsWith('origin/') ? null : head.slice('origin/'.length) };
    };
    const inside = await members(folder);
    if (inside.length === 0) return [await one(folder, basename(resolve(folder)), null)];
    return Promise.all(inside.map((m) => one(join(folder, ...m.path.split('/')), basename(m.path), m.url)));
}

/** The workspace's repository at this address, however the address is spelled. */
export const repoAt = (repos: readonly PageRepo[], url: string): PageRepo | null => { const key = repositoryKey(url); return repos.find((r) => r.url !== null && key !== null && repositoryKey(r.url) === key) ?? null; };
/** How the page names it: as the workspace has it, else by its own address and the end of it. */
export function repoNamed(repos: readonly PageRepo[], url: string): { readonly name: string; readonly url: string } {
    const mine = repoAt(repos, url);
    return { name: mine?.name ?? url.replace(/[/]+$/, '').replace(/[.]git$/, '').split(/[/:]/).at(-1)!, url: mine?.url ?? url };
}
