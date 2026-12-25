import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gitCommit, gitFirstCommit, gitInit } from './git-ports.js';
import { readPersonsJson, writePersonsJson } from './persons-json.js';
import type { WorkspaceOpsPorts } from './workspace-ops-host.js';

/**
 * THE REAL FILESYSTEM THE WORKSPACE OPS WRITE THROUGH (§6.1). main.ts hands these to workspace-ops-host as they are, and
 * the first-commit test drives createWorkspace through the SAME functions against a real folder and a real git — so what
 * the test measures is what the app runs, not a copy of it. The clone and the submodule add are not here: they need the
 * GitHub sign-in, which main.ts owns.
 */
export function nodeWorkspaceFs(): Omit<WorkspaceOpsPorts['fs'], 'gitClone' | 'gitAddSubmodule'> {
    return {
        exists: async (p) => { try { return (await stat(p)).isDirectory(); } catch { return false; } },
        entries: (p) => readdir(p),
        // `project.json` lies directly in the workspace.
        readJson: readPersonsJson,
        writeJson: (p, value, was) => writePersonsJson(dirname(p), p, value, was),
        // Only ever the first files of a new workspace: one that is there already is not written over.
        writeText: (p, text) => writeFile(p, text, { encoding: 'utf8', flag: 'wx' }),
        mkdir: (p) => mkdir(p, { recursive: true }).then(() => {}),
        gitInit,
        gitFirstCommit,
        gitCommit,
    };
}
