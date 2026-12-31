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
const BY_HAND = ['wheel', 'pointerdown', 'pointerup', 'touchstart', 'keydown'] as const;
/** A focus this soon after a mouse or a finger was given by it: a finger's comes once it is lifted. */
const POINTED_MS = 400;

/**
 * NO ANSWER OF A CARD THAT IS HIGHER THAN ITS ROOM BEFORE THE PERSON HAD ALL OF IT IN VIEW ABOVE THAT ANSWER (Tynn #1744). A window of 480 at a
 * zoom of 125 % has less room than a card with a long text needs, and the column is laid out from its bottom: left alone, a card would open
 * with its answers in view and its title cut off. So it opens at its top, below a line of something more urgent, and stays there until the
 * person moves it; what was jumped over holds the answers until it has been in view. True while they are held.
 *
 * IT LOCKS NOBODY OUT. The keyboard and a screen reader go to the answers in one step: all above where the focus goes counts as seen. One that
 * fits in its room is never held.
 */
export function useReadDown(card: RefObject<HTMLElement | null>, up: boolean): boolean {
    const window_ = useContext(ApprovalHoldContext) !== null, [through, setThrough] = useState(false);
    if (!up && through) setThrough(false);
    useLayoutEffect(() => {
        const box = card.current, column = box?.closest<HTMLElement>('[data-toast-column]');
        if (!up || !box) return undefined;
        if (!column) { setThrough(true); return undefined; }
        let seen = 0, byHand = false, pointed = -Infinity, put: number | null = null;
        const top = (): number => Math.max(column.getBoundingClientRect().top, ...[...column.querySelectorAll('[data-urgent]')].map((line) => line.getBoundingClientRect().bottom));
        const look = (): void => {
            const edge = top(), at = box.getBoundingClientRect();
            if (!byHand && at.top < edge) { column.scrollTop += at.top - edge; put = column.scrollTop; }
            const now = box.getBoundingClientRect(), bottom = column.getBoundingClientRect().bottom;
            // It fits: all of it is there to be seen.
            if (now.height <= bottom - edge) { seen = Math.max(seen, now.height); setThrough(true); return; }
            const view: InView = { from: Math.max(0, edge - now.top), to: Math.min(now.height, bottom - now.top) };
            // None of it is in view: nothing of it can be pressed, and nothing more was seen.
            if (now.height > 0 && view.to <= view.from) return;
            seen = seenDown(seen, view);
            setThrough(view.from <= seen + 1);
        };
        const hand = (event: Event): void => { byHand = true; if (event.type !== 'wheel') pointed = event.type === 'keydown' ? -Infinity : performance.now(); };
        const focus = (event: Event): void => {
            const to = event.target;
            // The card itself is given the focus by Genie when its line is pressed; a mouse gives it to what lies under it.
            if (performance.now() - pointed < POINTED_MS || !(to instanceof Element) || to === box || !box.contains(to)) return;
            byHand = true;
            seen = Math.max(seen, Math.min(box.getBoundingClientRect().height, to.getBoundingClientRect().bottom - box.getBoundingClientRect().top));
            look();
        };
        // Also moved without a hand on it: by a screen reader, or by the keyboard's way to the next field.
        const scrolled = (): void => { if (column.scrollTop !== (put ?? 0)) byHand = true; look(); };
        look();
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
        watch?.observe(box); watch?.observe(column);
        column.addEventListener('scroll', scrolled, { passive: true });
        for (const name of BY_HAND) column.addEventListener(name, hand, { passive: true });
        column.addEventListener('focusin', focus);
        return () => {
            watch?.disconnect();
            column.removeEventListener('scroll', scrolled);
            for (const name of BY_HAND) column.removeEventListener(name, hand);
            column.removeEventListener('focusin', focus);
        };
    }, [card, up]);
    return window_ && up && !through;
}
