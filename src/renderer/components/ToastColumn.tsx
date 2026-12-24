import { useEffect, useRef, type ReactNode } from 'react';
import { TOAST_GAP } from '../../core/approval-toasts.js';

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
 * half the height and scrolls in itself, so that there is a place to scroll to.
 *
 * A CARD THAT LEAVES DOES NOT MOVE THE PAGE (Tynn #1250): at the end of a page, taking its room back at once slid everything
 * down by its height, under a press on its way: it landed on an option, and what was typed next went there. The room stays as
 * long as what is on the screen rests on it, and is given back as the person scrolls up.
 *
 * The column itself takes no pointer events; each toast does, so the empty space around them still clicks through.
 */
export function ToastColumn({ children, leaveRoom = false }: { children: ReactNode; leaveRoom?: boolean }) {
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
            className={`pointer-events-none absolute bottom-4 left-4 z-30 flex ${leaveRoom ? 'max-h-[50%]' : 'max-h-[calc(100%-2rem)]'} w-[372px] max-w-[calc(100%-2rem)] flex-col-reverse gap-2 overflow-y-auto`}
        >
            {children}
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
