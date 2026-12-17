import type { DisplayPost } from './artboard.js';

/**
 * A QUESTION'S VISUALS TO ANOTHER MACHINE, IN PIECES (Tynn #796). Another device's frame is at most 512 KB
 * (core/remote-frame.ts), and a question's visuals are its images whole, as data: URLs, a screenshot up to 4 MB: one
 * answer cannot carry them. So a remote answer that would not fit keeps every post and leaves out each large field,
 * saying how long it is (`deferred`); the window then reads each such field in slices with `questions.visualPart`, the
 * host choosing each slice so its frame fits, and joins them. Every visual is drawn whole; none "could not be loaded".
 */

/** The fields of a post that carry its content. */
export const VISUAL_CONTENT_FIELDS = ['src', 'html', 'text'] as const;
export type VisualContentField = (typeof VISUAL_CONTENT_FIELDS)[number];

/** A post as it crosses to another machine: any content field too large for the answer is left out and named here. */
export type VisualPostOnWire = DisplayPost & { readonly deferred?: readonly { readonly field: VisualContentField; readonly length: number }[] };

/** A field longer than this many characters is read in slices when the whole answer would not fit. */
export const VISUAL_INLINE_FIELD_CHARS = 16 * 1024;
/** The most one slice's JSON may be: room left in a 512 KB remote frame for the envelope and a relay's framing. */
export const VISUAL_PART_MAX_BYTES = 384 * 1024;
/** The first try at a slice's length; halved until its JSON fits VISUAL_PART_MAX_BYTES (escaping can grow it 6x). */
const VISUAL_PART_CHARS = 320 * 1024;

const UTF8 = new TextEncoder();
const jsonBytes = (value: unknown): number => UTF8.encode(JSON.stringify(value) ?? '').length;

/**
 * A visuals answer for another machine: itself when it fits `maxBytes`; else every post kept, and each content field
 * over VISUAL_INLINE_FIELD_CHARS left out and named in `deferred`. A refusal passes as it is.
 */
export function deferLargeVisuals(answer: unknown, maxBytes: number): unknown {
    const posts = (answer as { ok?: unknown; posts?: unknown } | null)?.posts;
    if ((answer as { ok?: unknown } | null)?.ok !== true || !Array.isArray(posts) || jsonBytes(answer) <= maxBytes) return answer;
    return {
        ok: true,
        posts: (posts as DisplayPost[]).map((post): VisualPostOnWire => {
            const deferred: { field: VisualContentField; length: number }[] = [];
            const kept: Record<string, unknown> = { ...post };
            for (const field of VISUAL_CONTENT_FIELDS) {
                const value = post[field];
                if (typeof value === 'string' && value.length > VISUAL_INLINE_FIELD_CHARS) {
                    deferred.push({ field, length: value.length });
                    delete kept[field];
                }
            }
            return (deferred.length > 0 ? { ...kept, deferred } : kept) as unknown as VisualPostOnWire;
        }),
    };
}

/** One slice of `value` from `offset`: as long as fits VISUAL_PART_MAX_BYTES as JSON (at least one character). */
export function visualPartOf(value: string, offset: number): { chunk: string; total: number } {
    const at = Math.max(0, Math.min(Math.trunc(offset), value.length));
    let length = VISUAL_PART_CHARS;
    let chunk = value.slice(at, at + length);
    while (chunk.length > 1 && jsonBytes(chunk) > VISUAL_PART_MAX_BYTES) {
        length = Math.max(1, Math.floor(length / 2));
        chunk = value.slice(at, at + length);
    }
    return { chunk, total: value.length };
}

export type VisualPartAnswer = { ok: true; chunk: string; total: number } | { ok: false; reason: string };

/**
 * The posts whole again: each deferred field read slice by slice from the host until it is all there. A slice that
 * fails, or a field that changed length under the read, is a failed read with its reason, never a part of an image.
 */
export async function fillDeferredVisuals(posts: readonly VisualPostOnWire[], readPart: (postId: string, field: VisualContentField, offset: number) => Promise<VisualPartAnswer>): Promise<{ ok: true; posts: DisplayPost[] } | { ok: false; reason: string }> {
    const whole: DisplayPost[] = [];
    for (const post of posts) {
        const { deferred, ...rest } = post;
        const filled: Record<string, unknown> = { ...rest };
        for (const { field, length } of deferred ?? []) {
            const parts: string[] = [];
            let got = 0;
            while (got < length) {
                const part = await readPart(post.id, field, got);
                if (!part.ok) return { ok: false, reason: part.reason };
                if (part.total !== length || part.chunk.length === 0) return { ok: false, reason: `“${post.title}” changed while it was being read; ask again` };
                parts.push(part.chunk);
                got += part.chunk.length;
            }
            filled[field] = parts.join('');
        }
        whole.push(filled as unknown as DisplayPost);
    }
    return { ok: true, posts: whole };
}
