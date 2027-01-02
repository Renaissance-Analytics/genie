import { Button, Icon } from '@particle-academy/react-fancy';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toastsTight } from '../core/approval-toasts.js';
import { firstCouncilDeckId as cardOf } from '../core/council-deck.js';
import { noticeClass, urgency, type DeckItem } from '../core/deck.js';
import { RestsContext, useComesUp } from './approval-hold.js';
import { typedInside, typingLost } from './lost-typing.js';
import { CardReadContext } from './card-read.js';
import { heldIn } from './alert-held.js';
import { useReadDown } from './read-down.js';
import { ShownContext, useShown } from './kept-tabs.js';

/**
 * ONE CARD IS OPEN, IN THE CORNER (Tynn #1744): of the bottom-left cards that wait for the person one is open and every other is one line
 * above it, which opens it on a click. Several whole ones are higher than their column, and then the answers of one stand in view while what
 * they answer does not. In a small page (`toastsTight`, Tynn #1435, genie#2263) what only tells is a line as well.
 *
 * NOTHING BUT THE PERSON MOVES IT. The first by the column's own order is open until the person opens another; what arrives later never takes
 * its place: what is more urgent is the first of the lines, and the lines come and go above it. When the open one is answered elsewhere the next comes up, and its answers
 * rest first (`useComesUp`); what the person typed in the one that went reaches no other (lost-typing.ts).
 *
 * ONE HIGHER THAN ITS ROOM OPENS AT ITS TOP with its answers at the lower edge, and is answered once what is above them was in view (read-down.ts). The line of something more
 * urgent stays at the top edge of the column however it is scrolled.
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
    /** The cards that are more urgent than the open one. */
    readonly urgent?: ReadonlySet<string> | undefined;
    /** The card that was asked for, until it was brought in view: in a page with room for whole cards it may lie over the top of the column. */
    readonly asked?: { current: string | null } | undefined;
}
export const ToastRoomContext = createContext<ToastRoom>({ tight: false, open: null, onOpen: () => {} });

/** Which card is to be open: the one the person opened, or that was open before; and how to open another. */
export type OpenCard = readonly [string | null, (id: string | null) => void];

/**
 * For the Shell, before it knows which cards are drawn: `always` are drawn whatever the limit, the open one of `items` and what is more
 * `urgent` than it. `wantedId` is one that is to be open now (an answer that came back, a link to it), which opens once each time it becomes another.
 */
export function useOpenCard(items: readonly DeckItem[], wantedId: string | null): { card: OpenCard; urgent: (item: DeckItem) => boolean; always: (item: DeckItem) => boolean } {
    const [had, setOpen] = useState<string | null>(null), [asked, setAsked] = useState<string | null>(null);
    // In this very drawing: `useToastRoom` puts the first card in the place of one that is not chosen, and it would win over the one asked for.
    const open = asked !== wantedId && wantedId !== null ? cardOf(wantedId) : had;
    if (asked !== wantedId) {
        setAsked(wantedId);
        if (open !== had) setOpen(open);
    }
    const isOpen = (item: DeckItem): boolean => cardOf(item.id) === open, now = open === null ? undefined : items.find(isOpen);
    const urgent = (item: DeckItem): boolean => now !== undefined && noticeClass(item) === 'action' && urgency(item, now) < 0;
    return { card: [open, setOpen], urgent, always: (item) => isOpen(item) || urgent(item) };
}

/** For the Shell: `ids` are the cards drawn, the first in the corner; `waits` those of them that wait for the person, `urgent` those more urgent than the open one. `page` goes on
 * the page column. */
export function useToastRoom(ids: readonly string[], waits: readonly string[], [chosen, setChosen]: OpenCard, urgent: readonly string[] = []): { room: ToastRoom; page: (el: HTMLElement | null) => void } {
    const [page, setPage] = useState<HTMLElement | null>(null);
    const [tight, setTight] = useState(false);
    const brought = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (!page || typeof ResizeObserver === 'undefined') return;
        let was = false;
        const read = (): void => {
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
    const urgentKey = JSON.stringify(urgent.map(cardOf)), urgentCards = useMemo(() => new Set(JSON.parse(urgentKey) as string[]), [urgentKey]);
    return { room: useMemo(() => ({ tight, open, urgent: urgentCards, onOpen: (id) => { brought.current = cardOf(id); setChosen(cardOf(id)); setTimes((n) => n + 1); }, asked: brought }), [tight, open, times, urgentCards]), page: setPage };
}

/** One card of the column, or its line. `title` is what the line says, `who` the agent it is from, said before it unless it begins with it; `needs` that it waits for the person: then it is one of those of which one is open. */
export function ToastFold({ id, title, who = null, needs = false, holds = false, atOnce = false, of = id, children }: { id: string; /** Which request it draws: another one under the same id is not read yet, and rests. */ of?: string; title: string; who?: string | null | undefined; needs?: boolean; /** It stays at the top edge where the column has the room (alert-held.ts). */ holds?: boolean; /** Its answers never wait for it to be read (core/at-once.ts). */ atOnce?: boolean; children: ReactNode }) {
    const room = useContext(ToastRoomContext), { tight, open, onOpen, asked } = room;
    const shown = useShown();
    const folds = tight || needs, folded = folds && open !== null && open !== cardOf(id), urgent = folded && room.urgent?.has(cardOf(id)) === true, comesUp = useComesUp(shown && !folded, of);
    const card = useRef<HTMLDivElement | null>(null);
    // What only tells and does not fold asks for nothing that has to be read first.
    const down = useReadDown(card, folds && shown && !folded, of), unread = down.unread && !atOnce, read = useMemo(() => ({ ...down, unread }), [down, unread]), rests = comesUp || unread;
    // Two at one edge would lie on each other: the one next to the card stays, the others scroll by.
    const stays = urgent && [...room.urgent!][0] === cardOf(id);
    const pressed = useRef(false);
    const whose = who && !title.startsWith(`${who} `) ? who : null;
    useEffect(() => {
        if (folded || !asked || asked.current !== cardOf(id)) return;
        asked.current = null;
        const at = card.current?.getBoundingClientRect(), column = card.current?.closest('[data-toast-column]')?.getBoundingClientRect();
        if (at && column && at.height > 0) {
            const line = Math.max(0, ...[...card.current!.closest('[data-toast-column]')!.querySelectorAll('[data-urgent]')].map((el) => el.getBoundingClientRect().height)), from = column.top + line + heldIn(card.current!.closest<HTMLElement>('[data-toast-column]')!);
            // One higher than its room was put at its top already (read-down.ts); one that fits is to be seen whole.
            if (at.height > column.bottom - from ? at.top >= column.top && at.top < column.bottom : at.top >= from - 1 && at.bottom <= column.bottom + 1) return;
        }
        card.current?.scrollIntoView?.({ block: 'nearest' });
    }, [room, folded, asked, id]);
    // Folded, or taken away, while it is typed in: another card is there now, and what is typed on is not for it.
    useLayoutEffect(() => {
        const field = folded ? typedInside(card.current) : null;
        if (field) { field.blur(); typingLost(); }
    }, [folded]);
    useLayoutEffect(() => { const box = card.current; return () => { if (typedInside(box)) typingLost(); }; }, []);
    // The line that was pressed is gone: the keyboard goes on in the card.
    useEffect(() => {
        if (folded || !pressed.current) return;
        pressed.current = false;
        card.current?.focus({ preventScroll: true });
    }, [folded]);
    return (
        // What stays at the top edge has the page's own colour behind it, so that nothing it lies on shows at its round corners.
        // The open one lies in the corner, what is more urgent right above it, then the other lines. The order is the column's (ToastColumn).
        <div data-toast-fold={folded ? 'line' : 'card'} data-toast-id={id} {...(folds && !folded ? { 'data-toast-corner': '' } : {})} {...(holds && !(folds && !folded) ? { 'data-toast-holds': '' } : {})} className={`pointer-events-auto shrink-0 ${folds && !folded ? '-order-2' : urgent ? `${stays ? 'sticky top-[var(--toast-alert,0px)] z-10 bg-[var(--bg-0)] ' : ''}-order-1` : holds ? '[[data-alert-held]_&]:sticky [[data-alert-held]_&]:top-0 [[data-alert-held]_&]:z-10 [[data-alert-held]_&]:bg-[var(--bg-0)]' : ''}`}>
            {folded ? (
                <Button type="button" size="xs" labelClassName="contents" data-toast-line={id} {...(urgent ? { 'data-urgent': '' } : {})} aria-expanded={false} title={whose === null ? title : `${whose}: ${title}`} onClick={() => { pressed.current = true; onOpen(id); }}
                    className={`flex h-7 w-full items-center justify-start gap-1.5 rounded-lg border px-3 text-left text-[12px] shadow-lg ${!stays && (room.urgent?.size ?? 0) > 0 ? 'scroll-mt-9' : ''} ${urgent ? 'border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_22%,var(--bg-1))] font-semibold dark:border-[var(--warning)] dark:bg-[color-mix(in_srgb,var(--warning)_22%,var(--bg-1))] hover:border-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--warning)_30%,var(--bg-1))] dark:hover:bg-[color-mix(in_srgb,var(--warning)_30%,var(--bg-1))]' : 'bg-[var(--bg-1)]'} ${urgent ? '' : needs ? 'border-[var(--warning)]/40' : 'border-[var(--border-1)]'}`}>
                    <Icon name={urgent ? 'triangle-alert' : needs ? 'hand' : 'sparkles'} size="xs" className={`shrink-0 ${needs ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`} />
                    {urgent ? <span className="sr-only">Urgent: </span> : null}
                    {/* A long name is cut at two fifths of the line before the title is; a short title leaves it more. */}
                    <span className="flex min-w-0 flex-1 gap-1.5">
                        {whose === null ? null : <><span data-toast-line-who="" className={`min-w-0 max-w-max shrink-0 grow-[1000] basis-2/5 truncate ${urgent ? 'font-normal' : 'text-[var(--fg-3)]'}`}>{whose}</span><span className="sr-only">: </span></>}
                        <span className="min-w-0 truncate">{title}</span>
                    </span>
                    <Icon name="chevron-up" size="xs" className="shrink-0 text-[var(--fg-3)]" />
                </Button>
            ) : null}
            <div ref={card} tabIndex={-1} className={folded ? 'hidden' : `outline-none ${(room.urgent?.size ?? 0) > 0 ? 'scroll-mt-7' : ''}`}>
                <ShownContext.Provider value={shown && !folded}><RestsContext.Provider value={rests}><CardReadContext.Provider value={read}>{children}</CardReadContext.Provider></RestsContext.Provider></ShownContext.Provider>
            </div>
        </div>
    );
}
