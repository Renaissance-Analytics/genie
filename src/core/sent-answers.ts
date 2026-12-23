import { COUNCIL_DECK_PREFIX, firstCouncilDeckId } from './council-deck.js';
import type { DeckItem } from './deck.js';

/**
 * AN APPROVAL IS GONE WHEN IT IS PRESSED (Tynn #1255; the owner, 2026-12-23: the cards did not go away after Approve). The
 * press takes it off everything this window draws; what the host then does with the answer is not the person's to wait for.
 * It comes back when the host refuses, with the reason and the note that was written.
 *
 * Nothing that waits on the person is lost by it: an answer that went through and an item that is still there after
 * {@link SETTLE_MS}, or a host that says nothing for {@link SILENT_MS}, and the item is drawn again.
 */
export const SETTLE_MS = 5_000;
export const SILENT_MS = 60_000;

/**
 * What was pressed. An agent's own request has the same id each time it asks, so what it says is part of it: the next one is
 * not hidden by the answer to the last. A council's item is renamed by an answer that failed, and is still the same one.
 */
export function sentKey(item: Pick<DeckItem, 'id' | 'title' | 'at' | 'revision'>): string {
    return item.id.startsWith(COUNCIL_DECK_PREFIX) ? firstCouncilDeckId(item.id) : JSON.stringify([item.id, item.title, item.at, item.revision ?? 0]);
}

/** What was pressed and is on its way, by its key. The value tells one press from a later one on the same item. */
export type Sent = ReadonlyMap<string, object>;
export const NOTHING_SENT: Sent = new Map();

/** The items without those: the same list when none of them is in it. */
export function withoutSent(items: readonly DeckItem[] | null, sent: Sent): readonly DeckItem[] | null {
    if (items === null || sent.size === 0) return items;
    const left = items.filter((i) => !sent.has(sentKey(i)));
    return left.length === items.length ? items : left;
}

/** What the host has taken off its Deck is over. */
export function stillSent(sent: Sent, items: readonly DeckItem[]): Sent {
    if (sent.size === 0) return sent;
    const there = new Set(items.map(sentKey));
    const next = new Map([...sent].filter(([key]) => there.has(key)));
    return next.size === sent.size ? sent : next;
}

/** The last answer the host refused: which item, why, and what the person had written with it. */
export interface RefusedAnswer { readonly key: string; readonly reason: string; readonly note: string }
/** What its card is given: why, and the note as it was. */
export function refusedOn(refused: RefusedAnswer | null | undefined, item: DeckItem): { refusal?: string; initialNote?: string } {
    const own = refusedAnswer(refused, item);
    return own ? { refusal: own.reason, initialNote: own.note } : {};
}
/** Why the item asks, without the refusal its host wrote into it: the card says that once, as the refusal. */
export function whyBesides(item: DeckItem, refused: RefusedAnswer | null | undefined): string | null {
    const own = refusedAnswer(refused, item);
    return (own && item.why ? item.why.replace(own.reason, '').trim() : item.why) || null;
}
/** That refusal, for this item. */
export const refusedAnswer = (refused: RefusedAnswer | null | undefined, item: DeckItem): RefusedAnswer | null => (refused && refused.key === sentKey(item) ? refused : null);
