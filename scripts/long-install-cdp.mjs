#!/usr/bin/env node
/**
 * Tynn #1369: a long install does not hold up the other buttons of the same window; what must wait says for what, and is taken back.
 * Two real Genies over the relay, on a TEST MACHINE only. Node's download is real, and held on the line until the row lets it.
 *   node scripts/long-install-cdp.mjs <out>
 * One state a picture:
 *   r1 "Make default" is refused     r2 a removal is refused: each at three widths, over the page, and no row below moves
 *   1 Node installs     2 a site started meanwhile in the same window runs     3 the removal of another Node waits, with Cancel
 *   4 the same, seen from another machine     5 cancelled there: that Node is still here     6 the install is over
 *   5e another Node is made the default meanwhile: a window opened during its wait says for what, at the button, with Cancel
 *   (4b: both windows show the same time, though one of them has been on another page)
 *   7 the Playwright browsers install, their download held     7b the same card in a window 1024 wide: step, time and Stop
 *   8 stopped: its program is gone, and nothing of it is left
 * `### long-install <check>=PASS|FAIL`, then `### long-install=`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { click, has, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/long-install');
/** A Node Genie lists as its own, of a line it installs nothing beside. */
const OTHER = '20.11.0', SITE = 'tracker.gen';
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### long-install ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### long-install=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

// THE LINE TO nodejs.org, and to the browsers' download: open, or held from the press until it is let. npm's registry is open: its small
// package brings the program that downloads. Every other place outside is refused, as in every row.
const HELD = ['nodejs.org', 'cdn.playwright.dev'];
// Which Node versions there are is read from the second one as well (Tynn #984): without it there is none to install.
const OPEN = ['registry.npmjs.org', 'raw.githubusercontent.com'];
process.env.GENIE_PLAYWRIGHT_AUTO_INSTALL = '0';
let held = false, waiting = 0, free = () => {};
let gate = Promise.resolve();
const hold = () => { held = true; gate = new Promise((done) => { free = () => { held = false; done(); }; }); };
const outside = async (host) => { if (OPEN.includes(host)) return true; if (!HELD.includes(host)) return false; if (held) { waiting += 1; await gate; } return true; };

const server = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>tracker</title><p>tracker</p>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r)); server.unref();

const go = async (p, route) => { await closeWhatsNew((e) => p.evaluate(e)); await p.evaluate((r) => { window.location.hash = r; return true; }, `#${route}`); };
const ROW = `[data-node-version="${OTHER}"]`, REMOVE = `${ROW} button[aria-label^="Remove"]`;
/** What the Toolchain page shows of Node. */
const node = (p) => p.evaluate((row) => {
    const li = document.querySelector(row), wait = li?.querySelector('[data-remove-waits]');
    return { step: document.querySelector('[data-tool-card="node"] [data-card-progress]')?.textContent ?? null, waits: wait?.textContent ?? null, way: wait?.querySelector('[data-work-let-go]')?.textContent ?? null,
        row: li?.textContent ?? null, here: [...document.querySelectorAll('[data-node-version]')].map((e) => e.getAttribute('data-node-version')), git: document.querySelector('[data-tool-card="git"] button[data-action]')?.disabled ?? null };
}, ROW);
let viewer = null;
/** As rowsAt, in both windows: nothing moves in either when a wait begins or ends (Tynn #1285). */
const still = async (name, was) => { const both = [live.host.page, viewer], now = await Promise.all(both.map(rowsAt)), wide = await Promise.all(both.map(async (p) => [await p.evaluate(() => window.innerWidth), await rowWide(p)])); check(was.every((one) => Object.keys(one).length > 1) && JSON.stringify(now) === JSON.stringify(was), name, words({ was, now, wide })); };
const nodeIs = (p, is, ms) => until(async () => { const s = await node(p); return is(s) ? s : null; }, ms, 150);
const site = (p) => p.evaluate((host) => { const li = [...document.querySelectorAll('[data-site]')].find((e) => e.textContent.includes(host)); return li ? { id: li.getAttribute('data-site'), status: li.querySelector('[data-site-status]')?.getAttribute('data-site-status') ?? null, start: li.querySelector('[data-site-action="start"]') !== null } : null; }, SITE);
const siteIs = (p, is, ms) => until(async () => { const s = await site(p); return s !== null && is(s) ? s : null; }, ms, 100);
const panelOf = (key) => `[data-toolchain-panel="${key}"]`;
/** Every tool's card. In a window this wide an open tool stands in their place, and "All tools" brings them back (Tynn #1062). */
const cards = async (p) => !(await has(p, '[data-panel-close]', 500)) || (await click(p, '[data-panel-close]') && await until(async () => !(await has(p, '[data-panel-close]', 100)), 5_000, 100));
const tool = async (p, key) => await has(p, panelOf(key), 500) || (await cards(p) && await click(p, `[data-select-tool="${key}"]`) && await has(p, panelOf(key)));
const panel = async (p) => { await go(p, 'genie://settings/toolchain'); return await has(p, '[data-select-tool="node"]', 180_000) && await tool(p, 'node'); };
/** The programs that install browsers from this row's own Genie: the installer, and what it started. */
let home = '';
const programs = () => {
    const all = WIN ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 26 })
        : spawnSync('ps', ['-eo', 'args', '-ww'], { encoding: 'utf8', maxBuffer: 2 ** 26 });
    if (all.status !== 0) throw new Error(`the process list was not read: ${all.stderr}`);
    const cli = join(home, 'genie2-toolchain', 'playwright', 'cli').toLowerCase();
    return all.stdout.split('\n').map((line) => line.trim()).filter((line) => line.toLowerCase().includes(cli) && /cli[.]js"? install|oopDownload/.test(line));
};
/** What there is of the browsers on this Genie's disk. */
const browsers = () => { const at = join(home, 'genie2-toolchain', 'playwright'), list = (d) => { try { return readdirSync(join(at, d)); } catch { return []; } }; return { browsers: list('browsers').filter((n) => !n.startsWith('.removing')), downloads: existsSync(join(at, '.downloads')), counted: existsSync(join(at, 'sets.json')) }; };
const PLAY = '[data-tool-card="playwright"]', STOP = `${PLAY} [data-work-let-go="work.end"]`;
const play = (p) => p.evaluate((card, stop) => ({ step: document.querySelector(`${card} [data-card-progress]`)?.textContent ?? null, stop: document.querySelector(stop)?.textContent ?? null, why: document.querySelector('[data-playwright-refusal]')?.textContent ?? null }), PLAY, STOP);
const playIs = (p, is, ms) => until(async () => { const s = await play(p); return is(s) ? s : null; }, ms, 150);
/** NOTHING MOVES WHILE A TOOL IS AT WORK (Tynn #1522): where the rows of Node's panel stand, from its top; and how high each card is, at each width. */
const rowsAt = (p) => p.evaluate(() => { const top = document.querySelector('[data-toolchain-panel="node"]')?.getBoundingClientRect().top ?? 0; return Object.fromEntries([...document.querySelectorAll('[data-toolchain-panel="node"] :is([data-node-version],[data-install-another])')].map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute('data-node-version') ?? 'another', [Math.round(r.top - top), Math.round(r.height)]]; })); });
/** The same, from the top of the window: also what pushes the whole panel down is seen. */
const rowsOnPage = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-toolchain-panel="node"] :is([data-node-version],[data-node-system-row],[data-install-another])')].map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute('data-node-version') ?? (e.hasAttribute('data-node-system-row') ? 'system' : 'another'), [Math.round(r.top), Math.round(r.height)]]; })));
const WIDTHS = [[1440, 900], [1024, 768], [480, 900]];
const highs = async (p, name, at = null) => {
    const was = await sizeOf(p), all = {};
    for (const [w, h] of WIDTHS) {
        await p.size(w, h); await until(() => p.evaluate((x) => window.innerWidth === x, w), 5_000, 100); await inView(p, PLAY);
        all[w] = at === null ? await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-tool-card]')].map((e) => [e.getAttribute('data-tool-card'), Math.round(e.getBoundingClientRect().height)])))
            : await p.evaluate((card, sel) => { const of = document.querySelector(card)?.getBoundingClientRect(), r = document.querySelector(sel)?.getBoundingClientRect(); return of && r ? [r.left - of.left, r.right - of.left].map(Math.round) : null; }, PLAY, at);
        if (name) await p.shot(join(OUT, `${name}-${w}.png`));
    }
    await sizeBack(p, was);
    return all;
};
/** The size a window had, and the page as wide in it as it was then: the page lays itself out after its window, and one covered before that keeps the narrow rows. */
const pageWide = (p) => p.evaluate(() => Math.round(document.querySelector('[data-settings-toolchain]')?.getBoundingClientRect().width ?? 0));
const wideAt = new Map();
const sizeOf = async (p) => { const at = await p.evaluate(() => [window.innerWidth, window.innerHeight]); const w = await pageWide(p); wideAt.set(p, w); if (w === 0) check(false, 'the-page-s-width-can-be-read'); return at; };
const sizeBack = async (p, was) => {
    await p.size(...was);
    const back = await until(async () => await p.evaluate((x) => window.innerWidth === x, was[0]) && await pageWide(p) === wideAt.get(p), 5_000, 100);
    if (!back) check(false, 'the-page-is-as-wide-again-as-before', words({ was: wideAt.get(p), now: await pageWide(p) }));
};
const rowWide = (p) => p.evaluate((row) => Math.round(document.querySelector(row)?.getBoundingClientRect().width ?? 0), ROW);
/** The row of that version at each width (a cut line would be 12 px more; letters reach 2 px out of their line): how high it is, where Remove is, and, while it waits, whether the words and Cancel are whole and inside it. */
const waitRow = async (p, name) => {
    const was = await sizeOf(p), all = {};
    for (const [w, h] of WIDTHS) {
        await p.size(w, h); await until(() => p.evaluate((x) => window.innerWidth === x, w), 5_000, 100); await inView(p, ROW);
        all[w] = await p.evaluate((row, remove) => {
            const li = document.querySelector(row), of = li?.getBoundingClientRect(); if (!of || of.height === 0) return null;
            const at = (e) => { const r = e?.getBoundingClientRect(); return r && r.width > 0 ? [r.left - of.left, r.top - of.top, r.right - of.left, r.bottom - of.top].map(Math.round) : null; };
            const line = li.querySelector('[data-remove-waits]'), says = line && [...line.querySelectorAll('span')].find((e) => /^Waits for/.test(e.textContent));
            return { high: Math.round(of.height), wide: Math.round(of.width), remove: at(document.querySelector(remove)), cancel: at(line?.querySelector('[data-work-let-go]')), words: at(says), whole: says ? says.scrollHeight < says.clientHeight + 6 && says.scrollWidth <= says.clientWidth : null, tall: says ? [says.scrollHeight, says.clientHeight] : null };
        }, ROW, REMOVE);
        if (name) await p.shot(join(OUT, `${name}-${w}.png`));
    }
    await sizeBack(p, was);
    return all;
};
/** As high as before, words and Cancel whole and in it, and Cancel not where Remove was: a second press of a double click must not take it back. */
const roomIn = (was, now) => WIDTHS.every(([w]) => { const a = was[w], b = now[w], inside = (r) => r !== null && r[0] >= 0 && r[1] >= 0 && r[2] <= b.wide && r[3] <= b.high; return a?.remove && b && a.high === b.high && inside(b.cancel) && inside(b.words) && b.whole === true && (b.cancel[2] <= a.remove[0] || b.cancel[0] >= a.remove[2]); });
const inView = (p, selector) => p.evaluate(async (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return true; }, selector);

try {
    const g = live = await twoGenies({ out: OUT, say, outside, grant: { cap: 'control', scope: ['host:all'] }, host: { seed: ({ genieHome, workspace }) => {
        home = genieHome;
        writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'sample-project', sites: { trackeraaaaaaaa0: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'tracker', genName: SITE, hostPort: server.address().port } } }, null, 2));
        const file = join(genieHome, 'genie2-toolchain', 'node-versions', OTHER, ...(WIN ? ['node.exe'] : ['bin', 'node']));
        mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, '', { mode: 0o755 });
    } } });
    await g.host.start(); await g.viewer.start();
    const here = viewer = await g.connect(), there = g.host.page;
    await go(there, 'genie://hosting');
    // Its server is this row's own, so it is up from the start: stopped first.
    const up = await siteIs(there, (s) => s.status === 'running', 90_000);
    check(up !== null && await click(there, `[data-site="${up.id}"] [data-site-action="stop"]`), '0a-its-site-is-stopped', words(up ?? await site(there)));
    const before = await siteIs(there, (s) => s.start && s.status === 'stopped', 30_000);
    check(before !== null, '0-CONTROL-the-site-is-not-running', words(before ?? await site(there)));
    check(await panel(there) && await panel(here), '0b-node-s-panel-is-open-in-both');
    const rest = await nodeIs(there, (s) => s.here.includes(OTHER) && s.step === null, 120_000);
    if (!check(rest !== null, '0c-CONTROL-the-other-node-is-listed-and-nothing-runs', words(rest ?? await node(there)))) throw new Error('nothing to press');

    // TWO THAT ARE REFUSED: why lies over the page, names the version and stays until it is put away; no row moves as it comes or goes.
    const REFUSAL = '[data-version-refusals] [role="alert"]', PUT_AWAY = '[data-version-refusals] [data-action="version-refusal-dismiss"]', CHOOSE = `[data-make-default="node:${OTHER}"]`;
    const ask = (action) => there.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e?.message ?? e)), action);
    const isDefault = (yes) => until(async () => Boolean(await has(there, `[data-is-default="node:${OTHER}"]`, 100)) === yes, 15_000, 150);
    const refusal = () => there.evaluate((s) => {
        const all = [...document.querySelectorAll(s)], el = all[0];
        if (!el) return null;
        const b = el.getBoundingClientRect(), on = [[b.left + 3, b.top + 3], [b.right - 3, b.bottom - 3], [(b.left + b.right) / 2, (b.top + b.bottom) / 2]].map(([x, y]) => el.contains(document.elementFromPoint(x, y)));
        return { many: all.length, text: el.textContent.trim(), inside: b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight, onTop: on.every(Boolean), whole: el.scrollWidth <= el.clientWidth };
    }, REFUSAL);
    // What a person can press and it lies on: looked at every 6 px of it. And that it is at the bottom right of the page, not over the chat.
    const coversOf = () => there.evaluate((s) => {
        const el = document.querySelector(s), page = document.querySelector('[data-page-foot]')?.parentElement;
        if (!el || !page) return null;
        const r = el.getBoundingClientRect(), of = page.getBoundingClientRect(), under = new Set(); let points = 0;
        for (let x = r.left + 1; x < r.right; x += 6) for (let y = r.top + 1; y < r.bottom; y += 6) {
            points += 1;
            for (const e of document.elementsFromPoint(x, y)) { const press = e.closest('button, a[href], input, select, textarea, summary, [role="radio"], [role="button"]'); if (press && !el.contains(press) && !press.contains(el)) under.add(press.getAttribute('aria-label') ?? press.textContent.trim()); }
        }
        return { points, under: [...under], right: Math.round(of.right - r.right), bottom: Math.round(of.bottom - r.bottom), inPage: r.left >= of.left && r.right <= of.right && r.top >= of.top && r.bottom <= of.bottom };
    }, REFUSAL);
    const refusedAt = async (name, width, pressed, want) => {
        const as = `r-${name}-${width}`;
        check(pressed, `${as}-pressed`);
        const came = await until(refusal, 15_000, 100), during = await rowsOnPage(there);
        check(came?.many === 1 && came.text.includes(OTHER) && want.test(came.text) && came.inside && came.onTop && came.whole, `${as}-it-says-why-and-of-which-version-over-the-page`, words(came));
        const covers = await coversOf();
        check(covers !== null && covers.points > 100 && covers.under.length === 0 && covers.inPage && covers.right <= 24 && covers.bottom <= 24, `${as}-it-covers-nothing-to-press-and-is-at-the-bottom-right-of-the-page`, words(covers));
        await there.shot(join(OUT, `${as}.png`));
        await new Promise((r) => setTimeout(r, 2_000));
        check(await has(there, REFUSAL, 100), `${as}-it-stays-until-it-is-put-away`);
        check(await click(there, PUT_AWAY) && await until(async () => !(await has(there, REFUSAL, 100)), 5_000, 100), `${as}-put-away`);
        return during;
    };
    const FOLDER = join(home, 'genie2-toolchain', 'current', 'node'), size = await sizeOf(there);
    await uncover(g.host);
    check(!existsSync(FOLDER) && await isDefault(false), 'r0-CONTROL-no-node-is-the-default');
    for (const [width, height] of WIDTHS) {
        await there.size(width, height); await until(() => there.evaluate((w) => window.innerWidth === w, width), 5_000, 100); await inView(there, ROW);
        // A folder where the link goes: the link cannot be made, and that version stays in the list.
        mkdirSync(FOLDER, { recursive: true });
        const first = await rowsOnPage(there), during = await refusedAt('default', width, await click(there, CHOOSE), /was not made the default/), after = await rowsOnPage(there);
        check(Object.keys(first).length > 1 && words(during) === words(first) && words(after) === words(first), `r-default-${width}-no-row-moves`, words({ first, during, after }));
        rmSync(FOLDER, { recursive: true, force: true });
        // It became the default since the page read which is: Remove is still there to press, and the host refuses it.
        symlinkSync(join(home, 'genie2-toolchain', 'node-versions', OTHER), FOLDER, WIN ? 'junction' : 'dir');
        const was = await rowsOnPage(there), said = await refusedAt('remove', width, await click(there, REMOVE), /was not removed.*Choose another version first/s), gone = await rowsOnPage(there);
        check(Object.keys(was).length > 1 && words(said) === words(was) && words(gone) === words(was), `r-remove-${width}-no-row-moves`, words({ was, said, gone }));
        check(await ask({ kind: 'toolchain.setDefault', lang: 'node', version: null }) === 'ok' && await isDefault(false), `r-${width}-CONTROL-no-node-is-the-default-again`);
    }
    await sizeBack(there, size);
    // The other machine was told too; put away there, nothing lies over its rows below.
    await uncover(g.viewer, here);
    for (let left = 0; left < 4 && await has(here, PUT_AWAY, 500); left += 1) await click(here, PUT_AWAY);
    check(!(await has(here, REFUSAL, 500)), 'r9-put-away-on-the-other-machine-too');
    await uncover(g.host);

    // THE INSTALL, from the panel; its download is held on the line.
    const stood = await rowsAt(there);
    await uncover(g.host); const rowWas = await waitRow(there); await uncover(g.viewer, here); const rowWasHere = await waitRow(here);
    hold();
    await uncover(g.host);
    check(await click(there, '[data-node-install]'), '1a-install-pressed');
    const at = await nodeIs(there, (s) => s.step !== null, 30_000);
    check(at !== null && await until(() => waiting > 0, 60_000), '1-node-installs', words(at ?? await node(there)));
    await there.shot(join(OUT, '1-node-installs.png'));
    const stands = await rowsAt(there);
    check(Object.keys(stood).length > 1 && words(stands) === words(stood), '1b-nothing-in-its-panel-moved', words({ before: stood, now: stands }));

    // A SITE, in the same window.
    await go(there, 'genie://hosting');
    await siteIs(there, (s) => s.start, 20_000);
    const pressed = Date.now();
    check(await click(there, `[data-site="${before?.id}"] [data-site-action="start"]`), '2a-start-pressed');
    const runs = await siteIs(there, (s) => s.status === 'running', 30_000), took = Date.now() - pressed;
    check(runs !== null && held, '2-the-site-runs-while-the-install-still-waits-for-its-download', `${took} ms after the press; held: ${held}`);
    await there.shot(join(OUT, '2-a-site-started-meanwhile.png'));

    // THE REMOVAL OF THE OTHER NODE waits.
    await panel(there);
    await inView(there, ROW);
    // The window was on another page since: what was put away stays away, and nothing lies over the rows.
    check(!(await has(there, REFUSAL, 500)), '3z-what-was-put-away-did-not-come-back-with-the-page');
    const was3 = [await rowsAt(there), await rowsAt(here)];
    check(await click(there, REMOVE), '3a-remove-pressed');
    const waits = await nodeIs(there, (s) => s.waits !== null, 10_000);
    check(waits !== null && /Waits for the Node install/.test(waits.waits) && waits.way === 'Cancel' && waits.step !== null, '3-it-waits-says-for-what-and-can-be-taken-back', words(waits ?? await node(there)));
    await inView(there, ROW);
    await there.shot(join(OUT, '3-the-removal-waits.png'));
    const waitsAt = await rowsAt(there);
    check(words(waitsAt) === words(stood), '3b-nor-does-anything-when-one-waits', words({ before: stood, now: waitsAt }));
    const rowNow = await waitRow(there, '3-waits');
    check(roomIn(rowWas, rowNow), '3c-room-for-the-words-and-cancel-at-every-width', words({ was: rowWas, now: rowNow }));
    await uncover(g.viewer, here);
    const same = await nodeIs(here, (s) => s.waits !== null, 10_000);
    check(same !== null && /Waits for the Node install/.test(same.waits) && same.way === 'Cancel', '4-and-so-in-the-window-of-another-machine', words(same ?? await node(here)));
    await still('4a-no-row-moved-in-either-window-as-the-wait-began', was3);
    const times = await Promise.all([there, here].map((p) => p.evaluate(() => document.querySelector('[data-tool-card="node"] [data-card-elapsed]')?.textContent ?? null)));
    const [a, b] = times.map((t) => (t ?? '').split(':').reduce((sum, n) => sum * 60 + Number(n), 0));
    check(times.every(Boolean) && Math.min(a, b) >= 3 && Math.abs(a - b) <= 2, '4b-the-same-time-in-both-though-one-was-on-another-page', words(times));
    await inView(here, ROW);
    await here.shot(join(OUT, '4-seen-from-another-machine.png'));
    const rowHere = await waitRow(here, '4-waits-there');
    check(roomIn(rowWasHere, rowHere), '4c-and-so-where-nobody-pressed', words({ was: rowWasHere, now: rowHere }));
    await inView(here, ROW);
    check(await click(here, `${ROW} [data-work-let-go]`), '5a-cancel-pressed-there');
    const back = await nodeIs(there, (s) => s.waits === null && s.here.includes(OTHER) && !/Waiting|Removing|Not removed/.test(s.row ?? ''), 15_000);
    check(back !== null && back.step !== null && held, '5-taken-back-that-node-is-still-here-and-the-install-goes-on', words(back ?? await node(there)));
    await still('5h-nor-as-it-ended', was3);
    await uncover(g.host); await inView(there, ROW);
    await there.shot(join(OUT, '5-taken-back.png'));

    // A WINDOW OPENED DURING A WAIT says it too, at the button: nothing changes after it was drawn.
    const DEFAULT = `[data-make-default="node:${OTHER}"]`;
    const said = (p) => p.evaluate(() => { const all = [...document.querySelectorAll('[data-work-held]')]; return { says: all.map((e) => e.textContent), cancel: all[0]?.querySelector('[data-work-let-go="work.takeBack"]')?.textContent ?? null }; });
    await uncover(g.viewer, here);
    check(await click(here, DEFAULT), '5b-make-default-pressed-on-the-other-machine');
    const waiting5 = await until(async () => { const s = await said(here); return s.says.length > 0 ? s : null; }, 10_000, 150);
    check(waiting5 !== null && held, '5c-CONTROL-it-waits-there', words(waiting5));
    await uncover(g.host);
    await there.evaluate(() => { window.diesWithThisPage = true; });
    await there.send('Page.reload');
    const fresh = await until(() => there.evaluate(() => window.diesWithThisPage === undefined && document.readyState === 'complete').catch(() => false), 30_000, 250);
    check(fresh && await panel(there), '5d-the-host-s-own-window-is-opened-anew');
    const late5 = await until(async () => { const s = await said(there); return s.says.length > 0 ? s : null; }, 5_000, 150);
    check(late5?.says.length === 1 && late5.says[0] === 'Waits for the Node installCancel' && late5.cancel === 'Cancel' && held, '5e-a-window-opened-during-the-wait-says-for-what', words(late5 ?? await said(there)));
    await inView(there, DEFAULT);
    await there.shot(join(OUT, '5e-opened-during-the-wait.png'));
    // It stands in its row: at no width, on neither machine, does it lie over anything that can be pressed.
    for (const [who, p] of [['this-machine', there], ['another-machine', here]]) {
        // A covered window is not laid out anew at another width.
        await (p === there ? uncover(g.host) : uncover(g.viewer, here));
        const was = await sizeOf(p);
        for (const [name, width, height] of [['wide', ...was], ['narrow', 1024, 768], ['slim', 480, 900]]) {
            if (name !== 'wide') await p.size(width, height);
            await until(() => p.evaluate((w) => window.innerWidth === w, width), 5_000, 100); await inView(p, DEFAULT);
            const lies = await p.evaluate((button) => {
                const said = document.querySelector('[data-work-held]'), row = document.querySelector(button)?.closest('li');
                if (!said || !row) return null;
                const r = said.getBoundingClientRect(), under = new Set(); let points = 0;
                for (let x = r.left + 1; x < r.right; x += 6) for (let y = r.top + 1; y < r.bottom; y += 4) {
                    points += 1;
                    for (const e of document.elementsFromPoint(x, y)) { const press = e.closest('button, a[href], input, select, textarea, [role="radio"], [role="button"]'); if (press && !said.contains(press) && !press.contains(said)) under.add(press.getAttribute('aria-label') ?? press.textContent); }
                }
                const of = row.getBoundingClientRect();
                return { points, over: [...under], inRow: row.contains(said) && r.left >= of.left && r.right <= of.right && r.bottom <= of.bottom };
            }, DEFAULT);
            check(lies !== null && lies.points > 20 && lies.over.length === 0 && lies.inRow, `5i-${who}-${name}-it-stands-in-its-row-over-nothing-that-can-be-pressed`, words(lies));
            const cards = await p.evaluate(() => [...document.querySelectorAll('[data-machine-path]')].filter((card) => card.getClientRects().length > 0).length);
            check(cards === 1, `5i-${who}-${name}-one-card-of-the-path-is-visible`, words(cards));
            await p.shot(join(OUT, `5i-${who}-${name}.png`));
        }
        await sizeBack(p, was);
    }
    await uncover(g.host);
    await still('5j-no-row-moved-in-either-window-as-this-wait-began', was3);
    check(await click(there, '[data-work-held] [data-work-let-go]'), '5f-cancel-pressed-in-it');
    check(await until(async () => (await said(there)).says.length === 0 && (await said(here)).says.length === 0 && await has(there, DEFAULT, 100), 10_000, 150) && held, '5g-taken-back-in-both-and-that-node-is-not-the-default', words([await said(there), await said(here)]));

    await still('5k-nor-as-it-ended', was3);

    // LET GO: it ends as any install.
    free();
    const done = await nodeIs(there, (s) => s.step === null && s.here.length === 2, 6 * 60_000);
    check(done !== null && done.here.includes(OTHER), '6-the-install-ends-and-the-other-node-is-untouched', words(done ?? await node(there)));
    await there.shot(join(OUT, '6-installed.png'));

    // STOP, on an install whose program runs: the browsers, their download held on the line.
    await uncover(g.host); await cards(there);
    const high = await highs(there, '7-cards-before');
    const BROWSERS = `${PLAY} [data-open-panel="playwright"]`, pressAt = await highs(there, null, BROWSERS);
    check(await tool(there, 'playwright'), '7a-the-browsers-panel-is-open');
    const INSTALL = '[data-playwright-install="stable"]';
    check(await has(there, INSTALL, 120_000) && programs().length === 0, '7b-CONTROL-no-such-program-runs', words(programs()));
    hold(); waiting = 0;
    await inView(there, INSTALL);
    check(await click(there, INSTALL) && await cards(there), '7c-install-pressed');
    const goes = await playIs(there, (s) => s.stop !== null && /Downloading/.test(s.step), 180_000);
    const running = await until(() => (waiting > 0 && programs().length > 0 ? programs() : null), 60_000, 500);
    const stopAt = await highs(there, null, STOP);
    check(goes?.stop === 'Stop' && running, '7-its-program-runs-and-the-card-has-stop', words({ goes: goes ?? await play(there), programs: running?.length ?? 0 }));
    await inView(there, PLAY);
    await there.shot(join(OUT, '7-the-browsers-install.png'));
    const higher = await highs(there, '7-cards-at-work');
    const other = WIDTHS.flatMap(([w]) => Object.keys(high[w]).filter((k) => high[w][k] !== higher[w][k]).map((k) => `${k} at ${w}: ${high[w][k]} to ${higher[w][k]}`));
    check(WIDTHS.every(([w]) => high[w].playwright > 0) && other.length === 0, '7e-no-card-is-higher-or-lower-than-before', words({ other, playwright: WIDTHS.map(([w]) => high[w].playwright) }));
    check(WIDTHS.every(([w]) => pressAt[w] && stopAt[w] && (stopAt[w][1] <= pressAt[w][0] || stopAt[w][0] >= pressAt[w][1])), '7f-stop-is-not-where-the-card-s-button-was', words({ button: pressAt, stop: stopAt }));
    // The same card in a narrow window: its step, its time and Stop inside it and beside each other. A long step may be cut short.
    const wide = await sizeOf(there);
    await there.size(1024, 768); await until(() => there.evaluate(() => window.innerWidth === 1024), 5_000, 100); await inView(there, PLAY);
    const narrow = await there.evaluate((card, stop) => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        const all = document.querySelector(card), time = all?.querySelector('[data-card-elapsed]'), press = document.querySelector(stop), step = time?.previousElementSibling;
        if (!all || !time || !press || !step) return null;
        const at = [step, time, press].map(box), of = box(all), text = step.lastElementChild;
        return { width: window.innerWidth, inside: at.every((b) => b.left >= of.left && b.right <= of.right && b.top >= of.top && b.bottom <= of.bottom), apart: at[0].right <= at[1].left && at[1].right <= at[2].left,
            step: text.textContent, whole: text.scrollWidth <= text.clientWidth, time: time.textContent, stop: press.textContent };
    }, PLAY, STOP);
    check(narrow?.width === 1024 && narrow.inside && narrow.apart && /[0-9]/.test(narrow.time) && narrow.stop === 'Stop', '7d-step-time-and-stop-are-in-the-card-at-1024', words(narrow));
    await there.shot(join(OUT, '7b-the-card-at-1024.png'));
    await sizeBack(there, wide); await inView(there, PLAY);
    const stopped = Date.now();
    check(await click(there, STOP), '8a-stop-pressed');
    const none = await until(() => programs().length === 0, 20_000, 250);
    check(none, '8b-its-program-is-gone', `${Date.now() - stopped} ms after the press; ${words(programs())}`);
    await tool(there, 'playwright');
    const why = await playIs(there, (s) => s.step === null && s.why !== null, 60_000), rest8 = browsers();
    check(why !== null && /was stopped[.] Nothing was installed/.test(why.why) && held, '8-it-says-so-and-the-page-is-free', words(why ?? await play(there)));
    check(rest8.browsers.length === 0 && !rest8.downloads && !rest8.counted, '8c-nothing-half-made-is-left-or-counted', words(rest8));
    await inView(there, '[data-playwright-refusal]');
    await there.shot(join(OUT, '8-stopped.png'));
    // The same again, right after; and stopped from the other machine.
    await inView(there, INSTALL);
    check(await click(there, INSTALL) && await until(() => programs().length > 0, 60_000, 500), '9-the-same-install-begins-again');
    await uncover(g.viewer, here);
    check(await cards(here), '9a-every-card-is-shown-there');
    const seen = await playIs(here, (s) => s.stop === 'Stop', 15_000);
    const now9 = { there: await play(there), here: await play(here), cards: await here.evaluate(() => document.querySelectorAll('[data-tool-card]').length) };
    await inView(here, PLAY);
    await here.shot(join(OUT, '9b-seen-from-the-other-machine.png'));
    check(seen !== null && await click(here, STOP) && await until(() => programs().length === 0, 20_000, 250), '9b-and-is-stopped-from-the-other-machine', words({ seen, now9, programs: programs().length }));
    await here.shot(join(OUT, '9-stopped-from-the-other-machine.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
free();
await over();
