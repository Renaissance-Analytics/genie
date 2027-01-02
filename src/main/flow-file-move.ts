import { constants, lstatSync, renameSync } from 'node:fs';
import { copyFile, mkdir, unlink } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { planFileMove } from '../core/file-trigger.js';
import type { FlowPorts } from './flow-executors.js';
import { mainHomes, openFolder, PlacedFiles, type AgentHomes } from './placed-file.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * `genie/file_move`, for real (genie#1204 item 5): ONE FILE into a folder of the same workspace — no shell, the folder
 * created when missing, nothing ever overwritten (`name (2).ext`), nothing outside the workspace (core/file-trigger.ts
 * `planFileMove`). The destination is announced to the file source BEFORE the move (`expectArrival`), so the move's
 * own arrival is not a new addition — a "move big files to .untracked" flow must not chase its own tail.
 *
 * THE FOLDER, AS IT IS ON DISK (Tynn #832): after links it is still inside the workspace, and it is not Git's own folder,
 * whatever that is called, nor a place something is started or configured from (Tynn #1145; placed-file.ts for both). Looked at
 * before anything is made, and again once the folder is there; so is the file's own new place. The free name and the file itself
 * are looked at once more right before the move, with nothing in between.
 */
export interface FileMoverDeps {
    /** The workspace's folder, or null when it is not registered. */
    readonly workspacePath: (workspaceId: string) => string | null;
    readonly expectArrival: (absPath: string) => void;
    /** The folders of every account of this Genie; the main accounts' when absent. */
    readonly agentHomes?: () => AgentHomes;
}

/** How often a name that was free and is taken by another program is looked for again. */
const TRIES = 20;

/** Whether the name is taken: by a link that leads nowhere too. */
function taken(path: string): boolean {
    try { lstatSync(path); return true; } catch { return false; }
}

/** Only a file is moved, and one of the workspace after links: what a folder holds, or a link leads to, is judged by no name. */
function demandFile(root: string, source: string, given: string): void {
    let found;
    try { found = lstatSync(source); } catch { throw new Error(`${given} is no longer there; nothing was moved`); }
    if (!found.isFile()) throw new Error(`${given} is ${found.isDirectory() ? 'a folder' : found.isSymbolicLink() ? 'a link' : 'no ordinary file'}; this step moves one file. Choose a file, or move ${found.isDirectory() ? 'the folder' : 'it'} yourself. Nothing was moved`);
    confinePathSync(root, given, 'choose a file of the workspace. Nothing was moved');
}

export function fileMover(deps: FileMoverDeps): NonNullable<FlowPorts['moveFile']> {
    return async (workspaceId, from, toFolder) => {
        const root = deps.workspacePath(workspaceId);
        if (root === null) throw new Error(`workspace ${workspaceId} is not registered here; nothing was moved`);
        const freePlace = (): string | null => {
            const plan = planFileMove(root, from, toFolder, taken);
            if (!plan.ok) throw new Error(plan.reason);
            return plan.dest;
        };
        let dest = freePlace();
        const folder = resolve(root, toFolder);
        openFolder(root, folder, toFolder);
        // The file as the plan read it: inside the workspace. A name relative to the workspace (a manual flow's "File"
        // setting) is the workspace's file — never one relative to wherever Genie's own process happens to be.
        const source = resolve(root, from);
        if (dest === null) return { from: source, to: null };
        demandFile(root, source, from);
        const places = await PlacedFiles.into(root, [folder], (deps.agentHomes ?? mainHomes)());
        const checkPlace = async (at: string): Promise<void> => {
            const no = await places.refusal(at);
            if (no !== null) throw new Error(`${toFolder}/${basename(at)}: ${no.why} Genie moves no file there. ${no.instead} Nothing was moved`);
        };
        await checkPlace(dest);
        await mkdir(folder, { recursive: true });
        for (let n = 0; n < TRIES; n++) {
            await checkPlace(dest);
            // From here to the move nothing waits.
            openFolder(root, folder, toFolder);
            demandFile(root, source, from);
            const free = freePlace();
            if (free === null) return { from: source, to: null };
            if (free !== dest) { dest = free; continue; }
            deps.expectArrival(dest);
            try {
                renameSync(source, dest);
                return { from: source, to: dest };
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
            }
            // Another volume inside the workspace (a mount): copy, then remove the original — never the other way round. The copy
            // makes a new file or none: a name taken meanwhile is left as it is.
            try { await copyFile(source, dest, constants.COPYFILE_EXCL); } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
                throw error;
            }
            await unlink(source);
            return { from: source, to: dest };
        }
        throw new Error(`Another program keeps making files called like ${basename(source)} in ${toFolder}. Try again when it has finished. Nothing was moved`);
    };
}
