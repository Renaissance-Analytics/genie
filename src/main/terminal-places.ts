import { folderFrom, insideOf, type TerminalPlace } from '../core/terminal-names.js';
import { userHome } from './paths.js';

/** A terminal as a window is told of it. */
export interface TerminalPlaced extends TerminalPlace { readonly id: string; readonly pid: number; readonly shell: string; readonly number: number }

/**
 * One workspace's terminals, by the same names for every window (Tynn #1855). `root` is the workspace's folder; `whole`: for the person whose Genie this is, who
 * is told the whole path too. The folder is the one its shell reported last, else the one it was started in, else none is said.
 */
export function terminalPlaces(
    terminals: readonly { readonly id: string; readonly pid: number; readonly shell: string; readonly workspaceId: string | null; readonly cwd?: string; readonly number?: number; readonly spec?: { readonly cwd?: string } }[],
    workspaceId: string, root: string, whole: boolean,
): TerminalPlaced[] {
    return terminals.filter((t) => t.workspaceId === workspaceId).map(({ id, pid, shell, cwd, number, spec }) => {
        const from = spec?.cwd, at = cwd ?? (from !== undefined && (whole || insideOf(from, root)) ? from : undefined);
        return { id, pid, shell, number: number ?? 1, ...(at === undefined ? {} : { folder: folderFrom(at, root, userHome()), ...(whole ? { path: at } : {}), ...(cwd === undefined ? { started: true as const } : {}) }) };
    });
}
