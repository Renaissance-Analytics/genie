import { useContext, useLayoutEffect, useState, type RefObject } from 'react';
import { ApprovalHoldContext } from './approval-hold.js';

/** What of a card stands in view, measured from its top. */
export interface InView {
    readonly from: number;
    readonly to: number;
}

/** How far down a card has been in view without a gap, once `now` is in view too. */
export const seenDown = (seen: number, now: InView): number => (now.from <= seen + 1 ? Math.max(seen, now.to) : seen);

/** The person's own hand on the column; from then on Genie does not move the card. */
const BY_HAND = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;

/**
 * NO ANSWER OF A CARD THAT IS HIGHER THAN ITS ROOM BEFORE THE PERSON HAD ALL OF IT IN VIEW ABOVE THAT ANSWER (Tynn #1744). A window of 480 at a
 * zoom of 125 % has less room than a card with a long text needs, and the column is laid out from its bottom: left alone, a card would open
 * with its answers in view and its title cut off. So it opens at its top, below a line of something more urgent, and stays there until the
 * person moves it; what was jumped over holds the answers until it has been in view. True while they are held.
 */
export function useReadDown(card: RefObject<HTMLElement | null>, up: boolean): boolean {
    const window_ = useContext(ApprovalHoldContext) !== null, [through, setThrough] = useState(false);
    if (!up && through) setThrough(false);
    useLayoutEffect(() => {
        const box = card.current, column = box?.closest<HTMLElement>('[data-toast-column]');
        if (!up || !box) return undefined;
        if (!column) { setThrough(true); return undefined; }
        let seen = 0, byHand = false, put: number | null = null;
        const top = (): number => Math.max(column.getBoundingClientRect().top, ...[...column.querySelectorAll('[data-urgent]')].map((line) => line.getBoundingClientRect().bottom));
        const look = (): void => {
            const edge = top(), at = box.getBoundingClientRect();
            if (!byHand && at.top < edge) { column.scrollTop += at.top - edge; put = column.scrollTop; }
            const now = box.getBoundingClientRect(), view: InView = { from: Math.max(0, edge - now.top), to: Math.min(now.height, column.getBoundingClientRect().bottom - now.top) };
            // None of it is in view: nothing of it can be pressed, and nothing more was seen.
            if (now.height > 0 && view.to <= view.from) return;
            seen = seenDown(seen, view);
            setThrough(view.from <= seen + 1);
        };
        const hand = (): void => { byHand = true; };
        // Also moved without a hand on it: by a screen reader, or by the keyboard's way to the next field.
        const scrolled = (): void => { if (column.scrollTop !== (put ?? 0)) byHand = true; look(); };
        look();
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
        watch?.observe(box); watch?.observe(column);
        column.addEventListener('scroll', scrolled, { passive: true });
        for (const name of BY_HAND) column.addEventListener(name, hand, { passive: true });
        return () => {
            watch?.disconnect();
            column.removeEventListener('scroll', scrolled);
            for (const name of BY_HAND) column.removeEventListener(name, hand);
        };
    }, [card, up]);
    return window_ && up && !through;
}
