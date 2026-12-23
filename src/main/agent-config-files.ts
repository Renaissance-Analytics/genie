import { lstat, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'smol-toml';

/**
 * READING A FILE A PERSON OWNS TOO (Tynn #1230): the MCP files of a workspace hold their servers beside Genie's. A file Genie
 * does not understand is left byte for byte as it is, and is told apart from the others: it stops neither them nor an agent.
 */
export type ConfigFileProblem =
    /** It has an entry of that name that Genie did not write. */
    | 'own-entry'
    /** It is not valid JSON or TOML, or its parts are not of the kind they must be. */
    | 'invalid'
    /** It, or its folder, is a link or no plain file: Genie writes through none. */
    | 'link'
    /** The system refused to open or save it. */
    | 'unavailable';

const WORDS: Record<ConfigFileProblem, string> = {
    'own-entry': 'It has a genie entry that Genie did not write, so Genie left it as it is.',
    invalid: 'Genie could not read it, so it left it as it is.',
    link: 'It is a link, so Genie left it as it is.',
    unavailable: 'It could not be opened or saved.',
};

/** Fixed words only: a parser's error quotes the file, and the file can hold a credential. */
export class ConfigFileError extends Error {
    constructor(readonly problem: ConfigFileProblem) { super(WORDS[problem]); }
}

export type Table = Record<string, unknown>;
export const tableOf = (value: unknown): Table | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Table : null);

const BOM = String.fromCharCode(0xfeff);
/** The text without its byte-order mark, and the mark, to be put back when the file is written. */
export const splitBom = (text: string): { bom: string; body: string } => (text.startsWith(BOM) ? { bom: BOM, body: text.slice(1) } : { bom: '', body: text });

/** A JSON object, or `invalid`. */
export function jsonTable(body: string): Table {
    let value: unknown;
    try { value = JSON.parse(body); } catch { throw new ConfigFileError('invalid'); }
    const table = tableOf(value);
    if (!table) throw new ConfigFileError('invalid');
    return table;
}

/** The table under `key` (empty when there is none), or `invalid` for anything else there. */
export function innerTable(table: Table, key: string): Table {
    if (!Object.hasOwn(table, key)) return {};
    const inner = tableOf(table[key]);
    if (!inner) throw new ConfigFileError('invalid');
    return inner;
}

/** A TOML document, or `invalid`. */
export function tomlTable(body: string): Table {
    try { return parse(body, { integersAsBigInt: 'asNeeded' }) as Table; } catch { throw new ConfigFileError('invalid'); }
}

/** A missing file is `null`, told apart from one that cannot be opened. Neither the file nor its folder is followed when it is a link. */
export function nodeConfigFs(workspacePath: string): { read(path: string): Promise<string | null>; write(path: string, text: string): Promise<void> } {
    const inspect = async (path: string, directory: boolean) => {
        try {
            const stat = await lstat(path);
            if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) throw new ConfigFileError('link');
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    };
    const check = async (path: string) => {
        // Compared resolved: the paths here are written with `/`, a workspace's on Windows is not, and a workspace that is itself a link is fine.
        if (resolve(dirname(path)) !== resolve(workspacePath)) await inspect(dirname(path), true);
        await inspect(path, false);
    };
    const settled = async <T>(run: () => Promise<T>): Promise<T> => {
        try { return await run(); } catch (error) { throw error instanceof ConfigFileError ? error : new ConfigFileError('unavailable'); }
    };
    return {
        read: (path) => settled(async () => {
            await check(path);
            try { return await readFile(path, 'utf8'); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
        }),
        write: (path, text) => settled(async () => { await check(path); await writeFile(path, text, 'utf8'); }),
    };
}
