#!/usr/bin/env node
/**
 * AN AGENT'S PAGE HAS A CALM BAR (Tynn #1664), in the real app on the lived-in workspace of scripts/lived-in/world.mjs, at 480, 760, 1000
 * and 1440 wide, dark and light, with a real mouse and real keys. A test machine only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/calm-bar-cdp.mjs [out-dir] [part]
 *
 * Without a part, every part in a Genie of its own, one after the other:
 *   bar      every tab in the strip is whole and every other one is named in the list at its end; two controls at most beside them, Stop and Start in one place; the
 *            views, the pulse and the plan's button in a row of their own; everything in the menu can be reached; the same with the keys
 *            alone; no tab and no work moves while a turn starts, runs and ends
 *   signed-out, paused, limit, breaks, key, stays
 *            what needs the person stands in the pulse's place with its button, in reach at every size, and nothing moved for it
 *   breaks-limit, breaks-stays
 *            two reasons at once: the first one's button in the row, a second only where it fits, the others first in the menu
 * Pictures: <out-dir>/<what>-<width>-<look>.jpg.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { livedIn, sleep, until } from './lived-in/open.mjs';
import { LOOKS, WIDTHS } from './lived-in/pages.mjs';
import { scrollBarMovesNothing } from './lived-in/spots.mjs';
import { SECOND_ID, AGENTS, next, SHOP } from './lived-in/world.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/calm-bar'), PART = process.argv[3] ?? null;
/** What each one shows, and the buttons that settle it. */
const STATES = {
    'signed-out': { says: /signed out/i, acts: ['provider-login'] },
    paused: { says: /account paused/i, acts: ['account-retry'] },
    limit: { says: /rate limit/i, acts: ['resume-limit'] },
    // A week's limit ends on another day, and the agent has the longest name there is (40 letters).
    week: { says: /rate limit/i, acts: ['resume-limit'], name: 'night-shift-for-the-spring-catalogue-too' },
    // Ended over a plugin with a long name, before a tool ran (Tynn #1541): its message is kept.
    plugin: { says: /broken/i, acts: ['restart'], permissions: 'ask' },
    breaks: { says: /broken/i, acts: ['restart', 'open-tui-header'], all: { 'open-tui-header': 'open-tui' } },
    key: { says: /key refused/i, acts: ['replace-key'] },
    stays: { says: /stays on|did not move/i, acts: ['move-now'] },
    // TWO REASONS AT ONCE. `all`: everything that settles one of them, by its name in the row and in the menu.
    'breaks-limit': { says: /rate limit/i, acts: ['resume-limit'], all: { restart: 'restart', 'open-tui-header': 'open-tui' } },
    'breaks-stays': { says: /broken/i, acts: ['move-now'], all: { 'open-tui-header': 'open-tui' } },
};
const PARTS = ['bar', ...Object.keys(STATES)];
if (PART === null) {
    const went = PARTS.map((part) => { console.log(`=== ${part}`); return [part, spawnSync(process.execPath, [fileURLToPath(import.meta.url), OUT, part], { stdio: 'inherit', windowsHide: true, timeout: 15 * 60_000 }).status]; });
    console.log(`CHECKS ${went.filter(([, code]) => code === 0).length} of ${went.length} parts: ${went.map(([part, code]) => `${part} ${code}`).join(', ')}`);
    process.exit(went.every(([, code]) => code === 0) ? 0 : 1);
}
if (!PARTS.includes(PART)) { console.error(`no part ${PART}`); process.exit(2); }

const { check, finish, open } = livedIn({ name: `calm-bar-${PART}`, port: 9613, inspect: 9614, out: join(OUT, PART), minutes: 13 });
if (STATES[PART]?.name) AGENTS.quiet.name = STATES[PART].name;
if (STATES[PART]?.permissions) AGENTS.quiet.permissions = STATES[PART].permissions;
const route = (agent, more = '') => `genie://agent/${agent.id}?tab=stream${more}`;

/** What is on the page, as it is drawn. */
const read = () => {
    const page = document.querySelector('[data-surface="agent"]'), bar = page?.querySelector('[data-top-bar]'), strip = bar?.querySelector('[data-bar-tabs]'), list = strip?.querySelector('[role="tablist"]');
    if (!list) return null;
    const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: Math.round(b.left * 10) / 10, right: Math.round(b.right * 10) / 10, top: Math.round(b.top * 10) / 10, height: Math.round(b.height * 10) / 10 }; };
    const drawn = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    const hit = (el) => { if (!el || !drawn(el)) return false; const b = el.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return at !== null && (at === el || el.contains(at)); };
    const room = strip.getBoundingClientRect(), row = page.querySelector('[data-agent-row]');
    const tabs = [...list.querySelectorAll('[data-workspace-tab]')].map((el) => {
        const b = el.getBoundingClientRect(), name = el.querySelector('[data-strip-name]'), dot = el.querySelector('[data-agent-state]');
        return {
            value: el.getAttribute('data-workspace-tab'), name: (name?.textContent ?? el.getAttribute('aria-label') ?? el.textContent).trim(), on: el.getAttribute('aria-selected') === 'true', title: el.title, state: dot?.getAttribute('data-agent-state') ?? null,
            seen: drawn(el) && b.right > room.left + 1 && b.left < room.right - 1, whole: b.left >= room.left - 1 && b.right <= room.right + 1,
            cut: name !== null && name.scrollWidth > name.clientWidth + 1 && name.clientWidth < 155, left: Math.round(b.left * 10) / 10,
        };
    });
    const controls = [...bar.querySelectorAll('[data-bar-trailing] :is(button, [role="tab"])')].filter(drawn);
    const named = (el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
    const says = row?.querySelector('[data-row-says]') ?? null, words = says?.querySelector('[data-pill]') ?? null;
    return {
        tabs, more: bar.querySelector('[data-action="more-tabs"]')?.textContent.trim() ?? null, moreTitle: bar.querySelector('[data-action="more-tabs"]')?.title ?? null,
        moreDot: bar.querySelector('[data-action="more-tabs"] [data-agent-state], [data-action="more-tabs"] [data-hidden-state]') !== null,
        controls: controls.map((el) => el.getAttribute('data-action') ?? el.getAttribute('data-tab')), bar: box(bar), row: box(row), body: box(page.querySelector('[data-view-body]')),
        pulse: page.querySelector('[data-agent-pulse]') === null ? 'none' : row?.querySelector('[data-agent-pulse]') ? 'row' : 'bar',
        turn: row?.querySelector('[data-pill]')?.textContent ?? null,
        views: ['stream', 'changes', 'shells', 'settings'].filter((t) => hit(page.querySelector(`[data-tab="${t}"]`))), viewsIn: row?.querySelectorAll('[data-tab]').length ?? 0,
        plan: hit(page.querySelector('[data-action="toggle-plan-column"]')), menu: hit(page.querySelector('[data-action="agent-more"]')),
        nameless: [...page.querySelectorAll('[data-top-bar] :is(button, [role="tab"]), [data-agent-row] :is(button, [role="tab"])')].filter((el) => drawn(el) && named(el) === '').length,
        says: says === null ? null : { apart: Math.round(says.firstElementChild.getBoundingClientRect().left - says.previousElementSibling.getBoundingClientRect().right), words: words?.innerText.trim() ?? '', title: words?.title ?? '', wide: Math.round(words?.getBoundingClientRect().width ?? 0), clock: says.querySelector('[data-row-clock]')?.getBoundingClientRect().width > 0, view: Math.round(says.parentElement.getBoundingClientRect().width), cut: words ? words.scrollWidth > words.clientWidth + 1 : null, acts: [...says.querySelectorAll('button[data-action]')].map((b) => ({ is: b.getAttribute('data-action'), hit: hit(b), right: Math.round(b.getBoundingClientRect().right) })) },
        startHit: hit(bar.querySelector('[data-action="start"]')), inBarStop: bar.querySelector('[data-action="stop-turn"]') !== null, chatStop: [...document.querySelectorAll('[data-chat="pinned"] [data-action="stop-turn"]')].some(drawn),
        // The words over its chat: none is squeezed to a column of single words, and nothing runs out of its line.
        lines: [...document.querySelectorAll('[data-chat="pinned"] :is([data-chat-context], [data-chat-active-out="row"])')].filter(drawn).map((el) => { const b = el.getBoundingClientRect(); return { words: el.innerText.slice(0, 80), asks: el.hasAttribute('data-chat-active-out'), high: Math.round(b.height), over: Math.round(Math.max(...[...el.querySelectorAll('*')].map((e) => e.getBoundingClientRect().right)) - b.right) }; }),
        page: box(page), over: document.documentElement.scrollWidth - innerWidth,
        // Only the stream scrolls: the window has nothing to scroll, nor has what holds the page. A notice card gives the page room at its end while it stands: then the page's own is not measured.
        windowDown: document.documentElement.scrollHeight - innerHeight, card: document.querySelector('main').hasAttribute('data-toast-room'), pageDown: document.querySelector('main').scrollHeight - document.querySelector('main').clientHeight,
        whole: says?.querySelector('[data-row-more]')?.textContent ?? null,
    };
};
/** Written down at every frame: where the tabs, the four views and the work stand, from the top of the bar, and from the top of the window, so that Genie's own title bar over it is seen to move too. */
const watch = () => {
    const top = () => document.querySelector('[data-surface="agent"] [data-top-bar]')?.getBoundingClientRect().top ?? 0;
    const at = (el) => { const b = el.getBoundingClientRect(); return `${Math.round(b.left)},${Math.round(b.top - top())},${Math.round(b.width)}`; };
    window.calmSeen = { places: [], tops: [], frames: 0 };
    const mine = window.calmSeen;
    const step = () => {
        if (window.calmSeen !== mine) return;
        const page = document.querySelector('[data-surface="agent"]'), body = page?.querySelector('[data-view-body]');
        if (body) {
            const now = [...page.querySelectorAll('[data-bar-tabs] [data-workspace-tab]')].filter((el) => getComputedStyle(el).visibility !== 'hidden').map((el) => `${el.getAttribute('data-workspace-tab').slice(-6)} ${at(el)}`).concat([...page.querySelectorAll('[data-tab]')].map((el) => `${el.getAttribute('data-tab')} ${at(el)}`), [`work ${Math.round(body.getBoundingClientRect().top - top())}`]).join(' | ');
            const down = `bar ${Math.round(top())}, work ${Math.round(body.getBoundingClientRect().top)}`;
            mine.frames += 1;
            if (mine.tops.at(-1) !== down && mine.tops.length < 12) mine.tops.push(down);
            if (mine.places.at(-1) !== now && mine.places.length < 12) mine.places.push(now);
        }
        requestAnimationFrame(step);
    };
    step();
    return true;
};

try {
    const it = await open({ busy: PART === 'bar' });
    const { cdp, page, press, there, escape, still, size, look, goTo, ask, detail, picture, home } = it;
    const shown = () => page(read);
    const key = async (name, code, text) => { await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code, ...(text ? { text } : {}) }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code }); await sleep(120); };
    /** The chat's own key (core/keys.ts): Ctrl+J. */
    const toggleChat = async () => { for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'j', code: 'KeyJ', windowsVirtualKeyCode: 74, modifiers: 2 }); };
    /** The page has taken its new width: it stands where it stood a moment before. */
    const settled = async () => { let was = null; await until(async () => { const m = await shown(), now = JSON.stringify([m?.tabs.map((t) => t.left), m?.controls, m?.chatStop, m?.page]); const same = now === was; was = now; return same; }, 5_000, 250); };
    const each = async (what, does) => { for (const to of LOOKS) { await look(to); for (const wide of WIDTHS) { await size(wide); await it.mouse('mouseMoved', { x: 2, y: 2 }); await settled(); await does(wide[0], to, `${what}-${wide[0]}-${to}`); } } };
    /** Nothing moved from the first frame to the last. */
    const stood = async (name) => { const seen = await page(() => { const s = window.calmSeen; window.calmSeen = null; return s; }); check(seen.frames > 20 && seen.places.length === 1, name, `${seen.frames} frames, ${seen.places.length} places${seen.places.length > 1 ? `: ${seen.places.join('  THEN  ')}` : ''}`); check(seen.frames > 20 && seen.tops.length === 1, `${name}-from-the-top-of-the-window`, seen.tops.join('  THEN  ')); };
    const bar = (m, name) => {
        const seen = m.tabs.filter((t) => t.seen), on = m.tabs.find((t) => t.on);
        check(seen.length > 1 && seen.every((t) => t.whole && !t.cut), `${name}-every-tab-in-the-strip-is-whole`, seen.filter((t) => !t.whole || t.cut).map((t) => t.name).join(', ') || `${seen.length} of ${m.tabs.length}`);
        check(m.tabs[0].seen && on?.seen === true, `${name}-the-first-tab-and-the-selected-one-are-there`, on?.name);
        check(m.controls.length <= 2, `${name}-two-controls-at-most-beside-the-tabs`, m.controls.join(', '));
        check(m.row !== null && m.row.height === 28 && m.pulse !== 'bar' && m.viewsIn === 4 && m.views.length === 4 && m.plan, `${name}-the-views-and-the-turn-have-their-own-row`, JSON.stringify({ row: m.row, pulse: m.pulse, views: m.views, plan: m.plan }));
        check(m.bar.height === 32 && m.menu && m.nameless === 0 && m.over <= 0, `${name}-one-line-high-its-menu-in-reach-and-nothing-without-a-name`, JSON.stringify({ height: m.bar.height, menu: m.menu, nameless: m.nameless, over: m.over }));
        check(!(m.inBarStop && m.chatStop), `${name}-stop-stands-once`, `bar ${m.inBarStop}, chat ${m.chatStop}`);
        check(m.windowDown <= 0 && (m.card || m.pageDown <= 0), `${name}-only-the-stream-scrolls`, `window ${m.windowDown}, page ${m.pageDown}${m.card ? ', with a card' : ''}`);
        check(m.lines.every((l) => l.high <= (l.asks ? 110 : 72) && l.over <= 0), `${name}-the-chats-own-lines-are-not-squeezed`, JSON.stringify(m.lines));
    };

    if (PART === 'bar') {
        await goTo(route(AGENTS.busy)); await there('[data-surface="agent"] [data-top-bar]'); await still();
        await each('working', async (width, to, name) => {
            const m = await shown();
            await picture(`${name}.jpg`);
            bar(m, name);
            check(m.inBarStop || m.chatStop, `${name}-the-turn-can-be-stopped`, JSON.stringify(m.controls));
            const away = m.tabs.filter((t) => !t.seen).map((t) => t.name);
            if (away.length > 0) {
                check(m.more === `+${away.length}` && /The dot: one of them /.test(m.moreTitle ?? '') === m.moreDot, `${name}-the-list-says-how-many-and-what-its-dot-means`, `${m.more}: ${m.moreTitle}`);
                await press('[data-surface="agent"] [data-action="more-tabs"]'); await sleep(350);
                const listed = await page(() => [...document.querySelectorAll('[data-hidden-tab]')].map((el) => ({ value: el.getAttribute('data-hidden-tab'), words: el.innerText.split(String.fromCharCode(10)).map((w) => w.trim()).filter(Boolean) })));
                await picture(`tabs-${width}-${to}.jpg`);
                check(JSON.stringify(listed.map((l) => l.words[0])) === JSON.stringify(away) && listed.every((l) => !l.value.startsWith('agent:') || l.words.length === 2), `${name}-every-other-tab-is-named-in-the-list`, JSON.stringify(listed.map((l) => l.words)));
                await escape(); await sleep(250);
            }
            await press('[data-surface="agent"] [data-action="agent-more"]'); await sleep(350);
            const items = await page(async () => {
                const said = [];
                for (const el of document.querySelectorAll('[role="menuitem"]')) {
                    el.scrollIntoView({ block: 'nearest' });
                    const b = el.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                    said.push({ is: el.querySelector('[data-menu-item]')?.getAttribute('data-menu-item') ?? el.innerText.trim(), hit: at !== null && el.contains(at), icon: el.querySelector('svg') !== null });
                }
                document.querySelector('[role="menu"]')?.scrollTo(0, 0);
                return { said, head: document.querySelector('[data-menu-head]')?.innerText ?? null };
            });
            await picture(`menu-${width}-${to}.jpg`);
            const want = ['restart', 'take-over', 'share-workspace', 'stop-agent', 'restart-fresh', 'switch:codex', 'diagnose', 'delete-unmount', 'delete-delete'];
            check(want.every((id) => items.said.some((i) => i.is === id && i.hit && i.icon)) && /Riverside Print Works/.test(items.head ?? ''), `${name}-the-menu-has-everything-with-an-icon-each-and-says-the-account`, JSON.stringify(items));
            await escape(); await sleep(250);
        });

        // THE KEYS ALONE.
        await goTo(route(AGENTS.busy)); await size([1000, 800]); await still();
        const focused = () => page(() => { const el = document.activeElement; return el?.getAttribute('data-action') ?? (el?.getAttribute('data-workspace-tab') ? `tab ${el.getAttribute('data-workspace-tab')}` : el?.getAttribute('data-tab') ? `view ${el.getAttribute('data-tab')}` : el?.getAttribute('role') ?? el?.tagName ?? null); });
        const onTab = () => page(() => document.querySelector('[data-surface="agent"] [data-workspace-tab][aria-selected="true"]')?.getAttribute('data-workspace-tab') ?? null);
        await page(() => { document.querySelector('[data-surface="agent"] [data-workspace-tab][aria-selected="true"]').focus(); return true; });
        const went = [await focused()];
        for (let n = 0; n < 6; n += 1) { await key('Tab', 9); went.push(await focused()); }
        check(['more-tabs', 'agent-more', 'view stream', 'toggle-plan-column'].every((id) => went.includes(id)), 'tab-goes-through-the-list-the-menu-the-views-and-the-plan', went.join(', '));
        const order = (await shown()).tabs.filter((t) => t.value.startsWith('agent:'));
        await page(() => { document.querySelector('[data-surface="agent"] [data-workspace-tab][aria-selected="true"]').focus(); return true; });
        let last = null;
        for (let n = 0; n < 5; n += 1) {
            await key('ArrowRight', 39); await sleep(500);
            const m = await shown(), on = m.tabs.find((t) => t.on), at = await focused();
            last = { wants: order[n + 1]?.value, on: on?.value, seen: on?.seen === true && on.whole, at };
            if (last.on !== last.wants || !last.seen || at !== `tab ${last.on}`) break;
        }
        check(last.on === order[5]?.value && last.seen && last.at === `tab ${last.on}`, 'the-arrow-goes-through-every-tab-also-one-that-was-in-the-list', JSON.stringify(last));
        await page(() => { document.querySelector('[data-surface="agent"] [data-action="more-tabs"]').focus(); return true; });
        await key('Enter', 13, String.fromCharCode(13)); await sleep(350); await key('ArrowDown', 40);
        const item = await focused(), wanted = await page(() => document.activeElement?.querySelector('[data-hidden-tab]')?.getAttribute('data-hidden-tab') ?? null);
        await key('Enter', 13, String.fromCharCode(13));
        check(item === 'menuitem' && wanted !== null && await until(async () => (await onTab()) === wanted, 6_000, 150), 'the-list-is-opened-and-picked-from-with-the-keys', `${item} ${wanted}`);
        await size([1000, 800]);

        // THREE VIEWS MORE, AND ONE NEVER STARTED.
        for (const tab of ['changes', 'shells', 'settings']) { await goTo(`genie://agent/${AGENTS.busy.id}?tab=${tab}`); await still(); const m = await shown(); check(m.row?.height === 28 && m.pulse === 'row', `the-row-stands-on-${tab}`, JSON.stringify(m.row)); }
        await goTo(`genie://workspace/${SHOP}`); await there('[data-surface="workspace"]');
        check(await page(() => document.querySelector('[data-agent-row]') === null), 'the-row-is-on-an-agents-page-alone');
        await goTo(route(AGENTS.quiet)); await still();
        await each('not-started', async (width, to, name) => { const m = await shown(); await picture(`${name}.jpg`); bar(m, name); check(m.startHit && m.controls[0] === 'start' && m.says === null, `${name}-start-is-in-reach-in-the-bar`, JSON.stringify({ controls: m.controls, says: m.says, turn: m.turn })); });

        // STOPPED, STARTED, AT WORK AND STOPPED AGAIN. Narrow, its chat is folded and the bar has the turn's Stop; wide, the chat has it and the place stays free: Start and Stop have one place, and no tab moves.
        next(home, 'works');
        await goTo(route(AGENTS.restarted)); await still();
        for (const wide of [[1440, 900], [480, 900]]) {
            const agent = AGENTS.restarted, at = () => page(() => { const b = document.querySelector('[data-surface="agent"] [data-bar-actions] > :is([data-action="start"], [data-action="stop-turn"], [data-turn-place])')?.getBoundingClientRect(); return b ? `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)}` : 'none'; });
            await size(wide); await page((id) => window.genieTest.stopAgent(id).then(() => true), agent.id);
            const stopped = await until(async () => { const m = await shown(); return m.startHit && !(await detail(agent.id)).running ? m : null; }, 30_000, 200);
            await sleep(600); const place = [await at()];
            for (const to of LOOKS) { await look(to); await picture(`one-place-stopped-${wide[0]}-${to}.jpg`); }
            await page(watch); await sleep(500);
            await press('[data-surface="agent"] [data-bar-actions] [data-action="start"]');
            const up = await until(async () => (await detail(agent.id)).running, 60_000, 200);
            await sleep(800); place.push(await at());
            await page((id) => { void window.genieTest.prompt(id, 'Write the notes for the spring release.'); return true; }, agent.id);
            const ran = await until(async () => { const m = await shown(); return m.inBarStop || m.chatStop ? m : null; }, 60_000, 200);
            await sleep(800); place.push(await at());
            check(Boolean(stopped && up && ran) && ran.inBarStop === (wide[0] === 480) && new Set(place).size === 1 && place[0] !== 'none', `one-place-${wide[0]}-for-stop-and-start`, `${place.join(' / ')}; ${ran?.controls.join(', ')}`);
            await stood(`one-place-${wide[0]}-moves-nothing`);
            for (const to of LOOKS) { await look(to); await picture(`one-place-running-${wide[0]}-${to}.jpg`); }
        }

        // A TURN STARTS, RUNS AND ENDS: nothing moves.
        next(home, 'ends');
        await goTo(route(AGENTS.quiet));
        await ask(AGENTS.quiet, 'Say which total is used.');
        await until(async () => (await detail(AGENTS.quiet.id)).turn === 'working', 30_000, 200); await until(async () => (await detail(AGENTS.quiet.id)).turn !== 'working', 60_000, 300);
        for (const wide of [[1000, 800], [480, 900]]) {
            await size(wide); await sleep(800); await page(watch); await sleep(600);
            const before = (await shown()).turn;
            await page((id) => { void window.genieTest.prompt(id, 'And which one is not?'); return true; }, AGENTS.quiet.id);
            const ran = await until(async () => (await detail(AGENTS.quiet.id)).turn === 'working', 30_000, 100); await sleep(1_200);
            const during = (await shown()).turn;
            const ended = await until(async () => (await detail(AGENTS.quiet.id)).turn !== 'working', 60_000, 200); await sleep(1_200);
            const after = (await shown()).turn;
            check(Boolean(ran && ended) && before !== during && /Turn [0-9]+ ended/.test(after ?? ''), `a-turn-${wide[0]}-is-said-in-the-row`, `${before} / ${during} / ${after}`);
            await stood(`a-turn-${wide[0]}-moves-nothing`);
        }
        await each('idle', async (width, to, name) => { const m = await shown(); await picture(`${name}.jpg`); bar(m, name); });
        // WITH NO CARD ON THE PAGE only the stream scrolls, at every width.
        for (let n = 0; n < 10 && await page(() => document.querySelector('[data-alert-toast-dismiss]') !== null); n += 1) { await press('[data-alert-toast-dismiss]'); await sleep(400); }
        for (const wide of WIDTHS) {
            await size(wide); await settled();
            const m = await until(async () => { const now = await shown(); return now.card ? null : now; }, 5_000, 200);
            check(Boolean(m) && m.windowDown <= 0 && m.pageDown <= 0, `no-card-${wide[0]}-only-the-stream-scrolls`, m ? `window ${m.windowDown}, page ${m.pageDown}` : 'a card stands');
        }
    } else {
        const { says, acts, all } = STATES[PART], stays = PART.endsWith('stays'), agent = AGENTS.quiet, weekend = join(home.genie, 'accounts', 'claude', SECOND_ID), chats = join(weekend, 'projects');
        const act = (action) => page((a) => window.genieTest.accountsAct(a), action);
        // A row narrower than this has the first reason's button alone, and the menu has the others first; a wider one has all of `acts` (src/core/agent-row.ts).
        const buttonsFit = (row) => (row.view < 652 ? row.acts.map((a) => a.is).join() === acts[0] : acts.every((id) => row.acts.some((a) => a.is === id)));
        if (PART === 'key') {
            const kept = await page((typed) => window.genieTest.keepAccountKey({ kind: 'add', label: 'Riverside Print Works, orders service' }, typed), `sk-ant-api03-${'made-up-for-a-test-'.repeat(3)}`);
            check(kept?.ok === true, 'the-account-with-a-key-is-kept', kept?.ok === true ? '' : JSON.stringify(kept));
            const moved = await act({ kind: 'switch', id: kept.id, perUse: true });
            check(moved?.ok === true, 'it-is-the-active-one', JSON.stringify(moved));
        }
        if (stays) {
            // The chat Claude Code would have written, and a file where the other account's folder leads to the chats: Genie cannot look there.
            mkdirSync(join(home.home, '.claude', 'projects', '-shop'), { recursive: true });
            writeFileSync(join(home.home, '.claude', 'projects', '-shop', '7d1f0a52-3c4b-4e8a-9b6d-166500000001.jsonl'), `${JSON.stringify({ type: 'summary', sessionId: '7d1f0a52-3c4b-4e8a-9b6d-166500000001' })}\n`);
        }
        next(home, 'ends');
        await ask(agent, 'Say which total is used.');
        await until(async () => (await detail(agent.id)).turn === 'working', 30_000, 200);
        check(await until(async () => (await detail(agent.id)).turn === 'idle', 60_000, 300), 'it-did-a-turn-first', JSON.stringify(await detail(agent.id)));
        await goTo(route(agent)); await there('[data-surface="agent"] [data-top-bar]'); await size([1000, 800]); await still(); await sleep(1_000);
        await page(watch); await sleep(600);
        if (stays) {
            rmSync(chats, { force: true }); try { unlinkSync(chats); } catch { try { rmdirSync(chats); } catch { /* it was not there */ } }
            mkdirSync(weekend, { recursive: true }); writeFileSync(chats, 'in the way');
            const moved = await act({ kind: 'switch', id: SECOND_ID });
            check(moved?.ok === true, 'the-other-account-is-the-active-one', JSON.stringify(moved));
            await sleep(1_500);
        } else next(home, PART === 'key' ? 'signed-out' : PART === 'breaks-limit' ? 'breaks' : PART);
        await page((id) => { void window.genieTest.prompt(id, 'And which one is not?'); return true; }, agent.id);
        if (all && PART !== 'breaks') {
            // The first of the two stands; then the second comes: its own turn breaks, or another agent of its account meets the limit.
            const first = PART === 'breaks-stays' ? 'move-now' : 'restart';
            if (stays) await until(async () => (await detail(agent.id)).turn === 'working', 15_000, 100);
            check(await until(async () => (await shown())?.says?.acts.some((a) => a.is === first) && (await detail(agent.id)).turn !== 'working', 60_000, 200), 'the-first-of-the-two-stands', JSON.stringify((await shown())?.says));
            if (PART === 'breaks-stays') {
                next(home, 'breaks');
                await page((id) => { void window.genieTest.prompt(id, 'And the order history?'); return true; }, agent.id);
            } else { next(home, 'limit'); await ask(AGENTS.restarted, 'And the order history?'); }
        }
        const came = await until(async () => { const m = await shown(); return m?.says && says.test(`${m.says.words} ${m.says.title}`) && buttonsFit(m.says) ? m : null; }, 60_000, 200);
        check(came !== null, 'the-row-says-it-with-its-button', JSON.stringify((await shown())?.says ?? (await shown())?.turn));
        await sleep(800); await stood('nothing-moved-for-it');
        const whole = PART === 'breaks' ? /storefront settings could not be read: .+settings[.]json is not the file it was/ : PART === 'plugin' ? /Claude Code loaded the plugin .supplier-price-import-and-catalogue-review.+ when it was loaded/ : null;
        await each(PART, async (width, to, name) => {
            const m = await shown();
            await picture(`${name}.jpg`);
            bar(m, name);
            check(m.says !== null && m.says.apart >= 4 && m.says.wide >= 50 && (width > 480 || !m.says.cut) && buttonsFit(m.says) && m.says.acts.length <= 2 && m.says.acts.every((a) => a.hit && a.right <= m.page.right), `${name}-the-reason-and-its-button-are-in-reach`, JSON.stringify(m.says));
            // The page gets a scroll bar of its own, or loses it, while the agent works: every control of the bar and the row stays where it is.
            const spots = (bar) => page(async (how) => {
                const main = document.querySelector('main'), was = main.style.overflowY;
                main.style.overflowY = how;
                await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))); });
                const at = [...document.querySelectorAll('[data-surface="agent"] :is([data-bar-trailing], [data-agent-row]) :is(button, [role="tab"], [data-row-clock])')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => { const b = el.getBoundingClientRect(); return `${el.getAttribute('data-action') ?? el.getAttribute('data-tab') ?? 'clock'} ${Math.round(b.left)}-${Math.round(b.right)}`; });
                main.style.overflowY = was;
                return at;
            }, bar);
            const { ok, without, withBar } = await scrollBarMovesNothing(spots);
            check(ok, `${name}-a-scroll-bar-moves-no-button`, JSON.stringify({ without, withBar }));
            if (all) {
                const rest = Object.keys(all).filter((id) => !m.says.acts.some((a) => a.is === id)).map((id) => all[id]);
                check(m.says.acts[0].is === acts[0] && m.says.apart >= 4, `${name}-the-first-reasons-button-is-first-and-none-lies-over-the-views`, JSON.stringify({ acts: m.says.acts, apart: m.says.apart }));
                // The clock goes where a narrow row has no room for it beside the button; when it goes on is said in the words' title and in the menu.
                if (PART === 'breaks-limit') check(m.says.clock === (m.says.view > 388 && !(m.says.words.length > 24 && m.says.view >= 652 && m.says.view < 712)) && / at [0-9]/.test(m.says.title), `${name}-the-clock-stands-where-it-fits-and-the-time-is-never-lost`, JSON.stringify({ clock: m.says.clock, view: m.says.view, title: m.says.title }));
                await press('[data-surface="agent"] [data-action="agent-more"]'); await sleep(350);
                const items = await page(() => [...document.querySelectorAll('[role="menuitem"]')].map((el) => { const b = el.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { is: el.querySelector('[data-menu-item]')?.getAttribute('data-menu-item'), hit: at !== null && el.contains(at), icon: el.querySelector('svg') !== null }; }));
                await picture(`${name}-menu.jpg`);
                check(rest.every((id, i) => items[i]?.is === id && items[i].hit && items[i].icon), `${name}-what-the-row-has-no-room-for-is-first-in-the-menu`, JSON.stringify({ rest, items: items.slice(0, 4) }));
                await escape(); await sleep(250);
            }
            // THE CHAT'S HEADER (Tynn #1664): the state in one line, and nothing of it out of the chat; the reason once in each column.
            // WHAT THE PERSON SEES FIRST: the page itself says why, with the button; in a narrow window the chat is folded away (Tynn #1541).
            if (whole !== null) {
                await until(() => page((w) => w > 760 || document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place') === 'folded', width), 10_000, 200);
                const first = await page((of, button) => {
                    const card = document.querySelector('[data-surface="agent"] [data-stream-error]'), chat = document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place');
                    if (card === null) return { chat, whole: false };
                    const r = card.getBoundingClientRect(), go = [...card.querySelectorAll('button')].find((e) => e.textContent.trim() === button), g = go?.getBoundingClientRect();
                    return { chat, whole: new RegExp(of).test(card.innerText), box: [r.left, r.top, r.right, r.bottom].map(Math.round), cut: card.scrollWidth - card.clientWidth,
                        inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, press: Boolean(g) && go.contains(document.elementFromPoint(g.left + g.width / 2, g.top + g.height / 2)),
                        // How many of the page's buttons are drawn like the answer.
                        alike: go ? [...document.querySelectorAll('[data-surface="agent"] button')].filter((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).backgroundColor === getComputedStyle(go).backgroundColor).map((e) => e.textContent.trim()) : [] };
                }, whole.source, 'Start without this plugin');
                if (PART === 'plugin') check(first.alike.join() === 'Start without this plugin' && m.says.acts.some((a) => a.is === 'restart'), `${name}-the-answer-is-the-pages-one-main-button`, JSON.stringify({ alike: first.alike, acts: m.says.acts }));
                check((width > 760 || first.chat === 'folded') && first.whole && first.inView && first.cut <= 0 && (PART !== 'plugin' || first.press), `${name}-the-page-itself-says-why${PART === 'plugin' ? '-with-its-button' : ''}`, JSON.stringify(first));
            }
            // Folded away in a narrow window it is still in the page, unseen: it is opened, as a person would.
            const place = () => page(() => document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place')), covered = await place() === 'folded';
            if (covered) { await toggleChat(); check(await until(async () => await place() === 'over', 10_000, 200), `${name}-the-chat-opens-over-the-page`, await place()); await settled(); await sleep(400); }
            const head = await page((of) => {
                const line = document.querySelector('[data-chat-context]'), b = line.getBoundingClientRect(), reason = of === null ? null : new RegExp(of);
                const parts = [...line.querySelectorAll('[data-chat-doing], [data-chat-account], button')].map((e) => { const r = e.getBoundingClientRect(); return { words: e.textContent.slice(0, 60), left: Math.round(r.left), right: Math.round(r.right), high: Math.round(r.height), wide: Math.round(r.width), cut: e.matches('[data-chat-doing]') && e.scrollWidth > e.clientWidth }; });
                const cards = ['[data-stream-error]', '[data-chat-error]'].map((s) => { const e = document.querySelector(s); return e === null ? null : { whole: reason !== null && reason.test(e.textContent), over: e.scrollWidth - e.clientWidth }; });
                const top = document.querySelector('[data-chat-header]'), out = top.scrollWidth - top.clientWidth;
                return { out, high: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), window: innerWidth, doing: line.querySelector('[data-chat-doing]')?.textContent ?? null, parts, cards, inHead: reason !== null && reason.test(line.textContent) };
            }, whole === null ? null : whole.source);
            if (PART === 'plugin') {
                // The kept message with its note, the card and the message box: each whole, none over another, and the reason once.
                await page(() => { document.querySelector('[data-chat-error]').scrollIntoView({ block: 'end' }); return true; }); await sleep(300);
                const chat = await page((of) => {
                    const all = document.querySelector('[data-chat="pinned"]'), box = (s) => { const e = all.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), out: e.scrollWidth - e.clientWidth }; };
                    const go = all.querySelector('[data-start-failure] button'), g = go?.getBoundingClientRect();
                    return { header: box('[data-chat-context]'), kept: box('[data-chat-kept]'), card: box('[data-chat-error]'), typing: box('[data-chat-composer]'), says: all.querySelector('[data-chat-kept]')?.textContent ?? null, times: all.innerText.split(of).length - 1, press: Boolean(g) && go.contains(document.elementFromPoint(g.left + g.width / 2, g.top + g.height / 2)), wide: innerWidth };
                }, 'Claude Code loaded the plugin');
                const order = [chat.header, chat.kept, chat.card, chat.typing];
                check(order.every((b) => b !== null && b.right <= chat.wide) && order.every((b, i) => i === 0 || b.top >= order[i - 1].bottom) && chat.card.out <= 0 && chat.kept.out <= 0, `${name}-the-note-the-card-and-the-message-box-stand-one-under-the-other`, JSON.stringify(chat));
                check(chat.times === 1 && /^Kept[.] .+ gets it when you start it[.]/.test(chat.says ?? '') && chat.press, `${name}-the-reason-is-there-once-and-its-button-can-be-pressed`, JSON.stringify(chat));
            }
            if (covered || PART === 'plugin') await picture(`${name}-chat.jpg`);
            check(head.out <= 0 && head.high <= 40 && head.right <= head.window && head.parts.every((p) => p.left >= head.left && p.right <= head.right && p.high <= 30 && p.wide >= 24 && !p.cut), `${name}-the-chats-header-is-one-line-inside-the-chat`, JSON.stringify(head));
            if (PART === 'week') check([head.doing, ...(m.says.view >= 652 ? [m.says.words] : [])].every((w) => /^Paused until [A-Z][a-z]{2},\s[A-Z][a-z]{2}\s[0-9]{1,2},\s[0-9]{1,2}:[0-9]{2}\s[AP]M$/.test(w ?? '')) && (m.says.view < 652 || !m.says.cut), `${name}-the-day-and-the-time-it-goes-on-whole`, JSON.stringify({ chat: head.doing, row: m.says }));
            if (whole !== null) check(head.doing === 'Broken' && !head.inHead && !whole.test(m.says.words) && head.cards[1]?.whole === true && head.cards[1].over <= 0 && (covered || (head.cards[0]?.whole === true && head.cards[0].over <= 0)), `${name}-the-reason-stands-in-the-card-of-each-column-only`, JSON.stringify({ head, row: m.says.words }));
            if (covered) { await press('[data-chat="pinned"] [aria-label="Close chat"]'); check(await until(async () => await place() === 'folded', 10_000, 200), `${name}-the-chat-folds-again`, await place()); }
        });
        if (PART === 'stays') {
            await size([480, 900]); await press('[data-surface="agent"] [data-action="agent-more"]'); await sleep(350);
            const whole = (await shown()).whole, first = await page(() => document.querySelector('[data-menu-head]')?.firstElementChild?.textContent ?? null);
            await picture('stays-menu-480-light.jpg');
            check(/It did not move to .+: .+ starts a new chat there/.test(whole ?? '') && first === whole, 'the-whole-reason-is-read-out-and-first-in-the-menu', `${whole} / ${first}`);
            await escape(); await sleep(250);
            await press('[data-surface="agent"] [data-action="move-now"]'); await there('[data-move-fresh-confirm]', 5_000);
            const fits = await page(() => { const b = document.querySelector('[data-move-fresh-confirm]').getBoundingClientRect(), go = document.querySelector('[data-action="move-fresh-confirm"]'), open = [go, document.querySelector('[data-action="move-fresh-cancel"]')].map((e) => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { left: r.left, right: r.right, inside: r.left >= b.left && r.right <= b.right && r.bottom <= b.bottom, hit: e.contains(at) }; }), sideways = Math.max(...[...document.querySelectorAll('[data-surface="agent"], [data-surface="agent"] *')].filter((e) => !e.closest('[data-workspace-tabs]') && /auto|scroll/.test(getComputedStyle(e).overflowX)).map((e) => e.scrollWidth - e.clientWidth), 0); return { left: b.left, right: b.right, wide: innerWidth, open, sideways }; });
            await picture('stays-asked-480-light.jpg');
            check(fits.left >= 0 && fits.right <= fits.wide && fits.open.every((o) => o.inside && o.hit) && fits.sideways <= 0, 'it-asks-first-and-both-answers-are-in-reach', JSON.stringify(fits));
        }
    }
} catch (error) {
    check(false, 'it-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
