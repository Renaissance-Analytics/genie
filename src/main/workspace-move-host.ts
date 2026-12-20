import type { MovePreview, MoveStatus } from '../core/workspace-move.js';
import type { CopyTreeOptions, TreeManifest } from './workspace-move-copy.js';
import type { Undo } from './workspace-move-fixups.js';

/**
 * MOVE WORKSPACE, ON THE HOST (Tynn #1133). Stubs: the tests come first.
 */

export interface MoveAgent { readonly id: string; readonly name: string; readonly running: boolean; readonly inTurn: boolean }
type Step = { readonly ok: true } | { readonly ok: false; readonly reason: string };
export interface RuntimeHeld { readonly processes: readonly string[] }

export interface WorkspaceMoveDisk {
    size(path: string): Promise<{ bytes: number; files: number; truncated: boolean } | null>;
    free(path: string): Promise<number | null>;
    exists(path: string): Promise<boolean>;
    isEmptyDir(path: string): Promise<boolean>;
    copy(source: string, target: string, progress: (p: { files: number; bytes: number }) => void): Promise<TreeManifest>;
    verify(manifest: TreeManifest, target: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    remove(path: string): Promise<void>;
    trash(original: string, record: { workspaceId: string; to: string }): Promise<string>;
}

export interface WorkspaceMovePorts {
    readonly registry: {
        workspace(id: string): { readonly id: string; readonly path: string; readonly asleep: boolean } | null;
        list(): readonly { readonly id: string; readonly path: string }[];
        setWorkspacePath(id: string, path: string): Promise<boolean>;
    };
    readonly agents: {
        list(workspaceId: string): readonly MoveAgent[];
        waitForSafe(ids: readonly string[]): Promise<{ readonly interrupted: readonly string[] }>;
        stop(id: string): Promise<Step>;
        start(id: string, resume: boolean): Promise<Step>;
    };
    readonly runtime: {
        stop(workspaceId: string): Promise<RuntimeHeld>;
        resume(workspaceId: string, held: RuntimeHeld): Promise<readonly string[]>;
        rebase(workspaceId: string, from: string, to: string): Promise<void>;
    };
    readonly disk: WorkspaceMoveDisk;
    readonly fixups: { apply(input: { source: string; target: string; manifest: TreeManifest }): Promise<{ notes: readonly string[]; undo: readonly Undo[] }> };
    readonly caseInsensitive?: boolean;
    readonly log?: (line: string) => void;
    readonly now?: () => number;
}

const todo = (): never => { throw new Error('not built yet (Tynn #1133)'); };

export class WorkspaceMoves {
    constructor(_ports: WorkspaceMovePorts) {}
    onChange(_listener: (status: MoveStatus) => void): () => void { return todo(); }
    async preview(_workspaceId: string, _destination: string): Promise<MovePreview> { return todo(); }
    async start(_workspaceId: string, _destination: string): Promise<{ ok: true } | { ok: false; reason: string }> { return todo(); }
    async run(_workspaceId: string, _destination: string): Promise<MoveStatus> { return todo(); }
    async settled(_workspaceId: string): Promise<MoveStatus | null> { return todo(); }
    status(_workspaceId: string): MoveStatus | null { return todo(); }
}

export function nodeMoveDisk(_options: Pick<CopyTreeOptions, 'beforeFile' | 'caseInsensitive'> = {}): WorkspaceMoveDisk { return todo(); }
