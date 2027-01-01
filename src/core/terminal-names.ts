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
    /** In a row of tabs: the program, with its number where another of them runs the same. */
    readonly short: string;
    /** On hover: the whole path, the program and the id. */
    readonly title: string;
}

/** The parts of a path, whichever system it is from. */
const partsOf = (path: string): string[] => path.split(/[\\/]/).filter(Boolean);
const lastOf = (path: string): string => partsOf(path).pop() ?? path;
/** The program a shell is, as a person says it. */
export const programOf = (shell: string): string => lastOf(shell).replace(/[.]exe$/i, '');

/**
 * One name each: the folder; with as much of its path as tells it from another folder of that name; with the program where two are in one folder, and
 * with its number where the program is the same too. `root` is the folder they are started in, for one whose shell reports none.
 */
export function terminalNames(terminals: readonly FolderTerminal[], root: string): ReadonlyMap<string, TerminalName> {
    const all = terminals.map((t) => { const path = t.folder ?? root, parts = partsOf(path); return { t, path, parts, key: parts.join('/'), program: programOf(t.shell) }; });
    const end = (parts: readonly string[], n: number): string => parts.slice(-n).join('/');
    return new Map(all.map((one) => {
        const elsewhere = all.filter((o) => o.key !== one.key), here = all.filter((o) => o.key === one.key);
        let n = 1;
        while (n < one.parts.length && elsewhere.some((o) => end(o.parts, n) === end(one.parts, n))) n += 1;
        const number = one.t.number ?? 1, alike = here.filter((o) => o.program === one.program).length > 1;
        const name = `${end(one.parts, n) || one.path}${here.length > 1 ? ` · ${one.program}` : ''}${alike && number > 1 ? ` ${number}` : ''}`;
        const short = `${one.program}${number > 1 && all.some((o) => o !== one && o.program === one.program) ? ` ${number}` : ''}`;
        return [one.t.id, { name, short, title: `${one.t.folder ?? 'Started in the workspace’s folder'} · ${one.program} (pid ${one.t.pid}) · ${one.t.id}` }];
    }));
}

/**
 * A terminal's folder as anybody but the person whose Genie it is may know it: from the workspace's own folder on, and of one outside it the name
 * alone. The person's own folder is `~`: its name is their user name.
 */
export function folderForOthers(folder: string, root: string, home: string): string {
    const parts = partsOf(folder), top = partsOf(root), fold = (part: string | undefined): string | undefined => (/^[a-z]:/i.test(root) ? part?.toLowerCase() : part);
    const inside = top.length > 0 && !parts.includes('..') && top.every((part, i) => fold(parts[i]) === fold(part));
    const [first, ...rest] = inside ? [top[top.length - 1]!, ...parts.slice(top.length)] : [lastOf(folder)];
    return [first!.toLowerCase() === lastOf(home).toLowerCase() ? '~' : first, ...rest].join('/');
}

/** Stand-ins: what the tests ask for, answered as it is now. */
export interface TerminalPlace { readonly folder?: string | undefined; readonly path?: string | undefined; readonly started?: true | undefined; readonly number?: number | undefined }
export const terminalName = (t: { readonly id: string; readonly shell: string; readonly pid: number; readonly ended?: boolean }, place: TerminalPlace): TerminalName => terminalNames([{ id: t.id, shell: t.shell, pid: t.pid, folder: place.path ?? place.folder, number: place.number }], '/work/shop').get(t.id)!;
export const folderFrom = folderForOthers;
