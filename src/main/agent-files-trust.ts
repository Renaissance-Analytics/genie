import type { AgentFilesHealth, SyncSource } from '../core/agent-files-health.js';
import type { WorkspaceRef } from './envelope-sites-host.js';
import type { TrustApi } from './hosting-trust.js';

export type FilesTrustSource = Pick<TrustApi, 'mayWriteInto' | 'onVerdict' | 'onReadAgain'>;
export interface FilesTrustPorts {
    readonly workspaces: () => readonly WorkspaceRef[];
    readonly trust: FilesTrustSource;
    readonly hosting: boolean;
    readonly health: AgentFilesHealth;
    readonly settleMs?: number;
}
export interface FilesTrust {
    may(folder: string, part: 'docs' | 'config', source?: SyncSource): Promise<boolean>;
    onMayWrite(listener: (workspaceId: string) => void): () => void;
    close(): void;
}

export function filesTrust(ports: FilesTrustPorts): FilesTrust {
    return { may: (folder) => ports.trust.mayWriteInto(folder), onMayWrite: () => () => {}, close: () => {} };
}

export function trustWithoutHosting(input: { readonly recordFile: string; readonly workspaces: () => readonly WorkspaceRef[]; readonly retryMs?: (failures: number) => number; readonly everyMs?: number; readonly watchFolders?: boolean }):
    { readonly trust: FilesTrustSource; workspacesChanged(): void; close(): Promise<void> } {
    return { trust: { mayWriteInto: async (folder) => !input.workspaces().some((w) => w.path === folder), onVerdict: () => () => {} }, workspacesChanged: () => {}, close: async () => {} };
}
