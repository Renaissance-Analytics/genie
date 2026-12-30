import { createHash } from 'node:crypto';
import { freemem } from 'node:os';
import { isThisComputer, type LocalModel } from '../core/local-models.js';
import { AskedList } from './asked-list.js';
import { lookForServer } from './local-servers.js';

/**
 * ROOM FOR AN AGENT IN A MODEL OF LM STUDIO (Tynn #1610). LM Studio loads a model for a request with 8,192 tokens, too few for an
 * agent, and Codex cannot ask for more. So Genie uses the copy the person loaded when that has the room, and otherwise loads one
 * of its own under a name of its own, beside theirs (measured 2026-12-30: both stay, each answers under its own name).
 *
 *  - Nothing of the person's is unloaded, unless they press "Load it again with more room" (`makeRoom`).
 *  - A copy of its own only when the memory is there for both, by LM Studio's own figure. Cannot be told is no room.
 *  - A request goes only to a name that stands in the list: LM Studio answers an unknown name with whatever is loaded.
 *  - A name is written down before it is loaded; only written ones are ever unloaded.
 *  - Only on this computer.
 */
export interface KeptCopy { readonly id: string; readonly model: string; readonly context: number }
export type Copy =
    | { readonly ok: true; readonly name: string; readonly context: number; readonly own: boolean }
    | { readonly ok: false; readonly why: 'server' | 'gone' | 'taken' | 'failed' }
    /** LM Studio's own program is not on this computer, so Genie can load nothing. `have` as below. */
    | { readonly ok: false; readonly why: 'program'; readonly have: number | null; readonly want: number }
    /** No room for a copy of Genie's. `have`: the largest the person loaded, `null` when none is. The bytes are `null` when they cannot be told. */
    | { readonly ok: false; readonly why: 'room'; readonly have: number | null; readonly want: number; readonly needsBytes: number | null; readonly freeBytes: number };
/** LM Studio's own program. `out`: all it wrote. `code` `null`: cut off, what it did cannot be told; or it is not here (`missing`). */
export type Lms = (args: readonly string[]) => Promise<{ readonly code: number | null; readonly out: string; readonly missing?: true }>;
export interface LmStudioRoomOptions {
    readonly address: string;
    readonly file: string;
    /** The names a turn runs on. A caller adds the name before it sends the turn. */
    readonly busy: () => ReadonlySet<string>;
    readonly lms: Lms;
    readonly free?: () => number;
    readonly log?: (line: string) => void;
}

/** Genie's name for its copy of a model. The mark keeps two models apart whose names look the same here. */
export function ownCopyOf(model: string, context: number): string {
    const plain = model.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    return `genie-agent-${plain}-${createHash('sha256').update(model).digest('hex').slice(0, 8)}-${context}`;
}

/** What `lms load --estimate-only` says it takes. `null`: it does not say. */
export function estimatedBytes(out: string): number | null {
    const said = /Estimated Total Memory:\s*([0-9][0-9.,]*)\s*(MiB|GiB|TiB|MB|GB|TB)/i.exec(out);
    if (!said) return null;
    const many = Number(said[1]!.replace(/,/g, '')), unit = said[2]!.toLowerCase(), base = unit.includes('i') ? 1_024 : 1_000;
    return Number.isFinite(many) && many > 0 ? many * base ** (unit.startsWith('m') ? 2 : unit.startsWith('g') ? 3 : 4) : null;
}

/** Kept free beside a copy, for the rest of the computer. */
const SPARE = 2 * 1_024 ** 3;
const whole = (k: KeptCopy | null | undefined): boolean => typeof k?.id === 'string' && typeof k.model === 'string' && typeof k.context === 'number';
/** A model's name goes to a program as an argument: one that would read as an option goes nowhere. */
const plainName = (name: string): boolean => /^[^-\s]/.test(name) && !/[\r\n\0]/.test(name);
type Loaded = { readonly id: string; readonly context: number | null };

export class LmStudioRoom {
    readonly #kept: AskedList<KeptCopy>;
    readonly #free: () => number;
    #last: Promise<unknown> = Promise.resolve();

    constructor(private readonly o: LmStudioRoomOptions) {
        if (!isThisComputer(o.address)) throw new Error('Genie loads nothing in an LM Studio on another computer');
        this.#free = o.free ?? freemem;
        this.#kept = new AskedList(o.file, 'the copies Genie loaded in LM Studio', whole, o.log ?? (() => undefined));
    }

    /** Every copy written down. At the start a caller releases those no agent uses. */
    get kept(): readonly KeptCopy[] { return [...this.#kept.all]; }

    /** The name to send to, with what is really loaded under it. Asked before each turn. */
    beforeTurn(model: string, want: number): Promise<Copy> {
        return this.#alone(async () => {
            const at = await this.#look(model);
            if ('ok' in at) return at;
            return this.#use(model, want, at.loaded) ?? this.#load(model, want, at.loaded);
        });
    }

    /** The person pressed "Load it again with more room": their copies of THIS model go, no other. Without room even then, theirs come back. */
    makeRoom(model: string, want: number): Promise<Copy> {
        return this.#alone(async () => {
            const at = await this.#look(model);
            if ('ok' in at) return at;
            const good = this.#use(model, want, at.loaded);
            if (good) return good;
            const theirs = at.loaded.filter((c) => !this.#kept.all.some((k) => k.id === c.id)), gone: Loaded[] = [];
            for (const c of theirs) if (plainName(c.id) && (await this.o.lms(['unload', c.id])).code === 0) gone.push(c);
            const made = await this.#load(model, want, []);
            if (!made.ok) for (const c of gone) await this.o.lms(['load', model, '--identifier', c.id, ...(c.context === null ? [] : ['--context-length', String(c.context)]), '--yes']);
            return made.ok || !('have' in made) ? made : { ...made, have: Math.max(0, ...theirs.map((c) => c.context ?? 0)) || null };
        });
    }

    /** No agent here uses this copy any more, or the pick was called off. Not during a turn: `false`, and it stays written down. */
    release(id: string): Promise<boolean> {
        return this.#alone(async () => {
            const kept = this.#kept.all.find((k) => k.id === id);
            if (!kept) return true;
            if (this.o.busy().has(id)) return false;
            const at = await this.#look(kept.model);
            // A list that was not read says nothing. A model that is gone has no copy either.
            if ('ok' in at && !(at.ok === false && at.why === 'gone')) return false;
            if (!('ok' in at) && at.loaded.some((c) => c.id === id) && (await this.o.lms(['unload', id])).code !== 0) return false;
            await this.#kept.remove(kept);
            return true;
        });
    }

    async #look(model: string): Promise<{ readonly loaded: readonly Loaded[] } | Copy> {
        // A connection that was cut is not an answer: once more, before it is said.
        const read = async (): Promise<readonly LocalModel[] | null> => { const found = await lookForServer(this.o.address); return found.kind === 'running' && found.server === 'lmstudio' ? found.models : null; };
        const models = await read() ?? await read();
        if (models === null) return { ok: false, why: 'server' };
        const one = models.find((m) => m.name === model);
        return one ? { loaded: one.loaded ?? [] } : { ok: false, why: 'gone' };
    }

    /** A copy that is there and large enough: Genie's own first, so that the person's stays theirs. */
    #use(model: string, want: number, loaded: readonly Loaded[]): Copy | null {
        const id = ownCopyOf(model, want), own = loaded.find((c) => c.id === id);
        if (own && !this.#kept.all.some((k) => k.id === id)) return { ok: false, why: 'taken' };
        const good = own && (own.context ?? 0) >= want ? own : loaded.find((c) => c.id !== id && (c.context ?? 0) >= want);
        return good ? { ok: true, name: good.id, context: good.context!, own: this.#kept.all.some((k) => k.id === good.id) } : null;
    }

    async #load(model: string, want: number, loaded: readonly Loaded[]): Promise<Copy> {
        if (!plainName(model)) return { ok: false, why: 'failed' };
        const id = ownCopyOf(model, want), size = ['--context-length', String(want)];
        // One of its own that is too small is in the way of itself.
        if (loaded.some((c) => c.id === id) && (await this.o.lms(['unload', id])).code !== 0) return { ok: false, why: 'failed' };
        const have = Math.max(0, ...loaded.filter((c) => c.id !== id).map((c) => c.context ?? 0)) || null, estimate = await this.o.lms(['load', model, ...size, '--estimate-only']);
        if (estimate.missing) return { ok: false, why: 'program', have, want };
        const needsBytes = estimate.code === 0 ? estimatedBytes(estimate.out) : null, freeBytes = this.#free();
        if (needsBytes === null || needsBytes + SPARE > freeBytes) return { ok: false, why: 'room', have, want, needsBytes, freeBytes };
        if (!this.#kept.all.some((k) => k.id === id)) await this.#kept.add({ id, model, context: want });
        const done = await this.o.lms(['load', model, '--identifier', id, ...size, '--yes']), at = await this.#look(model);
        if ('ok' in at) return at;
        const there = at.loaded.find((c) => c.id === id);
        if (!there) {
            // Loaded, but not at this address: it leads to another LM Studio, and the copy may not stay in this one.
            const none = done.code !== null && (done.code !== 0 || (await this.o.lms(['unload', id])).code === 0);
            // A load that was cut off may still arrive: its name stays written down.
            if (none) await this.#kept.remove(this.#kept.all.find((k) => k.id === id)!);
            return { ok: false, why: 'failed' };
        }
        return done.code === 0 && (there.context ?? 0) >= want ? { ok: true, name: id, context: there.context!, own: true } : { ok: false, why: 'failed' };
    }

    /** One at a time: a look between another's look and its deed would judge what is no longer so. */
    #alone<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#last.then(run);
        this.#last = mine.catch(() => undefined);
        return mine;
    }
}
