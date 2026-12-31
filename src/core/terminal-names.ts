/**
 * WHAT A TERMINAL IS CALLED where it stands alone in a tab (Tynn #1723): the folder it is in. Genie gives terminals no names, and an id says nothing
 * to a person. Pure.
 */
export interface FolderTerminal {
    readonly id: string;
    readonly shell: string;
    readonly pid: number;
    /** The folder its shell reported, as this window may know it (`folderForOthers`), or absent: not every shell does. */
    readonly folder?: string | undefined;
    /** Its number in the workspace, its own while it lives (main/terminal-host.ts). */
    readonly number?: number | undefined;
}

export interface TerminalName {
    readonly name: string;
    /** On hover: the whole path, the program and the id. */
    readonly title: string;
}

/** The last part of a path, whichever system it is from; a path with no parts (`/`) is itself. */
const lastOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** One name each. `root` is the folder they are started in, for one whose shell reports none. */
export function terminalNames(terminals: readonly FolderTerminal[], root: string): ReadonlyMap<string, TerminalName> {
    const folders = terminals.map((t) => lastOf(t.folder ?? root));
    return new Map(terminals.map((t, i) => {
        const folder = folders[i]!, program = lastOf(t.shell), shared = folders.filter((f) => f === folder).length > 1;
        return [t.id, { name: shared ? `${folder} · ${program}` : folder, title: `${t.folder ?? `Started in ${root}`} · ${program} (pid ${t.pid}) · ${t.id}` }];
    }));
}

export function folderForOthers(folder: string, _root: string, _home: string): string {
    return folder;
}
