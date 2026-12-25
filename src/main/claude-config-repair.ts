import { createHash, randomBytes } from 'node:crypto';
import { readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { renameOver } from '../core/atomic-rename.js';
import type { ClaudeConfigRepair } from '../core/claude-config-repair.js';
import { couldNotBe, LeftAlone } from './persons-file.js';

/**
 * PUTTING A DAMAGED .claude.json RIGHT (Tynn #1226). Claude Code quits at every start while its own global settings file is not
 * JSON. It copies that file into `backups` as it goes, and says itself that without the file it starts with default settings:
 * the repair is one of those two, on the person's yes, and never loses the damaged file.
 *
 * Which file it is comes from the account in use, never from what Claude Code printed. Nothing of its content is shown or logged.
 */

/** Where a Claude Code launch keeps its .claude.json, and the folders its copies of it can be in. */
export interface ClaudeConfigPlace {
    readonly file: string;
    readonly copies: readonly string[];
}

const NAME = '.claude.json';
/** The copies Claude Code makes. Its `.corrupted.` ones are the damage itself. */
const COPY = /^\.claude\.json\.backup(?:\.(\d+))?$/;

/** `dir`: the folder the launch is given (CLAUDE_CONFIG_DIR); `null` = Claude Code's default, whose file is in the home folder itself. */
export function claudeConfigPlace(dir: string | null, home: string): ClaudeConfigPlace {
    const beside = dir ?? home;
    return { file: join(beside, NAME), copies: [join(dir ?? join(home, '.claude'), 'backups'), beside] };
}

function parsed(bytes: Buffer): { readonly json: unknown } | null {
    try { return { json: JSON.parse(bytes.toString('utf8').replace(/^\ufeff/, '')) }; } catch { return null; }
}
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The newest copy that can be read; one that cannot is passed over. */
async function newestCopy(folders: readonly string[]): Promise<{ readonly at: number; readonly bytes: Buffer } | null> {
    const found: { at: number; path: string }[] = [];
    for (const folder of folders) {
        for (const name of await readdir(folder).catch((): string[] => [])) {
            const made = COPY.exec(name);
            if (!made) continue;
            const path = join(folder, name);
            const written = await stat(path).catch(() => null);
            // Its name says when it was made; an older Claude Code's says nothing.
            if (written?.isFile()) found.push({ at: made[1]?.length === 13 ? Number(made[1]) : Math.round(written.mtimeMs), path });
        }
    }
    for (const { at, path } of found.sort((a, b) => b.at - a.at)) {
        const bytes = await readFile(path).catch(() => null);
        const json = bytes ? parsed(bytes)?.json : null;
        if (bytes && typeof json === 'object' && json !== null && !Array.isArray(json)) return { at, bytes };
    }
    return null;
}

/** The damaged file, byte for byte, under its new name; proved by reading it back before anything else is touched. */
async function keep(bytes: Buffer, path: string, mode: number): Promise<void> {
    try {
        await writeFile(path, bytes, { mode, flag: 'wx' });
    } catch (error) {
        if (codeOf(error) !== 'EEXIST') { await rm(path, { force: true }).catch(() => {}); throw error; }
    }
    if (!(await readFile(path)).equals(bytes)) throw new Error(`${basename(path)} is already there with something else in it.`);
}

/**
 * `agreed` `null`, or for another file or copy than are there now: only says what would be done. With the plan's own
 * `agreed` it is done. A file that can be read, or is not there, needs nothing.
 */
export async function repairClaudeConfig(place: ClaudeConfigPlace, agreed: string | null): Promise<ClaudeConfigRepair> {
    let doing: 'read' | 'written' = 'read';
    try {
        // A link is followed to the file it names: that file is put right, and the link stays.
        const real = await realpath(place.file);
        const bytes = await readFile(real);
        if (parsed(bytes)) return { ok: true, done: true, put: null };
        const copy = await newestCopy(place.copies);
        const kept = `${NAME}.damaged-${digest(bytes)}`;
        const plan = { kept, copiedAt: copy?.at ?? null, agreed: `${digest(bytes)}:${copy ? `${copy.at}-${digest(copy.bytes)}` : 'none'}` };
        if (agreed !== plan.agreed) return { ok: true, done: false, plan };

        const mode = (await stat(real)).mode & 0o777;
        doing = 'written';
        await keep(bytes, join(dirname(real), kept), mode);
        const temp = `${real}.genie-${randomBytes(4).toString('hex')}.tmp`;
        if (copy) {
            try { await writeFile(temp, copy.bytes, { mode, flag: 'wx' }); } catch (error) { await rm(temp, { force: true }).catch(() => {}); throw error; }
        }
        // Another Claude Code wrote it while this ran: what it wrote stays.
        if (!(await readFile(real)).equals(bytes)) {
            await rm(temp, { force: true });
            return { ok: false, reason: 'The file changed while Genie was repairing it, so Genie left it as it is. Try again.' };
        }
        if (copy) await renameOver(temp, real);
        else await rm(real);
        return { ok: true, done: true, put: copy ? 'copy' : 'defaults' };
    } catch (error) {
        if (codeOf(error) === 'ENOENT') return { ok: true, done: true, put: null };
        // The person reads why in words; the code and the path are in the log (Tynn #1308).
        return { ok: false, reason: codeOf(error) === undefined ? `Genie left ${NAME} as it is: ${reasonOf(error)}` : new LeftAlone(place.file, couldNotBe(doing, place.file, error)).message };
    }
}
