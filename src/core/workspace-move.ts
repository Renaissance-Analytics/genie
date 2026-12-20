/**
 * MOVE WORKSPACE, THE PURE HALF (Tynn #1133). Stubs: the tests come first.
 */

export type MovePhase = 'draining' | 'copying' | 'verifying' | 'fixing' | 'switching' | 'restarting' | 'trashing' | 'rolling-back' | 'done' | 'failed';

export interface MoveStatus {
    readonly workspaceId: string;
    readonly phase: MovePhase;
    readonly source: string;
    readonly target: string;
    readonly total: { readonly files: number; readonly bytes: number } | null;
    readonly copied: { readonly files: number; readonly bytes: number };
    readonly error: string | null;
    readonly trashedTo: string | null;
    readonly notes: readonly string[];
    readonly startedAt: number;
    readonly endedAt: number | null;
}

export type MovePreview =
    | { readonly ok: true; readonly source: string; readonly target: string; readonly sizeBytes: number | null; readonly files: number | null; readonly truncated: boolean; readonly freeBytes: number | null; readonly problem: string | null }
    | { readonly ok: false; readonly reason: string };

export interface MovePlanInput {
    readonly workspaceId: string;
    readonly source: string;
    readonly destination: string;
    readonly asleep: boolean;
    readonly otherWorkspaces: readonly { readonly id: string; readonly path: string }[];
    readonly destinationExists: boolean;
    readonly targetExists: boolean;
    readonly targetEmpty: boolean;
    readonly sizeBytes: number | null;
    readonly freeBytes: number | null;
    readonly caseInsensitive?: boolean;
}

export type MovePlan = { readonly ok: true; readonly target: string; readonly needBytes: number } | { readonly ok: false; readonly target: string | null; readonly reason: string };

const todo = (): never => { throw new Error('not built yet (Tynn #1133)'); };

export function moveTarget(_source: string, _destination: string): string { return todo(); }
export function moveNeedBytes(_bytes: number): number { return todo(); }
export function planMove(_input: MovePlanInput): MovePlan { return todo(); }
export function rebasePath(_path: string, _from: string, _to: string, _caseInsensitive = false): string | null { return todo(); }
export function claudeProjectKey(_path: string): string { return todo(); }
export function rewriteGitPointer(_text: string, _from: string, _to: string, _caseInsensitive = false): string | null { return todo(); }
export function rewriteGitConfigWorktree(_text: string, _from: string, _to: string, _caseInsensitive = false): string | null { return todo(); }
export function bytesWords(_bytes: number): string { return todo(); }
export function movePhaseWords(_phase: MovePhase): string { return todo(); }
