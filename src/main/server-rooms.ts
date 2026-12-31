import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { LocalServer } from '../core/local-models.js';
import { changesUntried } from '../core/local-words.js';
import { instructionsArrive, type Arrival } from './instructions-arrive.js';
import { FarLmStudio, type FarCopy } from './lmstudio-far.js';
import { askLocal } from './local-http.js';
import { startForwarder } from './local-forwarder.js';
import { lookForServer } from './local-servers.js';
import { ollamaDetails, tryServer } from './model-server-test.js';
import type { ModelServers, SavedServer, ServerFields, ServerSaved } from './model-servers.js';
import { OllamaRoom, type Room, type RoomChecked } from './ollama-room.js';

/**
 * ROOM FOR AN AGENT ON A SERVER THE PERSON ADDED (Tynn #1610), whichever of the two programs it is. One thing at a time for each
 * server: a look between another's look and its deed would judge what is no longer so.
 *
 * Ollama gets a name of Genie's own, marked by the server's id: each computer that added it has another one. Those names go when
 * the server is removed or gets another address. In LM Studio nothing is ever taken away.
 */
export type NoWay =
    | { readonly ok: false; readonly why: 'removed' }
    /** `reason`: for the person. Nothing was sent. */
    | { readonly ok: false; readonly why: 'key'; readonly reason: string }
    | { readonly ok: false; readonly why: 'server'; readonly what: string; readonly cure: string };
type Refused = Exclude<Room | FarCopy, { readonly ok: true }>;
export type ServerRefused = NoWay | (Exclude<Refused, { readonly why: 'server' }> & { readonly server: LocalServer });
/** `asked`: what the person set. It is loaded with no more than the model itself holds (`maxContext`). */
interface Given { readonly ok: true; readonly server: LocalServer; readonly name: string; readonly context: number; readonly asked: number; readonly maxContext: number | null }
export type ServerChecked = (Given & Partial<Pick<RoomChecked, 'others'>> & { readonly sizeBytes?: number | null; readonly cardBytes?: number | null; readonly instructions: Arrival; /** For the person: what a model may do on this system. */ readonly changesUntried?: string }) | ServerRefused;
/** `end`: the turn is over. Until then its name is not taken away. */
export type ServerTurn = (Given & { readonly end: () => void }) | ServerRefused;
/** `left`: names of Genie's that stay at a server that could not be reached. */
export type ServerRemoved = { readonly ok: true; readonly left: number } | { readonly ok: false; readonly reason: string };
export interface ServerRoomsOptions {
    readonly servers: ModelServers;
    /** `runtime/model-server-names/`: a file for each server. */
    readonly folder: string;
    /** The certificates to trust. Tests name theirs. */
    readonly roots?: () => readonly string[];
    readonly log?: (line: string) => void;
    /** Where the agents' commands run: this computer, not the server's. */
    readonly system?: NodeJS.Platform;
}
interface At { readonly saved: SavedServer; readonly key: string | null }
interface Model { readonly server: LocalServer; readonly max: number | null; readonly want: number }

export class ServerRooms {
    readonly #last = new Map<string, Promise<unknown>>();
    readonly #turns = new Map<string, string[]>();
    /** Turns that get their room now, or wait for it. */
    readonly #starting = new Map<string, number>();
    /** Another address is being saved: a change that comes after it waits. */
    readonly #moving = new Map<string, number>();

    constructor(private readonly o: ServerRoomsOptions) {}

    /** The person pressed "Load and check". `second`: they were told what a second copy in LM Studio takes, and pressed on. */
    check(id: string, model: string, { second, signal }: { readonly second: boolean; readonly signal: AbortSignal }): Promise<ServerChecked> {
        return this.#alone(id, async () => {
            const at = await this.#at(id);
            if ('ok' in at) return at;
            const m = await this.#model(at, model);
            if ('ok' in m) return m;
            const room = m.server === 'ollama' ? await this.#ollama(at, signal).check(model, m.want) : await this.#lmStudio(at, signal).check(model, m.want, { second });
            if (!room.ok) return this.#refused(at, m, room);
            await this.#others(at, m, model, room.name);
            const system = this.o.system ?? process.platform, untried = changesUntried(system);
            const forwarder = await startForwarder({ to: at.saved.address, server: m.server, system, ...(at.key === null ? {} : { serverKey: at.key }), ...this.#roots, ...(this.o.log === undefined ? {} : { log: this.o.log }) });
            try { return { ...room, ...this.#given(at, m), instructions: await instructionsArrive(forwarder, room.name, signal), ...(untried === undefined ? {} : { changesUntried: untried }) }; } finally { await forwarder.close(); }
        });
    }

    /** What is really loaded, and the name to send to. */
    beforeTurn(id: string, model: string): Promise<ServerTurn> {
        return this.#counted(this.#starting, id, () => this.#alone(id, async () => {
            const at = await this.#at(id);
            if ('ok' in at) return at;
            const m = await this.#model(at, model);
            if ('ok' in m) return m;
            let room: Room | FarCopy;
            if (m.server === 'ollama') {
                const ollama = this.#ollama(at), made = await ollama.prepare(model, m.want);
                room = made.ok ? await ollama.beforeTurn(made.name) : made;
            } else room = await this.#lmStudio(at).beforeTurn(model, m.want);
            if (!room.ok) return this.#refused(at, m, room);
            const { name, context } = room, turns = this.#turns.get(id) ?? [];
            this.#turns.set(id, [...turns, name]);
            await this.#others(at, m, model, name);
            let over = false;
            return { ok: true, name, context, ...this.#given(at, m), end: () => { if (over) return; over = true; const left = [...(this.#turns.get(id) ?? [])]; left.splice(left.indexOf(name), 1); this.#turns.set(id, left); } };
        }));
    }

    /**
     * As the person typed it, and no load holds it up: that can take twenty minutes. Only another address has to wait until nothing is
     * under way there, for Genie's names at the one of before go first. `stop` ends what the person started; an agent's turn is not
     * ended, it refuses the change. What would be refused ends nothing.
     */
    async change(id: string, fields: Partial<ServerFields>, stop: () => void = () => undefined): Promise<ServerSaved & { readonly left?: number }> {
        const first = this.o.servers.would(id, fields);
        if (!first.ok) return first;
        const moves = first.next.address !== first.old.address;
        if (!moves && !this.#moving.has(id)) return this.o.servers.change(id, fields);
        if (moves && (this.#busy(id) || this.#starting.has(id))) return this.#works(first.old);
        if (moves) stop();
        return this.#counted(this.#moving, id, () => this.#alone(id, async () => {
            // Another change may have come before this one.
            const now = this.o.servers.would(id, fields);
            if (!now.ok) return now;
            if (now.next.address === now.old.address) return this.o.servers.change(id, fields);
            if (this.#busy(id)) return this.#works(now.old);
            const left = await this.#away(id), done = await this.o.servers.change(id, fields);
            if (done.ok) this.#forget(id);
            return done.ok ? { ...done, left } : done;
        }));
    }

    /** `stop`: as in {@link change}. */
    async remove(id: string, stop: () => void = () => undefined): Promise<ServerRemoved> {
        const there = this.o.servers.all.find((s) => s.id === id);
        if (there && (this.#busy(id) || this.#starting.has(id))) return this.#works(there);
        stop();
        return this.#alone(id, async () => {
            const old = this.o.servers.all.find((s) => s.id === id);
            if (!old) return { ok: true, left: 0 };
            if (this.#busy(id)) return this.#works(old);
            // The names first: after the server is gone from the list nobody knows where they are.
            const left = await this.#away(id), done = await this.o.servers.remove(id);
            if (!done.ok) return done;
            this.#forget(id);
            return { ok: true, left };
        });
    }

    /** Now and then: names no agent uses any more, and those whose model the person removed. */
    async tidy(): Promise<void> {
        for (const { id } of this.o.servers.all) await this.#alone(id, async () => { const at = await this.#at(id); if (!('ok' in at)) { const ollama = this.#ollama(at); if (ollama.kept.length > 0) await ollama.tidy(); } });
    }

    #busy(id: string): boolean { return (this.#turns.get(id) ?? []).length > 0; }
    #works({ name }: SavedServer): { readonly ok: false; readonly reason: string } { return { ok: false, reason: `An agent works on ${name} now. Stop it, or wait until it is done.` }; }
    async #counted<T>(of: Map<string, number>, id: string, run: () => Promise<T>): Promise<T> {
        of.set(id, (of.get(id) ?? 0) + 1);
        try { return await run(); } finally { const left = of.get(id)! - 1; if (left === 0) of.delete(id); else of.set(id, left); }
    }
    #file(id: string): string { return join(this.o.folder, `${id}.json`); }
    #forget(id: string): void { rmSync(this.#file(id), { force: true }); }
    get #roots(): { readonly roots?: () => readonly string[] } { return this.o.roots === undefined ? {} : { roots: this.o.roots }; }

    #ollama({ saved: { id, address }, key }: At, signal?: AbortSignal): OllamaRoom {
        return new OllamaRoom({ address, ...(signal === undefined ? {} : { signal }), file: this.#file(id), busy: () => new Set(this.#turns.get(id)), elsewhere: { mark: id, ...(key === null ? {} : { key }) }, ...this.#roots, ...(this.o.log === undefined ? {} : { log: this.o.log }) });
    }
    #lmStudio({ saved: { address, unloadAfterMs }, key }: At, signal?: AbortSignal): FarLmStudio { return new FarLmStudio({ address, unloadAfterMs, ...(signal === undefined ? {} : { signal }), ...(key === null ? {} : { key }), ...this.#roots }); }

    async #at(id: string): Promise<At | NoWay> {
        const saved = this.o.servers.all.find((s) => s.id === id);
        if (!saved) return { ok: false, why: 'removed' };
        const key = await this.o.servers.keyFor(id);
        return key.ok ? { saved, key: key.key } : { ok: false, why: 'key', reason: key.reason };
    }

    /** Which program is there, and the room a model gets: what the person set, and never more than it holds. */
    async #model(at: At, model: string): Promise<Model | ServerRefused> {
        const { address, context } = at.saved, headers = at.key === null ? {} : { authorization: `Bearer ${at.key}` }, found = await lookForServer(address, { headers, ...this.#roots });
        if (found.kind !== 'running') return this.#noServer(at);
        const one = found.models.find((m) => m.name === model);
        if (!one) return { ok: false, why: 'gone', server: found.server };
        const max = found.server === 'lmstudio' ? one.maxContext : (await ollamaDetails([model], (path, body) => askLocal(address + path, { timeoutMs: 5_000, headers, ...this.#roots, ...(body === undefined ? {} : { method: 'POST', body }) })))[0]!.maxContext;
        return { server: found.server, max, want: Math.min(context, max ?? context) };
    }

    #given({ saved }: At, m: Model): Pick<Given, 'server' | 'asked' | 'maxContext'> { return { server: m.server, asked: saved.context, maxContext: m.max }; }
    async #refused(at: At, m: Model, room: Refused): Promise<ServerRefused> { return room.why === 'server' ? this.#noServer(at) : { ...room, server: m.server }; }

    /** In the words of the button "Test". It may answer again by now. */
    async #noServer({ saved: { address, name }, key }: At): Promise<NoWay> {
        const said = await tryServer(address, { ...(key === null ? {} : { key }), ...this.#roots });
        return { ok: false, why: 'server', ...(said.ok ? { what: `${name} did not answer.`, cure: 'It answers again. Try once more.' } : { what: said.what, cure: said.cure }) };
    }

    /** The person typed another number since: Genie's names with the ones of before are used no more. */
    async #others(at: At, m: Model, model: string, name: string): Promise<void> {
        if (m.server !== 'ollama') return;
        const ollama = this.#ollama(at);
        for (const k of ollama.kept) if (k.original === model && k.name !== name) await ollama.release(k.name);
    }

    /** Takes Genie's names away there. How many could not be. */
    async #away(id: string): Promise<number> {
        const at = await this.#at(id), saved = this.o.servers.all.find((s) => s.id === id)!, ollama = this.#ollama('ok' in at ? { saved, key: null } : at);
        // Without its key nothing there can be reached.
        if (!('ok' in at)) for (const k of ollama.kept) await ollama.release(k.name);
        return ollama.kept.length;
    }

    #alone<T>(id: string, run: () => Promise<T>): Promise<T> {
        const mine = (this.#last.get(id) ?? Promise.resolve()).then(run);
        this.#last.set(id, mine.catch(() => undefined));
        return mine;
    }
}
