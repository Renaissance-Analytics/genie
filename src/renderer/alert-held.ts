import { useLayoutEffect, useRef, type RefObject } from 'react';
import { cardRoom, KEPT_FREE, LINE, TEXT_BESIDE } from './card-room.js';

/**
 * THE NEWEST OF GENIE'S ALERTS STAYS IN VIEW (Tynn #1768) above the card that is open, however the column is scrolled. The column is higher by as
 * much as it takes (`--toast-alert`, ToastColumn.tsx), at its top, so it covers nothing of that card and nothing under the mouse moves
 * (Tynn #1744). Where the page has no such room, or the open card would be left too little to be read in, it scrolls with the rest.
 */
/** The gap under the alert, in px. */
const GAP = 8;

/** What the column gives it: 0 = it scrolls with the rest. `half`: the column is half the page at most; `card`: what the card that is open under it needs
 *  at the least, with a line of something more urgent, or null without one. */
export function alertHeld(alert: number, page: number, half: boolean, card: number | null): number {
    const takes = Math.ceil(alert + GAP);
    if (alert <= 0) return 0;
    return half ? (Math.max(page / 2 + LINE, card ?? 0) + takes <= page - KEPT_FREE ? takes : 0) : card !== null ? 0 : takes;
}
/** What it has now, for what measures the column. */
export const heldIn = (column: HTMLElement): number => Number.parseFloat(column.style.getPropertyValue('--toast-alert')) || 0;

/** Gives the newest alert its place, or none. What measures the open card does this first: it may be drawn before the alerts are, and what will lie under
 *  one was not in view (read-down.ts). */
export function holdAlert(column: HTMLElement): void {
    const newest = column.querySelector<HTMLElement>('[data-toast-holds]'), page = column.parentElement, open = column.querySelector<HTMLElement>('[data-toast-corner]'), card = open ? cardRoom(open) : null;
    const needs = card === null ? null : card.high + Math.min(card.reads, TEXT_BESIDE) + (column.querySelector('[data-urgent]') ? LINE : 0);
    give(column, !newest || !page ? 0 : alertHeld(newest.getBoundingClientRect().height, page.getBoundingClientRect().height, column.hasAttribute('data-toast-half'), needs));
}

/** For the group of alerts, drawn again with every one that comes or goes. */
export function useAlertHeld(): RefObject<HTMLDivElement | null> {
    const group = useRef<HTMLDivElement | null>(null), column = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const at = column.current = group.current?.closest<HTMLElement>('[data-toast-column]') ?? null, newest = group.current?.querySelector<HTMLElement>('[data-toast-holds]'), page = at?.parentElement;
        if (!at) return undefined;
        holdAlert(at);
        if (!newest || !page) return undefined;
        const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => holdAlert(at));
        watch?.observe(newest); watch?.observe(page);
        return () => watch?.disconnect();
    });
    useLayoutEffect(() => () => { if (column.current) give(column.current, 0); }, []);
    return group;
}
function give(column: HTMLElement, px: number): void {
    if (heldIn(column) === px) return;
    column.toggleAttribute('data-alert-held', px > 0);
    if (px > 0) column.style.setProperty('--toast-alert', `${px}px`); else column.style.removeProperty('--toast-alert');
}
