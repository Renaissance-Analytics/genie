import { copyFile, lstat, readdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { AgentFilesHealth, AgentFilesStep, SyncSource } from '../core/agent-files-health.js';
import type { WorkTracking } from '../core/genie-protocol.js';
import { writeAgentGitignore } from './agent-gitignore.js';
import { ensureEnvelopeDirty, nodeDirtyFs } from './envelope-dirty.js';
import { writeAgentRouters } from './agent-routers.js';
import { writeAgentSkills } from './agent-skills.js';
import { writeAgentProtocol } from './config-sync-targets.js';
import { CHANGE_TRIES, ChangedMeanwhile, inTurn, readPersonsFile, replacePersonsFile, saidInWords, type Seen } from './persons-file.js';
import type { SettingsStore } from './settings-store.js';
import { makeFolders } from './workspace-folder.js';

const NOTHING: Seen = { bytes: null, text: null };
/** `otherwise` where there is nothing at the path; what cannot be looked at is thrown, never taken for nothing (Tynn #1307). */
const whereThereIs = async <T>(look: () => Promise<T>, otherwise: T): Promise<T> => {
    try { return await look(); } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return otherwise;
        throw error;
    }
};

/**
 * The files of one step. What lies directly in the workspace (AGENTS.md, CLAUDE.md, RULES.md) is the person's: read and replaced as
 * persons-file.ts says, and known by what this step read of it. The rest, under `.agents` and `.claude`, is Genie's own: written as it
 * always was, and what the system refuses is said in the same words (Tynn #1308).
 */
function nodeFs(workspacePath: string, touched: (path: string) => void) {
    const seen = new Map<string, Seen>();
    const persons = (p: string): boolean => resolve(dirname(p)) === resolve(workspacePath);
    const look = <T>(p: string, run: () => Promise<T>, otherwise: T): Promise<T> => saidInWords('read', p, () => whereThereIs(run, otherwise));
    const isFolder = (p: string) => look(p, async () => (await stat(p)).isDirectory(), false);
    return {
        read: async (p: string) => {
            if (!persons(p)) return look<string | null>(p, () => readFile(p, 'utf8'), null);
            const found = await readPersonsFile(p);
            seen.set(p, found);
            return found.text;
        },
        write: async (p: string, text: string) => {
            if (persons(p)) await replacePersonsFile(workspacePath, p, seen.get(p) ?? NOTHING, text);
            else await saidInWords('written', p, async () => { await makeFolders(workspacePath, dirname(p)); await writeFile(p, text, 'utf8'); });
            touched(p);
        },
        copy: async (from: string, to: string) => {
            await saidInWords('written', to, () => makeFolders(workspacePath, dirname(to)));
            // One call reads one file and writes the other, and does not say which failed: only a disk that takes nothing is about the copy.
            await copyFile(from, to).catch((error: NodeJS.ErrnoException) => {
                const full = ['ENOSPC', 'EDQUOT', 'EROFS'].includes(error.code ?? '');
                return saidInWords(full ? 'written' : 'read', full ? to : from, () => Promise.reject(error));
            });
            touched(to);
        },
        remove: async (p: string) => { if (await saidInWords('written', p, () => whereThereIs(async () => { await unlink(p); return true; }, false))) touched(p); },
        unlink: async (p: string) => { await saidInWords('written', p, () => unlink(p)); touched(p); },
        list: async (d: string) => ((await isFolder(d)) ? saidInWords('read', d, () => readdir(d)) : []),
        removeDir: async (d: string) => { try { await rmdir(d); } catch { /* not empty or not there: left as it is */ } },
        isFolder,
        isSymlink: (p: string) => look(p, async () => (await lstat(p)).isSymbolicLink(), false),
        exists: (p: string) => look(p, async () => { await lstat(p); return true; }, false),
    };
}

/** The step from its start again, on what the person just wrote; a few times, then their file is left alone. */
async function onWhatIsThere(step: () => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
        try { return await step(); } catch (error) { if (!(error instanceof ChangedMeanwhile) || attempt >= CHANGE_TRIES) throw error; }
    }
}

/** The same canonical file writers used by composition, guarded by the host's own trust verdict. */
export function featureWorkspaceFiles(deps: { mayWriteInto(folder: string, source: SyncSource): Promise<boolean>; settings: Pick<SettingsStore, 'snapshot'>;
    health: AgentFilesHealth; tools(): readonly { name: string; description: string }[]; tracking(): WorkTracking;
    /** Of a workspace: the files Genie's entry could not be written into (host-workspace-files.ts configAgain). */ notWritten?(folder: string): readonly { readonly file: string; readonly why: string }[] }) {
    const { mayWriteInto, settings, health: agentFiles } = deps;
    return {
        /** One at a time for a workspace: opening it and "Sync now" rewrite the same files. */
        syncAgentDocs: (workspacePath: string, source: SyncSource = 'start'): Promise<void> => inTurn(`agent docs ${resolve(workspacePath)}`, async () => {
            if (!(await mayWriteInto(workspacePath, source))) return;
            const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            const on = settings.snapshot().mcp_sync_agents !== false;
            const steps: AgentFilesStep[] = [
                // First, whatever the switches: the files that carry Genie's MCP token are kept out of a commit.
                { step: 'gitignore', run: (t) => writeAgentGitignore({ workspacePath, touched: t }) },
                // An existing .agi envelope gets the .ai/_dirty/ drop folder new envelopes have had since #2033 (Tynn #818):
                // made once, with its .gitignore lines, and never through a link. Not an agent file, so not behind the switch.
                { step: 'dirty', run: (t) => ensureEnvelopeDirty({ workspacePath, fs: nodeDirtyFs(t) }) },
                // The protocol files (.agents/_genie/), true for Genie 2, listing the tools Genie's MCP actually serves.
                { step: 'protocol', run: (t) => writeAgentProtocol({ workspacePath, enabled: on, tools: deps.tools(), tracking: deps.tracking(), notWritten: deps.notWritten?.(workspacePath) ?? [], fs: nodeFs(workspacePath, t) }) },
            ];
            if (on) {
                // The routers and RULES.md after the protocol they import (Genie 1's repaired); then Genie 2's skills.
                steps.push({ step: 'routers', run: (t) => onWhatIsThere(() => writeAgentRouters({ workspacePath, stamp, fs: nodeFs(workspacePath, t) })) });
                steps.push({ step: 'skills', run: (t) => writeAgentSkills({ workspacePath, stamp, fs: nodeFs(workspacePath, t) }) });
            }
            // A failing step is recorded and does not stop the steps after it.
            const report = await agentFiles.run(workspacePath, steps, Date.now(), source);
            for (const f of report.failed) console.error(`[workspace-files] ${workspacePath} ${f.step}: ${f.error}`);
            // Its folder went meanwhile (Tynn #1490): that is recorded, and it is written when it is back.
            if (report.failed.length > 0) await mayWriteInto(workspacePath, source);
        }),
    };
}
