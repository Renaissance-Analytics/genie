import { useLayoutEffect, useState, type RefObject } from 'react';

/** How far from the ends of its row a tab is brought: clear of the soft edges (32 px) where it fits so, and less before it is pushed out itself. */
export const clearOfEdges = (place: number, tab: number): number => Math.max(0, Math.min(32, Math.floor((place - tab) / 2)));

/** On which sides a row that scrolls sideways goes on past its place. `holds` is what stands in it: read again when it changes. */
export function useMoreBeside(at: RefObject<HTMLElement | null>, holds: string): { readonly left: boolean; readonly right: boolean } {
    const [more, setMore] = useState({ left: false, right: false });
    useLayoutEffect(() => {
        const el = at.current;
        if (!el) return undefined;
        const read = (): void => {
            // A pixel is not more: a scaled screen leaves such a rest at the end.
            const left = el.scrollLeft > 1, right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
            setMore((was) => (was.left === left && was.right === right ? was : { left, right }));
        };
        read();
        el.addEventListener('scroll', read, { passive: true });
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
        for (const part of [el, ...el.children]) sized?.observe(part);
        return () => { el.removeEventListener('scroll', read); sized?.disconnect(); };
    }, [at, holds]);
    return more;
}
