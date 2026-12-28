import { join } from 'node:path';
import { runtimeDir } from './paths.js';
import { makePrivate, PRIVATE_FILE, readJson, writeJsonAtomic } from './store.js';

/**
 * WHOSE AGENTS' MAIL THE PERSON HERE TURNED OFF (Tynn #1268), kept over a restart until they turn it on again: each as
 * `guest-<hash>`, whom their grant proves, never their account or their name.
 *
 * A file that cannot be read says nothing about who was in it, so everybody is off until the person here says otherwise;
 * what they say then holds until Genie closes, and the file is left as it is.
 */
export class GuestMailOff {
    readonly #file: string;
    readonly #off: Set<string>;
    /** With an unreadable file: who was turned on since. Null = the file was read. */
    readonly #on: Set<string> | null;

    private constructor(file: string, off: Iterable<string>, readable: boolean) {
        this.#file = file;
        this.#off = new Set(off);
        this.#on = readable ? null : new Set();
    }

    static async open(userData: string): Promise<GuestMailOff> {
        const file = join(runtimeDir(userData), 'guest-mail-off.json');
        await makePrivate(file);
        try {
            const kept = await readJson<{ off?: unknown } | null>(file, { off: [] });
            if (!Array.isArray(kept?.off) || !kept.off.every((g) => typeof g === 'string')) throw new Error(`${file} is not a list of people`);
            return new GuestMailOff(file, kept.off as string[], true);
        } catch (error) {
            console.error(`[genie] whose agent mail is off could not be read, so it is off for everybody: ${error instanceof Error ? error.message : String(error)}`);
            return new GuestMailOff(file, [], false);
        }
    }

    has(guest: string): boolean {
        return this.#on === null ? this.#off.has(guest) : !this.#on.has(guest);
    }

    /** In force at once; resolves when it is kept, and rejects, in words, when it holds only until Genie closes. */
    async set(guest: string, off: boolean): Promise<void> {
        if (this.#on !== null) {
            if (off) this.#on.delete(guest);
            else this.#on.add(guest);
            throw new Error('this holds until Genie closes: the file it is kept in cannot be read');
        }
        if (off) this.#off.add(guest);
        else this.#off.delete(guest);
        try { await writeJsonAtomic(this.#file, { off: [...this.#off] }, PRIVATE_FILE); } catch (error) {
            throw new Error(`this holds until Genie closes: it could not be kept (${error instanceof Error ? error.message : String(error)})`);
        }
    }
}
