import { lstat, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { agentSlug } from '../core/agent-create.js';
import { agentConfigRenamed, agentNameRefusal, folderOf, foldersOf, namesOf, ownFolder, personaFile, sameName, type RenameAnswer } from '../core/agent-names.js';
import type { SyncAnswer } from '../core/agent-sync-state.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { isOsAgent } from '../core/os-agent.js';
import type { InUseFolder } from '../core/workspace-storage.js';
import { nodeAgentConfigFs } from './agent-config-host.js';
import { moveToTrash } from './agent-trash.js';
import type { Registry } from './registry.js';
import { renameRetrying } from './workspace-storage-host.js';

/**
 * AN AGENT GETS ANOTHER NAME (Tynn #1277), and stays the same agent: its chat, its settings, its mail and its Tynn agent.
 *
 * - HERE, by the person: Tynn is asked first (agent-sync-queue.ts `rename`), then what goes by its name moves: its handoff, its
 *   folder with everything in it, its entry in project.json, its record. All of them or none: a file in use on Windows puts back what
 *   was moved. What is about to happen is written on its record first, so a Genie that ends in the middle goes on at its next start.
 * - TAKEN OVER from another computer: its record alone. Git brings the files; until then it is in the folder of its old name, and
 *   then goes over to the new one (`follow`). Nothing is committed for anybody.
 */
export interface AgentRenamePorts {
    registry(): Pick<Registry, 'find' | 'agentsOf' | 'listAgents' | 'workspace' | 'rename' | 'setRenaming' | 'setInstructions'> | null;
    /** In a turn, holding a question, or with a task of its own running. */
    busy(id: AgentId): boolean;
    /** A Take Over of it is open. */
    takenOver(id: AgentId): boolean;
    /** What is open where: terminals and processes, by the folder they are in. */
    inUse(): readonly InUseFolder[];
    /** Deleted here, and not archived in Tynn yet. */
    isLeaving?(workspaceId: string, name: string): boolean;
    sacredName?(workspaceId: string): Promise<string | null>;
    /** Asks Tynn for the name, then `apply`. Absent = there is no Tynn to ask. */
    readonly tynn?: { rename(agent: AgentRecord, to: string, apply: () => Promise<SyncAnswer>): Promise<SyncAnswer & { readonly later?: true }> };
    /** Its name in the record of this computer's Tynn keys. */
    vaultName?(id: string, name: string): Promise<void>;
    /** A running one is started again under its new name, when it is free. */
    applyOnStart?(id: AgentId): unknown;
    readonly withConfig?: <T>(path: string, run: () => Promise<T>) => Promise<T>;
    log?(line: string): void;
    /** For tests: called before each step. */
    step?(which: 'handoff' | 'folder' | 'config' | 'record'): void;
}

const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const why = (error: unknown): string => {
    const code = (error as NodeJS.ErrnoException | null)?.code ?? '';
    return IN_USE.has(code) ? `A file of it is in use (${code}). Close what has it open and try again` : error instanceof Error ? error.message.replace(/[.]$/, '') : String(error);
};
const there = async (path: string): Promise<boolean> => { try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; } };
const within = (folder: string, path: string): boolean => { const rel = relative(resolve(folder), resolve(path)); return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)); };

export function agentRenaming(ports: AgentRenamePorts) {
    const fs = nodeAgentConfigFs();
    const find = (id: string): AgentRecord | null => ports.registry()?.find(id as AgentId) ?? null;
    const others = (agent: AgentRecord): readonly AgentRecord[] => ports.registry()?.agentsOf(agent.workspaceId).filter((a) => a.id !== agent.id) ?? [];
    const rootOf = (agent: AgentRecord): string | null => ports.registry()?.workspace(agent.workspaceId)?.path ?? null;
    const withConfig = <T>(path: string, run: () => Promise<T>): Promise<T> => (ports.withConfig ? ports.withConfig(path, run) : run());

    /** Why it cannot move now, or null. */
    const held = (agent: AgentRecord, root: string): string | null => {
        if (ports.takenOver(agent.id)) return `${agent.name} is open in a Take Over window. Close it, then rename ${agent.name}.`;
        if (ports.busy(agent.id)) return `${agent.name} is in the middle of something. Rename it when it is done.`;
        const folder = join(root, '.agents', folderOf(agent)), open = ports.inUse().find((f) => within(folder, f.path));
        return open ? `${open.by} is open in its folder. Close it, then rename ${agent.name}.` : null;
    };
    const renamedConfig = async (agent: AgentRecord, root: string, to: string) => {
        const text = await fs.readText(join(root, 'project.json'));
        return text === null ? null : agentConfigRenamed(text, namesOf(agent), to);
    };
    /** Its folder to move and where to; null = it has none, or it was moved already. */
    const folderMove = async (agent: AgentRecord, root: string, to: string): Promise<{ readonly from: string; readonly to: string; readonly taken: boolean } | null> => {
        const from = join(root, '.agents', folderOf(agent)), target = join(root, '.agents', to);
        if (folderOf(agent) === to || !(await there(from))) return null;
        return { from, to: target, taken: !sameName(folderOf(agent), to) && await there(target) };
    };

    /**
     * EVERY FILE THAT GOES BY ITS NAME, THEN ITS RECORD. Each step looks at what is there, so it can be gone through again after an
     * end in the middle. When one fails, what this pass moved is put back, and the intent is taken off if this pass wrote it.
     */
    const move = async (agent: AgentRecord, root: string, to: string, resumed: boolean): Promise<SyncAnswer> => {
        const registry = ports.registry()!, undo: (() => Promise<void>)[] = [];
        try {
            if (!resumed) await registry.setRenaming(agent.id, to);
            undo.push(async () => { if (!resumed) await registry.setRenaming(agent.id, null); });
            ports.step?.('handoff');
            const notes = join(root, '.ai', 'handoff'), target = join(notes, `${to}.md`);
            let note: string | null = null;
            for (const name of namesOf(agent)) if (note === null && name !== to && await there(join(notes, `${name}.md`))) note = join(notes, `${name}.md`);
            if (note !== null) {
                // A note somebody else of that name left: never written over.
                if (await there(target) && !sameName(agent.name, to)) {
                    const trashed = await moveToTrash(root, [`.ai/handoff/${to}.md`]);
                    if (!trashed.ok) throw new Error(trashed.reason);
                    undo.push(trashed.undo);
                }
                const from = note;
                await renameRetrying(from, target);
                undo.push(() => renameRetrying(target, from));
            }
            ports.step?.('folder');
            const folder = await folderMove(agent, root, to);
            if (folder?.taken) throw new Error(`The folder .agents/${to} is already there`);
            if (folder) {
                await mkdir(dirname(folder.to), { recursive: true });
                await renameRetrying(folder.from, folder.to);
                undo.push(() => renameRetrying(folder.to, folder.from));
            }
            ports.step?.('config');
            await withConfig(root, async () => {
                const path = join(root, 'project.json'), was = await fs.readText(path), config = await renamedConfig(agent, root, to);
                if (config === null || was === null) return;
                if (!config.ok) throw new Error(config.reason);
                if (!config.changed) return;
                if (config.backup) await fs.writeTextAtomic(join(root, config.backup.name), config.backup.text);
                await fs.writeTextAtomic(path, config.text);
                undo.push(() => withConfig(root, async () => {
                    // Only what was written here is taken back: somebody may have saved something since.
                    if (await fs.readText(path) === config.text) await fs.writeTextAtomic(path, was);
                }));
            });
            ports.step?.('record');
            const instructions = ownFolder(agent) !== null || (agent.instructions === null && folder !== null) ? personaFile(to) : agent.instructions;
            if (!await registry.rename(agent.id, to, instructions)) throw new Error('It is no longer on this computer');
        } catch (error) {
            const unfinished = `The renaming of ${agent.name} to ${to} is not finished. ${why(error)}. Then press Finish renaming.`;
            for (const back of undo.reverse()) {
                try { await back(); } catch (failed) {
                    ports.log?.(`agent rename not taken back agent=${agent.id} code=${(failed as NodeJS.ErrnoException).code ?? 'unknown'}`);
                    // Its intent stays on its record: the page says that it is not finished, and goes on with it.
                    return { ok: false, reason: unfinished };
                }
            }
            return { ok: false, reason: resumed ? unfinished : `${agent.name} keeps its name. ${why(error)}.` };
        }
        await ports.vaultName?.(agent.id, to).catch((error: unknown) => { ports.log?.(`agent rename: its key record keeps the old name agent=${agent.id} ${error instanceof Error ? error.message : String(error)}`); });
        ports.log?.(`agent renamed agent=${agent.id}`);
        ports.applyOnStart?.(agent.id);
        return { ok: true };
    };

    /** One at a time: two names for one agent, or one name for two, are never on their way at once. */
    let running: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const work = running.then(run, run); running = work.catch(() => {}); return work; };

    const rename = (id: string, typed: string): Promise<RenameAnswer> => inTurn(async () => {
        const agent = find(id), root = agent ? rootOf(agent) : null;
        if (!agent || isOsAgent(agent)) return { ok: false, reason: 'unknown agent' };
        if (root === null) return { ok: false, reason: 'This agent’s workspace is not open here.' };
        const to = agentSlug(typed);
        try {
            if (!(await there(root))) return { ok: false, reason: 'The workspace’s folder is not there now.' };
            if (agent.renaming !== undefined) {
                if (to !== agent.renaming) return { ok: false, reason: `The renaming to ${agent.renaming} is not finished. Finish it first.` };
                const now = held(agent, root);
                if (now !== null) return { ok: false, reason: now };
                const done = await move(agent, root, to, true);
                return done.ok ? { ok: true, name: to } : done;
            }
            if (to === agent.name) return { ok: false, reason: `It is already called ${agent.name}.` };
            const refused = agentNameRefusal({ name: to, existing: others(agent).map((a) => a.name), folders: foldersOf(others(agent)), sacredName: await ports.sacredName?.(agent.workspaceId).catch(() => null) ?? null })
                ?? (ports.isLeaving?.(agent.workspaceId, to) ? `${to} was deleted here, and Tynn has not archived it yet. Choose another name, or wait until it has.` : null)
                ?? held(agent, root);
            if (refused !== null) return { ok: false, reason: refused };
            if ((await folderMove(agent, root, to))?.taken) return { ok: false, reason: `The folder .agents/${to} is already there. Choose another name.` };
            const config = await renamedConfig(agent, root, to);
            if (config && !config.ok) return { ok: false, reason: `${config.reason}, so ${agent.name} keeps its name.` };
            const apply = async (): Promise<SyncAnswer> => {
                // Tynn's answer took a moment: it may have begun a turn in it.
                const now = find(id);
                if (!now) return { ok: false, reason: 'It is no longer on this computer.' };
                const busy = held(now, root);
                return busy === null ? move(now, root, to, false) : { ok: false, reason: busy };
            };
            const done: SyncAnswer & { readonly later?: true } = ports.tynn ? await ports.tynn.rename(agent, to, apply) : await apply();
            return done.ok ? { ok: true, name: to, ...(done.later ? { later: true as const } : {}) } : done;
        } catch (error) { return { ok: false, reason: `${agent.name} keeps its name. ${why(error)}.` }; }
    });

    const nameHere = (id: string, name: string): string | null => {
        const agent = find(id);
        if (!agent) return null;
        const keeps = `so ${agent.name} keeps its own here.`, slug = agentSlug(name);
        if (slug !== name || agentNameRefusal({ name, existing: [], sacredName: null }) !== null) return `Tynn calls it ${name.length > 80 ? `${name.slice(0, 79)}…` : name}, which cannot be an agent’s name here, ${keeps}`;
        return others(agent).some((a) => sameName(a.name, name) || sameName(folderOf(a), name)) ? `Tynn calls it ${name}, and another agent here has that name, ${keeps}` : null;
    };

    const follow = async (id: string): Promise<void> => {
        const agent = find(id), root = agent ? rootOf(agent) : null;
        if (!agent || root === null || !agent.formerNames?.length || agent.renaming !== undefined || ownFolder(agent) === null) return;
        const taken = new Set(others(agent).map((a) => folderOf(a).toLowerCase()));
        for (const folder of namesOf(agent)) {
            if (taken.has(folder.toLowerCase()) || !(await there(join(root, '.agents', folder, 'AGENT.md')))) continue;
            if (folder !== folderOf(agent)) await ports.registry()!.setInstructions(agent.id, personaFile(folder));
            return;
        }
    };

    return {
        /** The person gives it another name, on its page. */
        rename,
        /** Its name was changed in Tynn. */
        take: async (id: string, to: string): Promise<SyncAnswer> => {
            const agent = find(id);
            if (!agent || isOsAgent(agent)) return { ok: false, reason: 'unknown agent' };
            if (agent.renaming !== undefined) return { ok: false, reason: `The renaming to ${agent.renaming} is not finished here.` };
            const no = nameHere(id, to);
            if (no !== null) return { ok: false, reason: no };
            try { if (!await ports.registry()!.rename(agent.id, to, agent.instructions)) return { ok: false, reason: 'unknown agent' }; }
            catch (error) { return { ok: false, reason: why(error) }; }
            await ports.vaultName?.(agent.id, to).catch(() => {});
            await follow(id).catch(() => {});
            ports.log?.(`agent name taken from Tynn agent=${agent.id}`);
            ports.applyOnStart?.(agent.id);
            return { ok: true };
        },
        /** Why an agent here cannot be called what Tynn calls it, or null. */
        nameHere,
        /** What the last run of Genie did not finish. Before any agent starts. */
        finish: (): Promise<void> => inTurn(async () => {
            for (const agent of ports.registry()?.listAgents() ?? []) {
                const root = agent.renaming === undefined ? null : rootOf(agent);
                if (root === null || !(await there(root).catch(() => false))) continue;
                const done = await move(agent, root, agent.renaming!, true);
                if (!done.ok) ports.log?.(`agent rename not finished agent=${agent.id}`);
            }
        }),
        /** Git may have brought its new folder, or the old one back. */
        follow,
        followAll: async (workspaceId: string): Promise<void> => { for (const agent of ports.registry()?.agentsOf(workspaceId) ?? []) await follow(agent.id); },
    };
}
export type AgentRenaming = ReturnType<typeof agentRenaming>;
