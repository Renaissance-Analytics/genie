#!/usr/bin/env node
/**
 * A SLICE'S PAGE IN THE TYNN TAB (Tynn #1828), in the real app against the stand-in Tynn of scripts/lived-in: a Slice with a long
 * description, fourteen tasks, four run attempts, handoffs and corrections. At 1440 with the chat beside it, at 1024 (where the page
 * itself is about 480 wide beside the chat), and at 480 with the chat folded and over it; dark and light. Every press is a real one.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/tynn-slice-page-cdp.mjs [out-dir]
 *
 *   L1 a Slice opens from Home, Releases and the board, whole: no sideways scrolling, every control inside the page
 *   L2 Back leads to the same page at the same place, with the focus on what was pressed
 *   L3 words typed and not sent are there again                  L4 a press moves nothing above it, and a refusal stands below it
 *   L5 no state as Tynn stores it                                L6 the issue and the Spike group it came from open, each Back one step
 *   L7 who may only read has all of it, and nothing to press that changes something    L13 Try again keeps the focus
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until } from './crash-cdp-lib.mjs';
import { fullSlice } from './lived-in/tynn-slice.mjs';
import { standInTynn } from './lived-in/tynn.mjs';
import { seedLivedIn, SHOP } from './lived-in/world.mjs';
import { screenFor, sizer } from './real-window.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }
const PORT = 9676, INSPECT = 9677, OUT = resolve(process.argv[2] ?? 'ci-out/tynn-slice-page');
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### tynn-slice-page ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)}`}`); if (!ok) failures.push(name); return ok; };

// ── What its Tynn knows besides ──
let onlyReads = false, unread = false;
const SPIKES = [['61', 'A line in the basket', 'awaiting_review', 'Awaiting review', '31 of 40 found it at once'], ['62', 'A page, linked from the basket', 'awaiting_review', 'Awaiting review', '38 of 40 found it at once']].map(([n, title, state, state_label, note]) => ({ id: `s-${n}`, number: Number(n), slug: `spike-${n}`, title, state, state_label, overdue: false, winner: false, results: [{ id: `r-${n}`, note, url: null, at: new Date().toISOString() }] }));
const GROUP = { id: 'g-4', number: 4, question: 'Where do returning customers look for what changes for them: the basket, the mail or a page?', state: 'open', timebox_ends_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), overdue: false };
function tynn(path) {
    const slice = /^[/]slices[/](s-([0-9]+))$/.exec(path);
    if (slice && unread) return {};
    if (slice) return fullSlice(slice[1], Number(slice[2]), onlyReads ? { can_act: false } : {});
    if (path === '/spike-groups') return { data: [{ ...GROUP, spike_count: 2, hidden_spikes: 0, awaiting_review: 2, updated_at: new Date().toISOString() }] };
    if (path === '/spike-groups/4') return { spike_group: { ...GROUP, success_boundary: 'Nine of ten find it without asking', baseline: 'Today: four of ten', representative_data: null, revision: 2, hidden_spikes: 0, memo: null, signoff: { rule: 'owner', label: 'the project owner', url: null }, repository: null, created_at: new Date().toISOString(), spikes: SPIKES } };
    return undefined;
}

const h = makeHome('tynn-slice-page');
let app = null, stand = null, ending = false;
setTimeout(() => { check(false, 'the-10-min-cap'); void finish(); }, 10 * 60_000).unref();
async function finish() {
    if (ending) return;
    ending = true;
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-tynn-slice-page.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    for (const pid of [app?.child?.pid, hostPid(h)].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    try { stand?.close(); } catch { /* gone */ }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### tynn-slice-page=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

try {
    seedLivedIn(h);
    stand = await standInTynn(h, tynn);
    const screen = screenFor(1920, 1080);
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'tynn-slice-page' });
    const { cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label: 'tynn-slice-page' });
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
    const left = async (selector) => { if (!(await until(async () => !(await has(selector)), 10_000, 100))) throw new Error(`${selector} did not go`); };
    /** A real click in the middle of it, once nothing covers it there. Answers where it stood. */
    async function press(selector) {
        const at = await until(() => page((s) => {
            const el = [...document.querySelectorAll(s)].filter((x) => x.closest('[inert]') === null).at(-1);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 15_000, 100);
        if (!at) throw new Error(`${selector} cannot be clicked`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        await sleep(300);
        return at;
    }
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
    const BODY = '[data-tynn-detail-body]', BACK = '[data-tynn-detail-close]';
    const scrolled = (to) => page((s, at) => { const el = document.querySelector(s); el.scrollTop = at < 0 ? el.scrollHeight : at; return [el.scrollTop, el.scrollHeight - el.clientHeight]; }, BODY, to);
    /** The open Slice's page: how wide, whether it scrolls sideways, and each control of it that is not whole inside. */
    const whole = () => page((s) => {
        const body = document.querySelector(s), art = body.closest('[data-tynn-detail]'), tab = document.querySelector('[data-tynn-tab]').getBoundingClientRect(), a = art.getBoundingClientRect();
        return {
            wide: Math.round(a.width), tab: Math.round(tab.width), sideways: body.scrollWidth - body.clientWidth,
            out: [...art.querySelectorAll('button, a[href], input, textarea')].filter((el) => { const r = el.getBoundingClientRect(); return r.width < 8 || r.left < a.left - 1 || r.right > a.right + 1; }).map((el) => (el.getAttribute('aria-label') ?? el.textContent).slice(0, 40)),
            controls: art.querySelectorAll('button, a[href]').length,
        };
    }, BODY);
    const fits = (w) => w.sideways <= 0 && w.out.length === 0 && w.controls > 20 && Math.abs(w.wide - w.tab) <= 1;
    const focused = () => page(() => { const el = document.activeElement; return el?.getAttribute('data-slice-open') ?? el?.getAttribute('data-tynn-open') ?? el?.tagName ?? null; });
    const section = async (name, selector) => { await press(`[data-tynn-section="${name}"]`); await there(selector, 30_000); await sleep(300); };
    const chat = () => page(() => document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place') ?? null);

    await sized(1440, 900);
    if (!(await until(() => page((name) => window.genieTest.features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null), ''), 60_000, 500))) throw new Error('Genie was not signed in to the stand-in Tynn');
    await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    await page((to) => { window.location.hash = to; return true; }, `#genie://workspace/${SHOP}?view=tynn`);
    await there('[data-tynn-tab]', 60_000);

    for (const width of [1440, 1024, 480]) {
        await sized(width, 900);
        await sleep(700);
        const at = `${width}`;
        // ── FROM HOME ──
        await section('home', '[data-slice-open="s-109"]');
        // The place on Home the Slice is opened from: its row in the middle of the page.
        const stood = () => page(() => { const el = [...document.querySelectorAll('[data-slice-open="s-109"]')].at(-1), r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; });
        await page(() => { document.querySelector('[data-slice-open="s-109"]').scrollIntoView({ block: 'center' }); return true; });
        await sleep(300);
        const before = await stood();
        await press('[data-slice-open="s-109"]');
        await there('[data-tynn-detail="s-109"]');
        await sleep(400);
        const w = await whole();
        check(fits(w) && (width !== 1440 || w.wide > 700), `L1-${at}-from-Home-it-is-whole`, { ...w, chat: await chat() });
        const raw = await page(() => [document.querySelector('[data-tynn-detail]').innerText, ...[...document.querySelectorAll('[data-tynn-detail] :is([title],[aria-label])')].map((el) => `${el.getAttribute('title')} ${el.getAttribute('aria-label')}`)].filter((t) => /awaiting_review|changes_requested|gate_run|pull_request|adjudicated|abandoned_|\bbacklog\b|\bqa\b/.test(t)).map((t) => t.slice(0, 80)));
        check(raw.length === 0, `L5-${at}-no-state-as-Tynn-stores-it`, raw);
        await both(`${at}-top`);
        const room = (await scrolled(700))[1];
        await both(`${at}-further`);
        await scrolled(Math.round(room * 0.66));
        await both(`${at}-two-thirds`);
        await scrolled(-1);
        await both(`${at}-end`);
        // ── A PRESS MOVES NOTHING ABOVE IT ──
        const where = (selector) => page((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }, selector);
        await page(() => { document.querySelector('[data-tynn-request-changes]').scrollIntoView({ block: 'center' }); return true; });
        const button = await where('[data-tynn-request-changes]');
        await press('[data-tynn-request-changes]');
        await there('[data-tynn-reject-form="changes"] textarea');
        await write('The basket and the page still disagree for six orders');
        const after = await where('[data-tynn-request-changes]');
        check(button.join() === after.join(), `L4a-${at}-the-button-pressed-stays-where-it-is`, { button, after });
        await both(`${at}-request-changes`);
        // ── BACK, AND AGAIN ──
        await press(BACK);
        await left('[data-tynn-detail]');
        await sleep(300);
        const returned = await stood(), focus = await focused();
        check(before.join() === returned.join() && focus === 's-109', `L2-${at}-Back-leads-to-the-same-place`, { before, returned, focus });
        await press('[data-slice-open="s-109"]');
        await there('[data-tynn-reject-form] textarea');
        const words = await page(() => document.querySelector('[data-tynn-reject-form] textarea').value);
        check(words === 'The basket and the page still disagree for six orders', `L3-${at}-typed-words-are-there-again`, words);
        await press('[data-tynn-reject-form] [data-tynn-cancel]');
        // Tynn refuses a step: it is said in the row of the task, below what was pressed.
        await page(() => { document.querySelector('[data-tynn-task="t-11"] [data-tynn-task-verb="start"]').scrollIntoView({ block: 'center' }); return true; });
        const step = await where('[data-tynn-task="t-11"] [data-tynn-task-verb="start"]');
        await press('[data-tynn-task="t-11"] [data-tynn-task-verb="start"]');
        await there('[data-tynn-task="t-11"] [data-tynn-refusal]');
        await sleep(600);
        const same = await where('[data-tynn-task="t-11"] [data-tynn-task-verb="start"]'), below = await where('[data-tynn-refusal]');
        check(step.join() === same.join() && below[1] > same[1], `L4b-${at}-a-refusal-stands-below-what-was-pressed`, { step, same, below });
        await both(`${at}-refused`);
        // ── WHAT IT CAME FROM ──
        await press('[data-tynn-source-issue]');
        await there('[data-tynn-place^="issue"] [data-issue-form]');
        await picture(`${at}-issue-light`);
        await press(BACK);
        await left('[data-tynn-place^="issue"]');
        await press('[data-tynn-spike-group]');
        await there('[data-tynn-place^="spikes"] [data-spike-group="4"]');
        await picture(`${at}-spike-group-light`);
        await press(BACK);
        await left('[data-tynn-place^="spikes"]');
        check(await has('[data-tynn-detail="s-109"]') && !(await page(() => document.querySelector('[data-tynn-detail="s-109"]').closest('[inert]') !== null)), `L6-${at}-Back-from-there-leads-to-the-Slice`);
        await press(BACK);
        await left('[data-tynn-detail]');
        // ── FROM RELEASES AND THE BOARD ──
        await section('releases', '[data-slice-open="s-81"]');
        await press('[data-slice-open="s-81"]');
        await there('[data-tynn-detail="s-81"]');
        const label = await page((s) => document.querySelector(s).textContent.trim(), BACK);
        await press(BACK);
        await left('[data-tynn-detail]');
        check(label === 'Releases' && (await focused()) === 's-81', `L1b-${at}-from-Releases-and-back`, { label, focus: await focused() });
        await section('board', '[data-tynn-open="s-109"]');
        await press('[data-tynn-open="s-109"]');
        await there('[data-tynn-detail="s-109"]');
        await sleep(300);
        const over = await whole();
        check(fits(over), `L1c-${at}-from-the-board-it-is-whole`, over);
        await picture(`${at}-from-the-board-light`);
        await press(BACK);
        await left('[data-tynn-detail]');
        check((await focused()) === 's-109', `L2b-${at}-the-focus-is-on-its-card-again`, await focused());
        if (width === 480) {
            // ── WITH THE CHAT OVER IT ──
            await section('home', '[data-slice-open="s-109"]');
            await press('[data-slice-open="s-109"]');
            await there('[data-tynn-detail="s-109"]');
            await press('[data-chat-strip]');
            if (!(await until(async () => (await chat()) === 'over', 10_000, 100))) throw new Error('the chat did not open');
            await both('480-chat-over');
            await press('[data-chat="pinned"] [aria-label="Close chat"]');
            await until(async () => (await chat()) === 'folded', 10_000, 100);
            const back = await whole();
            check(fits(back), 'L1d-480-whole-after-the-chat-was-over-it', back);
            await press(BACK);
            await left('[data-tynn-detail]');
        }
    }
    // ── WHO MAY ONLY READ ──
    onlyReads = true;
    for (const width of [1440, 480]) {
        await sized(width, 900);
        await sleep(700);
        await section('home', '[data-slice-open="s-109"]');
        await press('[data-slice-open="s-109"]');
        await there('[data-tynn-slice-read-only]');
        const seen = await page(() => { const art = document.querySelector('[data-tynn-detail]'); return { changes: [...art.querySelectorAll('[data-tynn-step],[data-tynn-accept],[data-tynn-reject],[data-tynn-request-changes],[data-tynn-slice-edit],[data-tynn-slice-move],[data-tynn-task-new],[data-tynn-task-edit],[data-tynn-task-verb],[data-tynn-assign],form,input,textarea')].length, tasks: art.querySelectorAll('[data-tynn-task]').length, runs: art.querySelectorAll('[data-tynn-run]').length, corrections: art.querySelectorAll('[data-tynn-correction]').length, holder: art.querySelector('[data-tynn-holder]') !== null }; });
        check(seen.changes === 0 && seen.tasks === 14 && seen.runs === 4 && seen.corrections === 2 && seen.holder, `L7-${width}-who-may-only-read-reads-all-of-it`, seen);
        await both(`${width}-read-only`);
        await press(BACK);
        await left('[data-tynn-detail]');
    }
    onlyReads = false;
    // ── ONE TYNN DOES NOT SHOW, TRIED AGAIN FROM THE KEYBOARD ──
    const AGAIN = '[data-tynn-slice-again]', holds = (s) => page((of) => document.activeElement === document.querySelector(of), s);
    const enter = async () => { for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: String.fromCharCode(13) } : {}) }); await sleep(900); };
    unread = true;
    await section('home', '[data-slice-open="s-109"]');
    await press('[data-slice-open="s-109"]');
    await there(AGAIN);
    await both('480-not-shown');
    await page((s) => { document.querySelector(s).focus({ preventScroll: true }); return true; }, AGAIN);
    await enter();
    const refusedAgain = await holds(AGAIN);
    unread = false;
    await enter();
    await there('[data-tynn-detail="s-109"]');
    const read = await holds('[data-tynn-slice-page]');
    check(refusedAgain && read, 'L13-the-focus-stays-when-it-is-read-again', { refusedAgain, read });
    await press(BACK);
    await left('[data-tynn-detail]');
    const widths = sized.said();
    check(widths.ok, 'real-widths', widths.words);
    console.log(`the stand-in Tynn did not know: ${JSON.stringify([...new Set(stand.asked)])}`);
} catch (error) {
    check(false, 'it-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
