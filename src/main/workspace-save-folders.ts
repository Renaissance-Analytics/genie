import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * THE FOLDERS A SAVE WRITES INTO (Tynn #1262): `.flows`, `.processes` and `.genie`, each directly in the workspace. A workspace
 * that never had one gets it on its first save. One that is a LINK is refused, wherever it leads: a repo can bring a link,
 * and a save through it would write outside the workspace.
 */
export interface SaveFolders {
    /** Why files cannot be saved in `<workspace>/<folder>`, or null: it is a real folder, or it is not there yet. Changes nothing. */
    folderProblem(workspacePath: string, folder: string): Promise<string | null>;
    /** Make `<workspace>/<folder>` when it is not there. Throws the disk's own error. */
    makeFolder(workspacePath: string, folder: string): Promise<void>;
}

export function nodeSaveFolders(): SaveFolders {
    return {
        async folderProblem(workspacePath, folder) {
            // `lstat`: the link itself, not what it leads to. A Windows junction counts as a link here.
            const there = await lstat(join(workspacePath, folder)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
            if (there === null || there.isDirectory()) return null;
            return there.isSymbolicLink()
                ? `${folder} in this workspace is a link, and Genie never saves through a link. Put a real folder there, then save again.`
                : `${folder} in this workspace is a file, and Genie needs a folder of that name. Rename the file, then save again.`;
        },
        async makeFolder(workspacePath, folder) {
            // Not recursive: only this folder is made, never the workspace itself.
            await mkdir(join(workspacePath, folder)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
        },
    };
}
