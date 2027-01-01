import type { DeckItem } from './deck.js';

/**
 * WHAT AN ANSWER CARRIES (Tynn #861; the owner on his phone, over Tailscale: Allow on "Genie wants to sign a
 * Proof-of-Done…" said "this is too large to send to another device").
 *
 * An answer names the item it answers and says the answer: the item's id, the option (or a question form's picks and
 * notes), the person's note, and for a question the revision it was answered on (Tynn #600 refuses an answer to an older
 * copy). Nothing else of the item crosses. The host answers from its OWN pending record (main/deck-answer.ts): the title
 * the note quotes, the agent the note reaches, the options an answer must be one of. A client's copy of the item could
 * be stale, large or forged; none of that may decide what was approved.
 */
/** `typed`: the names of what a deployment plan destroys, as the person typed them. The host compares them with its own plan (Tynn #874). */
export type DeckItemRef = Pick<DeckItem, 'id'> & { readonly revision?: number | undefined; readonly typed?: readonly string[] | undefined };

/** No longer on the host's Deck: answered, dismissed, withdrawn — or never one of its items (main/deck-answer.ts). */
export const DECK_ITEM_GONE = 'This is no longer waiting here: it was answered, dismissed or withdrawn. Nothing was sent.';

/**
 * WHETHER A REFUSAL SAYS THE ITEM IS GONE (Tynn issue #770): the host's "no longer waiting" answers — the Deck's, a
 * question's, and attach-host's. The window then drops the item instead of drawing it with that line in red; the person
 * asked for it to go, and it has. Matched inside Electron's "Error invoking remote method …" wrapping too.
 */
export function isDeckItemGone(reason: string): boolean {
    return /\bno longer waiting\b/.test(reason);
}

/** The longest note an answer may carry, in characters. Over it the answer is refused in words, never cut. */
export const DECK_NOTE_MAX_CHARS = 4_000;

/** Why these notes cannot be sent, or `null` when every one is within the cap (anything that is not a string is no note). */
export function deckNoteRefusal(notes: readonly unknown[]): string | null {
    return notes.some((n) => typeof n === 'string' && n.length > DECK_NOTE_MAX_CHARS)
        ? `A note can be at most ${DECK_NOTE_MAX_CHARS.toLocaleString('en-US')} characters; shorten it and answer again. Nothing was sent.`
        : null;
}

/** The notes an answer action carries: its note, and a form's note per question. */
export function deckAnswerNotes(action: { readonly note?: unknown; readonly notes?: unknown }): unknown[] {
    return [action.note, ...(Array.isArray(action.notes) ? action.notes : [])];
}

/** The item as an answer names it: its id, and its revision when it has one. */
export function deckItemRef(item: { readonly id: string; readonly revision?: number | undefined; readonly typed?: readonly string[] | undefined }): DeckItemRef {
    return { id: item.id, ...(typeof item.revision === 'number' ? { revision: item.revision } : {}), ...(item.typed && item.typed.length > 0 ? { typed: [...item.typed] } : {}) };
}

type AnyAction = { readonly kind: string };

/**
 * An action as a client sends it: a Deck answer reduced to `{ kind, item: { id[, revision] }, optionId | selections +
 * notes, note }`, refused (thrown, in words) when a note is over the cap. Every other action passes through untouched.
 */
export function deckActionForWire<A extends AnyAction>(action: A): A {
    if (action.kind !== 'deck.answer' && action.kind !== 'deck.answerForm') return action;
    const a = action as unknown as { item: { id: string; revision?: number; typed?: readonly string[] }; optionId?: string; note?: string; selections?: string[][]; notes?: string[]; images?: unknown };
    const refusal = deckNoteRefusal(deckAnswerNotes(a));
    if (refusal) throw new Error(refusal);
    if (action.kind === 'deck.answer') {
        return { kind: 'deck.answer', item: deckItemRef(a.item), optionId: a.optionId, ...(typeof a.note === 'string' && a.note !== '' ? { note: a.note } : {}) } as unknown as A;
    }
    // A question's images (Tynn #1105) go on with it: the bridge stages their bytes and the action then names the uploads.
    return { kind: 'deck.answerForm', item: deckItemRef(a.item), selections: a.selections, notes: a.notes, note: a.note ?? '', ...(a.images !== undefined ? { images: a.images } : {}) } as unknown as A;
}
