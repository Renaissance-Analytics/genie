import { useLayoutEffect, useRef, type RefObject } from 'react';

const px = (length: string): number => Number.parseFloat(length) || 0;

/**
 * HOW HIGH A CARD OF THE STACK IS AT THE LEAST (Tynn #874). In a small window with other cards over it the part that scrolls was left with its
 * title alone, and Approve could be pressed with nothing in view of what it approves. That part is never lower than down to the end of the first
 * `selector` in it. The card is allowed what that takes with all that stays around it (`--card-least`, CARD_HEIGHT), and the column scrolls.
 *
 * Measured, for a height in CSS cannot be "as high as this child". On the part that scrolls; what stays is the element after it.
 */
export function useCardLeast(selector: string): RefObject<HTMLDivElement | null> {
    const ref = useRef<HTMLDivElement | null>(null);
    // After every drawing: what is in it may be other than before.
    useLayoutEffect(() => {
        const part = ref.current, card = part?.closest<HTMLElement>('[data-approval-toast]');
        if (!part || !card) return undefined;
        const first = part.querySelector(selector), stays = part.nextElementSibling;
        const fit = (): void => {
            const box = part.getBoundingClientRect(), all = card.getBoundingClientRect(), of = getComputedStyle(card);
            const least = first ? Math.ceil(first.getBoundingClientRect().bottom - box.top + part.scrollTop) : 0;
            const above = box.top - all.top + card.scrollTop, below = stays ? stays.getBoundingClientRect().bottom - box.bottom : 0;
            part.style.minHeight = `${least}px`;
            card.style.setProperty('--card-least', `${Math.ceil(above + least + below + px(of.paddingBottom) + px(of.borderBottomWidth))}px`);
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // In the next frame: what is set here changes what is watched.
        let frame = 0;
        const watch = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); });
        for (const el of [part, first, stays]) if (el) watch.observe(el);
        return () => { cancelAnimationFrame(frame); watch.disconnect(); };
    });
    return ref;
}
