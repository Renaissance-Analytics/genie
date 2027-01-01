import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * AN EDGE THAT IS DRAGGED FOLLOWS THE MOUSE OVER EVERYTHING (Tynn #1698). A hosted site is a page of its own: once the mouse is over it, this window
 * hears nothing more, so the edge stood still there and the letting go was never heard. The handle therefore captures the pointer: every move and
 * the end of it come here, wherever the mouse is. The site keeps its own mouse at every moment, also when a drag is broken off.
 *
 * `move` hears each move; `done` is called once, however the drag ends.
 */
export function followDrag(e: ReactPointerEvent<HTMLElement>, on: { readonly move: (ev: PointerEvent) => void; readonly done?: () => void }): void {
    const id = e.pointerId;
    const other = (ev: PointerEvent) => id !== undefined && ev.pointerId !== undefined && ev.pointerId !== id;
    const move = (ev: PointerEvent) => {
        if (other(ev)) return;
        // Let go where nobody heard it.
        if (ev.buttons === 0) end(); else on.move(ev);
    };
    const ended = (ev: PointerEvent) => { if (!other(ev)) end(); };
    const ENDS = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
    const end = () => {
        window.removeEventListener('pointermove', move);
        for (const type of ENDS) window.removeEventListener(type, ended);
        on.done?.();
    };
    window.addEventListener('pointermove', move);
    for (const type of ENDS) window.addEventListener(type, ended);
    // One that is gone already cannot be captured; the window's own moves are heard all the same.
    try { e.currentTarget.setPointerCapture(id); } catch { /* as before */ }
}
