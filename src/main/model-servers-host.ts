import { readLocalAddress } from '../core/local-models.js';
import { MODEL_SERVERS_METHODS, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import { tryServer, type ServerTried } from './model-server-test.js';
import type { ModelServers, SavedServer, ServerFields, ServerSaved } from './model-servers.js';
import type { ServerChecked, ServerRooms } from './server-rooms.js';

/**
 * THE MODEL SERVERS A PERSON ADDED, AS EVERY WINDOW SEES THEM (Tynn #1610, Settings, Providers): each with what the last look and the
 * last "Load and check" found. Those are kept only while Genie runs: another day they may no longer be so.
 *
 * A look and a check are answered at once and seen as they work; loading a model can take many minutes. No answer here has a key in it.
 */
/** `broken`: it ended by itself, inside Genie. */
export type Checked = (ServerChecked | { readonly ok: false; readonly why: 'broken'; readonly reason: string }) & { readonly at: number };
export interface ServerRow {
    readonly server: SavedServer;
    readonly looking: boolean;
    readonly tried: ServerTried | null;
    readonly checking: { readonly model: string; readonly since: number } | null;
    /** By the model's name. */
    readonly checked: Readonly<Record<string, Checked>>;
}
export interface ModelServersView { readonly servers: readonly ServerRow[] }
export type ServerAct =
    | { readonly kind: 'look' | 'stop' | 'remove'; readonly id: string }
    /** `second`: the person was told what a second copy takes, and pressed on. */
    | { readonly kind: 'check'; readonly id: string; readonly model: string; readonly second: boolean };
export type ServerActed = { readonly ok: true; readonly left?: number } | { readonly ok: false; readonly reason: string };
export interface ModelServersHostOptions {
    readonly servers: ModelServers;
    readonly rooms: Pick<ServerRooms, 'check' | 'change' | 'remove'>;
    readonly tryOne?: typeof tryServer;
    readonly now?: () => number;
}
interface Seen { look: object | null; tried: ServerTried | null; check: { readonly model: string; readonly since: number; readonly off: AbortController } | null; checked: Record<string, Checked> }

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const no = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

export class ModelServersHost {
    readonly #seen = new Map<string, Seen>();
    readonly #listeners = new Set<() => void>();
    readonly #try: typeof tryServer;
    readonly #now: () => number;

    constructor(private readonly o: ModelServersHostOptions) { this.#try = o.tryOne ?? tryServer; this.#now = o.now ?? Date.now; }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #told(): void { for (const l of this.#listeners) l(); }

    list(): ModelServersView {
        return { servers: this.o.servers.all.map((server) => { const s = this.#of(server.id); return { server, looking: s.look !== null, tried: s.tried, checking: s.check ? { model: s.check.model, since: s.check.since } : null, checked: { ...s.checked } }; }) };
    }

    /** A new one, or with `id` a change of one. */
    async save(fields: Partial<ServerFields>, id?: string): Promise<ServerSaved> {
        const old = this.o.servers.all.find((s) => s.id === id);
        const done = id === undefined ? await this.o.servers.add({ ...fields, name: fields.name ?? '', address: fields.address ?? '' }) : await this.o.rooms.change(id, fields, () => { this.#of(id).check?.off.abort(); });
        if (done.ok && old) {
            const s = this.#of(done.server.id);
            // What was seen is about the address and the key it was seen with, and a check about the room it was made with.
            if (done.server.address !== old.address || fields.key !== undefined) { s.look = null; s.tried = null; s.checked = {}; s.check?.off.abort(); }
            if (done.server.context !== old.context) { s.checked = {}; s.check?.off.abort(); }
        }
        if (done.ok) this.#told();
        return done;
    }

    /** "Test" in the form: what is typed there now, saved or not. The saved key goes only to the address it was saved for. */
    async tryTyped({ id, address, key }: { readonly id?: string; readonly address: string; readonly key?: string }): Promise<ServerTried> {
        let use = key ?? '';
        if (key === undefined && id !== undefined) {
            const saved = this.o.servers.all.find((s) => s.id === id), typed = readLocalAddress(address);
            if (saved?.hasKey && typed.ok && typed.tries.length === 1 && typed.tries[0] === saved.address) {
                const read = await this.o.servers.keyFor(saved.id);
                if (!read.ok) return { ok: false, what: read.reason, cure: '' };
                use = read.key ?? '';
            }
        }
        return this.#try(address, use === '' ? {} : { key: use });
    }

    async act(action: ServerAct): Promise<ServerActed> {
        const server = this.o.servers.all.find((s) => s.id === action.id);
        if (!server) return action.kind === 'remove' ? { ok: true, left: 0 } : no('That server was removed.');
        const seen = this.#of(server.id);
        if (action.kind === 'stop') { seen.check?.off.abort(); return { ok: true }; }
        if (action.kind === 'remove') {
            seen.check?.off.abort();
            const done = await this.o.rooms.remove(server.id);
            if (done.ok) { this.#seen.delete(server.id); this.#told(); }
            return done;
        }
        if (action.kind !== 'check') { if (seen.look === null) void this.#look(server, seen); return { ok: true }; }
        if (seen.check) return no(`${server.name} is loading ${seen.check.model} now. One at a time.`);
        void this.#check(server.id, action.model, action.second, seen);
        return { ok: true };
    }

    async #look(server: SavedServer, seen: Seen): Promise<void> {
        const mine = seen.look = {};
        this.#told();
        const said = await this.tryTyped({ id: server.id, address: server.address }).catch((error: unknown): ServerTried => ({ ok: false, what: words(error), cure: '' }));
        // Meanwhile it got another address or key: this was about the one of before.
        if (seen.look !== mine) return;
        seen.look = null; seen.tried = said;
        this.#told();
    }

    async #check(id: string, model: string, second: boolean, seen: Seen): Promise<void> {
        const mine = seen.check = { model, since: this.#now(), off: new AbortController() };
        this.#told();
        let said: Checked;
        try { said = { ...await this.o.rooms.check(id, model, { second, signal: mine.off.signal }), at: this.#now() }; } catch (error) { said = { ok: false, why: 'broken', reason: words(error), at: this.#now() }; }
        seen.check = null;
        if (!mine.off.signal.aborted) seen.checked = { ...seen.checked, [model]: said };
        this.#told();
    }

    #of(id: string): Seen {
        let seen = this.#seen.get(id);
        if (!seen) { seen = { look: null, tried: null, check: null, checked: {} }; this.#seen.set(id, seen); }
        return seen;
    }
}

const objectOf = (from: unknown): Record<string, unknown> | null => (typeof from === 'object' && from !== null && !Array.isArray(from) ? from as Record<string, unknown> : null);

/** What a window sent, only the fields there are. `null`: one is of another kind. */
export function serverFieldsOf(from: unknown): Partial<ServerFields> | null {
    const v = objectOf(from), out: Record<string, unknown> = {};
    if (!v) return null;
    for (const [name, right] of [['name', 'string'], ['address', 'string'], ['key', 'string'], ['context', 'number'], ['atOnce', 'number'], ['stopAfterMs', 'number'], ['unloadAfterMs', 'number']] as const) {
        const it = v[name];
        if (it === undefined) continue;
        if (typeof it !== right && !((name === 'stopAfterMs' || name === 'unloadAfterMs') && it === null)) return null;
        out[name] = it;
    }
    return out;
}
export function serverActOf(from: unknown): ServerAct | null {
    const v = objectOf(from), kind = v?.['kind'], id = v?.['id'], model = v?.['model'];
    if (typeof id !== 'string' || id === '') return null;
    if (kind === 'look' || kind === 'stop' || kind === 'remove') return { kind, id };
    return kind === 'check' && typeof model === 'string' && model !== '' ? { kind, id, model, second: v?.['second'] === true } : null;
}

const untried = (what: string): ServerTried => ({ ok: false, what, cure: '' });
const NONE = 'This Genie has no model servers.', WRONG = 'That is not a model server.';
export const isModelServersMethod = (method: string): method is (typeof MODEL_SERVERS_METHODS)[number] => (MODEL_SERVERS_METHODS as readonly string[]).includes(method);
/** genie-host's own answers for the family. A host without them (a test's) has none to show. */
export function modelServersOwnAnswers(host: () => ModelServersHost | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    const guarded = (run: (it: ModelServersHost, args: unknown[]) => Promise<unknown>, refuse: (why: string) => unknown = no) => async (args: unknown[]): Promise<unknown> => {
        const it = host();
        if (!it) return refuse(NONE);
        try { return await run(it, args); } catch (error) { return refuse(`Genie could not do that: ${words(error)}`); }
    };
    return {
        'modelServers.list': async () => host()?.list() ?? null,
        'modelServers.save': guarded(async (it, [typed, id]) => { const fields = serverFieldsOf(typed); return fields === null || (id !== undefined && typeof id !== 'string') ? no(WRONG) : it.save(fields, id); }),
        'modelServers.try': guarded(async (it, [typed]) => {
            const fields = serverFieldsOf(typed), id = objectOf(typed)?.['id'];
            return fields?.address === undefined ? untried(WRONG) : it.tryTyped({ address: fields.address, ...(fields.key === undefined ? {} : { key: fields.key }), ...(typeof id === 'string' ? { id } : {}) });
        }, untried),
        'modelServers.act': guarded(async (it, [typed]) => { const action = serverActOf(typed); return action === null ? no(WRONG) : it.act(action); }),
    };
}
