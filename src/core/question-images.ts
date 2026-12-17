import { imageTypeOf } from './prompt-content.js';

/**
 * IMAGES IN A QUESTION'S NOTE (Tynn #1105): a screenshot pasted or dropped into the notes box goes to the asking agent with
 * the answer, as an attachment it can `saveAttachment`.
 *
 * The rules are the same in the window (said before anything is sent) and on the host (which decides): IMAGES ONLY, by
 * their BYTES — PNG, JPEG, GIF or WebP; never SVG, which is a document that can carry script — at most 5 MB each (the
 * Claude API's own cap for one image, so an agent can look at what it is given), and at most 3 to an answer (the host
 * holds 3 uploads per connection at once, core/mobile-wire.ts MAX_OPEN_UPLOADS). The file's name is the host's: which
 * question, which image, and the extension its bytes say. Nothing the page calls it is used, so no name can be a path.
 */
export const QUESTION_IMAGE_LIMITS = Object.freeze({
    count: 3,
    maxBytes: 5 * 1024 * 1024,
    text: 'PNG, JPEG, GIF or WebP · up to 3 images, 5 MB each',
});

const EXTENSION: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** An image as the window holds it before sending: the bytes, the question it is under, and its name (shown only). */
export interface QuestionImageDraft {
    readonly question: number;
    readonly name: string;
    readonly bytes: Uint8Array;
}

/** An image as the host takes it: the bytes and the question they belong to. Nothing else crosses. */
export interface QuestionImage {
    readonly question: number;
    readonly bytes: Uint8Array;
}

/** Why these bytes cannot go as an image in an answer, or `null` when they can. `name` is only for the words. */
export function questionImageRefusal(bytes: Uint8Array, name = 'This file'): string | null {
    if (imageTypeOf(bytes) === null) return `${name} is not an image Genie can send: PNG, JPEG, GIF or WebP only.`;
    if (bytes.byteLength > QUESTION_IMAGE_LIMITS.maxBytes) return `${name} is larger than 5 MB; send a smaller image.`;
    return null;
}

/** The refusal for one image too many. */
export const QUESTION_IMAGE_COUNT_REFUSAL = `An answer can carry at most ${QUESTION_IMAGE_LIMITS.count} images; remove one first.`;

/** The name the agent receives: `question-<n>-image-<k>.<ext>`, counted from 1, the extension by the bytes. */
export function questionImageName(question: number, index: number, bytes: Uint8Array): string {
    return `question-${question + 1}-image-${index + 1}.${EXTENSION[imageTypeOf(bytes) ?? ''] ?? 'bin'}`;
}

/**
 * The images an answer carries, checked: a list of `{ question, bytes }` with real bytes (a `Uint8Array` — never a path,
 * a list of numbers or text), each under a question the form has, each an image by its bytes and within the size cap, and
 * no more than the count. Throws the refusal in words; `[]` for none.
 */
export function questionImagesOf(raw: unknown, questionCount: number): QuestionImage[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new Error('The images of an answer are a list of images.');
    if (raw.length > QUESTION_IMAGE_LIMITS.count) throw new Error(QUESTION_IMAGE_COUNT_REFUSAL);
    return raw.map((entry: unknown, k) => {
        const e = (typeof entry === 'object' && entry !== null ? entry : {}) as { question?: unknown; bytes?: unknown };
        if (!(e.bytes instanceof Uint8Array)) throw new Error(`Image ${k + 1} of this answer is not an image's bytes; paste or drop the image again.`);
        if (typeof e.question !== 'number' || !Number.isInteger(e.question) || e.question < 0 || e.question >= questionCount) {
            throw new Error(`Image ${k + 1} of this answer is not under any question of this form; paste the image again.`);
        }
        const refusal = questionImageRefusal(e.bytes, `Image ${k + 1}`);
        if (refusal) throw new Error(refusal);
        return { question: e.question, bytes: e.bytes };
    });
}
