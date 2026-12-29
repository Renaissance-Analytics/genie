/**
 * WHAT A PERSON WOULD PRESS STAYS WHERE IT IS (Tynn #1522): every frame of the page, where each thing of `watched` stands, from its first
 * drawing on. A press lands where the thing was when the person aimed, so one move in between is one too many. Not a row itself.
 */

/** Begins before the page that is looked at is opened. `watched`: { name: [selector, the attribute
 * that tells one from another] }; `around`: whose children are named when something moved. */
export const watchStill = (p, watched, around) => p.evaluate((what, box) => {
    globalThis.genieStill?.stop();
    const seen = new Map(), high = new Map(), moves = [], began = performance.now();
    let on = true;
    const named = () => [...document.querySelector(box)?.children ?? []].map((e) => {
        const own = [...e.attributes].find((a) => a.name.startsWith('data-')) ?? [...e.firstElementChild?.attributes ?? []].find((a) => a.name.startsWith('data-'));
        return `${own ? `${own.name}${own.value ? `=${own.value}` : ''}` : e.tagName.toLowerCase()} ${Math.round(e.getBoundingClientRect().height)}`;
    });
    let was = [], stood = 'none';
    const look = () => {
        if (!on) return;
        const now = Math.round(performance.now() - began), here = [], grew = [];
        for (const [name, [selector, by]] of Object.entries(what)) for (const e of document.querySelectorAll(selector)) {
            const b = e.getBoundingClientRect();
            if (b.width === 0) continue;
            const key = `${name} ${e.getAttribute(by) ?? ''}`;
            const h = Math.round(b.height), before = high.get(key) ?? h;
            if (Math.abs(h - before) > 1) grew.push(`${key} ${before} to ${h}`);
            high.set(key, h);
            const at = { x: Math.round(b.left), y: Math.round(b.top) }, last = seen.get(key);
            if (!last) seen.set(key, { ...at, since: now });
            else if (Math.abs(last.x - at.x) > 1 || Math.abs(last.y - at.y) > 1) {
                here.push({ key, ms: now - last.since, x: at.x - last.x, y: at.y - last.y });
                seen.set(key, { ...at, since: last.since });
            }
        }
        const around = named(), page = document.querySelector('[data-surface]')?.getBoundingClientRect(), room = page ? `${Math.round(page.left)} to ${Math.round(page.right)}` : 'none';
        if (here.length > 0) moves.push({ at: now, moved: here, grew, room: room === stood ? room : `${stood}, now ${room}`, came: around.filter((n) => !was.includes(n)), went: was.filter((n) => !around.includes(n)) });
        was = around; stood = room;
    };
    // A window behind another one draws no frames on Windows: each change of the page is looked at too.
    const frame = () => { if (on) { look(); requestAnimationFrame(frame); } };
    const changes = new MutationObserver(look);
    changes.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    globalThis.genieStill = { stop: () => { on = false; changes.disconnect(); }, read: (name) => ({ things: [...seen.keys()].filter((k) => k.startsWith(name)).length, first: Math.min(...[...seen].filter(([k]) => k.startsWith(name)).map(([, s]) => s.since)), now: Math.round(performance.now() - began), moves }) };
    requestAnimationFrame(frame);
    return true;
}, watched, around);

/** What was seen so far; `things` and `first` (when the first of them was drawn) are of those called `name`. */
export const readStill = (p, name = '') => p.evaluate((of) => globalThis.genieStill.read(of), name);

/** The moves in words: when, how far, how many things, and what came or went above them. */
export const movesInWords = (moves, name = '') => moves.flatMap((m) => {
    const of = m.moved.filter((x) => x.key.startsWith(name));
    if (of.length === 0) return [];
    const far = of.reduce((a, b) => (Math.abs(b.y) + Math.abs(b.x) > Math.abs(a.y) + Math.abs(a.x) ? b : a));
    return [`${of.length} moved ${far.ms} ms after their first drawing (${far.key}: ${far.x} px across, ${far.y} px down); came: ${m.came.join(', ') || 'nothing'}; went: ${m.went.join(', ') || 'nothing'}; other heights: ${m.grew.join(', ') || 'none'}; the page from ${m.room}`];
}).join(' | ');
