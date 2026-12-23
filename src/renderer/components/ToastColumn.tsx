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
 * The column itself takes no pointer events; each toast does, so the empty space around them still clicks through.
 */
export function ToastColumn({ children, leaveRoom = false }: { children: ReactNode; leaveRoom?: boolean }) {
    const column = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = column.current, page = el?.parentElement;
        if (!el || !page || typeof ResizeObserver === 'undefined') return;
        const say = (): void => {
            if (el.offsetHeight > 0) page.style.setProperty('--toast-clear', `${el.offsetHeight + 2 * TOAST_GAP}px`);
            else page.style.removeProperty('--toast-clear');
        };
        const watch = new ResizeObserver(say);
        watch.observe(el);
        return () => { watch.disconnect(); page.style.removeProperty('--toast-clear'); };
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
