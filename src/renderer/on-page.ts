import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { DeckItem } from '../core/deck.js';

/**
 * WHAT IS DRAWN ON THE PAGE IS NO CARD OVER IT (Tynn #519, #867). A page that has a waiting item says so from where it draws
 * it, with `useOnPage`; the Shell leaves out of the cards what is said, for as long as it is drawn. So a page that is still
 * reading, could not read, or no longer has what the item is about hides nothing: nobody asks it a second time whether it can.
 *
 * Said before the window is painted, so an item is never seen in both places, nor in neither.
 */
type Tell = (ids: readonly string[]) => () => void;
/** Nobody listens where there are no cards: on a phone, in a page drawn alone. */
export const OnPageContext = createContext<Tell>(() => () => {});

/** The caller draws these items, as long as it is on the page itself. */
export function useOnPage(items: readonly Pick<DeckItem, 'id'>[]): void {
    const tell = useContext(OnPageContext);
    const key = items.map((i) => i.id).join('\n');
    useLayoutEffect(() => (key === '' ? undefined : tell(key.split('\n'))), [tell, key]);
}

/** The Shell's side: what the page says now, and what it is told with. */
export function useDrawnOnPage(): { readonly onPage: ReadonlySet<string>; readonly tell: Tell } {
    const [said, setSaid] = useState<readonly (readonly string[])[]>([]);
    const tell = useCallback<Tell>((ids) => {
        setSaid((now) => [...now, ids]);
        return () => setSaid((now) => now.filter((one) => one !== ids));
    }, []);
    return { onPage: useMemo(() => new Set(said.flat()), [said]), tell };
}
