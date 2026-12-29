import { mkdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * THE FOLDERS INSIDE A WORKSPACE, NEVER ITS OWN (Tynn #1490). `dir` and what is missing above it are made, as a recursive `mkdir` does,
 * but only below `root`. With the workspace's folder gone (moved, renamed, its drive away) the first step fails with the system's own
 * "not there". Asked beforehand it would not hold: the folder can go in between. A folder made in its place would look as if the
 * workspace were there, and "Locate folder" would be gone.
 */
export async function makeFolders(root: string, dir: string): Promise<void> {
    let at = resolve(root);
    const below = relative(at, resolve(dir));
    if (below === '') return;
    if (below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) throw new Error(`${dir} is not inside ${root}; no folder was made`);
    for (const part of below.split(sep)) {
        at = join(at, part);
        try { await mkdir(at); } catch (error) {
            if (!(await stat(at).then((s) => s.isDirectory(), () => false))) throw error;
        }
    }
}
