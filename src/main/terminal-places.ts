/** A terminal as a window is told of it: its number in the workspace, and its folder if its shell reported one. */
export interface TerminalPlaced { readonly id: string; readonly pid: number; readonly shell: string; readonly number: number; readonly folder?: string }

/** One workspace's terminals, the same for every window; only how much of a folder's path it may know differs, and `folder` says that (Tynn #1723). */
export function terminalPlaces(
    terminals: readonly { readonly id: string; readonly pid: number; readonly shell: string; readonly workspaceId: string | null; readonly cwd?: string; readonly number?: number }[],
    workspaceId: string, folder: (cwd: string) => string,
): TerminalPlaced[] {
    return terminals.filter((t) => t.workspaceId === workspaceId).map(({ id, pid, shell, cwd, number }) => ({ id, pid, shell, number: number ?? 1, ...(cwd === undefined ? {} : { folder: folder(cwd) }) }));
}
