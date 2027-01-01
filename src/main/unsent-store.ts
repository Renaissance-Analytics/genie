import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { readUnsent, type UnsentMessage } from '../core/unsent.js';
import { MAX_DRAFT_FILE_BYTES } from './chat-draft-store.js';

/**
 * MESSAGES SENT AND NOT YET WITH THEIR HOST, ON DISK (Tynn #1718, core/unsent.ts). Kept as what is written in a question is
 * (question-draft-store.ts), and for the same reasons: in the window's own folder, never the data root, because the words are this
 * device's, whichever machine they go to; the owner's alone (0600); a file that cannot be read is never written over.
 *
 * A LIST THAT IS THERE AND CANNOT BE READ (another program has it, no permission) stays as it is, and is tried again with every write
 * and at every start. Until then this Genie writes a list of its own beside it, `unsent-messages.<uuid>.json`; the two become one
 * once both can be read. One that is no list at all is set aside under another name.
 *
 * Written at once, in the call that says it: a press on Send is rare, and the next thing may be the end of Genie.
 *
 * ONE WINDOW HAS EACH. Two windows can show the same agent: what one of them is sending is not unsent in the other. `take` gives a window
 * what no other open one has.
 *
 * - `unsent-messages.json`: the words, and each file by its name here.
 * - `unsent-messages/<uuid>`: a file's bytes; gone with its message.
 */
const FORMAT = 1;
const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BESIDE = /^unsent-messages[.][0-9a-f-]{36}[.]json$/;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));
interface Kept { readonly message: UnsentMessage; readonly window: number | null }

export class UnsentStore {
    readonly #home: string;
    readonly #file: string;
    readonly #dir: string;
    readonly #log: (line: string) => void;
    readonly #open: (window: number) => boolean;
    readonly #kept = new Map<string, Map<string, Kept>>();
    #dirty = false;
    /** Where this Genie writes while the list itself cannot be read; `null` = to the list. */
    #beside: string | null = null;
    /** Lists beside it that are in memory: gone once what is in memory is written. */
    readonly #merged = new Set<string>();

    private constructor(home: string, options: { log?: (line: string) => void; open?: (window: number) => boolean }) {
        this.#home = home;
        this.#file = join(home, 'unsent-messages.json');
        this.#dir = join(home, 'unsent-messages');
        this.#log = options.log ?? ((line) => console.error(line));
        this.#open = options.open ?? (() => false);
    }

    /** `open`: whether that window is still there. */
    static open(home: string, options: { log?: (line: string) => void; open?: (window: number) => boolean } = {}): UnsentStore {
        const store = new UnsentStore(home, options);
        store.#read();
        return store;
    }

    take(machine: string, window: number): UnsentMessage[] {
        const of = this.#kept.get(machine);
        if (!of) return [];
        const free = [...of.values()].filter((k) => k.window === null || k.window === window || !this.#open(k.window));
        for (const { message } of free) of.set(message.id, { message, window });
        return free.map((k) => k.message).sort((a, b) => a.pressedAt - b.pressedAt);
    }

    save(machine: string, message: UnsentMessage, window: number): void {
        let of = this.#kept.get(machine);
        if (!of) this.#kept.set(machine, (of = new Map()));
        of.set(message.id, { message, window });
        this.#write();
    }

    drop(machine: string, id: string): void {
        const of = this.#kept.get(machine), gone = of?.get(id);
        if (!of || !gone) return;
        of.delete(id);
        if (of.size === 0) this.#kept.delete(machine);
        this.#write();
        for (const f of gone.message.files ?? []) this.#remove(f.kept);
    }

    async putFile(bytes: Uint8Array): Promise<string | null> {
        if (bytes.byteLength > MAX_DRAFT_FILE_BYTES) return null;
        const name = randomUUID();
        await mkdir(this.#dir, { recursive: true });
        await writeFile(join(this.#dir, name), bytes, { mode: 0o600 });
        return name;
    }

    async readFile(name: unknown): Promise<Uint8Array | null> {
        if (typeof name !== 'string' || !NAME.test(name)) return null;
        try { return new Uint8Array(await readFile(join(this.#dir, name))); }
        // There, and not readable: the window says so in its log (core/unsent.ts), and the message keeps the file's name.
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    }

    /** What could not be written before is tried once more (Genie goes). */
    flush(): void { if (this.#dirty) this.#write(); }

    #write(): void {
        this.#dirty = true;
        try {
            if (this.#beside !== null && this.#readList(this.#file) !== 'stays') { this.#merged.add(this.#beside); this.#beside = null; }
            const to = this.#beside ?? this.#file, part = `${to}.${process.pid}.tmp`;
            writeFileSync(part, JSON.stringify({ format: FORMAT, messages: Object.fromEntries([...this.#kept].map(([machine, of]) => [machine, [...of.values()].map((k) => k.message)])) }), { mode: 0o600 });
            renameOverSync(part, to);
            this.#dirty = false;
            for (const list of this.#merged) { rmSync(list, { force: true }); this.#merged.delete(list); }
        } catch (error) { this.#log(`[genie] a message that is being sent could not be kept: ${why(error)}`); }
    }

    #remove(name: string | undefined): void {
        if (name === undefined || !NAME.test(name)) return;
        try { rmSync(join(this.#dir, name), { force: true }); } catch (error) { this.#log(`[genie] a sent file could not be removed: ${why(error)}`); }
    }

    /** Takes what a list has into memory; what is there already is newer. `stays`: it could not be read, and must not be written over. */
    #readList(file: string): 'read' | 'aside' | 'stays' {
        let text: string;
        try { text = readFileSync(file, 'utf8'); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'read';
            this.#log(`[genie] unsent messages could not be read: ${why(error)}; ${file} stays as it is and is tried again`);
            return 'stays';
        }
        try {
            const raw = JSON.parse(text) as { format?: unknown; messages?: unknown } | null;
            if (raw?.format !== FORMAT || typeof raw.messages !== 'object' || raw.messages === null) throw new Error('not a file this Genie knows');
            for (const [machine, of] of Object.entries(raw.messages as Record<string, unknown>)) {
                const messages = (Array.isArray(of) ? of : []).map(readUnsent).filter((m): m is UnsentMessage => m !== null);
                if (messages.length > 0) this.#kept.set(machine, new Map([...messages.map((message): [string, Kept] => [message.id, { message, window: null }]), ...(this.#kept.get(machine) ?? [])]));
            }
            return 'read';
        } catch (error) {
            const aside = `${file}.unreadable-${Date.now()}`;
            this.#log(`[genie] unsent messages could not be read (${why(error)}); the file is kept as ${aside}`);
            // Where the move fails, the other use of it clears its own half-written file away; this one is the person's list.
            try { renameOverSync(file, aside, { remove: () => {} }); return 'aside'; }
            catch (failed) { this.#log(`[genie] and it could not be set aside, so it stays and is tried again: ${why(failed)}`); return 'stays'; }
        }
    }

    #read(): void {
        const own = this.#readList(this.#file);
        if (own === 'stays') this.#beside = join(this.#home, `unsent-messages.${randomUUID()}.json`);
        let whole = own === 'read', names: string[] = [];
        try { names = readdirSync(this.#home); } catch { /* none yet */ }
        for (const list of names.filter((n) => BESIDE.test(n)).map((n) => join(this.#home, n))) {
            const beside = this.#readList(list);
            if (beside === 'read') this.#merged.add(list); else whole = false;
        }
        // Bytes of no message: Genie ended between the two. Kept when a list could not be read.
        if (!whole) return;
        const named = new Set([...this.#kept.values()].flatMap((of) => [...of.values()].flatMap((k) => (k.message.files ?? []).map((f) => f.kept))));
        let there: string[] = [];
        try { there = readdirSync(this.#dir); } catch { /* none yet */ }
        for (const name of there) if (!named.has(name)) this.#remove(name);
    }
}
