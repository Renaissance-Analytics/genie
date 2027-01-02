import { lstat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { PageRepo } from '../core/deploy-page.js';
import { repoAt, repositoryAt } from '../core/repo-address.js';
import { gitRead, submodulesIn } from './envelope-fs.js';

/**
 * THE REPOSITORIES OF A WORKSPACE, WITH WHERE EACH IS REACHED (Tynn #875). A workspace that has a `.gitmodules` is what stands in it, and its
 * own folder is none to deploy; else it is one itself. A `.gitmodules` that cannot be read, or that names none, is no reason to take the
 * folder's own instead: then nobody knows, and that is said. The branch is the repository's main one as its remote names it, never the one
 * that happens to be checked out while somebody works.
 */
/** `url` null: Genie does not read its address. */
export type WorkspaceRepo = PageRepo;
export type ReposRead = { readonly ok: true; readonly repos: readonly WorkspaceRepo[] } | { readonly ok: false; readonly reason: string };
export type ReadGit = (cwd: string, args: readonly string[]) => Promise<string | null>;

const no = (reason: string): ReposRead => ({ ok: false, reason });
/** Whether it is there. What is there and cannot be looked at is there. */
const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT');

/** An address as git reads it in `.gitmodules`: one that begins with ./ or ../ goes from the remote of the repository around it. Null: there is none to go from, or it leads off that host. */
export function submoduleAddress(address: string, around: string | null): string | null {
    if (!/^[.]{1,2}[/]/.test(address)) return repositoryAt(address);
    const from = around === null ? null : repositoryAt(around), at = from === null ? null : /^((?:https:[/][/][^/]+|ssh:[/][/][^/]+)[/]|[^/:]+:)(.*)$/i.exec(from);
    if (!at) return null;
    const path = at[2]!.split('/').filter((part) => part !== '');
    for (const part of address.split('/')) {
        if (part === '' || part === '.') continue;
        if (part !== '..') path.push(part);
        else if (path.pop() === undefined) return null;
    }
    return path.length === 0 ? null : repositoryAt(`${at[1]}${path.join('/')}`);
}

export async function workspaceRepos(folder: string, git: ReadGit = gitRead): Promise<ReposRead> {
    const said = async (dir: string, args: string[]): Promise<string | null> => (await git(dir, args).catch(() => null))?.trim() || null;
    const remote = (): Promise<string | null> => said(folder, ['config', '--get', 'remote.origin.url']);
    /** In a folder that is no repository of its own git answers for the one around it. */
    const branch = async (dir: string): Promise<string | null> => {
        const head = (await said(dir, ['rev-parse', '--show-prefix'])) === null ? await said(dir, ['rev-parse', '--abbrev-ref', 'origin/HEAD']) : null;
        return head?.startsWith('origin/') ? head.slice('origin/'.length) : null;
    };
    if (!(await isThere(join(folder, '.gitmodules')))) {
        const own = (await said(folder, ['rev-parse', '--show-prefix'])) === null ? await remote() : null;
        return { ok: true, repos: [{ name: basename(resolve(folder)), url: own === null ? null : repositoryAt(own), branch: await branch(folder) }] };
    }
    const listed = await git(folder, ['config', '-f', '.gitmodules', '--list']).catch(() => null);
    if (listed === null) return no('Genie could not read which repositories this workspace has: its file .gitmodules.');
    const inside = submodulesIn(listed);
    if (inside.length === 0) return no('The file .gitmodules of this workspace names no repository, so Genie does not know which are its own.');
    const around = inside.some((m) => m.url.startsWith('.')) ? await remote() : null;
    return { ok: true, repos: await Promise.all(inside.map(async (m) => ({ name: basename(m.path), url: submoduleAddress(m.url, around), branch: await branch(join(folder, ...m.path.split('/'))) }))) };
}

/** How the page names it: as the workspace has it, else by its own address and the end of it. */
export function repoNamed(repos: readonly PageRepo[], url: string): { readonly name: string; readonly url: string } {
    const mine = repoAt(repos, url);
    return { name: mine?.name ?? url.replace(/[/]+$/, '').replace(/[.]git$/, '').split(/[/:]/).at(-1)!, url: mine?.url ?? url };
}
