/** What the host says of a terminal. Every window is told the same `folder` inside the workspace, so each reads the same name there. */
export interface TerminalPlace {
    /** The folder it is in, from the workspace's own on ({@link folderFrom}); absent where the host does not know it: after a start of its own, until the shell reports one. */
    readonly folder?: string | undefined;
    /** The whole path of it, for the person whose Genie it is. */
    readonly path?: string | undefined;
    /** That folder is the one it was started in: its shell has reported none yet, and a program never does. */
    readonly started?: true | undefined;
    /** Its number in the workspace, its own while it lives (main/terminal-host.ts). Absent from a host before Tynn #1855, which says no folder either. */
    readonly number?: number | undefined;
}

export interface TerminalName {
    /** Where it stands alone in a tab: its folder, its program, its number. */
    readonly name: string;
    /** In a row of tabs: its program and its number. */
    readonly short: string;
    /** On hover: the whole path, the program and the id. */
    readonly title: string;
}

/** The parts of a path, whichever system it is from. */
const partsOf = (path: string): string[] => path.split(/[\\/]/).filter(Boolean);
const lastOf = (path: string): string => partsOf(path).pop() ?? path;
/** The program a shell is, as a person says it. */
export const programOf = (shell: string): string => lastOf(shell).replace(/[.]exe$/i, '');
/** In the workspace, the last two of the way down from its own folder; else the name. */
const headOf = (folder: string): string => { const parts = partsOf(folder); return parts.length < 2 ? folder : parts.slice(1).slice(-2).join('/'); };

/**
 * WHAT A TERMINAL IS CALLED (Tynn #1855). Genie gives terminals no names, and an id says nothing to a person. Everything in the name is the terminal's
 * own, and no two of a workspace have one number, so no two read alike and no name changes because another is opened or closed. Pure.
 */
export function terminalName(t: { readonly id: string; readonly shell: string; readonly pid: number; readonly ended?: boolean }, place: TerminalPlace): TerminalName {
    const number = place.number ?? 1, program = programOf(t.shell), short = `${program}${number > 1 ? ` ${number}` : ''}${t.ended === true ? ' (ended)' : ''}`, { folder } = place;
    const where = folder === undefined ? 'Folder not known' : `${place.started === true ? 'Started in ' : ''}${place.path ?? folder}`;
    return { name: folder === undefined ? `${short} · folder not known` : `${headOf(folder)} · ${short}`, short, title: `${where} · ${program} (pid ${t.pid}) · ${t.id}` };
}

/** Whether a folder is the workspace's own or one under it. */
export function insideOf(folder: string, root: string): boolean {
    const parts = partsOf(folder), top = partsOf(root), fold = (part: string | undefined): string | undefined => (/^[a-z]:/i.test(root) ? part?.toLowerCase() : part);
    return top.length > 0 && !parts.includes('..') && top.every((part, i) => fold(parts[i]) === fold(part));
}

/**
 * A terminal's folder as every window is told it: from the workspace's own folder on, and of one outside it the name alone. The person's own folder is `~`: its name is their user name.
 */
export function folderFrom(folder: string, root: string, home: string): string {
    const parts = partsOf(folder), top = partsOf(root);
    const [first, ...rest] = insideOf(folder, root) ? [top[top.length - 1]!, ...parts.slice(top.length)] : [lastOf(folder)];
    return [first!.toLowerCase() === lastOf(home).toLowerCase() ? '~' : first, ...rest].join('/');
}
