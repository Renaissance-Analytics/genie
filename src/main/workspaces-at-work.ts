import type { HostApiDeps } from './host-api.js';
import type { During } from './marketplace-at-work.js';

type WorkspaceOps = HostApiDeps['workspaceOps'];

/** WHAT IS DONE TO A WORKSPACE, SEEN AT WORK (Tynn #1285): under way at its button in every window. */
export function workspacesAtWork(ops: WorkspaceOps, during: During): WorkspaceOps {
    void during;
    return ops;
}
