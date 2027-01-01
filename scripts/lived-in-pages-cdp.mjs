#!/usr/bin/env node
/**
 * EVERY PAGE OF GENIE AS SOMEBODY SEES IT WHO WORKS WITH IT (Tynn #1665): the lived-in workspace of scripts/lived-in/world.mjs, in the
 * real app, at 480, 760, 1000 and 1440 wide, dark and light. A test machine only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/lived-in-pages-cdp.mjs [out-dir] [ids, by comma: those alone]
 *
 * What is shown is one list, scripts/lived-in/pages.mjs. The pictures are for a person to look at; what is checked here is that there
 * is something to look at: the workspace is as lived in as it says, every page came up without an error in it, and every picture was
 * taken. Pictures: <out-dir>/<page>-<width>-<look>.jpg, and index.json says of each what it shows.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until, whyOf } from './crash-cdp-lib.mjs';
import { LOOKS, PAGES, WIDTHS } from './lived-in/pages.mjs';
import { AGENTS, asksFor, seedLivedIn, SHOP, TABS } from './lived-in/world.mjs';
import { screenFor, sizer } from './real-window.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const PORT = 9571, INSPECT = 9572, OUT = resolve(process.argv[2] ?? 'ci-out/lived-in-pages'), ONLY = process.argv[3]?.split(',') ?? null;
mkdirSync(OUT, { recursive: true });
const failures = [], index = [];
const check = (ok, name, detail = '') => { console.log(`### lived-in-pages ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 500)}`}`); if (!ok) failures.push(name); return ok; };

const h = makeHome('lived-in');
let app = null;
setTimeout(() => { check(false, 'the-25-min-cap'); void finish(); }, 25 * 60_000).unref();

let ending = false;
async function finish() {
    if (ending) return;
    ending = true;
    writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1));
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-lived-in.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    const pids = [app?.child?.pid, hostPid(h)].filter((pid) => Number.isInteger(pid));
    for (const pid of pids) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### lived-in-pages=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

try {
    const folders = seedLivedIn(h);
    const screen = screenFor(1920, 1080);
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'lived-in' });
    const { cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label: 'lived-in' });
    const callsIn = (at) => async (fn, ...args) => {
        const f = await callFunction((method, params) => at.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    const page = callsIn(cdp);
    await closeWhatsNew((expression) => cdp.evaluate(expression));

    const has = (selector) => page((s) => document.querySelector(s) !== null, selector);
    const mouse = async (type, at) => { await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }); };
    /** A real click in the middle of it, once nothing covers it there. */
    async function press(selector) {
        const at = await until(() => page((s) => {
            const el = [...document.querySelectorAll(s)].at(-1);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 15_000, 150);
        if (!at) throw new Error(`${selector} cannot be clicked`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, at);
    }
    async function there(selector, ms = 30_000) { if (!(await until(() => has(selector), ms, 150))) throw new Error(`${selector} did not come`); }
    const escape = async () => { for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
    const kit = { press, has, until: there, escape, folders };
    /** What the page says stands still: its numbers may run. */
    async function still() {
        let was = null;
        await until(async () => { const now = await page(() => (document.querySelector('main') ?? document.body).innerText.replace(/[0-9]+/g, '#').length); const same = now === was; was = now; return same; }, 6_000, 350);
    }
    const sized = sizer({ page: { send: (method, params) => cdp.send(method, params), evaluate: page }, main: { evaluate: callsIn(inspector) }, screen });
    const size = async ([width, height]) => { await sized(width, height); await sleep(450); };
    async function look(to) {
        await page((theme) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: theme }).then(() => true), to);
        if (!(await until(() => page((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000, 100))) throw new Error(`the ${to} look did not come`);
    }
    const goTo = async (route) => { await page((to) => { window.location.hash = to; return true; }, `#${route}`); };

    // ── THE WORKSPACE, AS LIVED IN AS IT SAYS ──
    await size([1440, 900]);
    if (!(await until(() => page(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 10)), 60_000, 300))) throw new Error('the agents were not read');
    const kept = await page((id, tabs) => window.genieTest.workspaces.setSetting(id, 'workspace_tabs', tabs).then((r) => r?.ok === true), SHOP, JSON.stringify(TABS));
    check(kept, 'the-workspace-has-tabs-of-its-own');
    await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    const detail = (id) => page((a) => window.genieTest.agentDetail(a).then((d) => ({ running: d?.session?.running === true, turn: d?.session?.turnState ?? null, approval: Boolean(d?.session?.pendingApproval), rows: d?.rows?.length ?? 0 })), id);
    async function ask(agent, words) {
        await page((id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, agent.id);
        if (!(await until(async () => (await detail(agent.id)).running, 60_000, 500))) throw new Error(`${agent.name} did not start: ${await whyOf(cdp, agent.id)}`);
        await page((id, text) => { void (window.genieTest ?? window.genie).prompt(id, text); return true; }, agent.id, words);
    }
    asksFor('node scripts/import-supplier-prices.mjs --supplier riverside --write');
    await ask(AGENTS.waits, 'Bring the supplier prices in.');
    check(await until(async () => (await detail(AGENTS.waits.id)).approval, 60_000, 500), 'an-agent-waits-for-a-yes', JSON.stringify(await detail(AGENTS.waits.id)));
    await ask(AGENTS.busy, 'Show the summary before the address is asked for, and move the total into one place.');
    check(await until(async () => { const d = await detail(AGENTS.busy.id); return d.turn === 'working' && d.rows > 60; }, 90_000, 500), 'an-agent-is-in-the-middle-of-its-work', JSON.stringify(await detail(AGENTS.busy.id)));
    await goTo(`genie://workspace/${SHOP}`);
    const tabs = await until(() => page(() => { const n = document.querySelectorAll('[data-top-bar] [data-workspace-tab]').length; return n >= 14 ? n : null; }), 30_000, 300);
    check(tabs !== null, 'its-bar-has-the-tabs-of-ten-agents-and-its-own', tabs);

    /** The Dashboard's table fits the window it has (Tynn #1842): in a narrow one it is the long name that gives way. */
    const boardFits = (width) => page((wide) => {
        const table = document.querySelector('[data-dashboard-table]'), wrong = [];
        if (table === null) return wrong;
        for (let el = table; el && el !== document.documentElement; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) wrong.push(`the board scrolls sideways by ${el.scrollWidth - el.clientWidth} px`);
        for (const row of table.querySelectorAll('[role="row"][data-agent]')) {
            const name = row.querySelector('[data-agent-name]'), short = name.scrollWidth > name.clientWidth + 1, says = name.textContent;
            if (short && (wide > 1000 || name.title !== says || name.clientWidth < 60)) wrong.push(`the name ${says} is cut to ${name.clientWidth} px`);
            const stop = row.querySelector('[data-stop-agent]'), b = stop?.getBoundingClientRect(), edge = table.closest('[data-surface]').getBoundingClientRect().right;
            if (b && b.right > edge + 1) wrong.push(`Stop of ${says} is ${Math.round(b.right - edge)} px outside`);
        }
        return wrong;
    }, width);
    // ── THE PAGES ──
    const pages = PAGES.filter((p) => (p.only === undefined || p.only === process.platform) && (ONLY === null || ONLY.includes(p.id)));
    console.log(`PAGES ${pages.length} of ${PAGES.length} on ${process.platform}, ${pages.length * WIDTHS.length * LOOKS.length} pictures`);
    for (const p of pages) {
        const began = Date.now(), wrong = [];
        let taken = 0;
        try {
            await size([1440, 900]);
            await goTo(p.route);
            await there(p.ready);
            await still();
            if (p.once) { await p.once(kit); await still(); }
            // Without what an open chat adds to the address.
            const stands = () => page(() => window.location.hash.split('?')[0]), here = await stands();
            for (const to of LOOKS) {
                await look(to);
                for (const wide of WIDTHS) {
                    await size(wide);
                    await mouse('mouseMoved', { x: 2, y: 2 });
                    // Escape leaves an agent's page: the next size is of the page again, not of where it led.
                    if ((await stands()) !== here) { await goTo(p.route); await there(p.ready); await still(); }
                    if (p.open) { await p.open(kit); await sleep(400); }
                    if (p.see) await page((s) => { [...document.querySelectorAll(s)].at(-1)?.scrollIntoView({ block: 'nearest' }); return true; }, p.see);
                    const state = await page((see, ready) => ({
                        ready: document.querySelector(ready) !== null,
                        broken: [...document.querySelectorAll('[data-surface-failed]')].map((el) => el.textContent.slice(0, 200)), words: document.body.innerText.trim().length,
                        seen: see === null || [...document.querySelectorAll(see)].some((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.top < innerHeight && b.bottom > 0; }),
                    }), p.see ?? null, p.ready);
                    if (!state.ready || (await stands()) !== here) wrong.push(`${wide[0]} ${to}: another page is on the screen`);
                    if (state.broken.length > 0) wrong.push(`${wide[0]} ${to}: an error in the page: ${state.broken.join(' | ')}`);
                    if (state.words < 20) wrong.push(`${wide[0]} ${to}: hardly a word on it`);
                    if (!state.seen) wrong.push(`${wide[0]} ${to}: ${p.see} is not in view`);
                    if (p.id.startsWith('dashboard')) wrong.push(...(await boardFits(wide[0])).map((what) => `${wide[0]} ${to}: ${what}`));
                    const file = `${p.id}-${wide[0]}-${to}.jpg`, s = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
                    if (s.error || !s.result?.data) throw new Error(`no picture: ${JSON.stringify(s.error)}`);
                    writeFileSync(join(OUT, file), Buffer.from(s.result.data, 'base64'));
                    index.push({ page: p.id, route: p.route, width: wide[0], look: to, file });
                    taken += 1;
                    if (p.open) { await (p.close ? p.close(kit) : escape()); await sleep(250); }
                }
            }
        } catch (error) { wrong.push(error instanceof Error ? error.message : String(error)); }
        check(wrong.length === 0 && taken === WIDTHS.length * LOOKS.length, p.id, `${taken} pictures, ${Math.round((Date.now() - began) / 1000)} s${wrong.length ? `: ${wrong.join('; ')}` : ''}`);
    }
    const widths = sized.said();
    check(widths.ok, 'real-widths', widths.words);
} catch (error) {
    check(false, 'the-walk-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
