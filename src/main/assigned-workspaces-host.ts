import { rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tynnLink } from '../core/tynn.js';
import { AssignedWorkspaces, type AssignedWorkspacesPorts, type Done } from './assigned-workspaces.js';
import { gitCheckoutSubmodules, gitCloneAlone, gitSubmodulesIn } from './git-ports.js';
import { userHome } from './paths.js';
import { linkedProjectId, linkToTynn, registeredEnvFile } from './workspace-ops-host.js';
import { nodeWorkspaceFs } from './workspace-fs.js';

export interface AssignedWorkspacesHost {
    /** Genie's own folder. */
    readonly home: string;
    readonly tynnHost: string;
    /** Where they are cloned; its default is `workspaces` in the home of the user Genie runs as, which a cloud workstation keeps. */
    readonly parent?: string;
    readonly call: AssignedWorkspacesPorts['call'];
    readonly registry: { listWorkspaces(): readonly { id: string; path: string; asleep?: boolean }[]; addWorkspace(record: { id: string; path: string; envFile?: string }): Promise<unknown> };
    readonly defaultEnvFile: () => string;
    /** What the workspace's own menu does: hibernate, then remove (workspace-ops-host.ts). */
    readonly hibernate: (id: string) => Promise<Done>;
    readonly remove: (id: string) => Promise<Done>;
    readonly wake: (id: string) => Promise<Done>;
    readonly schedule: AssignedWorkspacesPorts['schedule'];
    readonly log: (line: string) => void;
    /** A test's git. */
    readonly git?: AssignedWorkspacesPorts['git'];
}

/** The assigned workspaces of a running host (Tynn #1569), over this machine's disk, git and registry. */
export function openAssignedWorkspaces(h: AssignedWorkspacesHost): Promise<AssignedWorkspaces> {
    const fs = nodeWorkspaceFs();
    return AssignedWorkspaces.open({
        file: join(h.home, 'assigned-workspaces.json'),
        parent: h.parent ?? join(userHome(), 'workspaces'),
        call: h.call,
        git: h.git ?? { clone: gitCloneAlone, submodulesIn: gitSubmodulesIn, checkoutSubmodules: gitCheckoutSubmodules },
        folders: {
            exists: async (path) => { try { await stat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; } },
            projectOf: async (path) => linkedProjectId(await fs.readJson(join(path, 'project.json')).catch(() => null)),
            link: async (path, project) => {
                try { await linkToTynn({ fs }, path, { name: project.name, tynn: tynnLink(project, h.tynnHost) }); return { ok: true }; } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
            },
            move: (from, to) => rename(from, to),
            discard: (path) => rm(path, { recursive: true, force: true, maxRetries: 3 }),
        },
        genie: {
            workspaces: () => h.registry.listWorkspaces(),
            add: async (id, path) => { await h.registry.addWorkspace({ id, path, envFile: registeredEnvFile({ defaultEnvFile: h.defaultEnvFile }) }); },
            // Asleep first: that ends its agents, terminals, processes and services. Then it is off the list, and its folder is left.
            putAway: async (id) => {
                if (h.registry.listWorkspaces().find((w) => w.id === id)?.asleep !== true) {
                    const slept = await h.hibernate(id);
                    if (!slept.ok) return slept;
                }
                return h.remove(id);
            },
            wake: h.wake,
        },
        schedule: h.schedule,
        now: () => Date.now(),
        log: h.log,
    });
}

/** This workstation's line to Tynn (host-contacts.ts): calls signed with its key, and its own channel. */
interface Line { readonly call: AssignedWorkspacesPorts['call']; readonly channel: Parameters<AssignedWorkspaces['listen']>[0] }

export interface AssignedWorkspacesRun {
    /** Once they are open and looked at, or never will be. */
    readonly opened: Promise<void>;
    look(): Promise<void>;
    stop(): void;
}

/**
 * They are opened when this workstation's line to Tynn is, heard on it, and put away and woken as their own menu does it.
 * `menu`: what answers a person's screens, null while Genie starts. Ended before they are open, they do not open.
 */
export function startAssignedWorkspaces(h: Omit<AssignedWorkspacesHost, 'call' | 'hibernate' | 'remove' | 'wake'> & {
    readonly contacts: Promise<Line | null>;
    readonly menu: () => { invoke(method: string, args: readonly unknown[]): Promise<unknown> } | null;
}): AssignedWorkspacesRun {
    let running: AssignedWorkspaces | null = null, ended = false;
    const asks = (what: 'hibernate' | 'remove' | 'wake') => async (id: string): Promise<Done> => {
        const menu = h.menu();
        return menu ? await menu.invoke(`workspaces.${what}`, [id]) as Done : { ok: false, reason: 'Genie is still starting' };
    };
    const opened = (async () => {
        const line = await h.contacts;
        if (line === null || ended) return;
        const assigned = await openAssignedWorkspaces({ ...h, call: line.call, hibernate: asks('hibernate'), remove: asks('remove'), wake: asks('wake') });
        if (ended) return;
        running = assigned;
        assigned.listen(line.channel);
        await assigned.look();
    })().catch((error: unknown) => h.log(`the assigned workspaces could not open: ${error instanceof Error ? error.message : String(error)}`));
    return { opened, look: async () => { await running?.look(); }, stop: () => { ended = true; running?.stop(); } };
}
