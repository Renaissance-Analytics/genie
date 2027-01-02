/**
 * THE COLUMN ENDS ON A WHOLE PIXEL (Tynn #1744). Lines of text give a card a height like 831.5 px. What scrolls by whole pixels then has one more
 * than there is: at its end the card, and the answers at its lower edge, stood a pixel higher than at its start. So while it scrolls, what
 * is missing is added over the open card, where nothing is pressed and nothing below it moves; how high the column itself may be is rounded to
 * the same pixel (`--toast-px`, ToastColumn.tsx). A pixel is the screen's: in a window that is zoomed it is no whole one of the page.
 */
const FOLD = '[data-toast-fold]', OPEN = '[data-toast-fold="card"]';
/** Lengths are kept in this part of a pixel, cut off. A little too much is hidden at the far end; a little too little is the pixel again. */
const PART = 1 / 64;

/** What has to be added to `total` so that it ends on a whole pixel of the screen, both in px of the page. */
export function missing(total: number, ratio: number): number {
    const high = total * ratio, over = high - Math.floor(high + PART / 2);
    return over <= PART / 2 ? 0 : (Math.ceil(high) - high + 2 * PART) / ratio;
}

/** The boxes it lays out: one that is only there to group others has none. */
const boxesOf = (el: Element): HTMLElement[] => [...el.children].flatMap((child) => (getComputedStyle(child).display === 'contents' ? boxesOf(child) : [child as HTMLElement]));

export function wholePixels(column: HTMLElement): () => void {
    const given = (el: HTMLElement): number => Number.parseFloat(el.style.paddingTop) || 0;
    let waits = false;
    const look = (): void => {
        // While no card stands nothing is measured, and what comes or goes is not watched: the first one gives the column its height.
        const any = column.querySelector(FOLD) !== null;
        if (any !== waits) { waits = any; if (any) comes.observe(column, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-toast-fold'] }); else comes.disconnect(); }
        if (!any) return;
        const ratio = window.devicePixelRatio || 1, px = `${1 / ratio}px`;
        if (column.style.getPropertyValue('--toast-px') !== px) column.style.setProperty('--toast-px', px);
        const high = boxesOf(column).map((el) => el.getBoundingClientRect().height - (el.matches(FOLD) ? given(el) : 0)).filter((h) => h > 0);
        const total = high.reduce((sum, h) => sum + h, 0) + Math.max(0, high.length - 1) * (Number.parseFloat(getComputedStyle(column).rowGap) || 0);
        // While all of it is in view nothing scrolls, and the column is as high as it is.
        const add = total > column.getBoundingClientRect().height + PART ? missing(total, ratio) : 0, holder = column.querySelector<HTMLElement>(OPEN) ?? column.querySelector<HTMLElement>(FOLD);
        for (const el of column.querySelectorAll<HTMLElement>(FOLD)) {
            const next = el === holder && add > 0 ? `${add}px` : '';
            if (el.style.paddingTop !== next) el.style.paddingTop = next;
        }
        // What is in a fold, not the fold: that grows by this itself.
        for (const el of column.querySelectorAll(`${FOLD} > *`)) if (!watched.has(el)) { watched.add(el); sizes.observe(el); }
    };
    const watched = new WeakSet<Element>(), sizes = new ResizeObserver(look), comes = new MutationObserver(look);
    sizes.observe(column);
    window.addEventListener('resize', look);
    look();
    return () => { sizes.disconnect(); comes.disconnect(); window.removeEventListener('resize', look); };
}
