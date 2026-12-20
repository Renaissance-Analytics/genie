/**
 * MOVE WORKSPACE, THE PATH-BOUND STATE (Tynn #1133). Stubs: the tests come first.
 */

export interface Undo { readonly what: string; run(): Promise<void> }
export interface FixupResult { readonly changed: readonly string[]; readonly notes: readonly string[]; readonly undo: readonly Undo[] }

const todo = (): never => { throw new Error('not built yet (Tynn #1133)'); };

export async function fixGitPaths(_input: { target: string; from: string; to: string; gitMarkers: readonly string[]; caseInsensitive?: boolean; git?: (args: string[], cwd: string) => Promise<void> }): Promise<FixupResult> { return todo(); }
export async function carryClaudeSessions(_input: { stores: readonly string[]; from: string; to: string; caseInsensitive?: boolean }): Promise<FixupResult> { return todo(); }
export async function undoAll(_undo: readonly Undo[]): Promise<string[]> { return todo(); }
