import { useEffect, useState } from 'react';

/**
 * The window's width in CSS px, followed on every resize (a maximize, a restore, a drag of the window's edge). `null` in a
 * server render, where there is no window to measure. The chat dock's drawn width is derived from it (Tynn #787).
 */
export function useViewportWidth(): number | null {
    const [width, setWidth] = useState<number | null>(() => (typeof window === 'undefined' ? null : window.innerWidth));
    useEffect(() => {
        const read = (): void => setWidth(window.innerWidth);
        read();
        window.addEventListener('resize', read);
        return () => window.removeEventListener('resize', read);
    }, []);
    return width;
}
