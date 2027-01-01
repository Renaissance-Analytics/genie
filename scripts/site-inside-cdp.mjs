#!/usr/bin/env node
/**
 * Tynn #1648: a site shown in a workspace tab stays inside its panel. A real Genie in its own window, on a TEST MACHINE only; the
 * workspace has several tabs with long names, and two sites with pages of their own.
 *   node scripts/site-inside-cdp.mjs <out>
 * Pictures at 480, 760, 1000 and 1440:
 *   1 a site alone in its tab     2 two sites beside each other     3 (480) a tab that is scrolled sideways     4 Hosting, a part of Genie missing
 * Checked: the page lies in its box and over nothing else, all of the sidebar and of the tab's bars can be pressed, the page can be used,
 * nothing scrolls sideways, and a page goes with its box in the same frame when its tab is scrolled or the window gets another size.
 * The chat's edge follows the mouse also over a site, and stays where it is let go; the split between two panes does so over an ArtBoard post; no site
 * is ever beside the split or the plan's edge (Tynn #1698).
 * `### site-inside <check>=PASS|FAIL`, then `### site-inside=`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { click, drawn, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { systemMouse } from './system-mouse.mjs';
import { twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/site-inside');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### site-inside ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 700)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### site-inside=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const SIZES = [[480, 800], [760, 800], [1000, 800], [1440, 900]];
const SITE = 'storefront.gen', DOCS = 'handbook-of-the-storefront.gen';
/** What each site was asked for. */
const asked = [];
const page = (name, color, items, long) => `<!doctype html><meta charset="utf-8"><title>${name}</title><style>body{font:16px sans-serif;margin:0;background:${color};color:#2b2620}header{padding:16px 24px;border-bottom:1px solid #0002}main{padding:8px 24px}a{color:inherit;display:block;padding:14px 0;border-bottom:1px solid #0001}</style><header><b>${name}</b></header><main><a id="first" href="/first">${items[0]}</a>${items.slice(1).map((i) => `<a href="#">${i}</a>`).join('')}</main>${long ? '<p style="height:3000px"></p>' : ''}<script>addEventListener('scroll', () => fetch('/scrolled'), { once: true }); addEventListener('keydown', (e) => fetch('/typed-' + e.key));</script>`;
const serve = async (name, color, items) => { const s = createServer((req, res) => { asked.push(`${name} ${req.url}`); res.setHeader('content-type', 'text/html'); res.end(page(name, color, items, req.url === '/first')); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); s.unref(); return s.address().port; };
const GOODS = ['Apples from the orchard', 'Bread, baked this morning', 'Cheese of the week', 'Honey', 'Jam and marmalade', 'Milk', 'Oats', 'Pears', 'Plums', 'Walnuts'];
const PAGES = ['How an order is packed', 'Opening hours over the holidays', 'Prices and their labels', 'Returns', 'Suppliers', 'The till', 'Who has the keys'];
const TABS = [
    { id: 'alone', name: 'Storefront', layout: 'single', cells: [{ kind: 'site', ref: SITE }] },
    { id: 'beside', name: 'The storefront beside its handbook for new people', layout: 'columns-2', cells: [{ kind: 'site', ref: SITE }, { kind: 'site', ref: DOCS }] },
    { id: 'plain', name: 'Pictures for the front page', layout: 'grid-2x2', cells: [null, null, null, null] },
    { id: 'more', name: 'Files', layout: 'single', cells: [{ kind: 'files', ref: null }] },
];

/** The first of its agents. */
const ATLAS = `agent_${'1'.repeat(32)}`;

/** Where each shown page is and its box, and what is wrong in the window. */
const look = (p) => p.evaluate(() => {
    const seen = (e) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
    const main = document.querySelector('main'), pane = main.getBoundingClientRect(), wrong = [], ends = [];
    const pages = [...document.querySelectorAll('webview')].filter((w) => getComputedStyle(w).visibility === 'visible' && seen(w)).map((w) => {
        const f = w.parentElement.getBoundingClientRect(), b = w.getBoundingClientRect();
        const l = Math.max(f.left, b.left), t = Math.max(f.top, b.top), r = Math.min(f.right, b.right), d = Math.min(f.bottom, b.bottom);
        if (l < pane.left - 1 || t < pane.top - 1 || r > pane.right + 1 || d > pane.bottom + 1) wrong.push(`a page is out of its pane: ${[l, t, r, d].map(Math.round)} in ${[pane.left, pane.top, pane.right, pane.bottom].map(Math.round)}`);
        ends.push([l, t, r, d]);
        return [l, t, r - l, d - t].map(Math.round);
    });
    const boxEnds = [];
    const boxes = [...document.querySelectorAll('[data-site-panel-box]')].filter(seen).map((b) => { const r = b.getBoundingClientRect(); boxEnds.push([r.left, r.top, r.right, r.bottom]); return [r.left, r.top, r.width, r.height].map(Math.round); });
    const named = (e) => (e.getAttribute('data-action') ?? e.getAttribute('data-site-action') ?? e.getAttribute('data-layout-option') ?? e.getAttribute('aria-label') ?? e.innerText ?? '').slice(0, 40);
    const press = (sel, inside) => { for (const e of document.querySelectorAll(sel)) {
        if (!seen(e)) continue;
        const b = e.getBoundingClientRect();
        if (inside && (b.left < pane.left - 1 || b.right > pane.right + 1)) { wrong.push(`${named(e)}: out at the side`); continue; }
        for (const x of [b.left + 2, b.left + b.width / 2, b.right - 2]) { const top = document.elementFromPoint(x, b.top + b.height / 2); if (!(top && (e.contains(top) || top.contains(e)))) { wrong.push(`${named(e)}: covered at ${Math.round(x)}`); break; } }
    } };
    press(':is([data-rail="collapsed"], [data-rail="expanded"]) :is(button, a)', false);
    press('[data-designer-bar] button, [data-site-bar] button', true);
    if (main.scrollWidth > main.clientWidth) wrong.push(`the tab scrolls sideways: ${main.scrollWidth} in ${main.clientWidth}`);
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the window scrolls sideways');
    for (const b of document.querySelectorAll('[data-panel]')) if (seen(b) && b.scrollWidth > b.clientWidth) wrong.push(`a panel scrolls sideways: ${b.scrollWidth} in ${b.clientWidth}`);
    for (const b of document.querySelectorAll('[data-site-bar]')) if (seen(b)) { const r = b.getBoundingClientRect(); if (r.width >= 260 && r.height > 34) wrong.push(`the bar over a site takes ${Math.round(r.height)} px`); }
    // A page lies on whole pixels, a box on halves too: each edge is less than one pixel from its own.
    const byLeft = (a, b) => a[0] - b[0], others = boxEnds.toSorted(byLeft);
    const apart = ends.length === others.length ? Math.max(0, ...ends.toSorted(byLeft).flatMap((page, i) => page.map((edge, k) => Math.abs(edge - others[i][k])))) : 9999;
    return { pages, boxes, apart, wrong };
});
const same = (now) => now.apart < 1;
/**
 * The tab's layout buttons as they are drawn, in the light and the dark look (Tynn #1706): each has as many cells as its layout, no two have
 * the same drawing, a cell can be told from its button, and the chosen one from the others. And the head of each panel is one line.
 */
const picker = (p) => p.evaluate(async (cells) => {
    const root = document.documentElement, was = [root.classList.contains('dark'), root.getAttribute('data-theme')], wrong = [], seen = {};
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    /** What is drawn behind and on it: every colour from the outside in, one over the other. */
    const drawn = (e) => { const all = []; for (let x = e; x; x = x.parentElement) all.unshift(getComputedStyle(x)); ctx.clearRect(0, 0, 1, 1); for (const c of all) { ctx.fillStyle = c.backgroundColor; ctx.fillRect(0, 0, 1, 1); } return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const light = (c) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const apart = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    for (const dark of [false, true]) {
        root.classList.toggle('dark', dark); root.setAttribute('data-theme', dark ? 'dark' : 'light');
        // The colours change over a moment, and one read halfway is neither: until every such change is through.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        for (let going; (going = document.getAnimations().filter((x) => x instanceof CSSTransition && x.playState !== 'finished')).length > 0;) await Promise.allSettled(going.map((x) => x.finished));
        const look = dark ? 'dark' : 'light', drawings = new Set(), chosen = [], others = [];
        for (const b of document.querySelectorAll('[data-layout-option]')) {
            const id = b.getAttribute('data-layout-option'), box = b.getBoundingClientRect();
            const parts = [...b.querySelectorAll('span')].filter((x) => x.childElementCount === 0).map((x) => ({ x, r: x.getBoundingClientRect() })), big = parts.filter(({ r }) => r.width >= 3 && r.height >= 3);
            drawings.add(big.map(({ r }) => [r.left - box.left, r.top - box.top, r.width, r.height].map(Math.round).join()).join(' '));
            if (big.length !== cells[id]) wrong.push(`${look} ${id}: ${big.length} of ${cells[id]} cells are drawn: ${parts.map(({ r }) => `${Math.round(r.width)}x${Math.round(r.height)}`).join(' ')} in a ${getComputedStyle(b).display} of ${Math.round(box.width)}x${Math.round(box.height)}`);
            const cell = parts.length > 0 ? drawn(parts[0].x) : null, own = drawn(b);
            if (cell && apart(cell, own) < 1.5) wrong.push(`${look} ${id}: its cells are ${apart(cell, own)} from the button`);
            (b.getAttribute('data-current') === 'true' ? chosen : others).push({ id, cell, own });
        }
        if (drawings.size !== Object.keys(cells).length) wrong.push(`${look}: ${drawings.size} drawings for ${Object.keys(cells).length} layouts`);
        const one = chosen[0], nearest = one?.cell ? Math.min(...others.map((o) => Math.max(apart(one.cell, o.cell ?? one.cell), apart(one.own, o.own)))) : 0;
        seen[look] = { chosen: chosen.map((c) => c.id), nearest };
        if (chosen.length !== 1 || nearest < 1.5) wrong.push(`${look}: the chosen one is ${nearest} from the others`);
    }
    root.classList.toggle('dark', was[0]); if (was[1] === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', was[1]);
    for (const cell of document.querySelectorAll('[data-cell]')) {
        const button = cell.querySelector('[data-action="clear-cell"]'), head = button?.parentElement, name = head ? [...head.children].find((x) => x.tagName === 'SPAN' && x.textContent.includes(' · ')) : null;
        if (!name) continue;
        const h = head.getBoundingClientRect(), n = name.getBoundingClientRect(), line = parseFloat(getComputedStyle(name).lineHeight) || 16;
        if (n.height > line * 1.5 || n.top < h.top + 1 || n.bottom > h.bottom - 1) wrong.push(`the head "${name.textContent}" takes ${Math.round(n.height)} px of ${Math.round(h.height)}`);
        if (name.scrollWidth > name.clientWidth && name.clientWidth > 0 && name.getAttribute('title') !== name.textContent) wrong.push(`the head "${name.textContent}" is cut without its title`);
    }
    return { seen, wrong };
}, { single: 1, 'columns-2': 2, 'columns-3': 3, 'rows-2': 2, 'grid-2x2': 4, 'main-side': 2, 'main-stack': 3 });

try {
    const site = (name, gen, port) => ({ repo: '', runMode: 'host', kind: 'http', enabled: true, name, genName: gen, hostPort: port });
    const sites = { storefrontaaaaaaa: site('storefront', SITE, await serve('Storefront', '#f3efe6', GOODS)), handbookaaaaaaaaa: site('handbook', DOCS, await serve('Handbook', '#e6eef3', PAGES)) };
    const g = live = await twoGenies({ out: OUT, say, host: { port: 9506, agents: ['atlas', 'juno', 'documentation-and-screenshots', 'wren'].map((name, n) => ({ id: `agent_${(n + 1).toString(16).repeat(32)}`, name })), seed: ({ workspace }) => {
        writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'sample-project', sites }, null, 2)}\n`);
        const board = join(workspace, '.artboard'); mkdirSync(board);
        writeFileSync(join(board, 'front.html'), '<!doctype html><title>Front page</title><body style="font:16px sans-serif;padding:24px"><h1>The front page</h1><p>Apples, bread and honey</p></body>');
        writeFileSync(join(board, 'index.json'), JSON.stringify({ posts: [{ id: 'front', title: 'The front page in spring', kind: 'html', file: 'front.html', createdAt: new Date().toISOString(), agentId: ATLAS, askVerdict: true }] }));
    } } });
    await g.host.start();
    const p = g.host.page;
    await uncover(g.host, p);
    await closeWhatsNew((e) => p.evaluate(e));
    const listed = () => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((x) => ({ id: x.id, host: x.host, state: x.state }))));
    const up = await until(async () => {
        const all = (await listed()).filter((s) => [SITE, DOCS].includes(s.host)), down = all.filter((s) => !['running', 'external'].includes(s.state));
        if (all.length === 2 && down.length === 0) return all;
        for (const s of down) if (s.state !== 'starting') await p.evaluate((siteId) => (window.genieTest ?? window.genie).features.act({ kind: 'hosting.startSite', siteId }).then(() => true, () => false), s.id);
        return null;
    }, 90_000, 1_000);
    await p.evaluate((workspace, value) => (window.genieTest ?? window.genie).workspaces.setSetting(workspace, 'workspace_tabs', value), WORKSPACE, words({ tabs: TABS }));
    const go = (to) => p.evaluate((h) => { window.location.hash = h; return true; }, `#genie://${to}`);
    const tab = (id) => go(`workspace/${WORKSPACE}?view=tab:${id}`);
    /** As many pages as boxes, each where its box is. */
    const settled = (n) => until(async () => { const now = await look(p); return now.pages.length === n && same(now) ? now : null; }, 60_000, 250);
    const each = async (name, n, small) => {
        for (const [w, h] of SIZES) {
            await p.size(w, h); await sleep(500);
            const now = await settled(n) ?? await look(p);
            check(now.pages.length === n && same(now) && now.wrong.length === 0 && now.boxes.every((b) => b[2] >= small && b[3] >= 200), `${name}-at-${w}`, words(now));
            const bar = await picker(p);
            check(bar.wrong.length === 0, `${name}-each-layout-is-drawn-and-the-heads-are-one-line-at-${w}`, words(bar));
            await p.shot(join(OUT, `${name}-${w}.png`));
        }
        await p.size(...SIZES[0]); await sleep(500);
    };

    await p.size(...SIZES[0]);
    await tab('alone');
    if (!check(up !== null && await settled(1) !== null, '0-CONTROL-the-site-is-in-its-tab', words(up))) throw new Error('no site');
    await sleep(2_000);

    await each('1-alone', 1, 380);
    // Its page can be used: what cuts it takes no press away.
    const first = await p.evaluate(() => { const b = document.querySelector('[data-site-panel-box]').getBoundingClientRect(); return { x: b.left + 60, y: b.top + 85 }; });
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...first, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    check(await until(() => asked.includes('Storefront /first'), 10_000, 100), '1b-a-press-on-the-page-reaches-it', words(asked.slice(-4)));

    await tab('beside');
    check(await settled(2) !== null, '2a-CONTROL-two-sites-are-shown');
    await each('2-beside', 2, 150);

    // THE CHAT'S EDGE beside a site (Tynn #1698), with the system's own mouse in the window's real size. While the edge is under the mouse nothing is
    // over the site; past the edge's stop the mouse is, and is let go there.
    await p.send('Emulation.clearDeviceMetricsOverride'); await sleep(1_500); await settled(2);
    const mouse = await systemMouse(p), Y = 420;
    const edgeAt = () => p.evaluate(() => { const b = document.querySelector('[data-chat-resize]').getBoundingClientRect(); return Math.round(b.left + b.width / 2); });
    /** What lies there: a site, or Genie. */
    const under = (x) => p.evaluate((a) => document.elementFromPoint(a[0], a[1])?.tagName, [x, Y]);
    /** Where the edge would stand at the width that is kept. */
    const keptAt = () => p.evaluate(() => window.innerWidth - Number(localStorage.getItem('genie.chat.dockWidth')));
    const arrow = async (key, times) => {
        await p.evaluate(() => { document.querySelector('[data-chat-resize]').focus({ preventScroll: true }); return true; });
        for (let n = 0; n < times; n += 1) for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39 });
        await sleep(300); return edgeAt();
    };
    // The chat at its widest, by the keyboard: there the edge stops. Two presses back, so that the drag has a way to it.
    const stop = await arrow('ArrowLeft', 60), from = await arrow('ArrowRight', 2);
    // The edge is 6 px wide, and a window's own frame can put the mouse a little beside where it was sent: it is on the edge before it presses.
    let aim = null;
    for (const by of [0, -3, 3, -6, 6]) { mouse.move(from + by, Y); await sleep(300); if (await p.evaluate(() => document.querySelector('[data-chat-resize]').matches(':hover'))) { aim = by; break; } }
    mouse.down(); await sleep(200);
    mouse.move(from + 40, Y); await sleep(500);
    const carried = await edgeAt(), to = stop - 60, over = await under(to);
    check(aim !== null && from === stop + 32 && Math.abs(carried - from - 40) <= 8 && over === 'WEBVIEW', '7a-CONTROL-the-mouse-takes-the-edge-and-a-site-is-beside-it', words({ stop, from, aim, carried, to, over, window: mouse.where() }));
    mouse.move(to, Y); await sleep(500);
    const past = await edgeAt(); mouse.up(); await sleep(500);
    // Nothing has moved since: only the letting go itself can have been heard.
    const saved = await keptAt(); mouse.move(stop + 60, Y); await sleep(500);
    const stays = await edgeAt();
    check(Math.abs(past - stop) <= 1, '7-the-chats-edge-goes-to-its-stop-while-the-mouse-goes-on-over-the-site', words({ stop, past }));
    check(Math.abs(saved - stop) <= 1, '7c-it-is-let-go-over-the-site-and-its-width-is-kept-at-once', words({ stop, from, saved }));
    check(Math.abs(stays - stop) <= 1, '7d-and-it-stays-there-when-the-mouse-comes-back', words({ stop, stays }));
    const pressed = asked.length, link = await p.evaluate(() => { const b = document.querySelector('[data-site-panel-box]').getBoundingClientRect(); return { x: b.left + 60, y: b.top + 85 }; });
    mouse.move(link.x, link.y); mouse.down(); await sleep(80); mouse.up();
    check(await until(() => asked.slice(pressed).includes('Storefront /first'), 10_000, 100), '7b-the-site-has-its-own-mouse-afterwards', words(asked.slice(pressed)));

    // Scrolling and typing too, as a person does both: the page that was opened is long, and says what reaches it.
    await sleep(1_500); mouse.wheel();
    check(await until(() => asked.includes('Storefront /scrolled'), 10_000, 100), '7e-and-it-scrolls', words(asked.slice(pressed)));
    mouse.move(link.x + 100, link.y - 60); mouse.down(); await sleep(80); mouse.up(); await sleep(300); mouse.key();
    check(await until(() => asked.includes('Storefront /typed-a'), 10_000, 100), '7f-and-takes-what-is-typed', words(asked.slice(pressed)));

    // THE SPLIT BETWEEN TWO PANES. No site can be beside it: a workspace shows one view at a time, and a site is only in a tab of its own. What an agent
    // made is, on the ArtBoard: a page in a frame, which has the mouse to itself as a site has.
    const sitesShown = () => p.evaluate(() => [...document.querySelectorAll('webview')].filter((w) => getComputedStyle(w).visibility === 'visible' && w.getBoundingClientRect().width > 0).length);
    const SPLIT = '[data-split-handle="0"]', POST = '[data-plugin-pane] iframe';
    check(await until(async () => await sitesShown() === 2, 20_000, 200), '8-CONTROL-the-look-sees-the-sites', words(await look(p)));
    await p.evaluate((workspace) => (window.genieTest ?? window.genie).workspaces.setSetting(workspace, 'panel_layout', 'columns'), WORKSPACE);
    await go(`workspace/${WORKSPACE}?view=terminals`);
    const panes = await click(p, '[data-terminal-add-empty]') && await click(p, '[data-action="add-plugin-pane"]') && await click(p, '[data-plugin-panel="ai.genie.artboard/board"]') && await drawn(p, POST, 30_000) && await drawn(p, SPLIT, 10_000);
    await sleep(1_000);
    check(panes && await sitesShown() === 0, '8a-CONTROL-a-post-is-beside-the-split-and-no-site-is', words({ panes, sites: await sitesShown() }));
    const middle = (sel) => p.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round((Math.max(0, b.top) + Math.min(window.innerHeight, b.bottom)) / 2) }; }, sel);
    const splitAt = async () => (await middle(SPLIT)).x, near = (x) => until(async () => Math.abs(await splitAt() - x) <= 8, 5_000, 100);
    const start = await splitAt(), high = (await middle(POST)).y, far = start + 120, less = start + 50;
    const lies = (x) => p.evaluate((a) => document.elementFromPoint(a[0], a[1])?.tagName, [x, high]), onto = [await lies(far), await lies(less)];
    let held = null;
    for (const by of [0, -3, 3, -6, 6]) { mouse.move(start + by, high); await sleep(300); if (await p.evaluate((s) => document.querySelector(s).matches(':hover'), SPLIT)) { held = by; break; } }
    check(held !== null && onto.every((tag) => tag === 'IFRAME'), '8b-CONTROL-the-mouse-is-on-the-split-and-the-post-is-where-it-goes', words({ start, held, far, less, onto }));
    mouse.down(); await sleep(200);
    mouse.move(far, high); const there = await near(far), farther = await splitAt();
    mouse.move(less, high); const back = await near(less), nearer = await splitAt();
    check(there && back, '8c-the-split-follows-the-mouse-over-the-post-both-ways', words({ start, far, farther, less, nearer }));
    await p.shot(join(OUT, '7-the-split-beside-a-post.png'));
    mouse.move(far, high); await near(far); mouse.up(); await sleep(700);
    const left = await splitAt(); mouse.move(start - 80, high); await sleep(700);
    const after = await splitAt();
    check(Math.abs(left - far) <= 8 && after === left, '8d-and-stays-where-it-was-let-go', words({ far, left, after }));

    // THE PLAN'S EDGE is on an agent's own page, which takes the place of the workspace: no site there either.
    await tab('beside'); await settled(2); await p.size(1720, 900); await go(`agent/${ATLAS}?tab=stream`);
    const plan = await drawn(p, '[data-plan-resize]', 20_000);
    check(plan && await sitesShown() === 0, '9-the-plans-edge-has-no-site-beside-it', words({ plan, sites: await sitesShown(), says: plan ? '' : await p.evaluate(() => document.querySelector('main')?.innerText.slice(0, 200) ?? '') }));
    await p.shot(join(OUT, '8-the-plans-edge.png'));
    await tab('beside'); await settled(2);

    // THE BAR while the chat's edge is moved back and forth over the width where its words turn into icons: two sites beside each other
    // in a wide window, and the arrow keys.
    await p.size(1720, 900); await sleep(500); await settled(2);
    // Its width is the exact one, a half too: Genie goes by that, and 469.5 is under 470.
    const bar = () => p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const b = [...document.querySelectorAll('[data-site-bar]')].find((x) => x.getBoundingClientRect().width > 0), at = b.getBoundingClientRect(), two = ['open-in-your-browser', 'pop'].map((action) => b.querySelector(`[data-site-action="${action}"]`));
        const pop = two[1].getBoundingClientRect(), icons = two.filter((x) => x.innerText.trim() === '').length, edge = (x) => getComputedStyle(x);
        done({
            wide: at.width, icons, high: Math.round(at.height), fromTheRight: Math.round(at.right - pop.right), down: Math.round(pop.top + pop.height / 2 - at.top), page: Math.round([...document.querySelectorAll('[data-site-panel-box]')].find((x) => x.getBoundingClientRect().width > 0).getBoundingClientRect().top),
            named: two.every((x) => (x.innerText.trim() || (x.getAttribute('aria-label') ?? '')) !== '' && (x.getAttribute('title') ?? '') !== ''), bordered: two.every((x) => parseFloat(edge(x).borderTopWidth) > 0 && edge(x).borderTopColor !== 'rgba(0, 0, 0, 0)'),
        });
    }))));
    const before = await bar(), seenAt = [before], turns = [];
    await p.evaluate(() => { document.querySelector('[data-chat-resize]').focus({ preventScroll: true }); return true; });
    /** One press: the edge goes 16 px, each of the two bars 8. */
    const press = async (key) => {
        for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39 });
        const was = seenAt.at(-1), now = await bar(); seenAt.push(now);
        if (now.icons !== was.icons) turns.push([now.icons > was.icons ? 'icons' : 'words', now.wide]);
        return now;
    };
    const go16 = async (key, there) => { for (let n = 0; n < 60 && !there(seenAt.at(-1).wide); n += 1) await press(key); return seenAt.at(-1); };
    const smaller = (to) => go16('ArrowLeft', (w) => w < to), widened = (to) => go16('ArrowRight', (w) => w >= to);
    await widened(550); turns.length = 0;
    for (let round = 0; round < 2; round += 1) { await smaller(446); await widened(550); }
    const turned = [...turns];
    // Back and forth inside the band, nothing changes.
    const kept = [], hand = async (...keys) => { for (const key of [null, ...keys, ...keys]) { const now = key ? await press(key) : seenAt.at(-1); kept.push([now.wide, now.icons]); } };
    await smaller(490); await hand('ArrowLeft', 'ArrowRight');
    const small = await smaller(446); await p.shot(join(OUT, '6-icons-1720.png'));
    await widened(470); await hand('ArrowRight', 'ArrowLeft');
    const wide = await widened(550); await p.shot(join(OUT, '6-words-1720.png'));
    check(small.wide < 446 && small.icons === 2 && wide.wide >= 550 && wide.icons === 0, '2c-CONTROL-the-edge-was-moved', words([before, small, wide]));
    check(turned.length === 4 && turned.every(([what, at], i) => (i % 2 === 0 ? what === 'icons' && at < 470 && at >= 460 : what === 'words' && at >= 490 && at < 500)), '2d-it-turns-once-each-way', words(turned));
    check(kept.length === 10 && kept.every(([at, icons], i) => at >= 470 && at < 490 && icons === (i < 5 ? 0 : 2)), '2e-back-and-forth-in-between-changes-nothing', words(kept));
    const still = (k) => [...new Set(seenAt.map((n) => n[k]))];
    check(['high', 'fromTheRight', 'down', 'page'].every((k) => still(k).length === 1) && seenAt.every((n) => n.named && n.bordered && n.icons !== 1), '2f-nothing-jumps-and-each-has-its-name-and-its-border', words({ high: still('high'), fromTheRight: still('fromTheRight'), down: still('down'), page: still('page'), named: still('named'), bordered: still('bordered') }));
    check(await settled(2) !== null, '2g-its-page-is-in-its-box-afterwards', words(await look(p)));
    await p.size(...SIZES[0]); await sleep(500);

    // THE SIDEBAR while a site is shown: a press in its rightmost pixels, where the page used to lie.
    await tab('alone'); await settled(1);
    const edge = await p.evaluate(() => { const b = document.querySelector('[data-rail="collapsed"] button').getBoundingClientRect(); return { x: b.right - 3, y: b.top + b.height / 2 }; });
    check(await p.evaluate((at) => document.elementFromPoint(at.x, at.y)?.closest('[data-rail="collapsed"]') !== null, edge), '2b-the-edge-of-the-sidebar-is-the-sidebars', words(edge));

    // A TAB THAT IS SCROLLED. Nothing of Genie's is that wide any more, so this one is made so: its page goes along, and is cut.
    await p.evaluate(() => { const s = document.createElement('style'); s.id = 'wide'; s.textContent = '[data-designed-tab] { min-width: 760px; }'; document.head.append(s); return true; });
    check(await until(() => p.evaluate(() => { const m = document.querySelector('main'); return m.scrollWidth > m.clientWidth + 300; }), 10_000, 100), '3a-CONTROL-the-tab-can-be-scrolled');
    const drift = (steps) => p.evaluate(async (n) => {
        const main = document.querySelector('main'), frame = () => new Promise((r) => requestAnimationFrame(r)), far = [];
        for (let i = 1; i <= n; i += 1) {
            main.scrollLeft = i * 15; await frame(); await frame();
            const w = [...document.querySelectorAll('webview')].find((x) => getComputedStyle(x).visibility === 'visible'), box = document.querySelector('[data-site-panel-box]');
            far.push(w ? Math.abs(w.getBoundingClientRect().left - box.getBoundingClientRect().left) : 9999);
        }
        return { most: Math.max(...far), at: main.scrollLeft };
    }, steps);
    const went = await drift(16), cut = await look(p);
    check(went.at === 240 && went.most <= 1, '3-the-page-goes-with-its-box-within-a-frame', words(went));
    check(cut.pages.length === 1 && cut.wrong.every((w) => /scrolls sideways|out at the side/.test(w)) && cut.boxes[0][0] < cut.pages[0][0], '3b-and-lies-over-nothing-beside-its-pane', words(cut));
    await p.shot(join(OUT, '3-scrolled-480.png'));
    await p.size(620, 800); await sleep(400);
    const wider = await look(p);
    check(wider.pages.length === 1 && wider.wrong.every((w) => /scrolls sideways|out at the side/.test(w)), '3c-nor-in-another-width', words(wider));
    await p.evaluate(() => { document.querySelector('#wide').remove(); return true; });

    // A PART OF GENIE IS MISSING, as it is on this machine: Genie runs from its sources, with no Caddy beside it.
    await p.size(...SIZES[0]);
    await go('hosting');
    const OFF = '[data-frontdoor-line="off"]';
    check(await drawn(p, OFF, 30_000) && await p.evaluate(() => [...document.querySelectorAll('webview')].every((w) => getComputedStyle(w).visibility === 'hidden')), '4a-CONTROL-the-line-is-there-and-no-page-lies-over-it', await text(p, OFF));
    /** The line without its details, and whether those are open. */
    const line = await p.evaluate((s) => { const e = document.querySelector(s).cloneNode(true), more = e.querySelector('details'), open = more?.open; more?.remove(); return { says: e.textContent, open }; }, OFF);
    check(/^A part of Genie is missing on this machine/.test(line.says) && !/Caddy|runtime/.test(line.says) && line.open === false, '4-it-says-what-does-not-work-and-what-does', words(line));
    for (const [w, h] of [SIZES[0], SIZES[3]]) { await p.size(w, h); await sleep(400); await p.shot(join(OUT, `4-a-part-is-missing-${w}.png`)); }
    await p.size(...SIZES[0]); await sleep(300);
    check(await click(p, `${OFF} summary`) && await until(() => p.evaluate((s) => document.querySelector(`${s} details`).open, OFF), 5_000, 100) && /There is no Caddy at /.test(await text(p, OFF) ?? '') && await p.evaluate((s) => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth + 1; }, OFF), '4b-where-it-looked-is-in-the-details', await text(p, OFF));
    await p.shot(join(OUT, '5-its-details-480.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
