import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { TOAST_GAP } from '../../core/approval-toasts.js';
import { ToastRoomContext, type ToastRoom } from '../toast-fold.js';

/**
 * THE ONE BOTTOM-LEFT TOAST COLUMN (Tynn #730): the approval stack and Genie's own alert toasts (genie#1211) share it, so
 * they can never overlap. It is placed ONCE - bottom-left of the PAGE COLUMN (the content beside the rail, before the chat
 * dock), a margin from both edges, never wider than the column less its margins (`toastBox`, core/approval-toasts.ts) - and
 * its children only stack in it, in one flex column. Children are listed in priority order and drawn from the corner up:
 * approvals first (nearest the corner), alerts above them. The chat and its input are a column after the page, so nothing
 * here can reach them at any width.
 *
 * A PAGE CAN BE SCROLLED CLEAR OF IT (Tynn #867): the column says how much of the page's foot it takes, as `--toast-clear` on
 * the page column, and a page that adds it below its content has nothing left under a card. With `leaveRoom` (the councils page, and
 * wherever an approval waits, Tynn #1255: its list is opened over a page the person goes on using) the column stops at
 * half the height and scrolls in itself, so that there is a place to scroll to. Anywhere else it ends below the Dashboard's row of
 * numbers.
 *
 * IN A SMALL PAGE (Tynn #1435) it takes half the height too, and one card in it is open (toast-fold.tsx). A card is never higher than the
 * column less the lines over it, so its buttons are in view.
 *
 * A CARD THAT LEAVES DOES NOT MOVE THE PAGE (Tynn #1250): at the end of a page, taking its room back at once slid everything
 * down by its height, under a press on its way: it landed on an option, and what was typed next went there. The room stays as
 * long as what is on the screen rests on it, and is given back as the person scrolls up.
 *
 * The column itself takes no pointer events; each toast does, so the empty space around them still clicks through.
 */
const ROOMY: ToastRoom = { tight: false, open: null, onOpen: () => {} };
/** A line and the gap under it, in px; so many of them are seen above an open card, further ones scroll. */
const LINE = 36, LINES_SEEN = 3;

/** `others`: how many lines there are beside the open card, "+N more" among them. */
export function ToastColumn({ children, leaveRoom = false, room = ROOMY, others = 0 }: { children: ReactNode; leaveRoom?: boolean; room?: ToastRoom; others?: number }) {
    const half = leaveRoom || room.tight;
    const column = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = column.current, page = el?.parentElement;
        if (!el || !page || typeof ResizeObserver === 'undefined') return;
        let given = 0;
        const say = (): void => {
            const wanted = el.offsetHeight > 0 ? el.offsetHeight + 2 * TOAST_GAP : 0;
            const room = wanted < given ? Math.max(wanted, given - unusedRoom(page)) : wanted;
            if (room === given) return;
            given = room;
            if (room > 0) page.style.setProperty('--toast-clear', `${room}px`);
            else page.style.removeProperty('--toast-clear');
        };
        const onScroll = (): void => { if (given > 0) say(); };
        page.addEventListener('scroll', onScroll, { capture: true, passive: true });
        const watch = new ResizeObserver(say);
        watch.observe(el);
        return () => { watch.disconnect(); page.removeEventListener('scroll', onScroll, { capture: true }); page.style.removeProperty('--toast-clear'); };
    }, []);
    return (
        <div
            ref={column}
            data-toast-column=""
            style={{
                '--toast-room': half ? 'calc(var(--toast-page,100vh) * 0.5)' : 'calc(var(--toast-page,100vh) - 9rem)',
                '--toast-lines': `${room.tight ? Math.min(Math.max(others, 0), LINES_SEEN) * LINE : 0}px`,
            } as CSSProperties}
            className={`pointer-events-none absolute bottom-4 left-4 z-30 flex ${half ? 'max-h-[50%]' : 'max-h-[calc(100%-9rem)]'} w-[372px] max-w-[calc(100%-2rem)] flex-col-reverse gap-2 overflow-y-auto`}
        >
            <ToastRoomContext.Provider value={room}>{children}</ToastRoomContext.Provider>
        </div>
    );
}

/** How much shorter the page can get at its end without what is on the screen moving; all of it when nothing is scrolled. */
function unusedRoom(page: HTMLElement): number {
    let unused = Number.POSITIVE_INFINITY;
    for (const user of page.querySelectorAll<HTMLElement>('[class*="--toast-clear"]')) {
        for (let at: HTMLElement | null = user; at && at !== page; at = at.parentElement) {
            if (at.scrollTop > 0) unused = Math.min(unused, Math.max(0, Math.floor(at.scrollHeight - at.clientHeight - at.scrollTop)));
        }
    }
    return unused;
}
