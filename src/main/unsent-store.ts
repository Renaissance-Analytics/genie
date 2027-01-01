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
 * device's, whichever machine they go to; the owner's alone (0600); a file that cannot be read is set aside, never written over.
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
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));
interface Kept { readonly message: UnsentMessage; readonly window: number | null }

export class UnsentStore {
    readonly #file: string;
    readonly #dir: string;
    readonly #log: (line: string) => void;
    readonly #open: (window: number) => boolean;
    readonly #kept = new Map<string, Map<string, Kept>>();
    #dirty = false;

    private constructor(home: string, options: { log?: (line: string) => void; open?: (window: number) => boolean }) {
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
            const part = `${this.#file}.${process.pid}.tmp`;
            writeFileSync(part, JSON.stringify({ format: FORMAT, messages: Object.fromEntries([...this.#kept].map(([machine, of]) => [machine, [...of.values()].map((k) => k.message)])) }), { mode: 0o600 });
            renameOverSync(part, this.#file);
            this.#dirty = false;
        } catch (error) { this.#log(`[genie] a message that is being sent could not be kept: ${why(error)}`); }
    }

    #remove(name: string | undefined): void {
        if (name === undefined || !NAME.test(name)) return;
        try { rmSync(join(this.#dir, name), { force: true }); } catch (error) { this.#log(`[genie] a sent file could not be removed: ${why(error)}`); }
    }

    #read(): void {
        let text: string;
        try { text = readFileSync(this.#file, 'utf8'); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#log(`[genie] unsent messages could not be read: ${why(error)}`);
            return;
        }
        try {
            const raw = JSON.parse(text) as { format?: unknown; messages?: unknown } | null;
            if (raw?.format !== FORMAT || typeof raw.messages !== 'object' || raw.messages === null) throw new Error('not a file this Genie knows');
            for (const [machine, of] of Object.entries(raw.messages as Record<string, unknown>)) {
                const messages = (Array.isArray(of) ? of : []).map(readUnsent).filter((m): m is UnsentMessage => m !== null);
                if (messages.length > 0) this.#kept.set(machine, new Map(messages.map((message) => [message.id, { message, window: null }])));
            }
        } catch (error) {
            const aside = `${this.#file}.unreadable-${Date.now()}`;
            this.#log(`[genie] unsent messages could not be read (${why(error)}); the file is kept as ${aside}`);
            try { renameOverSync(this.#file, aside); } catch (failed) { this.#log(`[genie] and it could not be set aside: ${why(failed)}`); }
            return;
        }
        // Bytes of no message: Genie ended between the two. Kept when the list could not be read.
        const named = new Set([...this.#kept.values()].flatMap((of) => [...of.values()].flatMap((k) => (k.message.files ?? []).map((f) => f.kept))));
        let there: string[] = [];
        try { there = readdirSync(this.#dir); } catch { /* none yet */ }
        for (const name of there) if (!named.has(name)) this.#remove(name);
    }
}
