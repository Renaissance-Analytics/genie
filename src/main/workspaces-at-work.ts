import { addPress, workspacePress } from '../core/feature-press.js';
import type { HostApiDeps } from './host-api.js';
import type { During } from './marketplace-at-work.js';

type WorkspaceOps = HostApiDeps['workspaceOps'];

/** What a plan is made from, before anybody has checked that it is one. */
const sourceOf = (plan: unknown): string => { const source = plan !== null && typeof plan === 'object' && 'source' in plan ? plan.source : null; return typeof source === 'string' ? source : ''; };

/**
 * WHAT IS DONE TO A WORKSPACE, SEEN AT WORK (Tynn #1285): under way at its button in every window, from when it begins until it has
 * answered. What this host cannot do is still not there.
 */
export function workspacesAtWork(ops: WorkspaceOps, during: During): WorkspaceOps {
    const setting = (id: string, key: string, run: () => Promise<unknown>) => during(workspacePress('workspace.setting', id, key), run);
    const { relocate, move, moveCancel, removeRepoLock, setColor, registerExisting, buildEnvelope } = ops;
    return {
        ...ops,
        hibernate: (id) => during(workspacePress('workspace.hibernate', id), () => ops.hibernate(id)),
        wake: (id) => during(workspacePress('workspace.wake', id), () => ops.wake(id)),
        remove: (id) => during(workspacePress('workspace.remove', id), () => ops.remove(id)),
        removeRepo: (id, slug) => during(workspacePress('workspace.remove-repo', id, slug), () => ops.removeRepo(id, slug)),
        create: (name, parent, remote, tynnProjectId) => during(addPress.made(parent, name), () => ops.create(name, parent, remote, tynnProjectId)),
        confirmAddFromGit: (url, parent) => during(addPress.cloned(url, parent), () => ops.confirmAddFromGit(url, parent)),
        ...(registerExisting ? { registerExisting: (path: string) => during(addPress.listed(path), () => registerExisting(path)) } : {}),
        ...(buildEnvelope ? { buildEnvelope: (plan: unknown, remote?: unknown) => during(addPress.built(sourceOf(plan)), () => buildEnvelope(plan, remote)) } : {}),
        setSetting: (id, key, value) => setting(id, key, () => ops.setSetting(id, key, value)),
        resetSetting: (id, key) => setting(id, key, () => ops.resetSetting(id, key)),
        setGoverns: (id, children) => setting(id, 'governs', () => ops.setGoverns(id, children)),
        setDefaultAgent: (id, agentId) => setting(id, 'default agent', () => ops.setDefaultAgent(id, agentId)),
        ...(setColor ? { setColor: (id: string, color: string) => setting(id, 'colour', () => setColor(id, color)) } : {}),
        ...(relocate ? { relocate: (id: string, path: string) => during(workspacePress('workspace.locate', id), () => relocate(id, path)) } : {}),
        ...(removeRepoLock ? { removeRepoLock: (id: string, slug: string) => during(workspacePress('workspace.unlock-repo', id, slug), () => removeRepoLock(id, slug)) } : {}),
        ...(move ? { move: (id: string, destination: string) => during(workspacePress('workspace.move', id), () => move(id, destination)) } : {}),
        ...(moveCancel ? { moveCancel: (id: string) => during(workspacePress('workspace.move-cancel', id), () => moveCancel(id)) } : {}),
    };
}
