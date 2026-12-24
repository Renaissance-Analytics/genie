import { changePersonsFile } from './persons-file.js';

/**
 * THE ONE PLACE THAT CHANGES A `.gitignore` (Tynn #1307): Genie's agent files (agent-gitignore.ts), an envelope's drop folder
 * (envelope-dirty.ts) and "Add to .gitignore" (compliance-files.ts). It only ever adds lines, at the end, in the file's own line
 * endings; how that never costs the person a line is persons-file.ts's.
 */
export interface IgnoreLines {
    /** Said above them, once; null: they are the person's own wish and stand without one. */
    readonly heading: string | null;
    readonly lines: readonly string[];
    /** Added also where it stands already: a later line may have undone it. */
    readonly again?: boolean;
}

/** The text with the lines it is missing; null: it is missing none. */
export function withIgnoreLines(before: string, { heading, lines, again = false }: IgnoreLines): string | null {
    // `trim` takes the mark at the start of a file off too.
    const have = new Set(before.split(/\r?\n/).map((l) => l.trim()));
    const missing = again ? lines : lines.filter((l) => !have.has(l));
    if (missing.length === 0) return null;
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    const ended = before === '' || before.endsWith('\n') ? '' : eol;
    const apart = before === '' || heading === null ? '' : eol;
    const said = heading === null || have.has(heading) ? [] : [heading];
    return `${before}${ended}${apart}${[...said, ...missing].join(eol)}${eol}`;
}

/** `file`: a `.gitignore` in the workspace `root`. Whether it was written; thrown in words when it was left alone. */
export const addIgnoreLines = (root: string, file: string, lines: IgnoreLines): Promise<boolean> => changePersonsFile(root, file, (before) => withIgnoreLines(before, lines));
