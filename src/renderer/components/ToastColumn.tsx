import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ToastRoomContext, type ToastRoom } from '../toast-fold.js';
import { toastRoom } from '../toast-scrollers.js';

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
 * IN A SMALL PAGE (Tynn #1435) it takes half the height too, and one card in it is open (toast-fold.tsx). A card is never higher than the
 * column less the lines over it, so its buttons are in view.
 *
 * The column itself takes no pointer events; each toast does, so the empty space around them still clicks through.
 */
const ROOMY: ToastRoom = { tight: false, open: null, onOpen: () => {} };
/** A line and the gap under it, in px; so many of them are seen above an open card, further ones scroll. */
const LINE = 36, LINES_SEEN = 3;

/** `others`: how many lines there are beside the open card, "+N more" among them. `counted`: how many of them are lines in a large page too: "+N more", and every card that waits but the open one. */
export function ToastColumn({ children, leaveRoom = false, room = ROOMY, others = 0, counted = 0 }: { children: ReactNode; leaveRoom?: boolean; room?: ToastRoom; others?: number; counted?: number }) {
    const half = leaveRoom || room.tight;
    const column = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const el = column.current, page = el?.parentElement;
        return el && page && typeof ResizeObserver !== 'undefined' ? toastRoom(page, el) : undefined;
    }, []);
    return (
        <div
            ref={column}
            data-toast-column=""
            style={{
                '--toast-room': half ? 'calc(var(--toast-page,100vh) * 0.5)' : 'calc(var(--toast-page,100vh) - 9rem)',
                '--toast-lines': `${Math.min(Math.max(room.tight ? others : counted, 0), LINES_SEEN) * LINE}px`,
            } as CSSProperties}
            className={`pointer-events-none absolute bottom-4 left-4 z-30 flex ${half ? 'max-h-[50%]' : 'max-h-[calc(100%-9rem)]'} w-[372px] max-w-[calc(100%-2rem)] flex-col-reverse gap-2 overflow-y-auto`}
        >
            <ToastRoomContext.Provider value={room}>{children}</ToastRoomContext.Provider>
        </div>
    );
}
