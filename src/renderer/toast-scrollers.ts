import { TOAST_GAP } from '../core/approval-toasts.js';

/**
 * NOTHING ON A PAGE STAYS UNDER THE CARDS (Tynn #867, #1435). While cards stand, whatever scrolls on the page and reaches under
 * them is marked (`data-toast-room`), and one rule of styles.css gives it the height of the cards (`--toast-clear`, on the page
 * column) at its end. No page does anything for it itself.
 *
 * WHO GETS IT: the outermost area that really scrolls, as what is inside comes free with it. A page that does not scroll leaves it
 * to the list that fills it, and gets it only for what lies under the cards beside that list. A list as high as what it holds
 * would only push its page, so there the page gets it. A terminal and a web page do not scroll for Genie: there the cards can be
 * put away.
 *
 * AFTER THE CONTENT, NOT AFTER ITS BOX: a page as high as the window whose content runs out of it (a workspace's) would have the room
 * under that content, where it is no use. What runs out is added to it (`--toast-over`).
 *
 * NOTHING THAT IS READ MOVES (Tynn #1250): room is added after the end, so a list scrolled up stays; one that stood at its end is
 * at its end afterwards. The room stays as long as what is on the screen rests on it, and is given back as the person scrolls up. A
 * list that follows its end by itself is made shorter instead, as it would pull itself back under the cards.
 *
 * Nothing polls: it looks when the cards, the page or an area change size, and when the page changes, ten times a second at most, as
 * a page may change in every frame for hours. A terminal that writes and a web page start no look. While no card stands and no
 * room is left it looks at nothing.
 */
const EVERY_MS = 100;
const SCROLLS = '[class*="overflow-auto"],[class*="overflow-y-auto"],[class*="overflow-scroll"],[class*="overflow-y-scroll"],[style*="overflow"]';
const NOT_OURS = '.xterm,webview,iframe';
const SEEN = 'button,a[href],input,select,textarea,img,[role="button"],[role="tab"],[role="switch"]';
const LIST = 'data-react-fancy-virtual-list';
const MARK = 'data-toast-room';

interface Box { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }
const follows = (el: Element): boolean => el.getAttribute(`${LIST}-following`) === 'true';
const left = (el: HTMLElement): number => Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);

export function toastRoom(page: HTMLElement, column: HTMLElement): () => void {
    let given = 0, wanted = 0, frame = 0, timer = 0, looked = -EVERY_MS, watching = false;
    const marks = new Set<HTMLElement>();
    /** Areas as high as what they hold. */
    let growing = new WeakSet<Element>();
    /** How much of what it scrolls is the room. */
    const added = (el: HTMLElement): number => (marks.has(el) && !follows(el) ? given : 0);

    const unmark = (el: HTMLElement): void => { marks.delete(el); sizes.unobserve(el); el.removeAttribute(MARK); el.style.removeProperty('--toast-own'); el.style.removeProperty('--toast-over'); };
    /** How far what it holds runs out of its own boxes. Not in a row, a column or a grid: there the boxes give way to the room. */
    const reach = (el: HTMLElement): void => {
        if (el.getAttribute(MARK) !== 'end' || /flex|grid/.test(getComputedStyle(el).display)) return;
        const top = el.getBoundingClientRect().top - el.scrollTop;
        let boxes = 0, content = 0;
        for (const child of el.children) {
            const b = child.getBoundingClientRect();
            boxes = Math.max(boxes, b.bottom - top);
            if (!/auto|scroll|hidden|clip/.test(getComputedStyle(child).overflowY)) content = Math.max(content, b.top - top + child.scrollHeight);
        }
        const over = Math.round(content - boxes), next = over > 1 ? `${over}px` : '';
        // Written only when it is another one: every change of the page is looked at.
        if (el.style.getPropertyValue('--toast-over') !== next) el.style.setProperty('--toast-over', next);
    };
    /** False: it only grew by it. */
    const mark = (el: HTMLElement): boolean => {
        const style = getComputedStyle(el), high = el.clientHeight, atEnd = !el.hasAttribute(LIST) && el.scrollTop > 0 && left(el) <= 2;
        const row = style.display.endsWith('flex') && !style.flexDirection.startsWith('column');
        if (row) el.style.setProperty('--toast-own', style.paddingBottom || '0px');
        el.setAttribute(MARK, el.hasAttribute(LIST) ? 'list' : row ? 'row' : 'end');
        marks.add(el);
        sizes.observe(el);
        reach(el);
        if (el.clientHeight > high) { unmark(el); growing.add(el); return false; }
        if (atEnd) el.scrollTop = el.scrollHeight;
        return true;
    };

    /** The areas to mark, as the page stands now. */
    const wantedMarks = (): Set<HTMLElement> => {
        const c = column.getBoundingClientRect(), want = new Set<HTMLElement>();
        const under = (b: Box): boolean => b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top;
        /** A list made shorter counts as high as it would be without that. */
        const box = (el: HTMLElement): Box => { const { left, right, top, bottom } = el.getBoundingClientRect(); return { left, right, top, bottom: marks.has(el) && follows(el) ? bottom + given : bottom }; };
        const areas = [...page.querySelectorAll<HTMLElement>(SCROLLS)].filter((el) => !column.contains(el) && !growing.has(el) && el.closest(NOT_OURS) === null && under(box(el)) && /auto|scroll/.test(getComputedStyle(el).overflowY));
        const inside = new Map<HTMLElement | null, HTMLElement[]>();
        for (const el of areas) {
            let at = el.parentElement;
            while (at !== null && at !== page && !areas.includes(at)) at = at.parentElement;
            const of = at === page ? null : at;
            inside.set(of, [...(inside.get(of) ?? []), el]);
        }
        /** Is something of it under the cards, beside the areas that have the room? */
        const lies = (el: Element): boolean => [...el.children].some((child) => {
            if (want.has(child as HTMLElement) || child.matches(NOT_OURS) || child.getAttribute('aria-hidden') === 'true') return false;
            const b = child.getBoundingClientRect(), drawn = b.width > 0 && b.height > 0;
            if (drawn && !under(b)) return false;
            return (drawn && (child.matches(SEEN) || [...child.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim() !== ''))) || lies(child);
        });
        const look = (el: HTMLElement): void => {
            if (el.scrollHeight - added(el) <= el.clientHeight + 1) {
                for (const child of inside.get(el) ?? []) look(child);
                if (!lies(el)) return;
            }
            want.add(el);
        };
        for (const el of inside.get(null) ?? []) look(el);
        return want;
    };
    const markAll = (): void => {
        for (const el of marks) reach(el);
        for (;;) {
            const want = wantedMarks();
            // What rests on its room keeps it: taking it would move what is read.
            for (const el of [...marks]) if (!want.has(el) && (!el.isConnected || follows(el) || el.scrollTop === 0 || left(el) >= given)) unmark(el);
            // One that only grew is out for good, so this ends.
            if ([...want].every((el) => marks.has(el) || mark(el))) break;
        }
    };

    /** How much the room can shrink without what is on the screen moving. */
    const unused = (): number => Math.min(Number.POSITIVE_INFINITY, ...[...marks].filter((el) => el.isConnected && !follows(el) && el.scrollTop > 0).map((el) => Math.floor(left(el))));
    const give = (room: number): void => {
        if (room === given) return;
        const atEnd = room > given ? [...marks].filter((el) => !el.hasAttribute(LIST) && el.scrollTop > 0 && left(el) <= 2) : [];
        given = room;
        if (room > 0) page.style.setProperty('--toast-clear', `${room}px`); else page.style.removeProperty('--toast-clear');
        for (const el of atEnd) el.scrollTop = el.scrollHeight;
    };
    const look = (): void => {
        const high = column.offsetHeight;
        wanted = high > 0 ? high + 2 * TOAST_GAP : 0;
        if (wanted === 0 && given === 0) return;
        give(wanted < given ? Math.max(wanted, given - unused()) : wanted);
        if (wanted > 0) { watch(); markAll(); } else if (given === 0) rest();
    };

    const next = (): void => { timer = 0; frame = requestAnimationFrame(() => { frame = 0; looked = performance.now(); look(); }); };
    const soon = (): void => {
        if (frame !== 0 || timer !== 0) return;
        const wait = looked + EVERY_MS - performance.now();
        if (wait <= 0) next(); else timer = window.setTimeout(next, wait);
    };
    const onScroll = (): void => { if (wanted < given) look(); };
    const sizes = new ResizeObserver(look);
    const changes = new MutationObserver((all) => { if (all.some(({ target, type }) => (target !== page || type === 'childList') && !column.contains(target) && (target as Element).closest(NOT_OURS) === null)) soon(); });
    const watch = (): void => {
        if (watching) return;
        watching = true;
        sizes.observe(page);
        changes.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
        page.addEventListener('scroll', onScroll, { capture: true, passive: true });
    };
    const rest = (): void => {
        for (const el of [...marks]) unmark(el);
        growing = new WeakSet();
        cancelAnimationFrame(frame); frame = 0;
        window.clearTimeout(timer); timer = 0;
        if (!watching) return;
        watching = false;
        sizes.unobserve(page);
        changes.disconnect();
        page.removeEventListener('scroll', onScroll, { capture: true });
    };
    sizes.observe(column);
    return () => { sizes.disconnect(); rest(); page.style.removeProperty('--toast-clear'); };
}
