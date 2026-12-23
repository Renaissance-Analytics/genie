import { fromBase64 } from './mobile-wire.js';

/**
 * AN ANSWER LARGER THAN ONE FRAME, IN PARTS (Tynn #1260). A frame to another machine has a cap (core/remote-frame.ts, and the
 * relay's own smaller one), and a list of agents or a machine's settings can pass it: the answer was then a refusal. Between
 * two Genies that both say `answer-parts`, such an answer is instead its name and how many parts it has; the caller reads
 * them one after another and has the answer. Each is held for the connection that asked, and for no other.
 */

/** The most one answer may come to in parts; over it, it is refused as before. */
export const PARTS_MAX_BYTES = 16 * 1024 * 1024;
/** How many answers one connection may have waiting to be read; the oldest goes first. */
export const PARTS_HELD = 3;

export interface PartsRef { readonly answerParts: { readonly id: string; readonly count: number } }

export function partsRef(value: unknown): PartsRef['answerParts'] | null {
    const p = (value as Partial<PartsRef> | null | undefined)?.answerParts;
    return typeof value === 'object' && typeof p?.id === 'string' && Number.isInteger(p.count) && p.count > 0 ? p : null;
}

/** What one connection has waiting. */
export class AnswerParts {
    readonly #held = new Map<string, { readonly bytes: Buffer; readonly part: number }>();
    #next = 0;

    /** `frameBytes`: what one frame of this connection holds. `null` = too large even in parts. */
    hold(json: string, frameBytes: number): PartsRef | null {
        const bytes = Buffer.from(json, 'utf8');
        if (bytes.byteLength > PARTS_MAX_BYTES) return null;
        const part = Math.floor((frameBytes - 1024) / 4) * 3;
        const id = `parts_${++this.#next}`;
        this.#held.set(id, { bytes, part });
        for (const oldest of this.#held.keys()) { if (this.#held.size <= PARTS_HELD) break; this.#held.delete(oldest); }
        return { answerParts: { id, count: Math.ceil(bytes.byteLength / part) } };
    }

    /** One part, as base64; the last one read lets the answer go. `null` = there is no such part (any more). */
    read(id: string, index: number): string | null {
        const held = this.#held.get(id);
        if (!held || !Number.isInteger(index) || index < 0 || index * held.part >= held.bytes.byteLength) return null;
        const end = (index + 1) * held.part;
        if (end >= held.bytes.byteLength) this.#held.delete(id);
        return held.bytes.subarray(index * held.part, end).toString('base64');
    }
}

/** The caller's half: the parts, read one after another, as the answer they are. */
export async function joinParts(count: number, read: (index: number) => Promise<string>): Promise<unknown> {
    const parts: Uint8Array[] = [];
    let size = 0;
    for (let i = 0; i < count; i += 1) {
        const bytes = fromBase64(await read(i));
        size += bytes?.byteLength ?? 0;
        if (bytes === null || size > PARTS_MAX_BYTES) throw new Error('a part of the answer did not read');
        parts.push(bytes);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all));
}
