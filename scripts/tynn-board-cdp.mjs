#!/usr/bin/env node
/**
 * THE BOARD OF THE TYNN TAB IN A FULL WORKSPACE (Tynn #1810, #1815), in the real app against the stand-in Tynn of scripts/lived-in:
 * four repositories, 27 releases and 112 proposed Slices, at 1440 and 480 wide, dark and light. Every press is a real one.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/tynn-board-cdp.mjs [out-dir]
 *
 *   S1 the wheel over Proposed moves its cards alone: no other column, no header, not the row     S2 its last card is seen whole
 *   S3 the keyboard scrolls a column, and a card that gets the focus comes into view               S4 a column keeps its place when a Slice is opened and closed beside it, and when the board is read again
 *   S5 sideways the row still goes from column to column                                           P1 a repository and a release are chosen, together, and undone
 *   P4 nothing in the bar and no column moves when a release is chosen                                P5 a release shipped long ago says why its board is empty
 *   P7 and moves no column    H1 the Home offers the same releases in the same order
 *   F1 the keyboard goes into the opened Slice, which covers the board (Tynn #1828), and back to its card when it is closed
 *   P2 the release picker is searched, leaves shipped ones out and includes them when asked         P3 both are there after another page of the tab, and after Genie's window is loaded anew
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until } from './crash-cdp-lib.mjs';
import { standInTynn } from './lived-in/tynn.mjs';
import { PROJECT, seedLivedIn, SHOP } from './lived-in/world.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { screenFor, sizer } from './real-window.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }
const PORT = 9671, INSPECT = 9672, OUT = resolve(process.argv[2] ?? 'ci-out/tynn-board');
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### tynn-board ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)}`}`); if (!ok) failures.push(name); return ok; };

// ── What is in its Tynn ──
const REPOS = ['storefront', 'supplier-price-import', 'print-queue', 'order-mails-and-letters-to-returning-customers'].map((name, i) => ({ id: `repo-${i + 1}`, name: `riverside-print-works/${name}` }));
const PLANS = ['Returning customers and the spring catalogue', 'Order history on a phone', 'Paper samples by post', 'Prices of every supplier are read overnight, and an import that was cut off goes on where it stopped', 'Pick up at the workshop', 'Gift vouchers', 'Invoices for companies', 'A print looked at before it is paid'];
/** An id as Tynn gives it begins with the time it was made: here one release a week. */
const madeIn = (week) => { let ms = Date.UTC(2026, 0, 5) + week * 7 * 86_400_000, time = ''; for (let i = 0; i < 10; i++) { time = '0123456789abcdefghjkmnpqrstvwxyz'[ms % 32] + time; ms = Math.floor(ms / 32); } return `${time}0000000000000${String(week).padStart(3, '0')}`; };
const release = (week, number, title, status, kind = 'roadmap') => ({ id: madeIn(week), number, title, status, release_kind: kind, colour: kind === 'hotfix' ? 'red' : 'blue', released_at: status === 'released' ? new Date(Date.UTC(2026, 0, 5) + (week * 7 + 5) * 86_400_000).toISOString() : null });
const RELEASES = [
    ...Array.from({ length: 18 }, (_, i) => release(i + 1, `2026.${i + 1}`, ['The checkout keeps what was typed', 'Mails say when an order is ready', 'The first catalogue'][i % 3], 'released')),
    ...PLANS.map((title, i) => release(i + 21, `2027.${i + 1}`, title, i === 0 ? 'active' : i === 1 ? 'review' : 'accepted')),
    release(20, '2026.18.1', 'The total in the mail is not the one on the checkout page', 'active', 'hotfix'),
];
// Tynn sends them by a counter that every repository has of its own, and the hotfixes too: so the list is not in the order of time.
const SENT = [...RELEASES.filter((r) => r.release_kind === 'hotfix'), ...RELEASES.filter((r, i) => r.release_kind !== 'hotfix' && i % 3 === 0), ...RELEASES.filter((r, i) => r.release_kind !== 'hotfix' && i % 3 !== 0)];
const LAST_OUT = RELEASES[17].id, PHONE = RELEASES[19].id;
const OF = { proposed: 112, ready: 14, running: 4, awaiting_review: 6, blocked: 2, accepted: 9 };
const WORDS = ['The basket says when the discount begins', 'Supplier prices are read again when an import was cut off in its middle', 'A print of the order for the workshop', 'Search of the catalogue finds two words', 'The address is kept for the next order', 'Say on the order page when the workshop is closed', 'A refund goes back to the card it was paid with'];
const LABEL = { proposed: 'Proposed', ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', blocked: 'Blocked', accepted: 'Accepted' };
let number = 400;
const CARDS = Object.entries(OF).flatMap(([state, count]) => Array.from({ length: count }, (_, i) => {
    number -= 1;
    const of = RELEASES[18 + (i % 9)];
    return {
        id: `s-${number}`, number, slug: `slice-${number}`, title: WORDS[i % WORDS.length], state, state_label: LABEL[state], kind: 'slice', url: `https://tynn.ai/p/shop/slices/${number}`, repo: REPOS[i % REPOS.length].id,
        release: { id: of.id, number: of.number, kind: of.release_kind, colour: of.colour }, hotfix: of.release_kind === 'hotfix', holder: state === 'running' ? { type: 'agent', id: 'g-1', name: 'storefront-checkout' } : null, age_hours: state === 'running' ? 7 + i : null,
        attempts: 1, evidence: { pr: null, merged: false, gate: false, review: false }, blocked_reason: state === 'blocked' ? 'Waits for the answer of the payment provider' : null, pr_url: null, accepted_at: null, updated_at: new Date().toISOString(),
    };
}));
const read = [];
function board(repo, query) {
    read.push(`${repo ?? 'all'} ${query.get('release') ?? 'every'}`);
    const shown = CARDS.filter((c) => (repo === null || c.repo === repo) && (!query.get('release') || c.release.id === query.get('release'))), at = (state) => shown.filter((c) => c.state === state);
    const counted = ['running', 'awaiting_review', 'blocked'], named = REPOS.find((r) => r.id === repo);
    return {
        schema: 'board.v1', project_id: PROJECT, repository_id: repo, cursor: 'b-1', columns: Object.keys(OF).filter((s) => s !== 'proposed').map((key) => ({ key, label: LABEL[key], count: at(key).length, counted: counted.includes(key), items: at(key) })),
        proposed: { count: at('proposed').length, items: at('proposed') }, claims: { mode: 'optional', policy: 'any', can_assign: true }, repository: named ? { ...named, rules_url: null } : null,
        wip: { count: 12, limit: repo === null ? null : 6, per_agent: null, counts: counted }, next: repo === null ? null : at('ready')[0] ?? null, pull_url: repo === null ? null : 'https://tynn.ai/p/shop/board/pull',
    };
}
function tynn(path, query) {
    const one = /^[/]repos[/]([^/]+)[/]board$/.exec(path), slice = /^[/]slices[/](s-[0-9]+)$/.exec(path);
    if (path === '/board') return board(null, query);
    if (one) return board(one[1], query);
    if (path === '/releases') { const from = query.get('cursor') === 'two' ? 20 : 0; return { ok: true, type: 'release.list', version: '1', meta: { count: 20 }, data: SENT.slice(from, from + 20), ...(from === 0 ? { paging: { next: 'two' } } : {}) }; }
    if (path === '/home' && query.get('section') === 'details') return { project_id: PROJECT, section: 'details', dashboard: null, details: { can_edit: false, identity: {}, repositories: REPOS.map((r) => ({ id: r.id, url: `https://github.com/${r.name}` })) } };
    if (slice) { const c = CARDS.find((x) => x.id === slice[1]); return { schema: 'slice.v1', slice: { ...c, description: 'Seen in the shop this week.', acceptance_criteria: ['The person sees it without asking'], tasks: [], runs: [], evidence: [], history: [], revision: 1, release_id: c.release.id } }; }
    return undefined;
}

const h = makeHome('tynn-board');
let app = null, stand = null;
setTimeout(() => { check(false, 'the-12-min-cap'); void finish(); }, 12 * 60_000).unref();
let ending = false;
async function finish() {
    if (ending) return;
    ending = true;
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-tynn-board.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    for (const pid of [app?.child?.pid, hostPid(h)].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    try { stand?.close(); } catch { /* gone */ }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### tynn-board=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

try {
    seedLivedIn(h);
    stand = await standInTynn(h, tynn);
    const screen = screenFor(1920, 1080);
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'tynn-board' });
    const { cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label: 'tynn-board' });
    const callsIn = (at) => async (fn, ...args) => {
        const f = await callFunction((method, params) => at.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    const page = callsIn(cdp);
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const sized = sizer({ page: { send: (method, params) => cdp.send(method, params), evaluate: page }, main: { evaluate: callsIn(inspector) }, screen });
    const has = (selector) => page((s) => document.querySelector(s) !== null, selector);
    const there = async (selector, ms = 20_000) => { if (!(await until(() => has(selector), ms, 100))) throw new Error(`${selector} did not come`); };
    const mouse = (type, at, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mousePressed' || type === 'mouseReleased' ? 'left' : 'none', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0, ...more });
    /** A real click in the middle of it (of the one that says `words`), once nothing covers it there. */
    async function press(selector, words = null) {
        const at = await until(() => page((s, w) => {
            const el = [...document.querySelectorAll(s)].filter((x) => w === null || x.textContent.trim() === w).at(-1);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector, words), 15_000, 100);
        if (!at) throw new Error(`${selector}${words === null ? '' : ` "${words}"`} cannot be clicked`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, at);
        await sleep(250);
    }
    const key = async (name, code, many = 1) => { for (let i = 0; i < many; i++) { for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); await sleep(60); } };
    const write = async (words) => { await cdp.send('Input.insertText', { text: words }); await sleep(200); };
    async function look(to) {
        await page((theme) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: theme }).then(() => true), to);
        if (!(await until(() => page((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000, 100))) throw new Error(`the ${to} look did not come`);
    }
    async function picture(name) {
        await sleep(350);
        const s = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
        if (s.error || !s.result?.data) throw new Error(`no picture: ${JSON.stringify(s.error)}`);
        writeFileSync(join(OUT, `${name}.jpg`), Buffer.from(s.result.data, 'base64'));
    }
    const both = async (name) => { for (const to of ['dark', 'light']) { await look(to); await picture(`${name}-${to}`); } };
    /** Every column, how far its cards are scrolled and where its header stands, and how far the row itself is. */
    const stands = () => page(() => {
        const row = document.querySelector('[data-tynn-lanes]');
        return { row: [row.scrollTop, Math.round(row.scrollLeft)], tab: document.querySelector('[data-tynn-board="pull"]').scrollTop, columns: Object.fromEntries([...row.querySelectorAll(':scope > [data-tynn-column]')].map((c) => {
            const list = c.querySelector('[data-tynn-column-cards]');
            return [c.getAttribute('data-tynn-column'), { at: Math.round(list?.scrollTop ?? -1), room: list ? list.scrollHeight - list.clientHeight : -1, top: Math.round(c.querySelector('h3').getBoundingClientRect().top) }];
        })) };
    });
    /** The card at the top of a column and how far down it begins: what a person sees of its place, also when the cards are wider or narrower. */
    const topCard = (selector) => page((s) => {
        const list = document.querySelector(s), l = list.getBoundingClientRect(), c = [...list.querySelectorAll('[data-tynn-card]')].find((el) => el.getBoundingClientRect().bottom > l.top + 12);
        return c ? { card: c.getAttribute('data-tynn-card'), down: Math.round(c.getBoundingClientRect().top - l.top) } : null;
    }, selector);
    const middle = (selector) => page((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: Math.min(innerHeight - 20, b.top + b.height / 2) }; }, selector);
    const PROPOSED = '[data-tynn-column="proposed"] [data-tynn-column-cards]';
    /** Is the card seen whole in its column, and is it itself that is seen there? */
    const whole = (id) => page((card) => {
        const el = document.querySelector(`[data-tynn-card="${card}"]`), b = el.getBoundingClientRect(), l = (el.closest('[data-tynn-column-cards]') ?? document.querySelector('[data-tynn-lanes]')).getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.bottom - 6);
        return { ok: b.top >= l.top - 1 && b.bottom <= Math.min(l.bottom, innerHeight) + 1 && Boolean(hit && el.contains(hit)), card: [Math.round(b.top), Math.round(b.bottom)], list: [Math.round(l.top), Math.round(l.bottom)] };
    }, id);
    const bar = () => page(() => ({ repo: [...document.querySelectorAll('[data-tynn-repo-pick][aria-pressed="true"]')].map((b) => b.textContent.trim()).join(), release: document.querySelector('[data-release-picker] input')?.value ?? null, cards: document.querySelectorAll('[data-tynn-card]').length }));
    /** Where everything in the bar, and each column, stands. */
    const places = () => page(() => Object.fromEntries([...document.querySelectorAll('[data-tynn-bar] button, [data-tynn-bar] input, [data-tynn-lanes], [data-tynn-lanes] > [data-tynn-column]')].map((el, i) => {
        const r = el.getBoundingClientRect(), name = el.hasAttribute('data-tynn-pull-next') ? 'next' : el.hasAttribute('data-tynn-release-edit') ? 'edit' : el.hasAttribute('data-tynn-lanes') ? 'columns' : el.getAttribute('data-tynn-column') ?? el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24);
        return [`${i} ${name}`, [r.left, r.top, r.width].map(Math.round).join()];
    })));
    const options = () => page(() => [...document.querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent.trim()));
    const openBoard = async () => {
        await page((to) => { window.location.hash = to; return true; }, `#genie://workspace/${SHOP}?view=tynn`);
        await there('[data-tynn-tab]', 60_000);
        await press('[data-tynn-section="board"]');
        await there('[data-tynn-lanes]', 30_000);
    };

    await sized(1440, 900);
    if (!(await until(() => page((name) => window.genieTest.features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null), ''), 60_000, 500))) throw new Error('Genie was not signed in to the stand-in Tynn');
    await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    await openBoard();
    for (const width of [1440, 480]) {
        const at = `${width}`, wide = width === 1440;
        await sized(width, 900);
        await sleep(700);
        // ── THE COLUMNS ──
        if (await has('[data-tynn-proposed-toggle][aria-expanded="false"]')) await press('[data-tynn-proposed-toggle]');
        await there(PROPOSED);
        const before = await stands();
        check(before.columns.proposed.room > 3000, `S0-${at}-Proposed-has-more-than-fits`, before);
        await mouse('mouseMoved', await middle(PROPOSED));
        for (let i = 0; i < 5; i++) await mouse('mouseWheel', await middle(PROPOSED), { deltaX: 0, deltaY: 260 });
        await sleep(600);
        const after = await stands(), moved = Object.keys(after.columns).filter((k) => after.columns[k].at !== before.columns[k].at), shifted = Object.keys(after.columns).filter((k) => after.columns[k].top !== before.columns[k].top);
        check(moved.join() === 'proposed' && after.columns.proposed.at > 900 && shifted.length === 0 && after.row[0] === 0 && after.tab === before.tab, `S1-${at}-the-wheel-moves-that-column-alone`, { moved, shifted, at: after.columns.proposed.at, row: after.row, tab: [before.tab, after.tab] });
        await both(`${at}-column-scrolled`);
        // A Slice opened and closed beside it, and the board read again.
        const seen = await page((s) => { const l = document.querySelector(s).getBoundingClientRect(); return [...document.querySelectorAll(`${s} [data-tynn-open]`)].find((b) => { const r = b.getBoundingClientRect(); return r.top > l.top + 40 && r.bottom < Math.min(l.bottom, innerHeight) - 40; }).getAttribute('data-tynn-open'); }, PROPOSED);
        const kept = await topCard(PROPOSED), same = (now) => now?.card === kept.card && Math.abs(now.down - kept.down) <= 2;
        await press(`[data-tynn-open="${seen}"]`);
        await there(`[data-tynn-detail="${seen}"]`);
        await sleep(400);
        const opened = await topCard(PROPOSED), panel = await page(() => { const p = document.querySelector('[data-tynn-detail]').getBoundingClientRect(), t = document.querySelector('[data-tynn-tab]').getBoundingClientRect(); return { inside: p.left >= t.left - 1 && p.right <= t.right + 1, wide: Math.round(p.width), tab: Math.round(t.width) }; });
        await both(`${at}-slice-open`);
        check(panel.inside && panel.wide >= panel.tab - 1, `S6-${at}-the-open-Slice-is-whole`, panel);
        const inside = await page(() => document.activeElement !== null && document.activeElement.closest('[data-tynn-detail]') !== null);
        await press('[data-tynn-detail] [data-tynn-detail-close]');
        await until(async () => !(await has('[data-tynn-detail]')), 10_000, 100);
        await sleep(400);
        const returned = await page(() => document.activeElement?.getAttribute('data-tynn-open') ?? document.activeElement?.tagName);
        check(inside && returned === seen, `F1-${at}-the-focus-goes-to-the-Slice-and-back`, { inside, returned, seen });
        const closed = await topCard(PROPOSED), reads = read.length;
        await press('[data-tynn-refresh]');
        await until(() => read.length > reads, 10_000, 100);
        await sleep(500);
        const again = await topCard(PROPOSED);
        check(opened?.card === kept.card && same(closed) && same(again), `S4-${at}-a-column-keeps-its-place`, { kept, opened, closed, again });
        // The keyboard.
        await page((s) => { const list = document.querySelector(s); list.scrollTop = 0; list.focus(); return true; }, PROPOSED);
        await key('PageDown', 34, 2); await sleep(500);
        const paged = (await stands()).columns.proposed.at;
        await key('End', 35); await sleep(900);
        const last = CARDS.filter((c) => c.state === 'proposed').at(-1).id, end = await stands();
        check(paged > 300 && end.columns.proposed.at >= end.columns.proposed.room - 1, `S3-${at}-the-keyboard-scrolls-it`, { paged, end: end.columns.proposed });
        const lastSeen = await whole(last);
        check(lastSeen.ok, `S2-${at}-its-last-card-is-seen-whole`, lastSeen);
        await both(`${at}-last-card`);
        await page((s) => { document.querySelector(s).scrollTop = 0; return true; }, PROPOSED);
        await page((id) => { document.querySelector(`[data-tynn-open="${id}"]`).focus(); return true; }, CARDS.filter((c) => c.state === 'proposed')[40].id);
        await sleep(400);
        check((await page((id) => { const el = document.querySelector(`[data-tynn-open="${id}"]`), b = el.getBoundingClientRect(), l = el.closest('[data-tynn-column-cards]')?.getBoundingClientRect(); return Boolean(l) && b.top >= l.top && b.bottom <= l.bottom; }, CARDS.filter((c) => c.state === 'proposed')[40].id)), `S3b-${at}-a-card-with-the-focus-comes-into-view`);
        await page((s) => { document.querySelector(s).scrollTop = 0; return true; }, PROPOSED);
        // Sideways, from column to column.
        await mouse('mouseMoved', await middle(PROPOSED));
        for (let i = 0; i < 3; i++) await mouse('mouseWheel', await middle('[data-tynn-lanes]'), { deltaX: 300, deltaY: 0 });
        await sleep(800);
        const side = await page(() => { const r = document.querySelector('[data-tynn-lanes]'), L = r.getBoundingClientRect(); return { left: Math.round(r.scrollLeft), room: r.scrollWidth - r.clientWidth, cut: [...r.querySelectorAll(':scope > [data-tynn-column]')].filter((c) => { const b = c.getBoundingClientRect(), s = Math.min(b.right, L.right) - Math.max(b.left, L.left); return s > 2 && s < b.width - 2; }).map((c) => c.getAttribute('data-tynn-column')) }; });
        check((side.room <= 2 || side.left > 100) && side.cut.length === 0, `S5-${at}-sideways-it-goes-from-column-to-column`, side);
        if (!wide) await both(`${at}-sideways`);
        await page(() => { document.querySelector('[data-tynn-lanes]').scrollLeft = 0; return true; });

        // ── THE PICKERS ──
        await both(`${at}-nothing-chosen`);
        const fits = await page(() => { const b = document.querySelector('[data-tynn-board="pull"]').getBoundingClientRect(); return [...document.querySelectorAll('[data-tynn-repo-picker], [data-release-picker], [data-include-shipped], [data-tynn-lens], [data-tynn-refresh]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width < 8 || r.left < b.left - 1 || r.right > b.right + 1; }).map((el) => el.outerHTML.slice(0, 90)); });
        check(fits.length === 0, `P0-${at}-everything-in-the-bar-is-whole`, fits);
        await press('[data-release-picker] input');
        const plain = await options();
        check(plain.length === 10 && plain[0] === 'All releases' && plain[1].startsWith('Hotfix v2026.18.1 — ') && plain.slice(2).every((o, i) => o.startsWith(`v2027.${8 - i} `)) && !plain.some((o) => /^v2026[.]/.test(o)), `P2a-${at}-open-and-shipped-ones-are-left-out`, plain);
        await both(`${at}-release-list`);
        await press('[data-release-picker] input');
        await write('phone');
        const found = await options();
        check(found.join() === 'v2027.2 — Order history on a phone', `P2b-${at}-a-search-narrows-it`, found);
        const drawn = await page(() => [...document.querySelectorAll('[role="option"]')].map((o) => o.innerText.trim()));
        check(drawn.join('|') === 'v2027.2 — Order history on a phone', `P2f-${at}-a-hit-reads-as-one-line-of-text`, drawn);
        await picture(`${at}-release-search-light`);
        await write('zzz');
        check(await page(() => document.querySelector('[role="listbox"]')?.textContent === 'No release matches.'), `P2c-${at}-no-hit-says-so`);
        await picture(`${at}-release-no-hit-light`);
        await key('Escape', 27);
        await press('[data-tynn-lens="all"]');
        check((await bar()).release === 'All releases', `P2d-${at}-left-without-choosing-it-is-as-it-was`, await bar());
        await press('[data-include-shipped] label, [data-include-shipped] [role="checkbox"]');
        // Proposed as most people have it, a narrow strip, before a release is chosen that has nothing on the board.
        if (await has('[data-tynn-proposed-toggle][aria-expanded="true"]')) await press('[data-tynn-proposed-toggle]');
        await page(() => { document.activeElement?.blur(); return true; });
        await sleep(400);
        const strip = await places();
        await press('[data-release-picker] input');
        const all = await options();
        check(all.length === 28 && all.slice(10).every((o, i) => o.startsWith(`v2026.${18 - i} `)), `P2e-${at}-include-shipped-adds-them-the-last-one-out-first`, `${all.length}: ${all.slice(9).join(' | ')}`);
        await both(`${at}-release-list-with-shipped`);
        // A release shipped long ago: Tynn has nothing of it on the board any more, and the board says why.
        await press('[role="listbox"] [role="option"]', all[10]);
        await until(() => read.at(-1) === `all ${LAST_OUT}`, 10_000, 100);
        await sleep(400);
        const emptied = await places(), went = Object.keys({ ...strip, ...emptied }).filter((k) => strip[k] !== emptied[k]);
        check(Object.keys(strip).length > 14 && went.length === 0, `P7-${at}-a-release-that-empties-the-board-moves-no-column`, { moved: went.map((k) => [k, strip[k], emptied[k]]), of: Object.keys(strip).length });
        const long = await page(() => ({ cards: document.querySelectorAll('[data-tynn-card]').length, head: document.querySelector('[data-tynn-column="accepted"] h3')?.innerText.split(/[^!-~]+/).join(' '), empty: document.querySelector('[data-tynn-empty="accepted"]')?.textContent ?? null }));
        check(read.at(-1) === `all ${LAST_OUT}` && long.cards === 0 && /last 14 days/.test(long.head) && long.empty === 'No Slice of this release was accepted in the last 14 days', `P5-${at}-a-shipped-release-says-why-it-is-empty`, long);
        await page(() => { const r = document.querySelector('[data-tynn-lanes]'); r.scrollLeft = r.scrollWidth; return true; });
        await both(`${at}-shipped-release`);
        await page(() => { document.querySelector('[data-tynn-lanes]').scrollLeft = 0; return true; });
        const pick = async (words, asked) => { await press('[data-release-picker] input'); await press('[role="listbox"] [role="option"]', words); await until(() => read.at(-1) === asked, 10_000, 100); };
        const settled = async () => {
            await sleep(400);
            if (await has('[data-tynn-proposed-toggle][aria-expanded="false"]')) await press('[data-tynn-proposed-toggle]');
            await page(() => { document.activeElement?.blur(); return true; });
            await sleep(400);
            return places();
        };
        // The field still has the focus from the choice before: pressed again, it offers all of them.
        const focused = await page(() => document.activeElement === document.querySelector('[data-release-picker] input'));
        await pick('All releases', 'all every');
        check(focused && read.at(-1) === 'all every', `P6-${at}-pressed-again-right-after-a-choice-it-offers-all`, { focused, read: read.at(-1) });
        for (const repo of ['all', 'repo-2']) {
            await press(`[data-tynn-repo-pick="${repo}"]`);
            await until(() => read.at(-1) === `${repo} every`, 10_000, 100);
            const stood = await settled();
            await pick('v2027.2 — Order history on a phone', `${repo} ${PHONE}`);
            const stand = await settled(), moved = Object.keys({ ...stood, ...stand }).filter((k) => stood[k] !== stand[k]), tall = await page(() => Math.round(document.querySelector('[data-tynn-bar]').getBoundingClientRect().height));
            check(Object.keys(stood).length > 15 && moved.length === 0, `P4-${at}-${repo}-nothing-moves-when-a-release-is-chosen`, { bar: tall, moved: moved.map((k) => [k, stood[k], stand[k]]), of: Object.keys(stood).length });
            if (repo === 'all') await pick('All releases', 'all every');
        }
        const wanted = CARDS.filter((c) => c.repo === 'repo-2' && c.release.id === PHONE && c.state !== 'proposed').length;
        await until(async () => read.at(-1) === `repo-2 ${PHONE}` && (await has('[data-tynn-lanes]')), 10_000, 100);
        await sleep(500);
        const chosen = await bar();
        check(read.at(-1) === `repo-2 ${PHONE}` && chosen.repo === 'supplier-price-import' && chosen.release === 'v2027.2 — Order history on a phone' && chosen.cards >= wanted, `P1-${at}-both-together`, { read: read.at(-1), ...chosen, wanted });
        await both(`${at}-both-chosen`);
        await press('[data-tynn-section="issues"]');
        await sleep(500);
        await press('[data-tynn-section="board"]');
        await there('[data-tynn-repo-pick="repo-2"][aria-pressed="true"]');
        const back = await bar();
        await cdp.send('Page.reload');
        await sleep(1500);
        await waitForPageProbe(cdp);
        await openBoard();
        await there('[data-tynn-repo-pick="repo-2"][aria-pressed="true"]');
        await until(async () => (await bar()).release === chosen.release, 10_000, 100);
        const anew = await bar();
        check([back, anew].every((b) => b.repo === chosen.repo && b.release === chosen.release), `P3-${at}-there-again-after-another-page-and-a-new-window`, { back, anew });
        await pick('All releases', 'repo-2 every');
        await press('[data-tynn-repo-pick="all"]');
        await until(() => read.at(-1) === 'all every', 10_000, 100);
        check(read.at(-1) === 'all every' && (await bar()).release === 'All releases', `P1b-${at}-each-undone`, { read: read.at(-1), ...(await bar()) });
        // The Home of the tab has the same picker.
        await press('[data-tynn-section="home"]');
        await there('[data-home-release] [data-release-picker]');
        await press('[data-home-release] [data-release-picker] input');
        const home = await until(async () => { const o = await options(); return o.join() === all.slice(1).join() ? o : null; }, 10_000, 100) || (await options());
        check(home.join() === all.slice(1).join(), `H1-${at}-the-Home-offers-the-same-in-the-same-order`, home);
        await both(`${at}-home`);
        await key('Escape', 27);
        await press('[data-include-shipped] label, [data-include-shipped] [role="checkbox"]');
        await press('[data-tynn-section="board"]');
        await there('[data-tynn-lanes]');
    }
    const widths = sized.said();
    check(widths.ok, 'real-widths', widths.words);
    console.log(`the stand-in Tynn did not know: ${JSON.stringify([...new Set(stand.asked)])}`);
} catch (error) {
    check(false, 'it-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
