import { STACK_FILES, stackOf, type Stack } from '../core/deploy-stack.js';
import { repositoryAt } from '../core/repo-address.js';
import { atCommit, readBlobs, treeOf, type RunGit } from './deploy-keys.js';
import type { Failure, Reply } from './deploy-provider.js';
import { GitDidNotAnswer } from './git-ports.js';

/** A repository's own files, read at the commit that would be deployed (Tynn #882). Only the few that tell what it is, and none that is large. */
const LARGEST = 256 * 1024;
const no = (why: Failure['why'], reason: string): Failure => ({ ok: false, why, reason });

export interface SourceOf { readonly url: string; readonly commit: string; /** Only this folder of it, from there. Null: all of it. */ readonly folder: string | null }
/** Null is all of it. Never a way out of it, and no word that git could read as an option. */
const folderInRepository = (folder: string | null): boolean => folder === null || !(!/^[^/\\:-][^\\:]*$/.test(folder) || folder.split('/').some((part) => part === '' || part === '.' || part === '..'));

export async function stackAt(place: string, { url, commit, folder }: SourceOf, { run, env }: { readonly run?: RunGit; readonly env?: NodeJS.ProcessEnv } = {}): Promise<Reply<{ readonly stack: Stack }>> {
    if (repositoryAt(url) !== url) return no('refused', 'The repository has no address that Genie can read.');
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return no('refused', 'The commit is not known in full.');
    if (!folderInRepository(folder)) return no('refused', 'This is no folder of a repository.');
    const under = folder === null ? '' : `${folder}/`, wanted = new Set(STACK_FILES.map((file) => `${under}${file}`));
    try {
        return await atCommit<Reply<{ readonly stack: Stack }>>(place, { url, commit }, async (at) => {
            const tree = await at.git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit, ...(folder === null ? [] : ['--', under])]);
            if (tree === '') return no('refused', folder === null ? 'This commit has no files.' : `There is no folder ${folder} in this commit.`);
            const files: Record<string, string> = {};
            await readBlobs(at, treeOf(tree).blobs.filter((b) => wanted.has(b.file) && b.size <= LARGEST), ({ file }, text) => { files[file.slice(under.length)] = text; });
            return { ok: true, stack: stackOf(files) };
        }, run, env);
    } catch (error) {
        // git's own words may quote an address with a password.
        return no('unreachable', error instanceof GitDidNotAnswer ? 'Reading the repository took too long. Try again.' : 'Genie could not read this commit at the repository.');
    }
}
