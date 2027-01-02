import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { absent, realPlace, statOf, type Gone } from './real-place.js';

/** What packages and git keep: thousands of folders, and none of a person's links. */
const SKIPPED = ['node_modules', '.git'];
/**
 * An installed plugin has about 12 folders, and the checkout of a whole marketplace some 350; but a link can lead to a
 * project of many thousands. Past this many Genie does not say that a file is none of them.
 */
const MOST_FOLDERS = 20_000;

interface Folder { readonly seen: string; readonly links: readonly string[]; readonly folders: readonly string[] }

/**
 * WHERE THE LINKS INSIDE SOME FOLDERS LEAD (Tynn #1192): to files and to folders, at any depth, and on through the folders
 * they lead to. A folder is read again only when it changed, so after the first time this only asks each one its time.
 */
export class LinkedPlaces {
    readonly #most: number;
    readonly #gone: Gone;
    #known = new Map<string, Folder>();

    constructor(most: number = MOST_FOLDERS, gone: Gone = absent) { this.#most = most; this.#gone = gone; }

    /** `all`: every link was followed. Not so past the most folders, or where something is there and cannot be read. */
    async of(roots: readonly string[]): Promise<{ readonly places: readonly string[]; readonly all: boolean }> {
        const places = new Set<string>(), met = new Set<string>(), walked = new Map<string, Folder>();
        let all = true;
        const missed = (): null => { all = false; return null; };
        /** Where a path leads; one that leads round in a circle leads to no file. */
        const placeOf = (path: string): Promise<string | null> => realPlace(path, this.#gone).catch((e: unknown) => ((e as { code?: unknown } | null)?.code === 'ELOOP' ? null : missed()));
        let next = await Promise.all(roots.map(placeOf));
        while (next.length > 0) {
            const found = [...new Set(next)].filter((p): p is string => p !== null && !met.has(p)), now = found.slice(0, this.#most - met.size);
            if (now.length < found.length) all = false;
            const read = await Promise.all(now.map((p) => this.#read(p).catch((e: unknown) => (this.#gone(e) ? null : missed()))));
            now.forEach((p, i) => { met.add(p); const folder = read[i]; if (folder) walked.set(p, folder); });
            const links = await Promise.all(read.flatMap((f) => f?.links ?? []).map(placeOf));
            for (const place of links) if (place !== null) places.add(place);
            next = [...links, ...read.flatMap((f) => f?.folders ?? [])];
        }
        this.#known = walked;
        return { places: [...places], all };
    }

    /** What is in that folder; `null` for a file, and for one that is not there. */
    async #read(folder: string): Promise<Folder | null> {
        const at = await statOf(folder);
        if (!at?.isDirectory()) return null;
        const seen = `${at.mtimeMs}|${at.ctimeMs}`, known = this.#known.get(folder);
        if (known?.seen === seen) return known;
        const entries = (await readdir(folder, { withFileTypes: true })).filter((e) => !SKIPPED.includes(e.name));
        const named = (which: (e: (typeof entries)[number]) => boolean): string[] => entries.filter(which).map((e) => join(folder, e.name));
        return { seen, links: named((e) => e.isSymbolicLink()), folders: named((e) => e.isDirectory()) };
    }
}
