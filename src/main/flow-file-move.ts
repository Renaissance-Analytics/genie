import { existsSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { planFileMove } from '../core/file-trigger.js';
import { namesGitFolder } from '../core/git-folder.js';
import type { FlowPorts } from './flow-executors.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * `genie/file_move`, for real (genie#1204 item 5): a file into a folder of the same workspace — no shell, the folder
 * created when missing, nothing ever overwritten (`name (2).ext`), nothing outside the workspace (core/file-trigger.ts
 * `planFileMove`). The destination is announced to the file source BEFORE the move (`expectArrival`), so the move's
 * own arrival is not a new addition — a "move big files to .untracked" flow must not chase its own tail.
 *
 * THE FOLDER, AS IT IS ON DISK (Tynn #832; `openFolder`): after links it is still inside the workspace, and it is not Git's own
 * folder, whatever that is called. Looked at before anything is made, and again once the folder is there.
 */
export interface FileMoverDeps {
    /** The workspace's folder, or null when it is not registered. */
    readonly workspacePath: (workspaceId: string) => string | null;
    readonly expectArrival: (absPath: string) => void;
}

/** A repo's or a bare repo's git folder (HEAD, objects, refs), or a worktree's (HEAD, commondir), by what is in it. */
function isGitDir(dir: string): boolean {
    const has = (name: string) => existsSync(join(dir, name));
    return has('HEAD') && ((has('objects') && has('refs')) || has('commondir'));
}

/** `folder` (absolute, inside `root` as written) may take a file; throws, in words, when it may not. */
function openFolder(root: string, folder: string, given: string): void {
    confinePathSync(root, folder, 'nothing was moved', { allowRoot: true });
    // The nearest folder that is there, by its real name: links followed, letter case and short names as the disk has them.
    let there = folder;
    while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
    const realRoot = realpathSync.native(root);
    let real = realpathSync.native(there);
    let git = namesGitFolder(relative(realRoot, real));
    for (; !git && relative(realRoot, real) !== '' && dirname(real) !== real; real = dirname(real)) git = isGitDir(real);
    if (git) throw new Error(`${given} is inside Git’s own folder; Genie moves no file there. Nothing was moved`);
}

export function fileMover(deps: FileMoverDeps): NonNullable<FlowPorts['moveFile']> {
    return async (workspaceId, from, toFolder) => {
        const root = deps.workspacePath(workspaceId);
        if (root === null) throw new Error(`workspace ${workspaceId} is not registered here; nothing was moved`);
        const plan = planFileMove(root, from, toFolder, existsSync);
        if (!plan.ok) throw new Error(plan.reason);
        const folder = resolve(root, toFolder);
        openFolder(root, folder, toFolder);
        // The file as the plan read it: inside the workspace. A name relative to the workspace (a manual flow's "File"
        // setting) is the workspace's file — never one relative to wherever Genie's own process happens to be.
        const source = resolve(root, from);
        if (plan.dest === null) return { from: source, to: null };
        if (!existsSync(source)) throw new Error(`${from} is no longer there; nothing was moved`);
        await mkdir(folder, { recursive: true });
        openFolder(root, folder, toFolder);
        deps.expectArrival(plan.dest);
        try {
            await rename(source, plan.dest);
        } catch (error) {
            // Another volume inside the workspace (a mount): copy, then remove the original — never the other way round.
            if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
            await copyFile(source, plan.dest);
            await unlink(source);
        }
        return { from: source, to: plan.dest };
    };
}
