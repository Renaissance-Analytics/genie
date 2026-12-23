import type { Platform } from '../core/toolchain.js';
import type { CommandRunner } from './toolchain-prober.js';
import { refreshPersistedPath, type EnvPort } from './toolchain-ops.js';

/** Looks closer together than this share one read: a machine without the CLI does not pay for it (0.2 s) at each. Short: a person
 * who installs one and presses the check has to be told of it. */
export const SAVED_PATH_EVERY_MS = 5_000;
/** The read is ended here, and the look stands as it was. */
export const SAVED_PATH_LIMIT_MS = 10_000;

/**
 * THE PATH WINDOWS HAS SAVED, READ WHEN A CLI IS FOUND NOWHERE. The host lives on for days with the PATH it began with, so a CLI
 * installed since (npm, Scoop, winget) read as "not installed" until a restart. What is new goes on this process's own PATH:
 * the check, the agents' drivers and the terminals all search that one. Elsewhere than on Windows no PATH is saved to read.
 */
export class SavedPath {
    #at: number | null = null;
    #reading: Promise<void> | null = null;

    constructor(private readonly ports: { readonly platform: Platform; readonly env: EnvPort; readonly run: CommandRunner; readonly now: () => number }) {}

    #read(): Promise<void> {
        if (this.#reading) return this.#reading;
        const now = this.ports.now();
        if (this.ports.platform !== 'win32' || (this.#at !== null && now - this.#at < SAVED_PATH_EVERY_MS)) return Promise.resolve();
        this.#at = now;
        this.#reading = refreshPersistedPath(this.ports, SAVED_PATH_LIMIT_MS).finally(() => { this.#reading = null; });
        return this.#reading;
    }

    /** `look`, and once more on the saved PATH when it found nothing and that PATH has something new. */
    async check<T>(look: () => T | Promise<T>, missing: (found: T) => boolean): Promise<T> {
        const before = this.ports.env.get('PATH');
        const found = await look();
        if (!missing(found)) return found;
        await this.#read();
        return this.ports.env.get('PATH') === before ? found : look();
    }
}
