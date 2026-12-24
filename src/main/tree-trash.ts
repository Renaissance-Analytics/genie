import { randomBytes } from 'node:crypto';
import { lstatSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { RENAME_RETRY_SYNC_DELAYS_MS, spinFor } from '../core/atomic-rename.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';

/**
 * A FOLDER GOES AT ONCE, ITS FILES AFTERWARDS (Tynn #1240). A PHP removal held genie-host 168 s on 2026-12-23: PHP's opcache keeps
 * its files inside the version's folder (126,805 of them in 57,600 folders where it was read), and one synchronous `rmSync`
 * deleted them all on the host's only loop. So a folder is RENAMED ASIDE, beside itself on the same disk, which is one
 * operation whatever is in it; from then on it is no version, no staging folder, nothing any list shows. Its files go in the
 * background, one tree and one operation at a time: the host's few file threads belong to everything else it does.
 *
 * What is still there after a crash, or because a program held a file, goes at the next start ({@link TreeTrash.sweep}).
 * A link is removed as a link, never entered.
 */
const ASIDE = /^[.]removing-[0-9a-f]{8}$/;
/** What stands aside is nobody's to list. */
export const isAside = (name: string): boolean => ASIDE.test(name);
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code ?? '');

export interface TreeTrashPorts {
    readonly rename?: (from: string, to: string) => void;
    readonly remove?: (path: string) => Promise<void>;
    readonly pause?: (ms: number) => void;
    readonly log?: (line: string) => void;
}

export class TreeTrash {
    readonly #rename: (from: string, to: string) => void;
    readonly #remove: (path: string) => Promise<void>;
    readonly #pause: (ms: number) => void;
    /** Where a delete that did not finish is said. */
    log: (line: string) => void;
    #tail: Promise<void> = Promise.resolve();
    readonly #known = new Set<string>();

    constructor(ports: TreeTrashPorts = {}) {
        this.#rename = ports.rename ?? renameSync;
        this.#remove = ports.remove ?? ((path) => removeTreeNoFollow(path, 1));
        this.#pause = ports.pause ?? spinFor;
        this.log = ports.log ?? (() => {});
    }

    /**
     * Take `path` away now. A file or a link is deleted here; a folder goes aside and its files follow. Throws, with the folder
     * whole and in its place, when something still uses it (Windows refuses to rename a folder with an open file in it).
     */
    take(path: string): void {
        const at = lstatSync(path, { throwIfNoEntry: false });
        if (at === undefined) return;
        if (at.isSymbolicLink()) { try { unlinkSync(path); } catch { rmdirSync(path); } return; }
        if (!at.isDirectory()) { unlinkSync(path); return; }
        const aside = join(dirname(path), `.removing-${randomBytes(4).toString('hex')}`);
        for (let attempt = 0; ; attempt += 1) {
            try { this.#rename(path, aside); break; } catch (error) {
                const code = codeOf(error);
                if (!HELD.has(code)) throw error;
                const wait = RENAME_RETRY_SYNC_DELAYS_MS[attempt];
                if (wait === undefined) throw Object.assign(new Error(`something still uses its files (${code}); stop what uses it and try again`), { code });
                this.#pause(wait);
            }
        }
        this.#later(aside);
    }

    /** What earlier runs left under Genie's toolchain folder (`<lang>-versions/`, `playwright/cli/`): how many trees were found. */
    async sweep(toolchainDir: string): Promise<number> {
        let found = 0;
        const look = async (dir: string, deeper: number): Promise<void> => {
            const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
            for (const entry of entries) {
                // A link reads as neither: nothing outside this folder is ever reached.
                if (!entry.isDirectory()) continue;
                const path = join(dir, entry.name);
                if (isAside(entry.name)) { if (this.#later(path)) found += 1; }
                else if (deeper > 0) await look(path, deeper - 1);
            }
        };
        await look(toolchainDir, 2);
        return found;
    }

    /** Delete a folder somebody else set aside (main/php-cache.ts), in this same line and only once. Settles when it has gone, or has been said not to have. */
    finish(aside: string): Promise<void> {
        this.#later(aside);
        return this.#tail;
    }

    /** Settles once everything taken so far has gone, or has been said not to have. */
    idle(): Promise<void> { return this.#tail; }

    #later(aside: string): boolean {
        if (this.#known.has(aside)) return false;
        this.#known.add(aside);
        this.#tail = this.#tail.then(async () => {
            // One that has gone was listed before that by whoever asks for it now (main/php-cache.ts): not a second time.
            try { if (lstatSync(aside, { throwIfNoEntry: false }) !== undefined) await this.#remove(aside); } catch (error) {
                this.log(`${basename(dirname(aside))}: a removed folder's files are not deleted yet (${error instanceof Error ? error.message : String(error)}); the next start tries again`);
            } finally { this.#known.delete(aside); }
        });
        return true;
    }
}

/** The one every toolchain removal and install cleanup in this process uses. */
export const toolchainTrash = new TreeTrash();
