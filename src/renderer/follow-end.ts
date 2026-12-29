import { useLayoutEffect, useRef, type RefObject } from 'react';
import { atThreadEnd } from '../core/chat-width.js';

export interface FollowEnd {
    /** Whether the reader is at the end of the chat, and stays there whatever is added. */
    readonly on: RefObject<boolean>;
    /** Puts the end in view, and follows from here on. */
    readonly toEnd: () => void;
    /** The scroller moved, or its event came: whether it still follows. */
    readonly scrolled: (el: HTMLElement) => boolean;
}

/**
 * A CHAT AT ITS END STAYS THERE (Tynn #1521). Watched is the layout itself, not the messages: a card below them, a queue, a line that
 * breaks anew in another width, less room for the chat. The end is put in view after the layout and before it is painted, so nothing is
 * seen to jump. It ends when the person scrolls away, and only then: an event that comes when the chat has grown meanwhile finds
 * the scroller away from the end too, but where it was left. At the very top it is the person: the page before is asked for there.
 */
export function useFollowEnd(scroller: RefObject<HTMLElement | null>): FollowEnd {
    const on = useRef(true), left = useRef(0), watched = useRef<HTMLElement | null>(null), watch = useRef<ResizeObserver | null>(null);
    const put = (el: HTMLElement): void => { el.scrollTop = el.scrollHeight; left.current = el.scrollTop; };
    const toEnd = (): void => { on.current = true; if (scroller.current) put(scroller.current); };
    const scrolled = (el: HTMLElement): boolean => {
        const end = atThreadEnd(el.scrollTop, el.scrollHeight, el.clientHeight);
        on.current = end || (on.current && el.scrollTop > 0 && Math.abs(el.scrollTop - left.current) <= 1);
        if (on.current && !end) put(el); else left.current = el.scrollTop;
        return on.current;
    };
    // After each draw, for the scroller may be another one: the phone's goes with its panel.
    useLayoutEffect(() => {
        const el = scroller.current;
        if (el === watched.current) return;
        watch.current?.disconnect();
        watched.current = el; watch.current = null;
        if (el === null || typeof ResizeObserver === 'undefined') return;
        left.current = el.scrollTop;
        watch.current = new ResizeObserver(() => { if (on.current) put(el); });
        watch.current.observe(el);
        for (const child of el.children) watch.current.observe(child);
    });
    useLayoutEffect(() => () => { watch.current?.disconnect(); watch.current = null; watched.current = null; }, []);
    return { on, toEnd, scrolled };
}
