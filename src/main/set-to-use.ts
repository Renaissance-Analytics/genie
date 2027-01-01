import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readEnvelopeSites } from '../core/envelope-sites.js';

/**
 * WHAT IS SET TO USE AN INSTALLED VERSION, WHETHER IT RUNS OR NOT (Tynn #1780, #1237). What Genie holds in hand shows less: a sleeping
 * workspace's sites are in no list, and a scheduled task runs only at its time. So every workspace is read from its own files, and every
 * process and flow that is kept is asked, hidden or not. What could not be read is in `unread`: then nobody knows, and no version goes.
 *
 * Seen is a command that names the folder, in full or from the home folder. A program that finds the version in another way (a script of its own) is not.
 */
export interface SetToUse {
    /** The PHP a site is set to, and the name of its workspace: a sleeping one is in no list. */
    readonly sites: ReadonlyArray<{ readonly host: string; readonly pin: string; readonly workspace: string }>;
    /** What can start a program, by name, with all it says. */
    readonly commands: ReadonlyArray<{ readonly name: string; readonly command: string }>;
    readonly unread: readonly string[];
}

export interface SetToUsePorts {
    /** Every workspace, the sleeping ones too. */
    workspaces(): ReadonlyArray<{ readonly id: string; readonly name: string; readonly path: string }>;
    /** Every process Genie keeps, and what else it runs; `null` = not read yet. */
    processes(): ReadonlyArray<{ readonly name: string; readonly workspaceId: string; readonly command: string }> | null;
    /** Every flow; `null` = not read yet. */
    flows(): ReadonlyArray<{ readonly name: string; readonly workspaceId: string; readonly document: unknown }> | null;
    /** The person's own settings of Claude Code, Codex and Cursor. */
    files(): readonly string[];
}

/** Where a workspace says which servers and hooks its agents start. */
const OF_A_WORKSPACE = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml', '.claude/settings.json', '.claude/settings.local.json'];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `null`: there is none. Any other reason is thrown. */
async function text(path: string): Promise<string | null> {
    try { return (await readFile(path, 'utf8')).replace(/^\uFEFF/, ''); } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
        throw error;
    }
}

/** What a settings file starts. A JSON one keeps other things too (what was asked before): only its servers and hooks count. */
function starts(file: string, said: string): string {
    if (!file.endsWith('.json')) return said;
    const found: unknown[] = [], look = (value: unknown): void => {
        if (!isRecord(value)) return;
        for (const [key, inside] of Object.entries(value)) if (['mcpServers', 'hooks', 'statusLine', 'env'].includes(key)) found.push(inside); else look(inside);
    };
    look(JSON.parse(said));
    return JSON.stringify(found);
}

export async function setToUse(ports: SetToUsePorts): Promise<SetToUse> {
    const sites: Array<SetToUse['sites'][number]> = [], commands: Array<SetToUse['commands'][number]> = [], unread: string[] = [];
    const workspaces = ports.workspaces(), within = (name: string, id: string): string => { const w = workspaces.find((one) => one.id === id); return w ? `${name} in ${w.name}` : name; };
    const settings = async (path: string, name: string): Promise<void> => { try { const said = await text(path); if (said !== null) commands.push({ name, command: starts(path, said) }); } catch { unread.push(name); } };
    for (const { name, path } of workspaces) {
        // A folder that is away may come back, with its sites.
        if (!(await stat(path).then((s) => s.isDirectory(), () => false))) { unread.push(`the folder of ${name}`); continue; }
        try {
            const said = await text(join(path, 'project.json')), manifest: unknown = said === null ? null : JSON.parse(said);
            const entries = isRecord(manifest) && isRecord(manifest.sites) ? manifest.sites : {};
            for (const site of readEnvelopeSites(manifest)) {
                const entry = entries[site.key], host = site.ok ? `${site.name}.gen` : site.host, serve = isRecord(entry) && isRecord(entry.hostServe) ? entry.hostServe : {};
                // As it is written: also of a site that Genie cannot serve now.
                if (serve.mode === 'php' && typeof serve.version === 'string') sites.push({ host, pin: serve.version, workspace: name });
                commands.push({ name: `${host} in ${name}`, command: JSON.stringify(entry) });
            }
        } catch { unread.push(`project.json in ${name}`); }
        for (const file of OF_A_WORKSPACE) await settings(join(path, file), `${file} in ${name}`);
    }
    for (const file of ports.files()) await settings(file, file);
    const processes = ports.processes(), flows = ports.flows();
    if (processes === null) unread.push('the background processes'); else commands.push(...processes.map((p) => ({ name: within(p.name, p.workspaceId), command: p.command })));
    if (flows === null) unread.push('the flows'); else commands.push(...flows.map((f) => ({ name: within(`the flow ${f.name}`, f.workspaceId), command: JSON.stringify(f.document) })));
    return { sites, commands, unread };
}
