import { useLayoutEffect, useState, type RefObject } from 'react';

/** How wide a part of the page is, followed as it changes; null until it has a size, and what it was while it is hidden. */
export function useWidth(at: RefObject<HTMLElement | null>): number | null {
    const [width, setWidth] = useState<number | null>(null);
    useLayoutEffect(() => {
        const el = at.current;
        if (!el) return undefined;
        const read = (): void => { const now = Math.round(el.getBoundingClientRect().width); if (now > 0) setWidth(now); };
        read();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const sized = new ResizeObserver(read);
        sized.observe(el);
        return () => sized.disconnect();
    }, [at]);
    return width;
}
