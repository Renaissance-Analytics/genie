import { DEPLOY_NOTICE_PREFIX } from './deploy-notices.js';
import { DEPLOY_DECK_PREFIX } from './deploy-view.js';

/**
 * CARDS THAT ARE THE OWNER'S (Tynn #883). Some of what waits in the Deck is decided by the owner of this computer alone, from
 * another of their computers too: nobody else is sent the card, and an answer of theirs is refused. The card says it itself
 * (`owners`, core/deck.ts). All of Deployment is known by its name as well, so one that is gone from the Deck stays refused.
 */
const NAMES: readonly string[] = [DEPLOY_DECK_PREFIX, DEPLOY_NOTICE_PREFIX];

export const isOwnersCard = (item: unknown): boolean => {
    const { id, owners } = (item ?? {}) as { id?: unknown; owners?: unknown };
    return owners === true || (typeof id === 'string' && NAMES.some((name) => id.startsWith(name)));
};

/** The cards a call answers or puts away, by id. None: it is about no card. */
export function cardsOf(action: unknown): readonly string[] {
    const { kind, item, ids } = (action ?? {}) as { kind?: unknown; item?: { id?: unknown } | null; ids?: unknown };
    if (typeof kind !== 'string' || !kind.startsWith('deck.')) return [];
    return [item?.id, ...(Array.isArray(ids) ? (ids as unknown[]) : [])].filter((id): id is string => typeof id === 'string');
}

/** The Deck of a snapshot for somebody who is not the owner. */
export function withoutOwnersCards(snapshot: unknown): unknown {
    const items = (snapshot as { deckItems?: unknown } | null)?.deckItems;
    return Array.isArray(items) ? { ...(snapshot as object), deckItems: items.filter((item) => !isOwnersCard(item)) } : snapshot;
}
