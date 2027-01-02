import { useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { atThreadEnd } from '../core/chat-width.js';

export interface FollowEnd {
    /** Whether the reader is at the end of the chat, and stays there whatever is added. */
    readonly on: RefObject<boolean>;
    /** Puts the end in view, and follows from here on. */
    readonly toEnd: () => void;
    /** After something was drawn: puts the end in view where the reader still is there. `false`: they are further up. */
    readonly follow: () => boolean;
    /** The scroller moved, or its event came: whether it still follows. */
    readonly scrolled: (el: HTMLElement) => boolean;
    /** Opens or closes something inside the chat by the person's press: what they read stays, and it follows on only where the end is still in view. */
    readonly hold: (draw: () => void) => void;
}

/**
 * A CHAT AT ITS END STAYS THERE (Tynn #1521). Watched is the layout itself, not the messages: a card below them, a queue, a line that
 * breaks anew in another width, less room for the chat. The end is put in view after the layout and before it is painted, so nothing is
 * seen to jump. It ends when the person scrolls up, and only then: an event that comes when the chat has grown meanwhile finds the
 * scroller away from the end too, where it was left, or further down where the browser moved it to hold a line in place (a new width).
 * WHAT IS DRAWN BEFORE THE SCROLL IS TOLD (Tynn #1718). The browser moves the scroller at once and says so with its next frame. A message that
 * came in between took the reader back to the end they had just left. So where the scroller stands is looked at each time before the end is
 * put in view. While it follows, the browser moves nothing by itself (`overflow-anchor`): further up than it was left means the person.
 * In the desktop's scroller everything is inside one lasting element. In the phone's that element comes only when the chat was read, in the
 * place of "Loading the chat…", so the children are looked at after each draw.
 */
export function useFollowEnd(scroller: RefObject<HTMLElement | null>): FollowEnd {
    const on = useRef(true), left = useRef(0), watched = useRef<HTMLElement | null>(null), watch = useRef<ResizeObserver | null>(null), inside = useRef<ReadonlySet<Element>>(new Set());
    const put = (el: HTMLElement): void => { el.scrollTop = el.scrollHeight; left.current = el.scrollTop; };
    const toEnd = (): void => { on.current = true; if (scroller.current) put(scroller.current); };
    const anchor = (el: HTMLElement): void => { el.style.overflowAnchor = on.current ? 'none' : ''; };
    const keep = (el: HTMLElement): boolean => {
        if (!on.current) return false;
        // Another scroller (the phone’s goes with its panel) was left nowhere yet.
        if (el === watched.current && el.scrollTop < left.current - 1 && !atThreadEnd(el.scrollTop, el.scrollHeight, el.clientHeight)) { on.current = false; anchor(el); return false; }
        put(el);
        return true;
    };
    const follow = (): boolean => (scroller.current ? keep(scroller.current) : on.current);
    const scrolled = (el: HTMLElement): boolean => {
        const end = atThreadEnd(el.scrollTop, el.scrollHeight, el.clientHeight);
        on.current = end || (on.current && left.current > 0 && el.scrollTop >= left.current - 1);
        if (on.current && !end) put(el); else left.current = el.scrollTop;
        anchor(el);
        return on.current;
    };
    const hold = (draw: () => void): void => { on.current = false; flushSync(draw); if (scroller.current) scrolled(scroller.current); };
    // After each draw, for the scroller may be another one: the phone's goes with its panel.
    useLayoutEffect(() => {
        const el = scroller.current;
        if (el !== watched.current) {
            watch.current?.disconnect();
            watched.current = el; watch.current = null; inside.current = new Set();
            if (el === null || typeof ResizeObserver === 'undefined') return;
            left.current = el.scrollTop;
            watch.current = new ResizeObserver(() => { keep(el); });
            watch.current.observe(el);
        }
        if (el !== null) anchor(el);
        if (el === null || watch.current === null) return;
        const now = new Set<Element>(el.children);
        for (const child of now) if (!inside.current.has(child)) watch.current.observe(child);
        for (const child of inside.current) if (!now.has(child)) watch.current.unobserve(child);
        inside.current = now;
    });
    useLayoutEffect(() => () => { watch.current?.disconnect(); watch.current = null; watched.current = null; }, []);
    return { on, toEnd, follow, scrolled, hold };
}
