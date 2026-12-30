import { rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tynnLink } from '../core/tynn.js';
import { AssignedWorkspaces, type AssignedWorkspacesPorts, type Done } from './assigned-workspaces.js';
import { gitCloneAlone, gitSubmodules, gitSubmoduleUrls } from './git-ports.js';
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
        git: h.git ?? { clone: gitCloneAlone, submodules: gitSubmodules, submoduleUrls: gitSubmoduleUrls },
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
        },
        schedule: h.schedule,
        now: () => Date.now(),
        log: h.log,
    });
}
