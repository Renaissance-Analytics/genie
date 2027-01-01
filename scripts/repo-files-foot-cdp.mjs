#!/usr/bin/env node
/**
 * THE FILE LIST OF THE REPOSITORY PANEL ENDS WITH ITS BUTTONS (Tynn #1719), in the built app. On a TEST MACHINE, never a desktop.
 *   node scripts/repo-files-foot-cdp.mjs [out-dir]   (the `repo-files-foot` row of linux.sh and windows.ps1)
 *
 * A lived-in workspace with 6 and then 60 changed files, in a wide, a low, a narrower and a narrow window, the chat open. A file is ticked,
 * staged and taken back; the summary, the description and the commit are reached; nothing in the panel scrolls sideways (Tynn #1855). Only with the mouse and its wheel: what a script scrolls
 * can be a box that no person can. Then the strip of tabs over it with 1, 6 and 12 terminals: each tab and button is reached, nothing scrolls sideways. `### repo-files-foot <check>=PASS|FAIL`, then `### repo-files-foot=`.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until } from './crash-cdp-lib.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { seedLivedIn, SHOP } from './lived-in/world.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const PORT = 9575, INSPECT = 9576, OUT = resolve(process.argv[2] ?? 'ci-out/repo-files-foot');
mkdirSync(OUT, { recursive: true });
const BEGAN = Date.now();
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### repo-files-foot ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}`}`); if (!ok) failures.push(name); return ok; };

const h = makeHome('repo-foot');
let app = null, ending = false;
setTimeout(() => { check(false, 'the-10-min-cap'); void finish(); }, 10 * 60_000).unref();
async function finish() {
    if (ending) return;
    ending = true;
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-foot.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    // The host's own helpers end by themselves once it has gone, a moment after it: the row waits for them too (Tynn #1031).
    if (process.platform === 'win32') {
        const ended = await endOwnRun({ app: app?.child ?? null, hostPid: hostPid(h), since: BEGAN });
        check(ended.ok, 'z-everything-started-is-ended', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
    } else {
        for (const pid of [app?.child?.pid, hostPid(h)].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', String(pid)); }
    }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### repo-files-foot=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

const PANEL = '[data-repo-panel]', CARD = `${PANEL} [data-git-working-tree]`, FORM = `${PANEL} [data-git-commit-composer]`;
const STAGE = [`${CARD} footer button`, 0], UNSTAGE = [`${CARD} footer button`, 1];
const SUMMARY = [`${FORM} input`, 0], DESCRIPTION = [`${FORM} textarea`, 0], COMMIT = [`${FORM} button[type="submit"]`, 0];
const SIZES = [[1440, 900], [1440, 600], [1000, 900], [480, 900]];

try {
    const { shop } = seedLivedIn(h);
    const git = (...args) => execFileSync('git', args, { cwd: shop, windowsHide: true, encoding: 'utf8' }).trim();
    git('config', 'user.name', 'Storefront'); git('config', 'user.email', 'storefront@example.invalid');
    const staged = () => git('-c', 'core.quotepath=false', 'diff', '--cached', '--name-only').split('\n').filter(Boolean);

    app = launch(h, { port: PORT, inspect: INSPECT, label: 'foot' });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'foot' });
    const page = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const mouse = (type, at, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'none', ...more });
    const size = async ([width, height]) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
    const look = (to) => page((theme) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: theme }).then(() => true), to);
    const shot = async (name) => { const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); if (!s.result?.data) throw new Error(`${name}: no picture`); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); };

    /** Where it stands: `whole` = no box around it cuts any of it off and nothing lies over its middle, so a person sees it and can press it. */
    const spot = ([sel, n]) => page((s, i) => {
        const e = document.querySelectorAll(s)[i];
        if (!e) return null;
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        let whole = b.width > 0 && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight, below = b.bottom > innerHeight;
        for (let up = e.parentElement; up; up = up.parentElement) {
            if (getComputedStyle(up).overflowY === 'visible') continue;
            const box = up.getBoundingClientRect();
            if (b.bottom > box.bottom + 0.5) { whole = false; below = true; }
            if (b.top < box.top - 0.5) whole = false;
        }
        const hit = document.elementFromPoint(x, y);
        return { x, y, below, whole: whole && hit !== null && (e === hit || e.contains(hit) || hit.contains(e)), off: e.disabled === true };
    }, sel, n);
    /** Turns the wheel over the files until it is there whole, as a person does; what stands there then, whole or not. */
    async function wheelTo(what, up = false) {
        let at = await spot(what);
        for (let turn = 0; turn < 60 && !(at?.whole); turn += 1) {
            const over = await page((c) => { const b = document.querySelector(c).parentElement.getBoundingClientRect(); return { x: b.left + b.width / 2, y: Math.min(b.bottom, innerHeight) - 30 }; }, CARD);
            await mouse('mouseWheel', over, { deltaX: 0, deltaY: (up || at?.below === false) ? -90 : 90 });
            await sleep(120);
            at = await spot(what);
        }
        return at;
    }
    const pressAt = async (at) => { await mouse('mouseMoved', at); for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, at, { button: 'left', clickCount: 1 }); };
    async function press(what) { const at = await wheelTo(what); if (!at?.whole || at.off) return false; await pressAt(at); return true; }
    const FIRST = [`${CARD} [data-git-path] label`, 0];
    const tops = () => page((c) => [...document.querySelectorAll(`${c} [data-git-path]`)].map((li) => Math.round(li.getBoundingClientRect().top)), CARD);
    const ticked = () => page((c) => document.querySelectorAll(`${c} [role="checkbox"][aria-checked="true"], ${c} input:checked`).length, CARD);
    const boxes = () => page((c) => {
        const card = document.querySelector(c), column = card.parentElement, foot = card.querySelector('footer').getBoundingClientRect();
        return { files: card.querySelectorAll('[data-git-path]').length, card: card.clientHeight, inCard: card.scrollHeight, column: column.clientHeight, inColumn: column.scrollHeight, footUnderCard: Math.round(foot.bottom - card.getBoundingClientRect().bottom) };
    }, CARD);

    /** What of the list is drawn between the buttons and the end of what is seen of it. */
    const underFoot = () => page((c) => {
        const card = document.querySelector(c), foot = card.querySelector('footer').getBoundingClientRect(), found = [];
        let end = Math.min(innerHeight, card.getBoundingClientRect().bottom);
        for (let up = card.parentElement; up; up = up.parentElement) if (getComputedStyle(up).overflowY !== 'visible') end = Math.min(end, up.getBoundingClientRect().top + up.clientTop + up.clientHeight);
        for (let y = foot.bottom + 1; y < end - 1; y += 2) for (const x of [0.15, 0.5, 0.85]) {
            const li = document.elementFromPoint(foot.left + foot.width * x, y)?.closest('[data-git-path]');
            if (li) found.push(`${Math.round(y)}: ${li.getAttribute('data-git-path')}`);
        }
        return found.slice(0, 4);
    }, CARD);

    /**
     * Every box in the panel, and every one around it that a person can scroll, that is too narrow for what it holds, with what reaches furthest out of it. Not the lines of a diff:
     * they scroll in their own box, because a line of code is not broken.
     */
    const sideways = () => page((sel) => {
        const panel = document.querySelector(sel), found = [], px = (n) => Math.round(n);
        const called = (e) => [e.tagName.toLowerCase(), ...[...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name), (e.textContent ?? '').trim().slice(0, 24)].filter(Boolean).join(' ');
        const around = []; for (let up = panel; up; up = up.parentElement) if (['auto', 'scroll'].includes(getComputedStyle(up).overflowX)) around.push(up);
        for (const box of [...around, ...panel.querySelectorAll('*')]) {
            const how = getComputedStyle(box);
            if (how.overflowX === 'visible' || box.clientWidth === 0 || box.scrollWidth <= box.clientWidth + 1 || box.closest('[data-git-diff] pre, input, textarea') !== null) continue;
            // A word that is shortened with three dots is meant to be.
            if (how.textOverflow === 'ellipsis') continue;
            const edge = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
            // What another box in between cuts off makes this one no wider.
            const cut = (e) => { for (let up = e.parentElement; up !== box; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true; return false; };
            const out = [...box.querySelectorAll('*')].map((e) => [e.getBoundingClientRect().right - edge, e]).filter(([by, e]) => by > 0.5 && !cut(e)).sort((a, b) => b[0] - a[0]).slice(0, 4);
            found.push({ box: called(box), wide: box.clientWidth, holds: box.scrollWidth, out: out.map(([by, e]) => `${px(by)} ${called(e)}, in ${called(e.parentElement)}`) });
        }
        return found;
    }, PANEL);

    // ── THE PANEL, with the chat beside it ──
    await size([1440, 900]);
    await look('dark');
    if (!(await until(() => page(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 9)), 60_000, 300))) throw new Error('the agents were not read');
    await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    await page((id) => { window.location.hash = `#genie://workspace/${id}?view=terminals`; return true; }, SHOP);
    for (const sel of ['[data-action="add-plugin-pane"]', '[data-plugin-panel="ai.genie.repository/changes"]']) {
        const at = await until(async () => { const s = await spot([sel, 0]); return s?.whole ? s : null; }, 30_000, 250);
        if (!at) throw new Error(`${sel} cannot be pressed`);
        await pressAt(at);
    }
    if (!(await until(() => page((c) => document.querySelector(`${c} [data-git-path]`) !== null, CARD), 30_000, 250))) throw new Error('the changed files did not come');
    const count = () => page((c) => document.querySelectorAll(`${c} [data-git-path]`).length, CARD);
    // What is changed there from the start is committed, so that few files are few.
    git('add', '-A'); git('commit', '-q', '-m', 'As it was');
    /** As many changed files as wanted: Genie keeps some of its own in a workspace, so what is there is counted first. */
    async function filesTo(wanted) {
        mkdirSync(join(shop, 'src/suppliers'), { recursive: true });
        await pressAt(await spot(['[data-action="repo-refresh"]', 0]));
        await sleep(1_000);
        for (let n = await count(); n < wanted; n += 1) writeFileSync(join(shop, `src/suppliers/price-list-${String(n).padStart(2, '0')}.ts`), `export const page = ${n};\n`);
        const at = await spot(['[data-action="repo-refresh"]', 0]);
        await pressAt(at);
        return until(async () => (await count()) === wanted, 20_000, 200);
    }

    // ── THE CASES ──
    for (const files of [6, 60]) {
        await size([1440, 900]);
        check(await filesTo(files), `CONTROL-${files}-changed-files`, String(await count()));
        for (const [width, height] of SIZES) {
            const at = `${files}-files-${width}x${height}`;
            await size([width, height]);
            const drawn = await boxes();
            check(drawn.inCard <= drawn.card + 1 && drawn.footUnderCard <= 0, `${at}-the-list-is-not-cut-off`, drawn);
            const first = await wheelTo(FIRST, true);
            if (!check(first?.whole === true, `${at}-CONTROL-the-first-file-is-in-view`, first ?? 'none')) continue;
            const name = await page((c) => document.querySelector(`${c} [data-git-path]`).getAttribute('data-git-path'), CARD);
            const before = await tops();
            await pressAt(first);
            await sleep(700);
            const after = await tops();
            check((await ticked()) === 1, `${at}-CONTROL-ticked`, name);
            check(JSON.stringify(before) === JSON.stringify(after), `${at}-nothing-moves-when-a-file-is-ticked`, [before.slice(0, 4), after.slice(0, 4)]);
            check((await spot(STAGE))?.whole === true, `${at}-stage-is-in-view-beside-the-ticked-file`, await spot(STAGE));
            check((await underFoot()).length === 0, `${at}-no-file-shows-under-the-buttons`, await underFoot());
            const wide = await sideways();
            check(wide.length === 0, `${at}-nothing-scrolls-sideways`, wide);
            await shot(`${at}-ticked`);
            if (width === 1440 && height === 900) { await look('light'); await sleep(500); await shot(`${at}-ticked-light`); await look('dark'); await sleep(500); }
            const pressed = await press(STAGE);
            check(pressed && Boolean(await until(() => staged().includes(name), 10_000, 200)), `${at}-stage-pressed-and-the-file-is-staged`, { pressed, staged: staged(), at: await spot(STAGE) });
            // The press may have let the tick go; the file is ticked again then.
            await sleep(700);
            if ((await ticked()) === 0) { const again = await wheelTo(FIRST, true); if (again?.whole) await pressAt(again); await sleep(500); }
            const back = await press(UNSTAGE);
            check(back && Boolean(await until(() => staged().length === 0, 10_000, 200)), `${at}-unstage-pressed-and-it-is-taken-back`, { back, staged: staged(), at: await spot(UNSTAGE) });
            if (staged().length > 0) git('reset', '-q');
            await sleep(500);

            // THE COMMIT, below the files.
            for (const [what, field, words] of [['summary', SUMMARY, 'Prices'], ['description', DESCRIPTION, 'Of the spring catalogue.']]) {
                const there = await press(field);
                if (there) await cdp.send('Input.insertText', { text: words });
                const has = await page((s) => document.querySelector(s)?.value ?? null, field[0]);
                check(there && has === words, `${at}-the-${what}-is-reached`, has ?? 'none');
            }
            const commit = await wheelTo(COMMIT);
            check(commit?.whole === true && !commit.off, `${at}-review-commit-proposal-is-reached`, commit ?? 'none');
            await shot(`${at}-the-commit`);
            // Empty again for the next window; and no file ticked.
            for (const field of [DESCRIPTION, SUMMARY]) {
                await press(field);
                await page((s) => { document.querySelector(s).select(); return true; }, field[0]);
                for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46, nativeVirtualKeyCode: 46 });
            }
            if (files === 60) {
                await page((c) => { document.querySelector(`${c} [data-git-path] :is([role="checkbox"], input)`).focus(); return true; }, CARD);
                // Each of them on the way: a list that scrolls only now and then has the next ones under the buttons in between.
                const under = [];
                for (let n = 0; n < 20; n += 1) {
                    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
                    await sleep(80);
                    const there = await spot([`${CARD} [data-git-path]:focus-within`, 0]);
                    if (there?.whole !== true) under.push([n + 1, there && Math.round(there.y)]);
                }
                const on = await page((c) => [...document.querySelectorAll(`${c} [data-git-path]`)].findIndex((li) => li.contains(document.activeElement)), CARD);
                check(on > 5 && under.length === 0, `${at}-a-file-reached-with-the-keys-is-not-under-the-buttons`, { on, under });
            }
            if ((await ticked()) > 0) { const top = await wheelTo(FIRST, true); if (top?.whole) await pressAt(top); await sleep(400); }
            check((await ticked()) === 0, `${at}-CONTROL-nothing-ticked-for-the-next`);
        }
    }
    // ── A FILE THAT GIT KNOWS, with long lines and a long path: its changes beside or under the list ──
    const long = 'src/suppliers/agreements-of-the-spring-catalogue/conditions-for-orders-and-their-delivery-dates.ts';
    mkdirSync(join(shop, long, '..'), { recursive: true });
    const lines = (n) => Array.from({ length: 12 }, (_, i) => `export const condition${i} = 'Delivery within ${i + n} days, or the supplier says so in writing before the order is confirmed by the shop';`).join('\n');
    writeFileSync(join(shop, long), lines(1)); git('add', '-A'); git('commit', '-q', '-m', 'The conditions'); writeFileSync(join(shop, long), lines(2));
    await size([1440, 900]);
    await pressAt(await spot(['[data-action="repo-refresh"]', 0]));
    const ONE = [`${CARD} [data-git-path="${long}"] label`, 0];
    if (check(Boolean(await until(async () => (await spot(ONE)) !== null, 20_000, 200)), 'CONTROL-the-long-path-is-listed')) {
        const it = await wheelTo(ONE);
        if (it?.whole) await pressAt(it);
        check(Boolean(await until(() => page((s) => document.querySelector(`${s} [data-git-diff] pre`) !== null, PANEL), 20_000, 200)), 'CONTROL-its-changes-are-shown');
        for (const [width, height] of [...SIZES, [760, 900]]) for (const mode of ['one', 'two']) {
            await size([width, height]);
            const wide = await sideways();
            check(wide.length === 0, `changes-${mode}-${width}x${height}-nothing-scrolls-sideways`, wide);
            await wheelTo(['[data-action="repo-diff-mode"]', 0]);
            await shot(`changes-${mode}-${width}x${height}`);
            await pressAt(await spot(['[data-action="repo-diff-mode"]', 0]));
            await sleep(400);
        }
    }

    // ── THE STRIP OF TABS over the panes (Tynn #1855): what has no room goes on in a further row ──
    const TAB = '[data-terminal-tab]', ADDS = ['[data-terminal-add]', '[data-action="add-code"]', '[data-action="add-plugin-pane"]'];
    const PICK = ['[data-terminal-tab] > button:first-child', '[data-plugin-tab] > button:first-child'];
    const many = (sel) => page((s) => document.querySelectorAll(s).length, sel);
    /** How the strip stands: each tab's line, what around it or in it is wider than it may be, and the height left for the panes. */
    const strip = () => page(() => {
        const bar = document.querySelector('[data-terminal-tabs]'), top = bar.getBoundingClientRect().top, wide = [];
        for (let up = bar; up; up = up.parentElement) if (up.scrollWidth > up.clientWidth + 1 && (up === bar || getComputedStyle(up).overflowX !== 'visible')) wide.push(`${up.tagName.toLowerCase()} ${up.clientWidth} holds ${up.scrollWidth}`);
        const edge = bar.getBoundingClientRect().right;
        for (const e of bar.children) if (e.getBoundingClientRect().right > edge + 0.5) wide.push(`${(e.textContent ?? '').slice(0, 24)} ends ${Math.round(e.getBoundingClientRect().right - edge)} past the strip`);
        return { lines: [...bar.children].map((e) => Math.round(e.getBoundingClientRect().top - top)), wide, high: Math.round(bar.clientHeight), panes: Math.round(bar.parentElement.querySelector('[data-layout]')?.clientHeight ?? 0) };
    });
    // A workspace takes eight until its person allows it more, in its Settings.
    await page((id) => window.genieTest.workspaces.setSetting(id, 'limit_terminals', '12').then(() => true), SHOP);
    for (const wanted of [1, 6, 12]) {
        await size([1440, 900]);
        for (let n = await many(TAB); n < wanted; n += 1) { await pressAt(await spot([ADDS[0], 0])); if (!(await until(async () => (await many(TAB)) > n, 30_000, 200))) break; }
        if (!check((await many(TAB)) === wanted, `CONTROL-${wanted}-terminals`, String(await many(TAB)))) break;
        // Terminals of one program are told apart by their number, each in its own tab.
        const names = () => page((s) => [...document.querySelectorAll(`${s} button span[title]`)].map((e) => e.textContent), TAB);
        check(await until(async () => new Set(await names()).size === wanted, 10_000, 200), `${wanted}-terminals-each-has-a-name-of-its-own`, await names());
        if (wanted === 6) {
            // The first is closed, and another opened: nobody else is called differently for it.
            const was = (await names()).slice(1), stays = async (when) => { const now = (await names()).slice(0, 5); return check(JSON.stringify(now) === JSON.stringify(was), `the-others-keep-their-names-${when}`, { was, now }); };
            await pressAt(await spot(['[data-terminal-close]', 0])); await until(() => page(() => document.querySelector('[data-terminal-close-confirm]') !== null), 10_000, 100);
            await shot('the-question-before-closing-1440'); await pressAt(await spot(['[data-action="confirm-close-terminal"]', 0]));
            await until(async () => (await many(TAB)) === 5, 30_000, 200); await sleep(1_500); await stays('when-one-is-closed');
            await pressAt(await spot([ADDS[0], 0])); await until(async () => new Set(await names()).size === 6, 30_000, 200); await sleep(1_500); await stays('when-one-is-opened');
            check(new Set(await names()).size === 6, 'the-new-one-has-a-name-of-its-own', await names());
        }
        for (const width of [480, 760, 1000, 1440]) {
            const at = `${wanted}-terminals-${width}`;
            await size([width, 900]);
            const away = [], moved = [], wide = [];
            for (const sel of ADDS) if ((await spot([sel, 0]))?.whole !== true) away.push(sel);
            for (const sel of PICK) for (let i = 0; i < (await many(sel)); i += 1) {
                const there = await spot([sel, i]), before = await strip();
                if (there?.whole !== true) { away.push(`${sel} ${i}`); continue; }
                await pressAt(there); await sleep(250);
                const after = await strip();
                if (JSON.stringify(before.lines) !== JSON.stringify(after.lines)) moved.push([sel, i, before.lines, after.lines]);
                wide.push(...after.wide);
            }
            const now = await strip();
            check(away.length === 0, `${at}-every-tab-and-button-is-reached`, away);
            check(moved.length === 0, `${at}-no-tab-changes-its-line-when-one-is-picked`, moved);
            check(wide.length === 0, `${at}-nothing-scrolls-sideways-with-any-of-them`, [...new Set(wide)]);
            check(now.panes >= 300, `${at}-the-panes-keep-their-height`, { strip: now.high, panes: now.panes });
            await shot(`${at}-dark`); await look('light'); await sleep(400); await shot(`${at}-light`); await look('dark'); await sleep(300);
        }
    }
    const inTabs = await page((s) => [...document.querySelectorAll(`${s} button span[title]`)].slice(0, 2).map((e) => e.textContent), TAB);
    await size([480, 900]);
    const LONG = 'powershell-with-the-settings-of-the-spring-catalogue-and-its-suppliers';
    await page((s, name) => { document.querySelector(`${s} button span[title]`).textContent = name; return true; }, TAB, LONG);
    await sleep(300);
    const cut = await page((s) => { const e = document.querySelector(`${s} button span[title]`); return { shown: e.clientWidth, whole: e.scrollWidth }; }, TAB), said = await strip();
    check(cut.shown < cut.whole && said.wide.length === 0 && (await spot(['[data-terminal-close]', 0]))?.whole === true, 'a-long-name-is-cut-and-its-tab-stays-in-the-strip', { ...cut, ...said });
    await shot('a-long-name-480');

    // ── A TAB OF ONE'S OWN with two terminals: each is headed by its folder, its program and its number, as its tab says them; where that folder is and the id are only on hover ──
    const ids = await page((s) => [...document.querySelectorAll(s)].slice(0, 2).map((e) => e.getAttribute('data-terminal-tab')), TAB);
    const own = { tabs: [{ id: 'shells', name: 'Shells', layout: 'columns-2', cells: ids.map((ref) => ({ kind: 'terminal', ref })) }] };
    const where = await page((id) => window.genieTest.snapshot().then((s) => s.workspaces.find((w) => w.id === id)?.path ?? ''), SHOP);
    await page((id, tabs) => window.genieTest.workspaces.setSetting(id, 'workspace_tabs', tabs).then(() => true), SHOP, JSON.stringify(own));
    await page((id) => { window.location.hash = `#genie://workspace/${id}?view=tab:shells`; return true; }, SHOP);
    const heads = () => page(() => [...document.querySelectorAll('[data-panel-name]')].map((e) => ({ name: e.textContent, hover: e.getAttribute('title') ?? '' })));
    const folder = where.split(/[^-a-zA-Z0-9_. ]/).pop();
    const right = (h) => folder !== '' && h.length === 2 && inTabs[0] !== inTabs[1] && h.every((e, i) => e.name === `${folder} · ${inTabs[i]}` && e.hover.startsWith(`${where} · `) && e.hover.includes(ids[i]));
    await until(async () => right(await heads()), 15_000, 250);
    check(right(await heads()), 'two-terminals-in-a-tab-are-headed-by-their-folder-and-told-apart', { folder, ids, inTabs, heads: await heads() });
    for (const width of [480, 1440]) { await size([width, 900]); await shot(`two-terminals-in-a-tab-${width}`); }
} catch (error) {
    check(false, 'the-row-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
