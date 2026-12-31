#!/usr/bin/env node
/**
 * A WORKSPACE'S COMPLIANCE TAB, OPENED AND ANSWERED AS A PERSON DOES (Tynn #518, #1200, #1290), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/compliance-page-cdp.mjs [out-dir]
 *
 * The app, its genie-host, git and the content are real, on a home of their own. One picture a state:
 *   1 the first visit: one question, and "All questions" with how many there are     2 one answered: the next question, and what applies
 *   3 the list opened: what is still unresolved      4 back from another tab and the Dashboard: where they were in it
 *   5 opened by the command, from the Dashboard
 *   6 its runs      7 its findings      8 its guides      9 a guide opened: still that one after another tab (Tynn #520)
 *  10 the ? of a question, of one in the list and of a name, wide and narrow, light and dark: nothing on the page moves, and Yes and
 *     No stay free (Tynn #1658)
 *
 * How many questions there are is read from the host, never written here, so new content does not break this.
 * Prints a PASS/FAIL line per check, then `### compliance-page=PASS|FAIL`; exits non-zero on FAIL.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until } from './crash-cdp-lib.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const PORT = Number(process.env.COMPLIANCE_PAGE_CDP_PORT ?? 9493);
const INSPECT = Number(process.env.COMPLIANCE_PAGE_CDP_INSPECT ?? 9494);
const OUT = resolve(process.argv[2] ?? join('ci-out', 'compliance-page'));
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### compliance-page ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 400)}`}`); if (!ok) failures.push(name); return ok; };

const h = makeHome('storefront');
/** The one workspace {@link makeHome} registers. */
const WORKSPACE = 'crash';
const profile = join(h.ws, '.ai', 'compliance', 'profile.json');
const saved = () => { try { return Object.keys(JSON.parse(readFileSync(profile, 'utf8')).answers).length; } catch { return 0; } };
let app = null;
setTimeout(() => { check(false, 'the-8-min-cap'); void finish(); }, 8 * 60_000).unref();

async function finish() {
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-compliance.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    const pids = [app?.child?.pid, hostPid(h)].filter((pid) => Number.isInteger(pid));
    for (const pid of pids) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### compliance-page=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

try {
    // Answers are saved without a question first: git leaves them out here.
    writeFileSync(join(h.ws, '.gitignore'), '.ai/compliance/\n');
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'compliance' });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'compliance' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const page = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    const text = (selector) => page((s) => document.querySelector(s)?.textContent ?? null, selector);
    const asking = () => page(() => document.querySelector('[data-compliance-next]')?.getAttribute('data-compliance-next') ?? null);
    /** A group's heading as its name and its number: the badge is the number alone. */
    const heading = () => page(() => { const b = document.querySelector('[data-compliance-group="unresolved"] [data-action="toggle-group"]'); const said = /^(.*?)(\d+)$/.exec(b?.textContent ?? ''); return said ? { name: said[1], count: Number(said[2]) } : null; });
    async function shot(name) {
        await sleep(700);
        const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (!s.result?.data) { check(false, `shot-${name}`); return; }
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64'));
        console.log(`shot ${name}.png`);
    }
    /** A real click, where the thing is: a covered or missing button is found here, not by a person. */
    async function press(selector) {
        const at = await until(() => page((s) => {
            const e = document.querySelector(s);
            if (!e || e.disabled) return null;
            e.scrollIntoView({ block: 'nearest' });
            const r = e.getBoundingClientRect();
            const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
            return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        }, selector), 20_000, 200);
        if (!at) throw new Error(`${selector} cannot be clicked. The window says: ${(await text('body'))?.slice(0, 300)}`);
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }

    // What there is to ask, from the host itself: each question once.
    await page((id, path) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: id, workspacePath: path }).then(() => true), WORKSPACE, h.ws);
    const there = await page((id) => window.genieTest.compliance.scope(id).then((r) => (r.ok ? { questions: new Set(r.scope.obligations.flatMap((o) => o.open.map((q) => q.question_id))).size, obligations: r.scope.obligations.length } : { reason: r.reason })), WORKSPACE);
    check(there.questions > 1, '0-the-host-has-questions-to-ask', JSON.stringify(there));

    // 1. THE FIRST VISIT: the workspace, and its tab.
    await press(`[data-nav="genie://workspace/${WORKSPACE}"]`);
    await press('[data-workspace-tab="compliance"]');
    check(await page(() => document.querySelector('[data-nav="genie://compliance"], [data-action="open-compliance"]') === null), '1-no-row-in-the-sidebar-and-no-button-on-the-bar');
    const first = await until(asking, 20_000, 200);
    check(first !== null, '1a-the-page-opens-on-one-question', first ?? (await text('body'))?.slice(0, 300));
    const all = await heading();
    check(all?.name === 'All questions' && all.count === there.questions, '1b-all-questions-counts-the-questions', `the page: ${JSON.stringify(all)}; the host: ${JSON.stringify(there)}`);
    await shot('1-first-visit');

    // 2. ONE ANSWER, pressed.
    await press('[data-compliance-next] [data-answer="yes"]');
    check(Boolean(await until(async () => { const now = await asking(); return now !== null && now !== first; }, 15_000, 200)), '2a-the-next-question-is-asked', await text('[data-compliance-ready]'));
    check(Boolean(await until(() => saved() === 1, 10_000, 100)), '2b-the-answer-is-in-the-workspaces-file', saved());
    const said = /(\d+) answered, (\d+) open/.exec(await text('[data-compliance-next]') ?? '');
    check(said !== null && Number(said[1]) === 1 && Number(said[1]) + Number(said[2]) === all?.count, '2c-answered-and-open-are-the-same-number-together', said?.[0]);
    await shot('2-one-answered');

    // 3. THE LIST, one click away.
    await press('[data-compliance-group="unresolved"] [data-action="toggle-group"]');
    const listed = await until(() => page(() => document.querySelectorAll('[data-compliance-group="unresolved"] [data-obligation]').length), 10_000, 200);
    const now = await heading();
    check(listed > 0 && now?.name === 'Unresolved' && now.count === listed, '3-the-list-opens-with-as-many-as-it-says', `${listed} listed; ${JSON.stringify(now)}`);
    await shot('3-the-list');

    // 4. ELSEWHERE AND BACK: the list is still open, and the page is where they had scrolled it.
    const place = () => page(() => { const e = document.querySelector('[data-workspace-body="compliance"] [data-kept-tab]'); return e ? { top: Math.round(e.scrollTop), listed: e.querySelectorAll('[data-compliance-group="unresolved"] [data-obligation]').length } : null; });
    const middle = await page(() => { const r = document.querySelector('[data-kept-tab]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: middle.x, y: middle.y, deltaX: 0, deltaY: 400 });
    await sleep(700);
    const left = await place();
    check(left !== null && left.top > 0 && left.listed === listed, '4a-scrolled-down-the-list', JSON.stringify(left));
    await press('[data-workspace-tab="files"]');
    check(Boolean(await until(async () => (await place()) === null, 10_000, 100)), '4b-another-tab');
    await press('[data-nav="genie://dashboard"]');
    await until(() => page(() => document.querySelector('[data-surface="dashboard"]') !== null), 10_000, 100);
    await press(`[data-nav="genie://workspace/${WORKSPACE}"]`);
    await press('[data-workspace-tab="compliance"]');
    const back = await until(place, 10_000, 100);
    check(JSON.stringify(back) === JSON.stringify(left), '4c-back-where-they-were', JSON.stringify({ left, back }));
    await shot('4-back-where-they-were');

    // 5. THE COMMAND, from the Dashboard: the tab of the workspace they were in last.
    await press('[data-nav="genie://dashboard"]');
    await until(() => page(() => document.querySelector('[data-surface="dashboard"]') !== null), 10_000, 100);
    const key = { key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 };
    for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, ...key });
    await press('[data-command-item="action:go-compliance"]');
    const opened = await until(() => page((id) => (document.querySelector(`[data-workspace-body="compliance"] [data-compliance-ready="${id}"]`) ? window.location.hash : null), WORKSPACE), 10_000, 100);
    check(/[/]compliance$/.test(opened ?? ''), '5-the-command-opens-that-workspaces-tab', opened);
    await shot('5-by-the-command');

    // 6-9. WHAT IS ONE CLICK DOWN (Tynn #520): what each says is read off the page, so a review or a guide more does not break this.
    const tab = async (id) => {
        await press(`[data-compliance-tab="${id}"]`);
        return until(() => text(`[data-compliance-panel="${id}"]`), 15_000, 200);
    };
    const said6 = await tab('runs'), reviews = await page((id) => window.genieTest.compliance.reviews(id).then((r) => (r.ok ? r.reviews.length : r.reason)), WORKSPACE);
    const runs = await until(() => page(() => { const p = document.querySelector('[data-compliance-panel="runs"]'); return p?.querySelector('[data-review], [data-reviews-none]') ? { reviews: p.querySelectorAll('[data-review]').length } : null; }), 15_000, 200);
    check(runs !== null && runs.reviews === reviews, '6-the-runs-list-every-review-the-host-has', JSON.stringify({ runs, reviews, said6 }));
    await shot('6-runs');
    await tab('findings');
    check(await until(() => page(() => document.querySelector('[data-compliance-panel="findings"] [data-action="go-to-runs"]') !== null), 15_000, 200) === true, '7-no-report-yet-and-the-way-to-the-runs', await text('[data-compliance-panel="findings"]'));
    await shot('7-findings');
    await tab('guides');
    const guides = await until(() => page(() => document.querySelectorAll('[data-compliance-panel="guides"] [data-guide]').length), 15_000, 200);
    check(guides > 0, '8-the-guides-are-listed', guides);
    await shot('8-guides');
    await press('[data-guide] [data-action="open-guide"]');
    const guide = () => page(() => { const p = document.querySelector('[data-workspace-body="compliance"] [data-compliance-panel="guides"]'); return p?.querySelector('[data-guide-step="1"]') ? { title: p.querySelector('h2')?.textContent, steps: p.querySelectorAll('[data-guide-step]').length } : null; });
    const read9 = await until(guide, 15_000, 200);
    await press('[data-workspace-tab="files"]');
    check(Boolean(await until(async () => (await guide()) === null, 10_000, 100)), '9a-another-tab');
    await press('[data-workspace-tab="compliance"]');
    const back9 = await until(guide, 15_000, 200);
    check(read9 !== null && JSON.stringify(back9) === JSON.stringify(read9), '9b-the-same-guide-is-open-on-return', JSON.stringify({ read9, back9 }));
    await shot('9-a-guide');

    // 10. WHY MIGHT I NEED THIS? (Tynn #1658)
    await press('[data-compliance-tab="workspace"]');
    await until(asking, 15_000, 200);
    const rows = () => page(() => JSON.stringify([...document.querySelectorAll('[data-workspace-body="compliance"] :is(button, h1, h2, p)')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); })));
    /** The ? at `selector`: opened by a click, looked at, and closed by Esc. */
    async function why(name, selector) {
        await until(() => page((q) => { const e = document.querySelector(q); e?.scrollIntoView({ block: 'center' }); return e !== null; }, selector), 10_000, 100);
        await sleep(300);
        const before = await rows();
        await press(selector);
        const open = await until(() => page((q) => {
            const panel = document.querySelector('[data-what-is-this]'), ask = document.querySelector(q);
            if (!panel || !panel.querySelector('[data-why], [data-about] [data-what]') || panel.classList.contains('invisible')) return null;
            const p = panel.getBoundingClientRect(), row = ask.closest('[data-compliance-next], [data-open-question]');
            const answers = [...(row?.querySelectorAll('[data-answer]') ?? [])];
            const over = answers.filter((b) => { const r = b.getBoundingClientRect(); return r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom; });
            const inner = panel.firstElementChild.lastElementChild;
            return { over: over.map((b) => b.dataset.answer), inSight: p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight, answers: row ? answers.length : null, below: inner.scrollHeight - inner.clientHeight, says: panel.textContent.slice(0, 160) };
        }, selector), 10_000, 100);
        check(open !== null && open.inSight && open.over.length === 0 && open.answers !== 0, `10-${name}-opens-in-sight-and-leaves-yes-and-no-free`, JSON.stringify(open));
        check((await rows()) === before, `10-${name}-nothing-on-the-page-moved`);
        await shot(`10-${name}`);
        await until(() => page(() => document.querySelector('[data-what-is-this]')?.contains(document.activeElement) === true), 5_000, 50);
        for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        check(Boolean(await until(() => page((q) => document.querySelector('[data-what-is-this]') === null && document.activeElement === document.querySelector(q), selector), 5_000, 50)), `10-${name}-esc-closes-it-and-the-keyboard-is-back`);
    }
    // One question that decides several has them all behind its ?: taken as it comes, whatever the content asks first.
    await why('first-to-answer', '[data-compliance-next] [data-help]');
    await press('[data-compliance-next] [data-answer="no"]');
    await until(() => page(() => document.querySelector('[data-compliance-group="does_not_apply"] [data-help]') !== null), 15_000, 200);
    await press('[data-compliance-group="unresolved"] [data-action="toggle-group"]');
    // What kind of thing it is stays on one line beside a long name, whatever the width.
    const oneLine = async (width) => {
        const kept = await page(() => [...document.querySelectorAll('[data-workspace-body="compliance"] [data-obligation] [data-nature]')].map((e) => { return { of: e.closest('[data-obligation]').dataset.obligation, high: Math.round(e.getBoundingClientRect().height), in: e.getBoundingClientRect().right <= e.closest('[data-obligation]').getBoundingClientRect().right }; }));
        const low = Math.min(...kept.map((k) => k.high));
        check(kept.some((k) => k.of === 'OBL-NIST-SSDF') && kept.every((k) => k.high === low && k.in), `10-the-kind-stays-on-one-line-${width}`, JSON.stringify({ seen: kept.length, not: kept.filter((k) => k.high !== low || !k.in) }));
    };
    for (const width of [1440, 1000, 480]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(600);
        if (width < 900 && await page(() => document.querySelector('[aria-label="Close chat"]') !== null)) await press('[aria-label="Close chat"]');
        await oneLine(width);
        if (width === 1000) { await page(() => document.querySelector('[data-obligation="OBL-NIST-SSDF"]')?.scrollIntoView({ block: 'center' })); await shot('10-long-name-1000'); continue; }
        for (const theme of ['light', 'dark']) {
            await page((to) => { document.documentElement.classList.toggle('dark', to === 'dark'); document.documentElement.setAttribute('data-theme', to); }, theme);
            await why(`question-${width}-${theme}`, '[data-compliance-next] [data-help]');
            await why(`law-${width}-${theme}`, '[data-obligation="OBL-HIPAA"] [data-help]');
            await why(`applies-${width}-${theme}`, '[data-compliance-group="applies"] [data-help]');
            await why(`does-not-apply-${width}-${theme}`, '[data-compliance-group="does_not_apply"] [data-help]');
        }
    }
    await press('[data-obligation="OBL-HIPAA"] [data-help]');
    await press('[data-what-is-this] [data-action="show-sources"]');
    check(Boolean(await until(() => page(() => { const links = [...document.querySelectorAll('[data-what-is-this] a[href^="https:"]')], last = links.at(-1)?.getBoundingClientRect(); return last !== undefined && links.at(-1).contains(document.elementFromPoint(last.x + 20, last.y + last.height / 2)); }), 10_000, 100)), '10-the-sources-are-one-click-further-and-in-sight');
    await shot('10-sources');
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
