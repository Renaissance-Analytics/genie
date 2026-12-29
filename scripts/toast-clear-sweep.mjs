/**
 * NOTHING ON A PAGE STAYS UNDER THE CARDS (Tynn #1435): what `notices-narrow-cdp.mjs --pages` asks of each page of the main window.
 * Runs in the page, in one go: nothing is drawn in between, and all it moves or adds is put back.
 *
 * `scrollers`: each scrolling area that reaches under the cards. It is made long (a test home has little in it, a person's a lot),
 * scrolled to its end with everything around it, and what stands last in it must be free of every card.
 * `lost`: each control that is under a card however far its page is scrolled, with nothing made longer.
 */
export async function sweepUnderCards() {
    const region = document.querySelector('[data-toast-region]'), column = region.querySelector('[data-toast-column]');
    const cards = [...column.querySelectorAll('[data-approval-toast], [data-notice-toast], [data-alert-toast], [data-toast-line]')].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0);
    const seen = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.closest('[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden'; };
    const under = (b) => cards.some((c) => b.left < c.right - 1 && b.right > c.left + 1 && b.top < c.bottom - 1 && b.bottom > c.top + 1);
    const scrolls = (el) => { const s = getComputedStyle(el); return /auto|scroll/.test(s.overflowY) && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT'; };
    const all = [...region.querySelectorAll('*')].filter((el) => !column.contains(el) && el !== column);
    const areas = all.filter((el) => seen(el) && scrolls(el));
    const own = (el) => { for (let at = el; at && at !== region; at = at.parentElement) if (areas.includes(at)) return at; return null; };
    const around = (el) => { const of = []; for (let at = el; at && at !== region; at = at.parentElement) if (areas.includes(at)) of.push(at); return of; };
    /** What tells one area from another in the source: its nearest name, and its place among those. */
    const name = (el) => {
        const attrs = (e) => [...e.attributes].filter((a) => a.name.startsWith('data-') && !a.name.startsWith('data-react') && a.value.length < 24).map((a) => (a.value ? `${a.name}=${a.value}` : a.name)).slice(0, 2).join(' ');
        const mine = attrs(el); if (mine) return `${el.tagName.toLowerCase()}[${mine}]`;
        const inside = [...el.querySelectorAll('*')].map(attrs).find(Boolean) ?? '', up = (() => { for (let at = el.parentElement; at && at !== region; at = at.parentElement) { const a = attrs(at); if (a) return a; } return 'main'; })();
        return `${el.tagName.toLowerCase()} in [${up}] holding [${inside}]`;
    };
    const words = (el) => (el.getAttribute('data-action') ?? el.getAttribute('aria-label') ?? el.textContent.trim()).slice(0, 50);
    const CONTROL = 'button, a[href], input, select, textarea, [role="tab"], [role="switch"], [role="button"], [contenteditable="true"]';
    const tops = new Map(areas.map((el) => [el, el.scrollTop]));
    const back = () => { for (const [el, top] of tops) if (el.scrollTop !== top) el.scrollTop = top; };
    const toEnd = (list) => { for (let pass = 0; pass < 2; pass += 1) for (const el of list) el.scrollTop = el.scrollHeight; };
    /** The page looks at itself ten times a second at most (src/renderer/toast-scrollers.ts): what was put into it has been seen after this. */
    const looked = () => new Promise((done) => setTimeout(done, 300));
    const scrollers = [];
    for (const area of areas) {
        // Where a block at the top makes it longer: not in a row of columns.
        let at = area;
        for (let deep = 0; deep < 6; deep += 1) { const s = getComputedStyle(at); if (at.firstElementChild && ((s.display === 'flex' && !s.flexDirection.startsWith('column')) || s.display === 'grid')) at = at.firstElementChild; else break; }
        const long = document.createElement('div'); long.style.cssText = 'height:3000px;width:1px;flex:none';
        at.prepend(long);
        await looked();
        toEnd(around(area));
        const b = area.getBoundingClientRect();
        const leaves = [...area.querySelectorAll('*')].filter((el) => el !== long && own(el) === area && seen(el) && (el.matches(CONTROL) || (el.childElementCount === 0 && el.textContent.trim() !== '')));
        const last = leaves.reduce((x, el) => (x === null || el.getBoundingClientRect().bottom > x.getBoundingClientRect().bottom ? el : x), null);
        const reaches = b.bottom > Math.min(...cards.map((c) => c.top)) && under(b);
        const l = last?.getBoundingClientRect() ?? null;
        // Every leaf of its last lines: the lowest one may stand beside the cards and its neighbour under them.
        const hidden = leaves.filter((el) => under(el.getBoundingClientRect()));
        const grew = area.scrollHeight > area.clientHeight + 1000;
        if (reaches) scrollers.push({ area: name(area), grew, last: last ? words(last) : null, lastBottom: l ? Math.round(l.bottom) : null, end: Math.round(b.bottom), hidden: hidden.length, free: hidden.length === 0 });
        long.remove(); back();
        await looked();
    }
    const lost = [];
    for (const el of all.filter((x) => x.matches(CONTROL) && seen(x))) {
        const middle = () => { const b = el.getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-toast-column]') !== null && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) !== null; };
        const outer = around(el);
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        let covered = middle();
        if (covered) { toEnd(outer); covered = middle(); }
        if (covered) lost.push({ what: words(el), area: outer[0] ? name(outer[0]) : 'does not scroll' });
        back();
    }
    return { page: `${Math.round(region.getBoundingClientRect().width)}x${Math.round(region.getBoundingClientRect().height)}`, cards: cards.length, scrollers, lost };
}
