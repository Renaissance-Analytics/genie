import { useEffect, useRef, type ReactNode } from 'react';
import { ToastRoomContext, type ToastRoom } from '../toast-fold.js';
import { toastRoom } from '../toast-scrollers.js';
import { wholePixels } from '../toast-whole.js';

/**
 * THE ONE BOTTOM-LEFT TOAST COLUMN (Tynn #730): the approval stack and Genie's own alert toasts (genie#1211) share it, so
 * they can never overlap. It is placed ONCE - bottom-left of the PAGE COLUMN (the content beside the rail, before the chat
 * dock), a margin from both edges, never wider than the column less its margins (`toastBox`, core/approval-toasts.ts) - and
 * its children only stack in it, in one flex column. Children are listed in priority order and drawn from the corner up:
 * approvals first (nearest the corner), alerts above them. The chat and its input are a column after the page, so nothing
 * here can reach them at any width.
 *
 * A PAGE CAN BE SCROLLED CLEAR OF IT (Tynn #867): whatever scrolls there and reaches under it is given its height at the end
 * (toast-scrollers.ts), and nothing of that moves as a card comes or leaves. With `leaveRoom` (the councils page, and
 * wherever an approval waits, Tynn #1255: its list is opened over a page the person goes on using) the column stops at
 * half the height and scrolls in itself, so that there is a place to scroll to. Anywhere else it ends below the Dashboard's row of
 * numbers.
 *
 * IN A SMALL PAGE (Tynn #1435) it takes half the height too, and one card in it is open (toast-fold.tsx).
 *
 * IT IS THE ONE THING THAT SCROLLS (Tynn #1744): no card has a height or a scroll of its own; the answers of the one it goes through stay at its
 * lower edge (CardFoot.tsx). Where those and the least that has to be read with them need more than half the height, it is as high as
 * that (`--toast-least`, read-down.ts), and it grows by the line of something more urgent, so that this covers nothing of the open card.
 * By the newest of Genie's alerts as well, which stays there too (`--toast-alert`, alert-held.ts).
 *
 * The column itself takes no pointer events; each toast does, so the empty space around them still clicks through.
 */
const ROOMY: ToastRoom = { tight: false, open: null, onOpen: () => {} };
export function ToastColumn({ children, leaveRoom = false, room = ROOMY }: { children: ReactNode; leaveRoom?: boolean; room?: ToastRoom }) {
    const half = leaveRoom || room.tight;
    const column = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = column.current, page = el?.parentElement;
        if (!el || !page || typeof ResizeObserver === 'undefined') return undefined;
        const whole = wholePixels(el), room = toastRoom(page, el);
        return () => { room(); whole(); };
    }, []);
    return (
        <div
            ref={column}
            data-toast-column=""
            {...(half ? { 'data-toast-half': '' } : {})}
            className={`pointer-events-none absolute bottom-4 left-4 z-30 flex ${!half ? 'max-h-[round(down,calc(100%-9rem),var(--toast-px,1px))]' : `${(room.urgent?.size ?? 0) > 0 ? 'max-h-[round(down,max(50%,min(100%-9rem,50%+2.25rem+var(--toast-alert,0px))),var(--toast-px,1px))]' : 'max-h-[round(down,calc(50%+var(--toast-alert,0px)),var(--toast-px,1px))]'} min-h-[round(down,min(100%-9rem,var(--toast-least,0px)),var(--toast-px,1px))]`} w-[372px] max-w-[calc(100%-2rem)] flex-col-reverse gap-2 overflow-y-auto`}
        >
            <ToastRoomContext.Provider value={room}>{children}</ToastRoomContext.Provider>
        </div>
    );
}
