import { Button, Icon } from '@particle-academy/react-fancy';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toastsTight } from '../core/approval-toasts.js';
import { firstCouncilDeckId as cardOf } from '../core/council-deck.js';
import { RestsContext, useComesUp } from './approval-hold.js';
import { ShownContext, useShown } from './kept-tabs.js';

/**
 * ONE CARD IS OPEN, IN THE CORNER (Tynn #1744): of the bottom-left cards that wait for the person one is open and every other is one line
 * above it, which opens it on a click. Several whole ones are higher than their column, and then the answers of one stand in view while what
 * they answer does not. In a small page (`toastsTight`, Tynn #1435, genie#2263) what only tells is a line as well.
 *
 * NOTHING BUT THE PERSON MOVES IT. The first by the column's own order is open until the person opens another; what arrives later never takes
 * its place, however urgent, and the lines above it come and go. When the open one is answered elsewhere the next comes up, and its answers
 * rest first (`useComesUp`).
 *
 * A FOLDED CARD IS KEPT, ONLY NOT SHOWN: a note begun in it is there when it is opened again. It counts as out of sight
 * (`ShownContext`), so no key answers it.
 *
 * A council's request that says something else by now has another id and is the same card (`cardOf`, Tynn #1288): it stays open.
 */
export interface ToastRoom {
    /** The page is small: every card folds, not only those that wait. */
    readonly tight: boolean;
    /** The card that is open, of those that fold. */
    readonly open: string | null;
    readonly onOpen: (id: string) => void;
    /** The card that was asked for, until it was brought in view: in a page with room for whole cards it may lie over the top of the column. */
    readonly asked?: { current: string | null } | undefined;
}
export const ToastRoomContext = createContext<ToastRoom>({ tight: false, open: null, onOpen: () => {} });

/** Which card is to be open: the one the person opened, or that was open before; and how to open another. */
export type OpenCard = readonly [string | null, (id: string | null) => void];

/**
 * For the Shell, before it knows which cards are drawn: the open one is always among them (`keep`), whatever ranks before it. `wantedId` is one
 * that is to be open now (an answer that came back, a link to it), which opens once each time it becomes another.
 */
export function useOpenCard(wantedId: string | null): { card: OpenCard; keep: (item: { readonly id: string }) => boolean } {
    const [open, setOpen] = useState<string | null>(null), [asked, setAsked] = useState<string | null>(null);
    if (asked !== wantedId) {
        setAsked(wantedId);
        if (wantedId !== null) setOpen(cardOf(wantedId));
    }
    return { card: [open, setOpen], keep: (item) => cardOf(item.id) === open };
}

/** For the Shell: `ids` are the cards drawn, the first in the corner; `waits` those of them that wait for the person. `page` goes on the page column. */
export function useToastRoom(ids: readonly string[], waits: readonly string[], [chosen, setChosen]: OpenCard): { room: ToastRoom; page: (el: HTMLElement | null) => void } {
    const [page, setPage] = useState<HTMLElement | null>(null);
    const [tight, setTight] = useState(false);
    const brought = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (!page || typeof ResizeObserver === 'undefined') return;
        let was = false;
        const read = (): void => {
            page.style.setProperty('--toast-page', `${page.offsetHeight}px`);
            const now = toastsTight(page.offsetWidth, page.offsetHeight);
            if (now === was) return;
            was = now;
            // The card the person is in stays the open one when the page gets small around it.
            const inside = now ? document.activeElement?.closest('[data-toast-fold]')?.getAttribute('data-toast-id') : null;
            if (inside) setChosen(cardOf(inside));
            setTight(now);
        };
        // Before the first paint, and then as it changes.
        read();
        const watch = new ResizeObserver(read);
        watch.observe(page);
        return () => watch.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the setter of a state is the same one
    }, [page]);
    const cards = (tight ? ids : waits).map(cardOf);
    const open = chosen !== null && cards.includes(chosen) ? chosen : cards[0] ?? null;
    if (open !== chosen && open !== null) setChosen(open);
    // Asked for once more while it is the chosen one already, it is brought in view all the same.
    const [times, setTimes] = useState(0);
    return { room: useMemo(() => ({ tight, open, onOpen: (id) => { brought.current = cardOf(id); setChosen(cardOf(id)); setTimes((n) => n + 1); }, asked: brought }), [tight, open, times]), page: setPage };
}

/** One card of the column, or its line. `title` is what the line says, `needs` that it waits for the person: then it is one of those of which one is open. */
export function ToastFold({ id, title, needs = false, children }: { id: string; title: string; needs?: boolean; children: ReactNode }) {
    const room = useContext(ToastRoomContext), { tight, open, onOpen, asked } = room;
    const shown = useShown();
    const folds = tight || needs, folded = folds && open !== null && open !== cardOf(id), rests = useComesUp(shown && !folded);
    const card = useRef<HTMLDivElement | null>(null);
    const pressed = useRef(false);
    useEffect(() => {
        if (folded || !asked || asked.current !== cardOf(id)) return;
        asked.current = null;
        card.current?.scrollIntoView?.({ block: 'nearest' });
    }, [room, folded, asked, id]);
    // The line that was pressed is gone: the keyboard goes on in the card.
    useEffect(() => {
        if (folded || !pressed.current) return;
        pressed.current = false;
        card.current?.focus({ preventScroll: true });
    }, [folded]);
    return (
        // The open one lies in the corner, the lines above it.
        <div data-toast-fold={folded ? 'line' : 'card'} data-toast-id={id} {...(folds && !folded ? { 'data-toast-open': '' } : {})} className={`pointer-events-auto shrink-0 ${folds && !folded ? '-order-1' : ''}`}>
            {folded ? (
                <Button type="button" size="xs" labelClassName="contents" data-toast-line={id} aria-expanded={false} title={title} onClick={() => { pressed.current = true; onOpen(id); }}
                    className={`flex h-7 w-full items-center justify-start gap-1.5 rounded-lg border bg-[var(--bg-1)] px-3 text-left text-[12px] shadow-lg ${needs ? 'border-[var(--warning)]/40' : 'border-[var(--border-1)]'}`}>
                    <Icon name={needs ? 'hand' : 'sparkles'} size="xs" className={`shrink-0 ${needs ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`} />
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    <Icon name="chevron-up" size="xs" className="shrink-0 text-[var(--fg-3)]" />
                </Button>
            ) : null}
            <div ref={card} tabIndex={-1} className={folded ? 'hidden' : 'outline-none'}>
                <ShownContext.Provider value={shown && !folded}><RestsContext.Provider value={rests}>{children}</RestsContext.Provider></ShownContext.Provider>
            </div>
        </div>
    );
}
