import { useCallback, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ApprovalHoldContext } from './approval-hold.js';
import { heldIn, holdAlert } from './alert-held.js';
import type { CardRead } from './card-read.js';

/** What of a card stands in view, measured from its top. */
export interface InView {
    readonly from: number;
    readonly to: number;
}

/** How far down a card has been in view without a gap, once `now` is in view too. */
export const seenDown = (seen: number, now: InView): number => (now.from <= seen + 1 ? Math.max(seen, now.to) : seen);

/** The person's own hand on the column; from then on Genie does not move the card. */
const BY_HAND = ['wheel', 'pointerdown', 'pointerup', 'touchstart', 'keydown'] as const;
const LET_GO = ['pointerup', 'pointercancel'] as const;
/** A focus this soon after a mouse or a finger was given by it: a finger's comes once it is lifted. */
const POINTED_MS = 400;
/** The part of the page over the column that no card takes (9rem), and what of a long text stands over the answers at the least, in px. */
const KEPT_FREE = 144, TEXT_AT_LEAST = 96;
/** A line over the open card with the gap under it, in px; so many of them stay in view when a card opens that is higher than its room. The last:
 *  so much of a card stands over its answers, its title with it. */
const LINE = 36, LINES_SEEN = 3, TEXT_BESIDE_LINES = 200;

/** What a card says of itself in the page: its answers, and the last thing that has to be in view before one of them is pressed. */
export const FOOT = '[data-card-foot],[data-question-foot]';
const READ_END = '[data-read-end]';

/**
 * NO ANSWER OF A CARD BEFORE THE PERSON HAD IN VIEW WHAT IT ANSWERS (Tynn #1744). The column is the one thing that scrolls; no card has a scroll
 * of its own. A card higher than its room opens at its top, below a line of something more urgent, and stays there until the person moves it. Its
 * answers stay at the lower edge of the column meanwhile (components/CardFoot.tsx) and are held until all above them has been in view, or all
 * down to what is marked `data-read-end`: of a deployment plan the first step (the part that stays counts the others and names what is
 * lost), of a form its first question (it counts what is still to answer).
 *
 * WHERE THE ANSWERS WOULD LEAVE NO ROOM for a part of it with the title, in a very low window, they stand after the text and are not held at
 * the edge. What is longer than the room, like a list of many keys, is no reason for that: the person reads on, with the answers in view.
 *
 * IT LOCKS NOBODY OUT. The keyboard and a screen reader come from the title to "More to read", right before the answers, in one step: all above
 * where the focus goes counts as seen. A card that fits in its room is never held.
 */
export function useReadDown(card: RefObject<HTMLElement | null>, up: boolean): CardRead {
    const window_ = useContext(ApprovalHoldContext) !== null, [through, setThrough] = useState(false);
    const view = useRef<() => number>(() => 0);
    if (!up && through) setThrough(false);
    useLayoutEffect(() => {
        const box = card.current, column = box?.closest<HTMLElement>('[data-toast-column]');
        if (!up || !box) return undefined;
        if (!column) { setThrough(true); return undefined; }
        let seen = 0, byHand = false, pointed = -Infinity, put: number | null = null, lines: number | null = null;
        /** `from`: how far the card's top stood under the upper edge. The column hangs at the page's foot, so its edge moves as the window does. */
        let last: { readonly from: number; readonly high: number; readonly room: number; readonly fits: boolean } | null = null;
        /** What the mouse or a finger is down on, and where: a field that is left by that press may say something above it, and it stays under them. */
        let down: { readonly el: Element; readonly top: number } | null = null;
        const answers = (): HTMLElement | null => box.querySelector<HTMLElement>(FOOT);
        /** All that is in the card, and how it stands in the column now. */
        const read = () => {
            const at = box.getBoundingClientRect(), foot = answers(), footed = foot?.getBoundingClientRect(), high = footed?.height ?? 0;
            const end = box.querySelector(READ_END), need = end ? end.getBoundingClientRect().bottom - at.top : at.height - high;
            const c = column.getBoundingClientRect(), urgent = Math.max(0, ...[...column.querySelectorAll('[data-urgent]')].map((line) => line.getBoundingClientRect().height)), alert = heldIn(column), over = urgent + alert;
            return { at, foot, footTop: footed?.top ?? at.bottom, high, need, c, edge: c.top + over, urgent, alert, over, reads: end ? need : Math.min(need, TEXT_AT_LEAST) };
        };
        const look = (): void => {
            holdAlert(column);
            let now = read();
            // The column may be as high as that takes, and the answers stay at its edge where there is so much room (ToastColumn.tsx).
            const page = column.parentElement?.getBoundingClientRect().height ?? 0, room = page > 0 ? Math.max(page - KEPT_FREE, page / 2) : Infinity;
            const least = `${Math.ceil(now.high + now.reads + now.over)}px`, flows = now.foot !== null && now.high + Math.min(now.reads, TEXT_BESIDE_LINES) + now.urgent > room;
            if (column.style.getPropertyValue('--toast-least') !== least) column.style.setProperty('--toast-least', least);
            box.toggleAttribute('data-foot-flows', flows);
            const pad = flows ? '' : `${Math.ceil(now.high)}px`;
            // A field that is reached with the keyboard is not left under the answers.
            if (column.style.scrollPaddingBottom !== pad) column.style.scrollPaddingBottom = pad;
            // Nor under what stays at the top edge.
            const over = now.alert > 0 ? `${now.alert}px` : '';
            if (column.style.scrollPaddingTop !== over) column.style.scrollPaddingTop = over;
            now = read();
            const rises = last === null || Math.abs(last.high - now.at.height) > 0.5 || Math.abs(last.room - now.c.height) > 0.5;
            if (rises && now.at.height > now.c.bottom - now.edge) {
                lines ??= Math.max(0, Math.min(column.scrollHeight - now.at.height - now.over, LINES_SEEN * LINE, now.c.bottom - now.edge - now.high - Math.max(now.high + now.reads + now.urgent > room ? 0 : now.reads, TEXT_BESIDE_LINES)));
                const moved = down?.el.isConnected && box.contains(down.el) ? down.el.getBoundingClientRect().top - down.top : null;
                // Drawn higher, or in a lower column: what the person reads stays where it is, at its top until they moved it.
                // One that fitted before is shown from its top.
                const to = byHand ? now.edge + (last === null ? 0 : last.fits ? Math.min(last.from, 0) : last.from) : now.edge + lines;
                if (moved !== null) { if (Math.abs(moved) > 0.5) { column.scrollTop += moved; put = column.scrollTop; now = read(); } } else if (byHand ? Math.abs(now.at.top - to) > 0.5 : now.at.top < to) { column.scrollTop += now.at.top - to; put = column.scrollTop; now = read(); }
            }
            last = { from: now.at.top - now.edge, high: now.at.height, room: now.c.height, fits: now.at.height <= now.c.bottom - now.edge };
            box.toggleAttribute('data-more-below', !flows && now.footTop + now.high < now.at.bottom - 2);
            // It fits: all of it is there to be seen.
            if (now.at.height <= now.c.bottom - now.edge) { seen = Math.max(seen, now.at.height); setThrough(true); return; }
            const edge = flows || !now.foot ? now.c.bottom : now.footTop;
            const shows: InView = { from: Math.max(0, now.edge - now.at.top), to: Math.min(now.at.height, edge - now.at.top) };
            // None of it is in view: nothing of it can be pressed, and nothing more was seen.
            if (now.at.height > 0 && shows.to <= shows.from) return;
            seen = seenDown(seen, shows);
            setThrough(flows || !now.foot ? shows.from <= seen + 1 : seen >= now.need - 2);
        };
        view.current = () => { const now = read(); return now.footTop - now.edge; };
        const hand = (event: Event): void => { byHand = true; if (event.type === 'wheel') down = null; else pointed = event.type === 'keydown' ? -Infinity : performance.now(); if (event.type === 'pointerdown' && event.target instanceof Element) down = { el: event.target, top: event.target.getBoundingClientRect().top }; };
        const letGo = (): void => { down = null; };
        const focus = (event: Event): void => {
            const to = event.target;
            // The card itself is given the focus by Genie when its line is pressed; a mouse gives it to what lies under it.
            if (performance.now() - pointed < POINTED_MS || !(to instanceof Element) || to === box || !box.contains(to)) return;
            byHand = true;
            const now = read();
            // The answers stand after all of it, wherever they are drawn.
            seen = Math.max(seen, now.foot?.contains(to) ? now.need : Math.min(now.at.height, to.getBoundingClientRect().bottom - now.at.top));
            look();
        };
        // Also moved without a hand on it: by a screen reader, or by the keyboard's way to the next field.
        const scrolled = (): void => { if (column.scrollTop !== (put ?? 0)) byHand = true; look(); };
        look();
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look), foot = answers();
        watch?.observe(box); watch?.observe(column);
        if (foot) watch?.observe(foot);
        column.addEventListener('scroll', scrolled, { passive: true });
        for (const name of BY_HAND) column.addEventListener(name, hand, { passive: true });
        column.addEventListener('focusin', focus);
        for (const name of LET_GO) window.addEventListener(name, letGo, true);
        return () => {
            watch?.disconnect();
            column.removeEventListener('scroll', scrolled);
            for (const name of BY_HAND) column.removeEventListener(name, hand);
            column.removeEventListener('focusin', focus);
            for (const name of LET_GO) window.removeEventListener(name, letGo, true);
            column.style.removeProperty('--toast-least');
            column.style.scrollPaddingBottom = '';
            column.style.scrollPaddingTop = '';
        };
    }, [card, up]);
    const onward = useCallback(() => { const column = card.current?.closest('[data-toast-column]'); if (column) column.scrollTop += Math.max(24, view.current() - 24); }, [card]);
    return { unread: window_ && up && !through, onward };
}
