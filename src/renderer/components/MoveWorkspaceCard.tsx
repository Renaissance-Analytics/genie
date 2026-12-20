import type { MovePreview, MoveStatus } from '../../core/workspace-move.js';

/**
 * SETTINGS → WORKSPACE → MOVE WORKSPACE (Tynn #1133). Stub: the tests come first.
 */
export interface MoveWorkspaceOps {
    readonly preview: (destination: string) => Promise<MovePreview>;
    readonly start: (destination: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
    readonly status: () => Promise<MoveStatus | null>;
}

export interface MoveWorkspaceCardProps {
    readonly workspaceName: string;
    readonly path: string;
    readonly ops: MoveWorkspaceOps;
    readonly pollMs?: number;
}

export function MoveWorkspaceCard(_props: MoveWorkspaceCardProps) {
    return null;
}
