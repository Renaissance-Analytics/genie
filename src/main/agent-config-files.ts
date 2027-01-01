import { lstat, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'smol-toml';
import type { FileHelp } from '../core/file-help.js';
import { saidInWords, toDo } from './persons-file.js';
import { isOwnerOnlyFile, temporaryCredentialName } from './private-credentials.js';
import { leftByPrivateWrite, makePrivate, writeTextPrivate } from './store.js';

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

const TO_DO: Record<Exclude<ConfigFileProblem, 'unavailable'>, string> = {
    'own-entry': 'Rename or remove that entry, then press Sync now.',
    invalid: 'Correct what is in it, then press Sync now.',
    link: 'Put a file or folder of this workspace there, then press Sync now.',
};

/** Fixed words only: a parser's error quotes the file, and the file can hold a credential. `why`: the system's, in words (persons-file.ts). */
export class ConfigFileError extends Error {
    /** What to do about it (Tynn #1779). */
    readonly help: FileHelp;
    constructor(readonly problem: ConfigFileProblem, why?: string) {
        super(why === undefined ? WORDS[problem] : `It ${why}.`);
        this.help = { todo: problem === 'unavailable' ? toDo(why ?? '') : TO_DO[problem] };
    }
}
/** Reads or writes the file at `path`: what the system refuses is said with why (Tynn #1308). */
export const configFile = <T>(done: 'read' | 'written', path: string, run: () => Promise<T>): Promise<T> => saidInWords(done, path, run, (why) => new ConfigFileError('unavailable', why));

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

/** A missing file is `null`, told apart from one that cannot be opened. Neither the file nor its folder is followed when it is a link. A new file is the person's only. */
export interface ConfigFs {
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<void>;
    /** The person's only from now on; one they made read-only stays read-only. */
    tighten(path: string): Promise<void>;
    /** For a text with a key in it: written as a new file of the person's, which then takes the name. Whether it is the person's only: a drive that keeps no permissions stops no write. */
    replace(path: string, text: string): Promise<boolean>;
    /** What `replace` left beside it when Genie was ended in the middle, by exactly its name. Only while nobody writes the file. */
    clearLeft(path: string): Promise<void>;
}
export function nodeConfigFs(workspacePath: string): ConfigFs {
    const inspect = async (path: string, directory: boolean) => {
        try {
            const stat = await lstat(path);
            // No link, and yet not what it must be: said as what is in the way (persons-file.ts).
            if (directory && stat.isFile()) throw Object.assign(new Error('a file is where its folder has to be'), { code: 'ENOTDIR' });
            if (!directory && stat.isDirectory()) throw Object.assign(new Error('a folder has its name'), { code: 'EISDIR' });
            if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) throw new ConfigFileError('link');
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    };
    const check = async (path: string) => {
        // Compared resolved: the paths here are written with `/`, a workspace's on Windows is not, and a workspace that is itself a link is fine.
        if (resolve(dirname(path)) !== resolve(workspacePath)) await inspect(dirname(path), true);
        await inspect(path, false);
    };
    const tighten = async (path: string) => makePrivate(path, (await lstat(path)).mode & 0o600);
    const inPlace = (path: string, text: string) => writeFile(path, text, { encoding: 'utf8', mode: 0o600 });
    return {
        read: (path) => configFile('read', path, async () => {
            await check(path);
            try { return await readFile(path, 'utf8'); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
        }),
        write: (path, text) => configFile('written', path, async () => { await check(path); await inPlace(path, text); }),
        tighten: (path) => configFile('written', path, async () => { await check(path); await tighten(path); }),
        replace: (path, text) => configFile('written', path, async () => {
            await check(path);
            const there = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
            if (there !== null) {
                // A person who made it read-only meant it: refused before anything about it changes. A rename would not ask.
                await (await open(path, 'r+')).close();
                if (there.nlink > 1) {
                    await tighten(path);
                    if (!await isOwnerOnlyFile(path)) throw new ConfigFileError('unavailable', 'could not be made yours only, so Genie left it as it is');
                    await inPlace(path, text);
                    return true;
                }
            }
            let own = true;
            // No folder is made for it: the workspace's own, gone meanwhile, would be made again (Tynn #1490).
            await writeTextPrivate(path, text, { folderThere: true, onAnyDrive: true, notPrivate: () => { own = false; } });
            // Windows was asked as the file was made. Elsewhere a drive takes the mode and does not keep it.
            return own && (process.platform === 'win32' || await isOwnerOnlyFile(path));
        }),
        clearLeft: async (path) => {
            const folder = dirname(path);
            try {
                if (resolve(folder) !== resolve(workspacePath)) await inspect(folder, true);
                for (const name of await readdir(folder)) {
                    if (!leftByPrivateWrite(name, basename(path)) && !temporaryCredentialName(name, basename(path))) continue;
                    const left = join(folder, name);
                    if ((await lstat(left)).isFile()) await unlink(left);
                }
            } catch (error) {
                // No folder, or one that is a link: nothing of Genie's is in it. Anything else is said, and stops nothing.
                if (error instanceof ConfigFileError || (error as NodeJS.ErrnoException).code === 'ENOENT') return;
                console.error(`[genie] an unfinished ${basename(path)} was not removed: ${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}
