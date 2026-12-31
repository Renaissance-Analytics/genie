/**
 * WHAT A TERMINAL IS CALLED where it stands alone in a tab (Tynn #1723): the folder it is in. Genie gives terminals no names, and an id says nothing
 * to a person. Pure.
 */
export interface FolderTerminal {
    readonly id: string;
    readonly shell: string;
    readonly pid: number;
    /** The folder its shell reported, or absent: not every shell does. */
    readonly cwd?: string | undefined;
}

export interface TerminalName {
    readonly name: string;
    /** On hover: the whole path, the program and the id. */
    readonly title: string;
}

export function terminalNames(_terminals: readonly FolderTerminal[], _root: string): ReadonlyMap<string, TerminalName> {
    return new Map();
}
