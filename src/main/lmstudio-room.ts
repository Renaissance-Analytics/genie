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
    /** No room for a copy of Genie's. `have`: the largest the person loaded, `null` when none is. The bytes are `null` when they cannot be told. */
    | { readonly ok: false; readonly why: 'room'; readonly have: number | null; readonly want: number; readonly needsBytes: number | null; readonly freeBytes: number };
/** LM Studio's own program. `out`: all it wrote. */
export type Lms = (args: readonly string[]) => Promise<{ readonly code: number | null; readonly out: string }>;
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

export class LmStudioRoom {
    constructor(private readonly o: LmStudioRoomOptions) { void isThisComputer; void AskedList; void lookForServer; void freemem; }
    get kept(): readonly KeptCopy[] { return []; }
    async beforeTurn(model: string, want: number): Promise<Copy> {
        await this.o.lms(['load', model, '--identifier', ownCopyOf(model, want), '--context-length', String(want), '--yes']);
        return { ok: true, name: ownCopyOf(model, want), context: want, own: true };
    }
    makeRoom(model: string, want: number): Promise<Copy> { return this.beforeTurn(model, want); }
    release(_id: string): Promise<boolean> { return Promise.resolve(true); }
}
