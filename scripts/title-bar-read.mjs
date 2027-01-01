/**
 * THE TITLE BAR AS IT IS DRAWN (Tynn #1317), read in the page: what lies outside the window or under its own buttons, what is
 * cut, and what lies over something else. For scripts/title-bar-cdp.mjs and scripts/host-update-offer-cdp.mjs.
 */
/**
 * THE WINDOW'S OWN BUTTONS, AT EVERY WIDTH THE PAGE IS GIVEN. The page is made wider or narrower than its window, and the buttons
 * stay where the window has them: in a page of 2560 they seem to take more than a thousand pixels, in one of 1280 almost none. So their
 * real width is read once, in the window as it is, and said again at each width, as a window of that width would say it.
 */
export async function buttonsFollow(page) {
    await page.send('Emulation.clearDeviceMetricsOverride'); await new Promise((r) => setTimeout(r, 1_000));
    const read = await page.evaluate(() => {
        const api = navigator.windowControlsOverlay, at = api?.getTitlebarAreaRect() ?? null, taken = api?.visible ? Math.round(window.innerWidth - at.x - at.width) : null;
        if (taken !== null) api.getTitlebarAreaRect = () => new DOMRect(0, 0, window.innerWidth - taken, at.height);
        return { taken, visible: api?.visible ?? null, right: at && at.x + at.width, page: window.innerWidth, window: window.outerWidth, inset: document.querySelector('[data-title-bar]')?.getAttribute('data-controls-inset') ?? null };
    });
    console.log(`THE WINDOW'S OWN BUTTONS ${JSON.stringify(read)}`);
    return read.taken;
}
/** As the window says it again. */
export const buttonsAsTheyAre = () => { delete navigator.windowControlsOverlay?.getTitlebarAreaRect; window.dispatchEvent(new Event('resize')); return true; };

/** A button changes over 200 ms, also from seen to hidden: until then the page still says of one that went away that it is seen. */
export const TITLE_BAR_AT_REST = async () => {
    const changing = document.querySelector('[data-title-bar]').getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition);
    await Promise.allSettled(changing.map((a) => a.finished));
    return changing.length;
};

export const READ_TITLE_BAR = () => {
    const bar = document.querySelector('[data-title-bar]'), box = bar.getBoundingClientRect(), inset = Number(bar.getAttribute('data-controls-inset'));
    const drawn = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && getComputedStyle(el).visibility === 'visible'; };
    const all = (sel) => [...bar.querySelectorAll(sel)].filter(drawn);
    const name = (el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const parts = [...all('button'), ...all('[data-title-workspace], [data-route], [data-workstation-health]'), ...all('[data-remote-badge] > span:not(:has(button)), [data-accounts-active-out] > .truncate')];
    const rects = parts.map((el) => ({ name: name(el), r: el.getBoundingClientRect() }));
    // The window's own buttons are over the first 36 px, at the right.
    const free = (r) => window.innerWidth - (r.top < 36 ? inset : 0);
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const text = (sel) => all(sel).map((el) => (el.textContent ?? '').trim())[0] ?? null;
    return {
        width: window.innerWidth, height: Math.round(box.height), second: bar.getAttribute('data-title-second'), inset,
        version: text('[data-running-version]'), address: text('[data-route]'), word: text('[data-title-word]'), workspace: text('[data-title-workspace]'), machine: text('[data-workstation-health]'), badge: text('[data-remote-badge]'),
        icons: all('[data-title-icons] button').length, pills: all('[data-title-account-pills] button').map(name), says: text('[data-accounts-active-out] > .truncate'),
        outside: rects.filter(({ r }) => r.left < 0 || r.right > free(r) + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1).map((p) => p.name),
        // An address may be cut, what the active account says, and a name that is whole on hover (Tynn #1643); a pill or a button may not.
        cut: all('[data-title-workspace] .truncate, [data-workstation-health] .truncate, [data-remote-badge] span, [data-title-account-pills] button').filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' && !(el.classList.contains('truncate') && el.closest('[title]'))).map(name),
        // Letters that run past the end of a flow's pill lie over what stands beside it, though the boxes do not (Tynn #1737).
        spills: all('[data-flow-pill] .truncate').filter((el) => { const range = document.createRange(), pill = el.closest('[data-flow-pill]').getBoundingClientRect(); range.selectNodeContents(el); return el.getBoundingClientRect().right > pill.right + 1 || (getComputedStyle(el).overflow === 'visible' && range.getBoundingClientRect().right > pill.right + 1); }).map(name),
        over: rects.flatMap((a, i) => rects.slice(i + 1).filter((b) => over(a.r, b.r)).map((b) => `${a.name} / ${b.name}`)),
        // The window itself never scrolls, whatever its page does.
        down: document.documentElement.scrollHeight - window.innerHeight,
        sideways: document.documentElement.scrollWidth - window.innerWidth,
        pageBegins: Math.round(document.querySelector('[data-toast-region]')?.getBoundingClientRect().top ?? -1), barEnds: Math.round(box.bottom),
    };
};
/** Whole: nothing outside, cut or over another, the page begins under it, and it has one row or two, as it says, never a third. */
export const titleBarWhole = (b) => b.height === (b.second === null ? 36 : 67) && b.outside.length === 0 && b.cut.length === 0 && b.over.length === 0 && b.spills.length === 0 && b.sideways <= 0 && b.down <= 0 && b.pageBegins >= b.barEnds - 1;
