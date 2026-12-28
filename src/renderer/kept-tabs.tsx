import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OnPageContext } from './on-page.js';

/**
 * A TAB THAT KEEPS THE PERSON'S PLACE (Tynn #1290). A workspace's page, and an agent's, is taken down whenever another is opened,
 * and with it what was typed, opened or scrolled to. A tab drawn through here is not: its page lives in the Shell, one for each
 * workspace it was opened in, and is only put where the tab is (`KeptPlace`) while that is on the screen.
 *
 * Out of sight it is off the document, drawn no more, and says of no waiting item that it shows it (on-page.ts), so that item has
 * its card again.
 */
type Put = (id: string, place: HTMLElement) => () => void;
interface Kept {
    readonly id: string;
    /** The page's own scrolling element. */
    readonly box: HTMLDivElement;
    /** How far it was scrolled: a browser forgets that once an element is off the document. */
    top: number;
    /** What was last drawn in sight. */
    page: ReactNode;
}
const PlaceContext = createContext<Put>(() => () => {});
/** `false` around what is drawn where nobody sees it: a kept tab that is not open, a folded chat. */
export const ShownContext = createContext(true);
const shownNowhere = (): (() => void) => () => {};

/** Whether the page asking is in sight; one that is not kept always is. */
export const useShown = (): boolean => useContext(ShownContext);

/** Whether it is in sight now, for what is told to the page later. `back` is called when it comes into sight again. */
export function useInSight(back: () => void): { readonly current: boolean } {
    const shown = useShown();
    const now = useRef(shown), told = useRef(back);
    told.current = back;
    useEffect(() => {
        const returned = shown && !now.current;
        now.current = shown;
        if (returned) told.current();
    }, [shown]);
    return now;
}

/** Where the kept page of `id` is while this is drawn. */
export function KeptPlace({ id }: { readonly id: string }) {
    const put = useContext(PlaceContext);
    const place = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => put(id, place.current!), [put, id]);
    return <div ref={place} className="flex min-h-0 flex-1 flex-col" />;
}

/** `keep`: whether that one can still be come back to. `draw`: its page. */
export function KeptTabs({ keep, draw, children }: { readonly keep: (id: string) => boolean; readonly draw: (id: string) => ReactNode; readonly children: ReactNode }) {
    const tell = useContext(OnPageContext);
    const [shown, setShown] = useState<string | null>(null);
    const kept = useRef(new Map<string, Kept>());
    const put = useCallback<Put>((id, place) => {
        let one = kept.current.get(id);
        if (!one) {
            const box = document.createElement('div');
            box.dataset.keptTab = id;
            box.className = 'min-h-0 flex-1 overflow-auto';
            one = { id, box, top: 0, page: null };
            kept.current.set(id, one);
        }
        const { box } = one, here = one;
        place.append(box);
        box.scrollTop = here.top;
        setShown(id);
        return () => {
            here.top = box.scrollTop;
            box.remove();
            setShown((now) => (now === id ? null : now));
        };
    }, []);
    const live = [...kept.current.values()].filter((one) => one.id === shown || keep(one.id));
    // One that is in its place was put there after this draw, which knows nothing of it; the next one draws it.
    useEffect(() => { for (const one of [...kept.current.values()]) if (!live.includes(one) && !one.box.parentNode) kept.current.delete(one.id); });
    return (
        <PlaceContext.Provider value={put}>
            {children}
            {live.map((one) => {
                const inSight = one.id === shown;
                if (inSight) one.page = draw(one.id);
                return createPortal(
                    <ShownContext.Provider value={inSight}><OnPageContext.Provider value={inSight ? tell : shownNowhere}>{one.page}</OnPageContext.Provider></ShownContext.Provider>,
                    one.box, one.id,
                );
            })}
        </PlaceContext.Provider>
    );
}
