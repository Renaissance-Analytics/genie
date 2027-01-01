import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileNotWritten } from '../core/file-help.js';
import { configSync, type SyncResult } from '../core/integrations.js';
import { writeAgentGitignore } from './agent-gitignore.js';
import { configSyncTargets, withoutEarlierStopHook, type SyncFlags } from './config-sync-targets.js';
import { configFile, nodeConfigFs } from './agent-config-files.js';
import { isOwnerOnlyFile } from './private-credentials.js';
import { AGENT_MCP_FILES, reconcileLegacyTynnConfig } from './tynn-config-cleanup.js';
import { makeFolders } from './workspace-folder.js';

/**
 * ONE WRITER OF A WORKSPACE'S AGENT CONFIG (P3.4). The legacy cleanup and the normal sync read and rewrite the same files, and each must hold the same lock, or a sync
 * that read before a cleanup writes the removed credential back. With a host, all of it runs in the host, under the lock its agent preparation holds; a window running its own
 * engine does the same under its own. A window with a host writes none of it, even when the host fails: that would be the second writer again.
 */
export interface WorkspaceConfigRequest {
    readonly workspacePath: string;
    readonly flags: SyncFlags;
    readonly endpoint: { readonly url: string; readonly token: string };
}

/** The MCP file each target writes, by the target's id. */
const MCP_FILE_OF: ReadonlyMap<string, string> = new Map([['claude', '.mcp.json'], ['cursor', '.cursor/mcp.json'], ['codex', '.codex/config.toml']]);

/** One at a time per workspace, in order. A failure does not stop what follows. */
export function configWriter(): <T>(path: string, run: () => Promise<T>) => Promise<T> {
    const work = new Map<string, Promise<unknown>>();
    return <T>(path: string, run: () => Promise<T>): Promise<T> => {
        const previous = work.get(path) ?? Promise.resolve();
        const next = previous.then(run, run).finally(() => { if (work.get(path) === next) work.delete(path); });
        work.set(path, next);
        return next;
    };
}

/**
 * EACH FILE STANDS ALONE (Tynn #1230): one Genie cannot read or save is left as it is and named, and the others, the Stop hook
 * and .gitignore are written all the same. The three MCP files are never read or written through a link, and only the person can open them:
 * one on a drive that keeps no permissions is written too, for agents to have their tools, and its result says so.
 */
export async function writeWorkspaceConfig({ workspacePath, flags, endpoint }: WorkspaceConfigRequest): Promise<SyncResult[]> {
    const own = nodeConfigFs(workspacePath);
    const mcpFiles = new Set(AGENT_MCP_FILES.map((file) => join(workspacePath, file).replace(/\\/g, '/')));
    /** The MCP files written, or left as they were, that are not the person's only. */
    const notPrivate = new Set<string>();
    // Only a missing file is empty: one that cannot be opened is not written over.
    const read = async (p: string): Promise<string | null> => {
        if (mcpFiles.has(p)) return own.read(p);
        return configFile('read', p, async () => {
            try { return await readFile(p, 'utf8'); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
        });
    };
    const fs = {
        read,
        write: async (p: string, text: string) => {
            // Said of the file only when it fails: a folder that is there does not end what was said, for the file may still not be written.
            const folder = () => makeFolders(workspacePath, dirname(p)).catch((error: unknown) => configFile('written', p, () => Promise.reject(error)));
            if (mcpFiles.has(p)) {
                const there = await own.read(p);
                if (there !== text) {
                    await folder();
                    if (!await own.replace(p, text)) notPrivate.add(p);
                    return;
                }
                if (await isOwnerOnlyFile(p)) return;
                await own.tighten(p);
                if (!await isOwnerOnlyFile(p)) notPrivate.add(p);
                return;
            }
            // As it is already: a CLI that watches it hears nothing.
            if (await read(p) === text) return;
            await folder();
            await configFile('written', p, () => writeFile(p, text, 'utf8'));
        },
        remove: async (p: string) => { try { await unlink(p); } catch { /* not there: nothing to remove */ } },
        list: async (d: string) => { try { return await readdir(d); } catch { return []; } },
    };
    for (const file of mcpFiles) await own.clearLeft(file);
    await reconcileLegacyTynnConfig({ workspacePath, fs: own });
    const ignored: SyncResult[] = [];
    try { await writeAgentGitignore({ workspacePath }); }
    catch (error) { ignored.push({ id: 'gitignore', label: '.gitignore', ok: false, ...fileNotWritten(`${workspacePath} .gitignore`, error) }); }
    const written = await configSync(configSyncTargets({ workspacePath, fs, flags }), { GENIE_MCP_URL: endpoint.url, GENIE_MCP_TOKEN: endpoint.token });
    return [...ignored, ...written.map((r) => {
        const file = MCP_FILE_OF.get(r.id);
        return file !== undefined && [...notPrivate].some((p) => p.endsWith(`/${file}`)) ? { ...r, notPrivate: file } : r;
    })];
}

/**
 * AN EARLIER GENIE'S STOP HOOK, TAKEN OUT: of any workspace, also one Genie writes nothing into now (asleep, not trusted, the setting
 * off), and only that hook in its exact form. True when it was there. Never through a link.
 */
export async function removeEarlierStopHook(workspacePath: string): Promise<boolean> {
    const file = join(workspacePath, '.claude', 'settings.local.json');
    const own = nodeConfigFs(workspacePath);
    const text = await own.read(file);
    const without = text === null ? null : withoutEarlierStopHook(text);
    if (without === null) return false;
    await own.write(file, without);
    return true;
}
