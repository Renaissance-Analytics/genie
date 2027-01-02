import { randomUUID } from 'node:crypto';
import { readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readHeldSync, renameOverSync, setAsideSync } from '../core/atomic-rename.js';

/** What a list holds, by two names (a machine and a form; a surface and a question), as it is written. */
export type Words = Record<string, Record<string, unknown>>;
/** One that was typed or let go, and its number: the higher is the later. */
type Change = readonly [string, string, number];

/**
 * ONE LIST OF WHAT THE PERSON TYPED AND HAS NOT SENT OR SAVED, ON DISK (Tynn #1847): `<name>.json`, replaced whole.
 *
 * One that is no list this Genie knows is set aside. One that is there and can neither be read nor be set aside (another program has it)
 * STAYS AS IT IS: it is tried again before each write, and what is typed meanwhile goes to a list of its own beside it,
 * `<name>.meanwhile-<uuid>.json`. Once each can be read they become one.
 *
 * WHILE THERE IS MORE THAN ONE, each change has a number that only rises, and is written with it: of two lists that have the same thing the
 * later change holds, whichever was read first and whatever the clock says. What has no number was there before them all. A list's own time on
 * disk is its highest number, so that one that cannot be read is known to be older all the same.
 *
 * Synchronous: a few kilobytes, and nothing asynchronous finishes in a process that is exiting. The owner's alone (0600).
 */
const FORMAT = 1;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isChange = (v: unknown): v is Change => Array.isArray(v) && typeof v[0] === 'string' && typeof v[1] === 'string' && Number.isFinite(v[2]);
const keyOf = (a: string, b: string): string => JSON.stringify([a, b]);

export class KeptWords {
    readonly #dir: string;
    /** The list's own file, by its name as those beside it. */
    readonly #name: string;
    readonly #field: string;
    readonly #what: string;
    readonly #log: (line: string) => void;
    /** There, and not read yet. */
    readonly #unread = new Set<string>();
    /** Lists beside it that are in memory: gone once the list is written. */
    readonly #taken = new Set<string>();
    /** The list beside it this run writes. */
    #beside: string | null = null;
    readonly #changes = new Map<string, Change>();
    #last = 0;

    /** `field`: what the file calls its words; `what`: what they are, for the log. */
    constructor(file: string, field: string, what: string, log: (line: string) => void) { this.#dir = dirname(file); this.#name = basename(file); this.#field = field; this.#what = what; this.#log = log; }

    /** All that is kept, as Genie opens. */
    read(): Words {
        const all = this.#take({}, [this.#name, ...this.#besides()]);
        if (!this.#others()) this.#changes.clear();
        return all;
    }

    /** One was typed or let go. `true`: a list could not be read, and may have it. */
    changed(a: string, b: string): boolean {
        if (this.#others()) { this.#last = Math.max(Date.now(), this.#last + 1); this.#changes.set(keyOf(a, b), [a, b, this.#last]); }
        return this.#unread.size > 0;
    }

    /** Before a write: what could not be read is tried again. All there is, once some of it could; `null`: nothing else than `now`. */
    again(now: Words): Words | null {
        const before = this.#unread.size, all = this.#take(now, [...this.#unread], []);
        return this.#unread.size < before ? all : null;
    }

    /** Keep these. `true`: in the list itself, and no other file has anything else. Throws when it could not be written. */
    write(words: Words): boolean {
        if (this.#unread.has(this.#name)) {
            this.#beside ??= `${basename(this.#name, '.json')}.meanwhile-${randomUUID()}.json`;
            this.#put(this.#beside, words);
            return false;
        }
        this.#put(this.#name, words);
        if (this.#beside !== null) { this.#taken.add(this.#beside); this.#beside = null; }
        for (const name of this.#taken) { try { rmSync(join(this.#dir, name), { force: true }); this.#taken.delete(name); } catch { /* It is older, and says so. */ } }
        if (this.#others()) return false;
        this.#changes.clear();
        return true;
    }

    #others(): boolean { return this.#unread.size > 0 || this.#taken.size > 0 || this.#beside !== null; }

    /** `now` with what these lists have that is later. */
    #take(now: Words, names: readonly string[], delaysMs?: readonly number[]): Words {
        const all: Words = { ...now };
        for (const name of names) {
            const list = this.#list(name, delaysMs);
            if (list === 'stays') {
                this.#unread.add(name);
                try { this.#last = Math.max(this.#last, Math.ceil(statSync(join(this.#dir, name)).mtimeMs)); } catch { /* The clock has to do. */ }
                continue;
            }
            this.#unread.delete(name);
            if (name !== this.#name) this.#taken.add(name);
            if (list === null) continue;
            const words = list[this.#field] as Record<string, unknown>, of = (a: string): Record<string, unknown> => { const one = words[a]; return isObject(one) ? one : {}; };
            const has = new Map(Object.keys(words).flatMap((a) => Object.keys(of(a)).map((b): [string, Change] => [keyOf(a, b), [a, b, 0]])));
            for (const change of (Array.isArray(list.changes) ? list.changes : []).filter(isChange)) has.set(keyOf(change[0], change[1]), change);
            for (const [key, change] of has) {
                const [a, b, number] = change;
                this.#last = Math.max(this.#last, number);
                if (number <= (this.#changes.get(key)?.[2] ?? -1)) continue;
                if (number > 0) this.#changes.set(key, change);
                const { [b]: _was, ...rest } = all[a] ?? {}, one = of(a)[b];
                if (one !== undefined) all[a] = { ...rest, [b]: one };
                else if (Object.keys(rest).length > 0) all[a] = rest;
                else delete all[a];
            }
        }
        return all;
    }

    #put(name: string, words: Words): void {
        const file = join(this.#dir, name), part = `${file}.${process.pid}.tmp`, changes = [...this.#changes.values()];
        writeFileSync(part, JSON.stringify({ format: FORMAT, [this.#field]: words, ...(changes.length > 0 ? { changes } : {}) }), { mode: 0o600 });
        if (changes.length > 0) try { utimesSync(part, new Date(), new Date(this.#last)); } catch { /* It has the time of now. */ }
        renameOverSync(part, file);
    }

    #besides(): string[] {
        const first = `${basename(this.#name, '.json')}.meanwhile-`;
        try { return readdirSync(this.#dir).filter((name) => name.startsWith(first) && name.endsWith('.json')); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#log(`[genie] ${this.#what} could not be read: ${why(error)}`); return []; }
    }

    /** What the file says; `null`: there is none, or it was set aside. */
    #list(name: string, delaysMs?: readonly number[]): Record<string, unknown> | null | 'stays' {
        const file = join(this.#dir, name);
        let text: string;
        try { text = readHeldSync(file, delaysMs); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            this.#log(`[genie] ${this.#what} could not be read: ${why(error)}; ${file} stays as it is and is tried again`);
            return 'stays';
        }
        try {
            const raw: unknown = JSON.parse(text);
            if (!isObject(raw) || raw.format !== FORMAT || !isObject(raw[this.#field])) throw new Error('not a file this Genie knows');
            return raw;
        } catch (error) {
            const aside = `${file}.unreadable-${Date.now()}`;
            try { setAsideSync(file, aside); this.#log(`[genie] ${this.#what} could not be read (${why(error)}); the file is kept as ${aside}`); return null; }
            catch (failed) { this.#log(`[genie] ${this.#what} could not be read (${why(error)}), nor be set aside: ${why(failed)}; ${file} stays as it is and is tried again`); return 'stays'; }
        }
    }
}
