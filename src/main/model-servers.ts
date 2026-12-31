import { createHash, randomUUID } from 'node:crypto';
import { rememberKey } from '../core/account-key.js';
import { isThisComputer, LOCAL_ADDRESS, readLocalAddress } from '../core/local-models.js';
import { AskedList } from './asked-list.js';
import { MAX_SECRET_CHARS, type Keychain, type SecretName } from './keychain.js';

/**
 * THE MODEL SERVERS A PERSON ADDED (Tynn #1610), on this machine: another computer's Ollama or LM Studio. Only a person's click
 * comes here, never an agent's call: what every agent on a server reads and writes goes to its address.
 *
 * A key is in the keychain under its server AND the address it was typed for. Another address is another name there, so a key
 * cannot reach a computer it was not meant for, whatever becomes of the file.
 */
export interface SavedServer {
    readonly id: string;
    /** What the person calls it. It stands in the list of providers. */
    readonly name: string;
    /** An origin with its port. */
    readonly address: string;
    readonly hasKey: boolean;
    /** Tokens an agent gets there. */
    readonly context: number;
    /** Agents that may ask it at the same time; the others wait. */
    readonly atOnce: number;
    /** A turn ends after this long without a sign. `null`: only the person ends it. */
    readonly stopAfterMs: number | null;
    /** LM Studio lets a model Genie loaded go after this long without work. `null`: it stays until somebody unloads it there. */
    readonly unloadAfterMs: number | null;
}
export interface ServerFields { readonly name: string; readonly address: string; readonly key?: string; readonly context?: number; readonly atOnce?: number; readonly stopAfterMs?: number | null; readonly unloadAfterMs?: number | null }
export type ServerSaved =
    | { readonly ok: true; readonly server: SavedServer }
    /** `needsKey`: the address is another one, so its key has to be typed again (or left empty). */
    | { readonly ok: false; readonly reason: string; readonly needsKey?: true };
export type ServerKey = { readonly ok: true; readonly address: string; readonly key: string | null } | { readonly ok: false; readonly reason: string };
export interface ModelServersOptions {
    /** `runtime/model-servers.json`. */
    readonly file: string;
    readonly secrets: Pick<Keychain, 'get' | 'set' | 'delete'>;
    /** `file`: this machine keeps its secrets in files of Genie's own, and no key goes into one. */
    readonly backend: 'os' | 'file';
    readonly log?: (line: string) => void;
}

/** What the fields start with, until the person types another number. Measured: an agent's instructions and tools alone take up to 15,000 tokens. */
const FRESH = { context: 65_536, atOnce: 1, stopAfterMs: null, unloadAfterMs: null } as const;
/** The fields count in minutes. */
const MINUTE_MS = 60_000, MAX_NAME = 40;
const HERE = 'This computer';
const NO_KEYCHAIN = 'Genie keeps keys only in the keychain of a computer, and this one keeps its secrets another way.';
const NO_ANSWER = 'The keychain of this computer is locked or did not answer';
const whole = (s: SavedServer | null | undefined): boolean => typeof s?.id === 'string' && typeof s.name === 'string' && typeof s.address === 'string' && typeof s.hasKey === 'boolean' && typeof s.context === 'number' && typeof s.atOnce === 'number' && (s.stopAfterMs === null || typeof s.stopAfterMs === 'number') && (s.unloadAfterMs === null || typeof s.unloadAfterMs === 'number');
const time = (ms: number | null): boolean => ms === null || (Number.isSafeInteger(ms) && ms >= MINUTE_MS);
const entryOf = (id: string, address: string): SecretName => `model-server/key/${id}/${createHash('sha256').update(address).digest('hex').slice(0, 16)}`;
const no = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class ModelServers {
    readonly #kept: AskedList<SavedServer>;
    #last: Promise<unknown> = Promise.resolve();

    constructor(private readonly o: ModelServersOptions) {
        this.#kept = new AskedList(o.file, 'the model servers a person added', whole, o.log ?? (() => undefined));
    }

    /** Copies: a change here is not seen in what a caller holds. */
    get all(): readonly SavedServer[] { return this.#kept.all.map((s) => ({ ...s })); }

    add(fields: ServerFields): Promise<ServerSaved> {
        return this.#alone(async () => {
            const next = this.#read({ id: randomUUID(), hasKey: false, ...FRESH, ...fields });
            if (typeof next === 'string') return no(next);
            const key = await this.#keep(next, fields.key ?? '');
            if (typeof key === 'string') return no(key);
            const server = { ...next, hasKey: key };
            try { await this.#kept.add({ ...server }); } catch (error) { if (key) await this.o.secrets.delete(entryOf(server.id, server.address)); throw error; }
            return { ok: true, server };
        });
    }

    /** What a change would make of it, or why it is refused. Nothing is changed. */
    would(id: string, fields: Partial<ServerFields>): { readonly ok: true; readonly old: SavedServer; readonly next: SavedServer } | Extract<ServerSaved, { readonly ok: false }> {
        const old = this.all.find((s) => s.id === id);
        if (!old) return no('That server was removed.');
        const next = this.#read({ ...old, ...fields });
        if (typeof next === 'string') return no(next);
        if (next.address !== old.address && old.hasKey && fields.key === undefined) return { ok: false, needsKey: true, reason: 'This is another address. Type its key again, or leave it empty.' };
        return { ok: true, old, next };
    }

    /** `key`: absent leaves the one there is, an empty one takes it away. */
    change(id: string, fields: Partial<ServerFields>): Promise<ServerSaved> {
        return this.#alone(async () => {
            const read = this.would(id, fields);
            if (!read.ok) return read;
            const { old, next } = read, moved = next.address !== old.address;
            const key = fields.key === undefined ? old.hasKey : await this.#keep(next, fields.key);
            if (typeof key === 'string') return no(key);
            const server = { ...next, hasKey: key };
            await this.#put(id, server);
            // The old one last: until here nothing was lost.
            if (old.hasKey && (moved || !key)) await this.o.secrets.delete(entryOf(id, old.address));
            return { ok: true, server };
        });
    }

    remove(id: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        return this.#alone(async () => {
            const old = this.#kept.all.find((s) => s.id === id);
            if (!old) return { ok: true };
            if (old.hasKey && !(await this.o.secrets.delete(entryOf(id, old.address))).ok) return no(`${NO_ANSWER}, so the key of ${old.name} is still there and the server was not removed. Unlock it, then try again.`);
            await this.#kept.remove(old);
            return { ok: true };
        });
    }

    /** The key for the address the server has now, read now. */
    async keyFor(id: string): Promise<ServerKey> {
        const server = this.all.find((s) => s.id === id);
        if (!server) return no('That server was removed.');
        if (!server.hasKey) return { ok: true, address: server.address, key: null };
        const read = await this.o.secrets.get(entryOf(id, server.address));
        if (read.kind === 'value') { rememberKey(read.value); return { ok: true, address: server.address, key: read.value }; }
        return no(read.kind === 'missing' ? `The key of ${server.name} is no longer in the keychain. Type it again.` : `${NO_ANSWER}, so Genie cannot read the key of ${server.name}.`);
    }

    /** What was typed, as it is kept, or why not. */
    #read(typed: Omit<SavedServer, 'hasKey'> & { readonly hasKey: boolean }): SavedServer | string {
        const { id, hasKey, context, atOnce, stopAfterMs, unloadAfterMs } = typed, name = typed.name.trim(), others = this.all.filter((s) => s.id !== id);
        if (name === '' || name.length > MAX_NAME) return `Give the server a name of up to ${MAX_NAME} letters.`;
        if (same(name, HERE) || others.some((s) => same(s.name, name))) return `There is already a server with the name ${name}.`;
        const at = readLocalAddress(typed.address);
        if (!at.ok) return at.reason;
        if (at.tries.length !== 1) return 'The address needs its port, for example http://192.168.1.20:11434.';
        const address = at.tries[0]!;
        if (isThisComputer(address) && Object.values(LOCAL_ADDRESS).some((own) => new URL(own).port === new URL(address).port)) return `That is this very computer. Its models are under ${HERE}.`;
        const twin = others.find((s) => s.address === address);
        if (twin) return `That address is already there, as ${twin.name}.`;
        // The person's own numbers, with no highest one of ours: what fits is said beside the field, from the server and its model.
        if (!Number.isSafeInteger(context) || context < 1) return 'Room for an agent: a whole number of tokens.';
        if (!Number.isSafeInteger(atOnce) || atOnce < 1) return 'Agents at once: a whole number, 1 or more.';
        if (!time(stopAfterMs)) return 'Stop without an answer: at least one minute.';
        if (!time(unloadAfterMs)) return 'Unload without work: at least one minute.';
        return { id, name, address, hasKey, context, atOnce, stopAfterMs, unloadAfterMs };
    }

    /** `true`: kept. `false`: none was typed. Words: why it could not be. */
    async #keep(server: SavedServer, typed: string): Promise<boolean | string> {
        const key = typed.trim();
        if (key === '') return false;
        if (/[^\x21-\x7e]/.test(key)) return 'A key is one word, with no space or line break in it.';
        if (key.length > MAX_SECRET_CHARS) return 'This is too long to be a key.';
        if (this.o.backend !== 'os') return NO_KEYCHAIN;
        rememberKey(key);
        return (await this.o.secrets.set(entryOf(server.id, server.address), key)).ok ? true : `${NO_ANSWER}, so nothing was saved. Unlock it, then try again.`;
    }

    async #put(id: string, server: SavedServer): Promise<void> {
        const old = this.#kept.all.find((s) => s.id === id)!, before = { ...old };
        Object.assign(old, server);
        try { await this.#kept.save(); } catch (error) { Object.assign(old, before); throw error; }
    }

    /** One at a time: two windows may save at once. */
    #alone<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#last.then(run);
        this.#last = mine.catch(() => undefined);
        return mine;
    }
}
