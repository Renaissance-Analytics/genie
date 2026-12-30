/**
 * WHAT MOVES ON THE ACCOUNTS PAGE, MEASURED IN EVERY FRAME (Tynn #1591). Both run in the page (cdp-call.mjs). From `stayFrom` until `stayed`: the
 * top left corner of each card and of each button in it, within what scrolls. `moved` holds what stood in another place than when it was
 * first seen. Buttons under an open Why, in a notice or in a menu are not the card's.
 */
export const stayFrom = (s, c) => {
    const seen = { frames: 0, base: {}, moved: [], on: true };
    window.__stay1591 = seen;
    const corner = (el) => {
        let box = el.parentElement;
        while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
        const r = el.getBoundingClientRect(), of = box ? box.getBoundingClientRect() : { left: 0, top: 0 };
        return [Math.round(r.left - of.left), Math.round(r.top - of.top + (box ? box.scrollTop : 0))];
    };
    const look = () => {
        if (!seen.on || window.__stay1591 !== seen) return;
        // A panel is far outside the window until its place is known: nobody sees it there.
        const all = [...document.querySelectorAll(`${s} ${c}`)].filter((el) => el.getBoundingClientRect().left > -1000);
        if (all.length > 0) seen.frames += 1;
        for (const card of all) {
            const id = card.getAttribute('data-account') ?? card.getAttribute('data-settings-account');
            const items = [['card', card], ...[...card.querySelectorAll('[data-action], [data-row-menu]')].filter((b) => !b.closest('details, [data-switch-offer]')).map((b) => [b.getAttribute('data-action') ?? 'menu', b])];
            for (const [name, el] of items) {
                const key = `${id.slice(-4)} ${name}`, at = corner(el).join();
                if (!(key in seen.base)) seen.base[key] = at;
                else if (seen.base[key] !== at && seen.moved.length < 12 && !seen.moved.some((m) => m.key === key && m.to === at)) seen.moved.push({ key, from: seen.base[key], to: at, card: card.textContent.slice(0, 160) });
            }
        }
        requestAnimationFrame(look);
    };
    look();
    return Object.keys(seen.base).length;
};

export const stayed = () => { const s = window.__stay1591; const { frames, base, moved } = s; return { frames, measured: Object.keys(base).length, moved }; };
