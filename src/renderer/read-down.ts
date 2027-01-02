import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ApprovalHoldContext } from './approval-hold.js';
import { heldIn, holdAlert } from './alert-held.js';
import type { CardRead } from './card-read.js';
import { cardRoom, KEPT_FREE, LINE, TEXT_BESIDE } from './card-room.js';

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
/** So many lines over the open card stay in view when one opens that is higher than its room. */
const LINES_SEEN = 3;
/** What is read is seen twice by so much, in px, when "More to read" goes on. */
const TWICE = 24;

/**
 * NO ANSWER OF A CARD BEFORE THE PERSON HAD IN VIEW WHAT IT ANSWERS (Tynn #1744). The column is the one thing that scrolls; no card has a scroll
 * of its own. A card higher than its room opens at its top, below a line of something more urgent, and stays there until the person moves it. Its
 * answers stay at the lower edge of the column meanwhile (components/CardFoot.tsx) and are held until all above them has been in view, or all
 * down to what is marked `data-read-end`: of a deployment plan the first step (the part that stays counts the others and names what is
 * lost), of a form its first question (it counts what is still to answer).
 *
 * WHERE THE ANSWERS WOULD LEAVE NO ROOM for a part of it with the title, in a very low window, they stand after the text and are not held at
 * the edge. They are held until the card was read to its end then, for what they say themselves is at its end too. What is longer than the
 * room, like a list of many keys, is no reason for that: the person reads on, with the answers in view.
 *
 * ONLY WHAT WAS IN VIEW COUNTS, whoever moved the card there: the mouse, the keyboard, a screen reader. A focus is no reading: the browser gives it again when
 * the window comes back. IT LOCKS NOBODY OUT: "More to read" stands right before the answers and goes on by one view with each press, back up too, to what was
 * jumped over, and a held answer says what was not in view yet. A card that fits in its room is never held.
 *
 * IT IS THE REQUEST THAT WAS READ, not the card: another one (`of`) in the same card begins anew, at its top. An agent's requests all have one id.
 */
export function useReadDown(card: RefObject<HTMLElement | null>, up: boolean, of: string): CardRead {
    const window_ = useContext(ApprovalHoldContext) !== null, [read_, setRead] = useState<string | null>(null), [missing, setMissing] = useState('all of it'), through = read_ === of, saidBy = useId();
    /** How far the card has to be moved for what was not seen yet to stand at the top edge. */
    const next = useRef<() => number>(() => 0);
    if (!up && read_ !== null) setRead(null);
    useLayoutEffect(() => {
        const box = card.current, column = box?.closest<HTMLElement>('[data-toast-column]');
        if (!up || !box) return undefined;
        const setThrough = (is: boolean): void => setRead(is ? of : null);
        if (!column) { setThrough(true); return undefined; }
        let seen = 0, byHand = false, put: number | null = null, lines: number | null = null;
        /** `from`: how far the card's top stood under the upper edge. The column hangs at the page's foot, so its edge moves as the window does. */
        let last: { readonly from: number; readonly high: number; readonly room: number; readonly fits: boolean } | null = null;
        /** What the mouse or a finger is down on, and where: a field that is left by that press may say something above it, and it stays under them. */
        let down: { readonly el: Element; readonly top: number } | null = null;
        /** All that is in the card, and how it stands in the column now. */
        const read = () => {
            const at = box.getBoundingClientRect(), { foot, high, need, reads, end } = cardRoom(box);
            const c = column.getBoundingClientRect(), urgent = Math.max(0, ...[...column.querySelectorAll('[data-urgent]')].map((line) => line.getBoundingClientRect().height)), alert = heldIn(column), over = urgent + alert;
            return { at, foot, footTop: foot?.getBoundingClientRect().top ?? at.bottom, high, need, c, edge: c.top + over, urgent, alert, over, reads, end };
        };
        const look = (): void => {
            holdAlert(column);
            let now = read();
            // The column may be as high as that takes, and the answers stay at its edge where there is so much room (ToastColumn.tsx).
            const page = column.parentElement?.getBoundingClientRect().height ?? 0, room = page > 0 ? Math.max(page - KEPT_FREE, page / 2) : Infinity;
            const least = `${Math.ceil(now.high + now.reads + now.over)}px`, flows = now.foot !== null && now.high + Math.min(now.reads, TEXT_BESIDE) + now.over > room;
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
                lines ??= Math.max(0, Math.min(column.scrollHeight - now.at.height - now.over, LINES_SEEN * LINE, now.c.bottom - now.edge - now.high - Math.max(now.high + now.reads + now.urgent > room ? 0 : now.reads, TEXT_BESIDE)));
                const moved = down?.el.isConnected && box.contains(down.el) ? down.el.getBoundingClientRect().top - down.top : null;
                // Drawn higher, or in a lower column: what the person reads stays where it is, at its top until they moved it.
                // One that fitted before is shown from its top.
                const to = byHand ? now.edge + (last === null ? 0 : last.fits ? Math.min(last.from, 0) : last.from) : now.edge + lines;
                if (moved !== null) { if (Math.abs(moved) > 0.5) { column.scrollTop += moved; put = column.scrollTop; now = read(); } } else if (byHand ? Math.abs(now.at.top - to) > 0.5 : now.at.top < to) { column.scrollTop += now.at.top - to; put = column.scrollTop; now = read(); }
            }
            last = { from: now.at.top - now.edge, high: now.at.height, room: now.c.height, fits: now.at.height <= now.c.bottom - now.edge };
            box.toggleAttribute('data-more-below', !flows && now.footTop + now.high < now.at.bottom - 2);
            setMissing(flows ? 'all of it' : now.end?.getAttribute('data-read-end') || 'all of it');
            // It fits: all of it is there to be seen.
            if (now.at.height <= now.c.bottom - now.edge) { seen = Math.max(seen, now.at.height); setThrough(true); return; }
            const edge = flows || !now.foot ? now.c.bottom : now.footTop;
            const shows: InView = { from: Math.max(0, now.edge - now.at.top), to: Math.min(now.at.height, edge - now.at.top) };
            // None of it is in view: nothing of it can be pressed, and nothing more was seen.
            if (now.at.height > 0 && shows.to <= shows.from) return;
            seen = seenDown(seen, shows);
            setThrough(!now.foot ? shows.from <= seen + 1 : seen >= (flows ? now.at.height : now.need) - 2);
        };
        next.current = () => { const now = read(); return now.at.top + seen - TWICE - now.edge; };
        const hand = (event: Event): void => { byHand = true; if (event.type === 'wheel') down = null; if (event.type === 'pointerdown' && event.target instanceof Element) down = { el: event.target, top: event.target.getBoundingClientRect().top }; };
        const letGo = (): void => { down = null; };
        // Also moved without a hand on it: by a screen reader, or by the keyboard's way to the next field.
        const scrolled = (): void => { if (column.scrollTop !== (put ?? 0)) byHand = true; look(); };
        look();
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look), { foot } = cardRoom(box);
        watch?.observe(box); watch?.observe(column);
        if (foot) watch?.observe(foot);
        column.addEventListener('scroll', scrolled, { passive: true });
        for (const name of BY_HAND) column.addEventListener(name, hand, { passive: true });
        for (const name of LET_GO) window.addEventListener(name, letGo, true);
        return () => {
            watch?.disconnect();
            column.removeEventListener('scroll', scrolled);
            for (const name of BY_HAND) column.removeEventListener(name, hand);
            for (const name of LET_GO) window.removeEventListener(name, letGo, true);
            column.style.removeProperty('--toast-least');
            column.style.scrollPaddingBottom = '';
            column.style.scrollPaddingTop = '';
        };
    }, [card, up, of]);
    const onward = useCallback(() => { const column = card.current?.closest('[data-toast-column]'), by = next.current(); if (column) column.scrollTop += by < 0 ? by : Math.max(TWICE, by); }, [card]);
    const unread = window_ && up && !through;
    return useMemo(() => ({ unread, missing, saidBy, onward }), [unread, missing, saidBy, onward]);
}
