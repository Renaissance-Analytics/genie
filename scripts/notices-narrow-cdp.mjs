#!/usr/bin/env node
/**
 * NOTICES IN A NARROW WINDOW (Tynn #1435, genie#2263), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/notices-narrow-cdp.mjs [out-dir]
 *   GENIE_TEST_MACHINE=1 node scripts/notices-narrow-cdp.mjs [out-dir] --form
 *
 * Two notices that need the person and one that only tells, then a long command an agent asks for, with the chat open:
 *   1024x768, 1050x720  one card, the others a line each, in half the page at most and never over the page's header; every
 *                       button of the page can be pressed; a line opens on a click
 *   the long command    all of it shown: it scrolls with the column, and Allow and Deny are in view
 *   the councils page and Settings under the same cards
 *   1440x900            one card that waits, the other a line, and what only tells a whole card (Tynn #1744); 1440x560, a low window
 *   a press at 1440     a request arrives while the mouse is on another card's Dismiss: in no frame does that move; the open card is answered
 *                       elsewhere: the next one's Dismiss comes up under the mouse and takes no press at first, and then it does
 *   nothing that waits goes by itself, and the number beside Dashboard counts all of it; Allow answers it, and the next opens
 * --form, a run of its own: a question with a form of two questions, whose agent is gone, beside the two notices at 1024x700.
 *   Its Answer and what is still missing are in view before anything is scrolled; the wheel reaches its last answer.
 * --pages, a run of its own: every page of the main window at 1440, 1024 and 480 with two cards standing. Whatever scrolls there is
 *   scrolled to its end, and what stands last in it must be free of the cards (toast-clear-sweep.mjs). The Genie browser's own page
 *   cannot be scrolled for the person: there each card can be put away. Then at 480 Unmount from Genie… and Delete… of an agent, reached
 *   with the wheel at their real length and pressed; every sort of layout, put on the page while the cards stand; and that nothing a person
 *   reads moves as a card comes and goes, in a page and in an agent's stream.
 * --low, a part of --pages by itself: the end of Settings in a low window (1280x800, 1440x808, 480x800), a form whose button is the last
 *   thing at the lower left, pressed for real while the notices stand.
 * --cost, a run of its own: how often the cards' room is looked at again while they stand, and how long one look takes, on the Dashboard
 *   with 12 agents at work and on a page with a terminal that writes all the time; each also with something beside it that changes in every frame.
 * Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { sweepUnderCards } from './toast-clear-sweep.mjs';

const WIN = process.platform === 'win32', FORM = process.argv.includes('--form'), PAGES = process.argv.includes('--pages'), COST = process.argv.includes('--cost'), LOW = process.argv.includes('--low'), OUT = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'ci-out/notices-narrow-1435'), PORT = 9589, INSPECT = 9590, started = Date.now(), sessions = [], checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
/** Every state is read and drawn, also after one is wrong: a run before the fix shows them all. */
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label} :: ${JSON.stringify(detail)}`);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
async function until(label, read, ms = 30_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await read().catch(() => null); if (v) return v; await sleep(150); } throw new Error(`${label} was not ready in ${ms} ms`); }

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', (e) => { clearTimeout(t); no(e); }, { once: true }); });
        sessions.push(c); return c;
    }
    send(method, params = {}) {
        const id = ++this.next;
        return new Promise((ok, no) => {
            const t = setTimeout(() => { this.pending.delete(id); no(new Error(`CDP ${method} timed out`)); }, 60_000);
            this.pending.set(id, (frame) => { clearTimeout(t); if (frame.error) no(new Error(frame.error.message)); else ok(frame.result); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a fixed function whose values come in as arguments (scripts/cdp-call.mjs): never code built from values. */
    async evaluate(what, ...args) {
        const raw = async (method, params) => { try { return { result: await this.send(method, params) }; } catch (error) { return { error: { message: error.message } }; } };
        const frame = typeof what === 'function' ? await callFunction(raw, what, args) : await raw('Runtime.evaluate', { expression: what, returnByValue: true, awaitPromise: true });
        if (frame.error) throw new Error(frame.error.message);
        if (frame.result.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
        return frame.result.result.value;
    }
}

let app, page, main, root, hostRecord, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-notices-narrow-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub, GENIE_PLAYWRIGHT_AUTO_INSTALL: '0' };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    writeFileSync(join(workspace, 'project.json'), JSON.stringify({ ...json(join(workspace, 'project.json')), tynn: { projectId: 'proj-storefront' } }));
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
    if (COST) {
        const all = json(join(runtime, 'agents.json'));
        for (let i = 1; i < 12; i++) all.push({ ...wren, id: `agent_${String(i).padStart(2, '0').repeat(16)}`, name: `helper-${i}`, threadId: null });
        writeFileSync(join(runtime, 'agents.json'), JSON.stringify(all));
        // Every session writes four times a second, as long as this run lives (scripts/stub-codex.mjs).
        writeFileSync(join(tmpdir(), 'genie-stub-codex-ticker'), String(process.pid));
    }
    if (PAGES) {
        // Pages as a person has them: several agents, and more files than the window is high.
        const all = json(join(runtime, 'agents.json'));
        for (let i = 1; i < 8; i++) all.push({ ...wren, id: `agent_${String(i).padStart(2, '0').repeat(16)}`, name: `helper-${i}`, threadId: null });
        writeFileSync(join(runtime, 'agents.json'), JSON.stringify(all));
        for (let i = 1; i <= 60; i++) writeFileSync(join(workspace, `page-${String(i).padStart(2, '0')}.md`), `page ${i}`);
    }
    // TWO THAT NEED THE PERSON, as an earlier run of Genie left them: an update that was not installed, and a leaked secret.
    const home = join(root, '.genie'), LOG = join(home, 'logs', 'genie-updater.log'); mkdirSync(join(home, 'logs'), { recursive: true });
    writeFileSync(LOG, 'updater: the update was not installed');
    writeFileSync(join(runtime, 'update-failed.json'), JSON.stringify({ at: started - 60_000, reason: 'Genie was still running from its install after 30 s. Nothing was replaced; open Genie and install the update again.', log: LOG, to: '2.0.0-beta.99', from: json('package.json').version }));
    writeFileSync(join(home, 'security-notices.json'), JSON.stringify({ alerts: [{ projects: ['proj-storefront'], key: 'acme/storefront:secret-scanning:3', ref: 'acme/storefront#3', title: 'Example API token in a fixture', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/secret-scanning/3', at: started - 4 * 60_000, handled: null, github: { state: 'open', reason: null } }], dismissed: [] }));
    const ask = (header, question, options) => ({ header, question, options: options.map(([label, description]) => ({ label, description })) });
    if (FORM) writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], questions: [{
        id: 'q_form1435', key: 'form1435', agentId: `agent_${'e5'.repeat(16)}`, agentName: 'rowan', workspaceId: 'tynn', priority: 'normal', askedAt: new Date(started - 5 * 60_000).toISOString(),
        questions: [
            ask('Region', 'Where should the storefront be hosted?', [['Frankfurt', 'Nearest to most of the visitors'], ['Dublin', 'The cheaper of the two'], ['Both', 'One takes over when the other is down']]),
            ask('Backups', 'How long should backups be kept?', [['A week', 'Enough to undo a mistake'], ['A month', 'Covers one closing of the books'], ['A year', 'The most storage']]),
        ],
    }] }));
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    await page.send('Page.enable');
    const size = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(700); };
    await size(1024, 768);

    await closeWhatsNew((expression) => page.evaluate(expression));


    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const shot = async (name) => { await sleep(400); const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    /** A real press in the middle of what the selector finds, once it can be pressed there. */
    const press = async (selector) => {
        const at = await until(selector, () => page.evaluate((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled || document.visibilityState !== 'visible') return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector));
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const go = async (route, surface) => { await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#${route}`); await until(route, () => page.evaluate((s) => Boolean(document.querySelector(`[data-surface="${s}"]`)), surface), 20_000); await sleep(600); };
    /** What lies over the page: the column, its cards and lines, and what of the page's header it covers. */
    const over = () => page.evaluate(() => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
        const region = document.querySelector('[data-toast-region]'), column = document.querySelector('[data-toast-column]'), r = region.getBoundingClientRect(), c = column.getBoundingClientRect();
        const inView = (el) => { const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y); return b.width > 0 && y > 0 && y < innerHeight && Boolean(hit) && (hit === el || el.contains(hit)); };
        const cards = [...column.querySelectorAll('[data-approval-toast], [data-notice-toast], [data-alert-toast]')].filter((el) => el.getBoundingClientRect().height > 0);
        // In the folded sidebar the count is a dot whose words say it ("2 waiting"), in the whole one a number (Tynn #1306).
        const counted = () => {
            const row = document.querySelector('[data-rail] [data-nav="genie://dashboard"]'), whole = row?.closest('[data-rail]')?.getAttribute('data-rail') === 'expanded';
            const el = row?.querySelector(whole ? '[data-deck-badge]' : '[data-react-fancy-sidebar-dot]');
            if (!el || el.getBoundingClientRect().width === 0) return 0;
            return Number.parseInt((whole ? el : row.querySelector('[data-react-fancy-sidebar-dot-label]'))?.textContent?.trim() ?? '', 10) || 0;
        };
        const header = document.querySelector('main [data-view-header]')?.getBoundingClientRect() ?? null;
        return {
            page: `${Math.round(r.width)}x${Math.round(r.height)}`, share: Math.round((c.height / r.height) * 100) / 100, column: box(column),
            cards: cards.map((el) => ({ id: el.getAttribute('data-approval-toast') ?? el.getAttribute('data-notice-toast') ?? el.getAttribute('data-alert-toast'), box: box(el), whole: el.scrollHeight <= el.clientHeight + 1, answers: [...el.querySelectorAll('[data-approval-option]')].map((b) => ({ name: b.innerText.trim(), inView: inView(b) })) })),
            lines: [...column.querySelectorAll('[data-toast-line]')].map((el) => ({ id: el.getAttribute('data-toast-line'), says: el.innerText.trim(), high: Math.round(el.getBoundingClientRect().height), inView: inView(el) })),
            belowHeader: header === null || c.top >= header.bottom, badge: counted(),
        };
    });
    /** The page's own buttons that no scrolling brings out from under the cards. */
    const covered = () => page.evaluate(() => {
        const lost = [], main = document.querySelector('main'), drawn = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.closest('[aria-hidden="true"]'); };
        // A page with nothing to press (the Councils page while nobody is signed in) is measured by its words.
        const controls = [...main.querySelectorAll('button, a[href], input')].filter(drawn), all = controls.length > 0 ? controls : [...main.querySelectorAll('p, h1, h2, h3')].filter((el) => drawn(el) && el.innerText.trim());
        for (const el of all) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            if (hit?.closest('[data-toast-column]')) lost.push(el.getAttribute('data-action') ?? el.getAttribute('data-settings-nav') ?? el.innerText.trim().slice(0, 40));
        }
        for (let el = main; el; el = el.parentElement) el.scrollTop = 0;
        for (const el of main.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
        return { of: all.length, by: controls.length > 0 ? 'controls' : 'words', lost };
    });
    const one = (o) => o.cards.length === 1 && o.share <= 0.51 && o.belowHeader && o.lines.every((l) => l.high <= 32) && o.cards[0].answers.length > 0 && o.cards[0].answers.every((a) => a.inView);
    const fail = (what) => main.evaluate(what === 1 ? "setTimeout(() => { throw new Error('a list could not be read'); }, 0); true" : "setTimeout(() => { throw new Error('a picture could not be read'); }, 0); true");

    /** The real wheel over the page's or a card's middle. One call may stay unanswered on a test machine (plan-popover-cdp.mjs). */
    const wheel = async (at, by) => { for (let i = 0; i < 12; i++) { await Promise.race([page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: by }).catch(() => null), sleep(2_000)]); await sleep(60); } await sleep(400); };

    const form = async () => {
        await go('genie://dashboard', 'dashboard');
        await size(1024, 700);
        const Q = '[data-notice-toast="q_form1435"]';
        await until('the three', async () => { const o = await over(); return o.cards.length + o.lines.length === 3 ? o : null; }, 60_000);
        if (await page.evaluate(() => Boolean(document.querySelector('[data-toast-line="q_form1435"]')))) await press('[data-toast-line="q_form1435"]');
        // Its agent is gone, so the form is behind one press.
        await press(`${Q} [data-action="deck-answer-anyway"]`); await sleep(500);
        const read = () => page.evaluate((sel) => {
            const card = document.querySelector(sel), c = card.getBoundingClientRect(), foot = card.querySelector('[data-question-foot]').getBoundingClientRect();
            const free = (el) => { if (!el) return false; const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return Boolean(hit) && (hit === el || el.contains(hit)); };
            const options = [...card.querySelectorAll('[data-deck-question] [role="group"] button')];
            const submit = card.querySelector('[data-action="deck-submit"]');
            return { submit: free(submit), can: !submit.disabled, missing: card.querySelector('[data-question-remaining]')?.innerText ?? null, missingSeen: free(card.querySelector('[data-question-remaining]')), ...(() => { const column = card.closest('[data-toast-column]'); return { top: Math.round(c.top - column.getBoundingClientRect().top), toEnd: Math.round(c.bottom - column.getBoundingClientRect().bottom), inner: [...card.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).length }; })(), y: Math.round(submit.getBoundingClientRect().top * 100) / 100,
                foot: { left: Math.round(foot.left - c.left), right: Math.round(c.right - foot.right), bottom: Math.round(c.bottom - foot.bottom) }, seen: options.map(free), middle: { x: c.left + c.width / 2, y: (Math.max(c.top, card.closest('[data-toast-column]').getBoundingClientRect().top) + foot.top) / 2 } };
        }, Q);
        let now = await over(), f = await read();
        check('form-at-its-start', now.cards.length === 1 && now.lines.length === 2 && now.share <= 0.51 && now.belowHeader && f.toEnd > 0 && f.top >= 0 && f.inner === 0 && f.submit && !f.can && f.missingSeen && f.seen[0], 'nothing scrolled: Answer, and that two are still to answer, are in view', { ...now, form: f });
        await shot('15-a-form-1024x700');
        await press(`${Q} [data-deck-question="0"] [role="group"] button:nth-of-type(1)`);
        const began = f.y;
        await wheel(f.middle, 60); f = await read();
        check('form-at-its-end-its-buttons-are-where-they-were', f.toEnd === 0 && f.y === began, 'scrolled to its end, Answer has not moved', { began, now: f.y, toEnd: f.toEnd });
        check('form-at-its-end', f.toEnd === 0 && f.inner === 0 && f.submit && !f.can && f.missingSeen, 'at its end: the same buttons, one still to answer', f);
        await page.evaluate((sel) => { document.querySelector(sel).scrollIntoView({ block: 'nearest' }); return true; }, `${Q} [data-deck-question="1"] [role="group"] button:nth-of-type(3)`);
        await press(`${Q} [data-deck-question="1"] [role="group"] button:nth-of-type(3)`); await sleep(300);
        f = await read();
        check('form-answered', f.submit && f.can && f.missing === null, 'its last answer can be pressed, and then Answer', f);
        await shot('16-the-form-filled-1024x700');
        // Half of a window of an odd height is no whole pixel, nor is a card: its start and its end stand alike at each.
        for (const high of [701, 702, 703, 733]) {
            await size(1024, high);
            await wheel((await read()).middle, -100); const from = await read();
            await wheel(from.middle, 100); const to = await read();
            check(`form-at-its-end-in-a-window-${high}-high`, from.toEnd > 0 && to.toEnd === 0 && to.y === from.y, 'its end is its edge, and Answer has not moved', { from: from.y, to: to.y, toEnd: [from.toEnd, to.toEnd] });
        }
        await size(1024, 700);
    };

    /** THE LAST BUTTONS OF AN AGENT'S SETTINGS at 480, nothing made longer: the wheel brings them out, and a press does what they say. */
    const reached = async (agent) => {
        for (const [id, says] of [['unmount-at-480', 'Unmount from Genie…'], ['delete-at-480', 'Delete…']]) {
            try {
                await size(480, 800); await go('genie://dashboard', 'dashboard'); await go(`${agent}?tab=settings`, 'agent'); await sleep(500);
                const find = () => page.evaluate((text) => {
                    const el = [...document.querySelectorAll('main button')].find((b) => b.innerText.trim() === text && b.getBoundingClientRect().width > 0);
                    if (!el) return null;
                    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
                    let up = el.parentElement; while (up && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement;
                    const u = up.getBoundingClientRect();
                    return { x, y, free: Boolean(hit) && (hit === el || el.contains(hit)), under: hit?.closest('[data-toast-column]') !== null, wheel: { x: u.right - 24, y: u.top + 30 }, cards: document.querySelectorAll('[data-toast-column] [data-toast-fold]').length };
                }, says);
                const first = await until(says, find);
                await wheel(first.wheel, 400);
                const at = await find();
                if (at.free) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
                const asked = await until('its question', () => page.evaluate(() => document.querySelector('[data-action="confirm-delete"]')?.innerText.trim() ?? null), 6_000).catch(() => null);
                check(id, at.free && first.cards >= 2 && asked !== null, `${says} is reached with the wheel at its real length, and a press asks`, { first, at, asked });
                await shot(`17-${id}`);
                if (asked !== null) await press('[data-action="cancel-delete"]');
            } catch (e) { check(id, false, 'it could be tried', String(e.message).slice(0, 200)); await shot(`17-${id}`); }
        }
    };
    /** EVERY SORT OF LAYOUT, put on the page while the cards stand: the last thing in it is free at its end, and gone it leaves nothing. */
    const sorts = async () => {
        await size(1024, 768); await go('genie://dashboard', 'dashboard');
        const ROWS = 'height:3000px;background:linear-gradient(#0000,#0000)';
        for (const [id, style, inner] of [['block', '', ROWS], ['column', 'display:flex;flex-direction:column', `${ROWS};flex:none`], ['row', 'display:flex;align-items:flex-start;padding-bottom:8px', `${ROWS};width:200px`], ['grid', 'display:grid;grid-template-columns:1fr 1fr;align-content:start', ROWS], ['fits', '', 'height:100%'], ['runs-out', '', 'height:100%']]) {
            await page.evaluate((s, i, runsOut) => {
                const box = document.createElement('div'), hold = document.createElement('div'), last = document.createElement('button');
                box.id = 'sort-1435'; box.setAttribute('style', `position:absolute;inset:0;z-index:5;overflow-y:auto;background:var(--bg-1);${s}`);
                hold.setAttribute('style', `${i};display:flex;align-items:flex-end;box-sizing:border-box`); last.textContent = 'The last one'; last.setAttribute('style', 'margin-left:40px;height:28px');
                hold.appendChild(last); box.appendChild(hold);
                // As high as the page, and what it holds longer: a workspace's page.
                if (runsOut) { const long = document.createElement('div'); long.setAttribute('style', 'height:3000px;flex:none;display:flex;align-items:flex-end'); long.appendChild(last); hold.style.alignItems = 'flex-start'; hold.appendChild(long); }
                document.querySelector('[data-toast-region]').appendChild(box); return true;
            }, style, inner, id === 'runs-out');
            await sleep(500);
            const at = await page.evaluate(() => {
                const box = document.getElementById('sort-1435'), last = box.querySelector('button'), mark = box.getAttribute('data-toast-room'), start = box.scrollTop;
                box.scrollTop = box.scrollHeight;
                const b = last.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), cards = document.querySelector('[data-toast-column]').getBoundingClientRect();
                return { mark, start, free: hit === last, gap: Math.round(cards.top - b.bottom), cards: Math.round(cards.height) };
            });
            check(`sort-${id}`, at.mark !== null && at.start === 0 && at.free && at.gap >= 0 && at.gap <= 60, 'put there while the cards stand: its last button is free at its end, with one room and not two', at);
            await page.evaluate(() => { document.getElementById('sort-1435').remove(); return true; }); await sleep(300);
        }
    };
    /** The first words in view of the longest area of the page, and where it is scrolled. */
    const readArea = (sel) => page.evaluate((s) => {
        const areas = [...document.querySelectorAll(s)].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > 100), el = areas.reduce((a, b) => (b.scrollHeight - b.clientHeight > a.scrollHeight - a.clientHeight ? b : a)), box = el.getBoundingClientRect();
        const words = [...el.querySelectorAll('*')].filter((x) => x.childElementCount === 0 && x.textContent.trim() && x.getBoundingClientRect().height > 0), first = words.find((x) => x.getBoundingClientRect().top >= box.top), cards = document.querySelector('[data-toast-column]').getBoundingClientRect();
        const last = words.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a)).getBoundingClientRect();
        return { x: box.right - 24, y: box.top + 60, top: Math.round(el.scrollTop), end: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop), of: el.scrollHeight, words: first.textContent.trim().slice(0, 40), at: Math.round(first.getBoundingClientRect().top), lastBottom: Math.round(last.bottom), cardsTop: Math.round(cards.top), mark: el.getAttribute('data-toast-room'), follows: el.getAttribute('data-react-fancy-virtual-list-following') };
    }, sel);
    /** THE END OF THREE PAGES, reached with the wheel at their real length: a workspace's agents, its settings and its files. */
    const ends = async (ws) => {
        for (const [width, height] of [[1440, 900], [480, 800]]) {
            await size(width, height);
            for (const [name, route] of [['dashboard', ws], ['settings', `${ws}?view=settings`], ['files', `${ws}?panel=files`]]) {
                await go(route, 'workspace'); await sleep(1_500);
                const from = await readArea('main, main *');
                await wheel(from, 9_000); await sleep(600);
                const at = await readArea('main, main *');
                const free = await page.evaluate(sweepUnderCards).then((s) => s.lost);
                check(`end-of-${name}-${width}`, from.top === 0 && at.top > 0 && at.end <= 2 && at.lastBottom <= at.cardsTop && free.length === 0, 'its last line stands above the cards', { ...at, lost: free });
                await shot(`23-end-of-${name}-${width}`);
            }
        }
    };
    /** A LOW WINDOW, the end of Settings: a form whose button is the last thing at the lower left, as the names of a new profile are, pressed for real. */
    const low = async () => {
        await go('genie://dashboard', 'dashboard');
        await until('the two that wait', async () => { const o = await over(); return o.cards.length + o.lines.length >= 2; }, 60_000);
        for (const [width, height] of [[1280, 800], [1440, 808], [480, 800]]) {
            await size(width, height); await go('genie://dashboard', 'dashboard'); await go('genie://settings/providers', 'settings'); await sleep(800);
            // The page itself, the widest: the list of pages beside it scrolls too.
            const from = await page.evaluate(() => {
                const areas = [...document.querySelectorAll('main, main *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > 100 && !el.parentElement.closest('[data-toast-column]')), wide = Math.max(...areas.map((el) => el.clientWidth)), el = areas.filter((a) => a.clientWidth > wide * 0.7).at(-1), b = el.getBoundingClientRect();
                const form = document.createElement('div'); form.id = 'low-1435'; form.setAttribute('style', 'padding:12px 24px;border-left:3px solid var(--danger);background:var(--bg-2)');
                for (const name of ['Sign-in start address', 'Region of that sign-in', 'Account number', 'Role']) { const label = document.createElement('label'), input = document.createElement('input'); label.textContent = name; label.setAttribute('style', 'display:block;margin-bottom:12px'); input.setAttribute('style', 'display:block;width:260px;height:30px;border:1px solid var(--border-2)'); label.appendChild(input); form.appendChild(label); }
                const button = document.createElement('button'); button.textContent = 'Set it up and sign in'; button.setAttribute('style', 'height:28px'); button.addEventListener('click', (e) => { button.dataset.pressed = String(e.isTrusted); });
                form.appendChild(button); el.appendChild(form); return { x: b.right - 24, y: b.top + 60 };
            });
            // One that only tells beside the two that wait: it is there for 12 s.
            await fail(1); await sleep(1_200);
            await wheel(from, 9_000);
            const at = await page.evaluate(() => {
                const form = document.getElementById('low-1435'), cards = document.querySelector('[data-toast-column]').getBoundingClientRect();
                const hit = (el) => { const b = el.getBoundingClientRect(), h = document.elementFromPoint(b.left + 8, b.top + b.height / 2); return h === el; };
                return { notices: document.querySelectorAll('[data-toast-column] [data-notice-toast], [data-toast-column] [data-alert-toast], [data-toast-column] [data-toast-line]').length, cardsTop: Math.round(cards.top), formBottom: Math.round(form.getBoundingClientRect().bottom), wide: Math.round(form.getBoundingClientRect().width), overIt: form.getBoundingClientRect().left < cards.right, free: [...form.querySelectorAll('input,button')].map(hit) };
            });
            await shot(`24-low-settings-end-${width}`);
            if (at.free.at(-1)) await press('#low-1435 button');
            const pressed = await page.evaluate(() => document.querySelector('#low-1435 button').dataset.pressed ?? null);
            check(`low-settings-end-${width}`, at.notices >= 2 && at.wide > 250 && at.overIt && at.free.at(-1) && at.free.at(-2) && at.formBottom <= at.cardsTop && pressed === 'true', `Settings at ${width}x${height}, at its end: the last field and the button at the lower left are clear of the notices, and a real press reaches the button`, { ...at, pressed });
            await page.evaluate(() => { document.getElementById('low-1435').remove(); return true; });
        }
    };
    /** WHAT IS READ DOES NOT MOVE as a card comes (Genie says it recovered) and goes by itself after 12 s. */
    const still = async (agent) => {
        await size(1440, 900);
        const read = readArea;
        const round = async (sel) => {
            const before = await read(sel); await fail(1);
            const came = await until('the third card', async () => { const r = await read(sel); return r.cardsTop < before.cardsTop - 20 ? r : null; }, 10_000).catch(() => read(sel));
            await sleep(14_000);
            return { before, came, gone: await read(sel) };
        };
        const same = (a, b) => a.words === b.words && Math.abs(a.at - b.at) <= 1 && a.top === b.top;
        await go('genie://settings', 'settings');
        const PAGE = 'main *', start = await read(PAGE);
        await wheel(start, 25);
        const up = await round(PAGE);
        check('scrolled-up-stays', up.before.top > 0 && up.came.cardsTop < up.before.cardsTop && same(up.before, up.came) && same(up.before, up.gone), 'scrolled up in Settings: the same words at the same place as a card comes and goes', up);
        await wheel(start, 2_000);
        const end = await round(PAGE);
        check('at-the-end-stays', end.before.end <= 2 && end.came.end <= 2 && end.came.lastBottom <= end.came.cardsTop && end.gone.top === end.came.top, 'at the end of Settings: still at its end, above the cards, and it does not move as the card goes', end);
        await shot('18-at-the-end-1440');

        // AN AGENT'S STREAM, which follows its end by itself.
        await go(agent, 'agent');
        const LIST = 'main [data-react-fancy-virtual-list]';
        // Each turn answers and ends, so the next one goes.
        const reply = join(tmpdir(), 'genie-stub-codex-reply');
        writeFileSync(reply, JSON.stringify({ owner: process.pid, text: 'Done. The storefront is up to date.' }));
        for (let i = 0; i < 26; i++) { await page.evaluate((id, n) => window.genieTest.prompt(id, `hello ${n}`).then((r) => JSON.stringify(r)), wren.id, i); await sleep(1_200); }
        const long = await until('a stream longer than its page', async () => { const r = await read(LIST); return r.of > 1_300 ? r : null; }, 90_000).finally(() => rmSync(reply, { force: true }));
        await sleep(2_000);
        // One that lost its mark and got it again would never stand still.
        const seen = new Set(); for (let i = 0; i < 20; i++) { seen.add(await page.evaluate((s) => { const el = document.querySelector(s); return `${el.getAttribute('data-toast-room')} ${el.clientHeight}`; }, LIST)); await sleep(50); }
        check('the-stream-stands-still', seen.size === 1 && [...seen][0].startsWith('list '), 'the list is made shorter once, and stays so', [...seen]);
        const live = await round(LIST);
        check('the-stream-follows-above-the-cards', live.before.follows === 'true' && live.came.follows === 'true' && live.before.lastBottom <= live.before.cardsTop && live.came.lastBottom <= live.came.cardsTop && live.came.end <= 2, 'an agent’s stream that follows: its last row stays above the cards, also when one comes', live);
        await shot('19-the-stream-follows-1440');
        await wheel(long, -40);
        const back = await round(LIST);
        check('the-stream-scrolled-up-stays', back.before.follows === 'false' && back.before.end > 50 && same(back.before, back.came) && same(back.before, back.gone), 'scrolled up in the stream: the same row at the same place as a card comes and goes', back);
        await shot('20-the-stream-scrolled-up-1440');
    };

    /** For that long: how often the column was looked at, how long each look took, and what changed on the page meanwhile. */
    const gauge = (ms, busy) => page.evaluate(async (time, where) => {
        const column = document.querySelector('[data-toast-column]'), real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'), frame = window.requestAnimationFrame, took = [];
        let hit = false, looks = 0, changes = 0, inside = 0, frames = 0, on = true;
        Object.defineProperty(column, 'offsetHeight', { configurable: true, get() { hit = true; looks++; return real.get.call(this); } });
        window.requestAnimationFrame = (run) => frame.call(window, (t) => { hit = false; const from = performance.now(); run(t); if (hit) took.push(performance.now() - from); });
        const seen = new MutationObserver((all) => { for (const { target } of all) { changes++; if (target.closest?.('.xterm')) inside++; } });
        seen.observe(document.querySelector('[data-toast-region]'), { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
        const spin = where === null ? null : document.querySelector(where).appendChild(document.createElement('i'));
        const turn = () => { frames++; if (spin) spin.style.opacity = String(frames % 2 / 2); if (on) frame.call(window, turn); };
        turn();
        await new Promise((done) => setTimeout(done, time));
        on = false; seen.disconnect(); spin?.remove(); window.requestAnimationFrame = frame; delete column.offsetHeight;
        took.sort((a, b) => a - b);
        const at = (part) => Math.round((took[Math.min(took.length - 1, Math.floor(took.length * part))] ?? 0) * 100) / 100, per = (n) => Math.round(n / time * 10_000) / 10;
        return { looksPerSecond: per(looks), msPerLook: { half: at(0.5), most: at(0.95), longest: at(1) }, msPerSecond: Math.round(took.reduce((a, b) => a + b, 0) / time * 10_000) / 10,
            changesPerSecond: per(changes), insideATerminal: per(inside), framesPerSecond: per(frames), areas: document.querySelectorAll('main [class*="overflow"]').length, elements: document.querySelectorAll('main *').length };
    }, ms, busy ?? null);

    const cost = async () => {
        await size(1440, 900);
        await go('genie://dashboard', 'dashboard');
        await until('the two that wait', async () => { const o = await over(); return o.cards.length + o.lines.length >= 2; }, 60_000);
        const agents = json(join(runtime, 'agents.json')).filter((a) => a.provider === 'codex').map((a) => a.id);
        const said = [];
        for (const id of agents) said.push(await page.evaluate((a) => window.genieTest.prompt(a, 'Work.').then((r) => JSON.stringify(r)), id));
        // All of them on the page, also one that did not start.
        await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((x) => /^Stopped [1-9]/.test(x.textContent.trim())); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); });
        const rows = () => page.evaluate(() => { const own = (re) => [...document.querySelectorAll('main *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && re.test(n.textContent.trim()))).length; return { rows: own(/^(helper-[0-9]+|wren)$/), working: own(/^Working$/) }; });
        await until('twelve at work', async () => { const r = await rows(); return r.rows >= 12 && r.working >= 12 ? r : null; }, 90_000).catch(() => null);
        const stand = await rows();
        console.log(`COST agents ${JSON.stringify({ ...stand, said })}`.slice(0, 1500));
        // A look every 100 ms at most, and no more than 2 of 100 ms of the window's time.
        const small = (g) => g.looksPerSecond <= 11 && g.msPerSecond <= 20;
        const tell = (name, g, ok, label) => { console.log(`COST ${name} ${JSON.stringify(g)}`); check(`cost-${name}`, ok, label, g); };
        let g = await gauge(15_000);
        tell('dashboard', g, small(g) && stand.rows >= 12, `the Dashboard with ${stand.rows} agents on it, ${stand.working} at work`);
        await shot('21-cost-dashboard');
        g = await gauge(10_000, 'main');
        tell('dashboard-every-frame', g, small(g) && g.looksPerSecond >= 5 && g.changesPerSecond > 20, 'something on it changes in every frame');
        const opened = await page.evaluate((id) => window.genieTest.terminals.open(id, { cols: 120, rows: 30 }).then((t) => t.id), wren.workspaceId);
        await go(`genie://workspace/${encodeURIComponent(wren.workspaceId)}?view=terminals`, 'workspace');
        await until('the terminal on the page', () => page.evaluate(() => Boolean(document.querySelector('main .xterm'))), 30_000);
        await page.evaluate((id, line) => Promise.resolve(window.genieTest.terminals.write(id, line)).then(() => true), opened, 'while :; do date +%s%N; sleep 0.02; done\r');
        await sleep(3_000);
        g = await gauge(15_000);
        tell('terminal', g, small(g) && g.insideATerminal > 5, 'a terminal that writes all the time');
        await shot('22-cost-terminal');
        g = await gauge(10_000, 'main .xterm');
        tell('terminal-every-frame-inside', g, small(g) && g.insideATerminal > 20 && g.looksPerSecond <= 11, 'something inside the terminal changes in every frame');
    };

    const pages = async () => {
        await go('genie://dashboard', 'dashboard');
        await until('the two that wait', async () => { const o = await over(); return o.cards.length + o.lines.length >= 2; }, 60_000);
        const ws = `genie://workspace/${encodeURIComponent(wren.workspaceId)}`, agent = `genie://agent/${encodeURIComponent(wren.id)}`;
        const list = [
            ['dashboard', 'genie://dashboard', 'dashboard'], ['dashboard-activity', 'genie://dashboard', 'dashboard', '[data-dashboard-tab="activity"]'],
            ['inbox', 'genie://mail', 'mail'], ['genie', 'genie://agent/genie', 'agent'], ['councils', 'genie://councils', 'councils'],
            ...['sites', 'processes', 'services'].map((t) => [`hosting-${t}`, `genie://hosting?tab=${t}`, 'hosting']),
            ['browser', 'genie://browser', 'browser'], ['knowledge', 'genie://knowledge', 'knowledge'], ['flows', 'genie://flows', 'flows'],
            ...['general', 'toolchain', 'providers', 'notifications'].map((s) => [`settings-${s}`, `genie://settings/${s}`, 'settings']),
            ...['home', 'terminals', 'settings', 'github', 'tynn', 'artboard', 'storage', 'compliance'].map((v) => [`workspace-${v}`, v === 'home' ? ws : `${ws}?view=${v}`, 'workspace']),
            ['workspace-files', `${ws}?panel=files`, 'workspace'],
            ...['stream', 'files', 'changes', 'shells', 'activity', 'settings'].map((t) => [`agent-${t}`, t === 'stream' ? agent : `${agent}?tab=${t}`, 'agent']),
        ];
        const places = new Map();
        for (const [width, height] of [[1440, 900], [1024, 768], [480, 800]]) {
            await size(width, height);
            for (const [name, route, surface, tab] of list) {
                const id = `${name}-${width}`;
                try {
                    await go(route, surface);
                    if (tab) { await page.evaluate((sel) => { document.querySelector(sel)?.click(); return true; }, tab); await sleep(400); }
                    const s = await page.evaluate(sweepUnderCards), red = s.scrollers.filter((x) => !x.free);
                    const at = await page.evaluate(() => window.location.hash);
                    // The browser's page is not Genie's to scroll: its cards can be put away.
                    const away = name === 'browser' ? await page.evaluate(() => [...document.querySelectorAll('[data-toast-column] [data-notice-toast]')].every((c) => [...c.querySelectorAll('[data-approval-option]')].some((b) => /Dismiss|Not now/.test(b.innerText)))) : null;
                    const ok = s.cards >= 2 && (away !== null ? away : red.length === 0 && s.lost.length === 0);
                    for (const x of red) places.set(x.area, [...(places.get(x.area) ?? []), id]);
                    for (const x of s.lost) places.set(`control "${x.what}" (${x.area})`, [...(places.get(`control "${x.what}" (${x.area})`) ?? []), id]);
                    check(id, ok, 'whatever scrolls here can be scrolled clear of the cards', { at, ...s, ...(away === null ? {} : { away }) });
                    if (!ok) await shot(`page-${id}`);
                } catch (e) { check(id, false, 'the page opened', String(e.message).slice(0, 200)); await shot(`page-${id}`); }
            }
        }
        await reached(agent); await sorts(); await ends(ws); await low(); await still(agent);
        for (const [area, where] of places) console.log(`PLACE ${area} :: ${where.length} ${where.join(' ')}`);
        console.log(`PLACES ${places.size}`);
    };

    const notices = async () => {
        // THREE NOTICES. The one that only tells is there for 12 s, so the sizes come right after one another.
        await go('genie://dashboard', 'dashboard');
        await until('the two that wait', async () => { const o = await over(); return o.cards.length + o.lines.length >= 2; }, 60_000);
        await fail(1);
        let now = await until('the third', async () => { const o = await over(); return o.cards.length + o.lines.length === 3 ? o : null; }, 10_000).catch(over);
        check('three-at-1024', one(now) && now.lines.length === 2 && now.lines.every((l) => l.inView), 'one card with its buttons, two lines, half the page at most, the header free', now);
        await shot('1-three-notices-1024');
        await size(1050, 720); now = await over();
        check('three-at-1050', one(now) && now.lines.length === 2 && now.lines.every((l) => l.inView), 'the same at 1050x720', now);
        await shot('2-three-notices-1050');
        await size(1440, 900); now = await over();
        check('three-at-1440', now.lines.length === 1 && now.cards.length === 2 && now.belowHeader && now.cards.every((c) => c.whole), 'at 1440 the open one of the two that wait and the one that only tells are whole, the other is a line, the header free', now);
        await shot('3-three-notices-1440');
        await size(1024, 768); await sleep(13_000);
        now = await over();
        const waiting = [...now.cards, ...now.lines].map((x) => x.id);
        check('what-waits-stays', waiting.length === 2 && now.badge === 2, 'the one that only tells has gone, the two that wait have not, and both are counted', now);
        let free = await covered();
        check('dashboard-free-1024', free.of > 0 && free.lost.length === 0, 'every button of the Dashboard can be pressed', free);
        const line = now.lines[0]?.id, card = now.cards[0]?.id;
        await press(`[data-toast-line="${line}"]`); await sleep(400);
        now = await over();
        check('a-line-opens', now.cards.length === 1 && now.cards[0].id === line && now.lines.map((l) => l.id).join() === card && one(now), 'a click on the line opens it and folds the other', now);
        await shot('4-the-other-opened-1024');

        // A LONG COMMAND.
        const command = ['set -euo pipefail', ...Array.from({ length: 40 }, (_, i) => `node scripts/build-page.mjs --page ${i + 1} --out build/pages/${i + 1} --check`)].join(String.fromCharCode(10));
        writeFileSync(join(tmpdir(), 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command }));
        await page.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), wren.id);
        await until('the agent to run', () => page.evaluate((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), wren.id), 60_000);
        await page.evaluate((id) => window.genieTest.prompt(id, 'build the pages').then((r) => JSON.stringify(r)), wren.id);
        const ASK = `approval:${wren.id}`;
        now = await until('the approval', async () => { const o = await over(); return [...o.cards, ...o.lines].some((x) => x.id === ASK) ? o : null; }, 60_000);
        check('an-arrival-takes-nobody-s-place', now.cards.length === 1 && now.cards[0].id === line && now.lines.some((l) => l.id === ASK) && now.badge === 3, 'the open card stays open; the approval is a line, and counts', now);
        // THREE THAT WAIT, the second line pressed.
        const second = now.lines[1].id, before = now;
        await press(`[data-toast-line="${second}"]`); await sleep(400);
        now = await over();
        check('the-second-line-opens', before.lines.length === 2 && now.cards[0]?.id === second && now.lines.length === 2 && one(now), 'three wait at 1024: the second line pressed opens that one, and the other two are the lines', { before: before.lines.map((l) => l.id), ...now });
        await shot('12-three-waiting-second-pressed-1024');
        if (second !== ASK) await press(`[data-toast-line="${ASK}"]`);
        await press('[data-approval-toast] [data-approval-show-all]'); await sleep(400);
        now = await over();
        /** The column is what scrolls, and nothing in it does (Tynn #1744). */
        const scrolls = () => page.evaluate(() => { const c = document.querySelector('[data-toast-column]'), own = document.querySelector('[data-toast-corner]').getBoundingClientRect(); return { high: c.clientHeight, of: c.scrollHeight, inner: [...c.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).length, fromTop: Math.round(own.top - c.getBoundingClientRect().top) }; });
        let body = await scrolls();
        check('a-long-command-1024', one(now) && now.cards[0].id === ASK && now.lines.length === 2 && body.of > body.high && body.high >= 60 && body.inner === 0 && body.fromTop >= 0, 'all of it scrolls with the column and it stands at its top; its answers are in view', { ...now, body });
        await shot('5-a-long-command-1024');
        await size(1024, 700); now = await over(); body = await scrolls();
        check('a-long-command-1024x700', one(now) && now.cards[0].id === ASK && body.of > body.high && body.high >= 60 && body.inner === 0 && body.fromTop >= 0, 'the same at 1024x700, Allow and Deny in view', { ...now, body });
        await shot('13-a-long-command-1024x700');
        await size(1050, 720); now = await over(); body = await scrolls();
        check('a-long-command-1050', one(now) && body.high >= 60 && body.inner === 0 && body.fromTop >= 0, 'the same at 1050x720', { ...now, body });
        await shot('6-a-long-command-1050');
        await size(1440, 560); now = await over();
        check('a-low-window', one(now), 'a low window: one card too', now);
        await shot('7-a-low-window');
        await size(1440, 900); now = await over(); body = await scrolls();
        check('a-long-command-1440', body.inner === 0 && body.fromTop >= 0 && now.lines.length === 2 && now.cards.length === 1 && now.cards[0].id === ASK && now.cards[0].answers.every((a) => a.inView), 'at 1440: it is the open one, with its answers in view, and the other two are lines', now);
        await shot('8-a-long-command-1440');

        // THE CHAT BESIDE IT, and the page scrolled to its end with the wheel: its last row is not under the cards.
        await go('genie://settings', 'settings');
        const middle = await page.evaluate(() => { const r = document.querySelector('[data-toast-region]').getBoundingClientRect(); return { x: r.right - 40, y: r.top + 260 }; });
        await wheel(middle, 1_500);
        const end = await page.evaluate((at) => {
            let scroller = document.elementFromPoint(at.x, at.y);
            while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
            const main = document.querySelector('main'), column = document.querySelector('[data-toast-column]').getBoundingClientRect();
            const words = [...(scroller ?? main).querySelectorAll('*')].filter((el) => el.childElementCount === 0 && el.innerText?.trim() && el.getBoundingClientRect().height > 0);
            const last = words.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a)), l = last.getBoundingClientRect();
            const box = document.querySelector('[data-chat-composer] [role="textbox"], [data-chat-composer] textarea'), b = box?.getBoundingClientRect();
            const hit = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null;
            return { scrolled: scroller ? Math.round(scroller.scrollTop) : 0, toEnd: scroller ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 : false, last: last.innerText.trim().slice(0, 60), lastBottom: Math.round(l.bottom), cardsTop: Math.round(column.top), clear: l.bottom <= column.top + 1 || l.left >= column.right, inPage: l.top >= main.getBoundingClientRect().top && l.bottom <= innerHeight, composer: Boolean(box) && Boolean(hit) && (hit === box || box.contains(hit)) };
        }, middle);
        check('the-last-row-at-1440', end.scrolled > 0 && end.toEnd && end.clear && end.inPage && end.composer, 'at 1440x900 with the chat open: the page scrolled to its end shows its last row beside or above the cards, and the message box is free', end);
        await shot('14-the-end-of-the-page-1440');

        // OTHER PAGES UNDER THE SAME CARDS.
        await size(1024, 768);
        for (const [route, surface, name] of [['genie://councils', 'councils', '9-the-councils-page-1024'], ['genie://settings', 'settings', '10-settings-1024']]) {
            await go(route, surface); now = await over(); free = await covered();
            check(`${surface}-free`, one(now) && free.of > 0 && free.lost.length === 0, 'every control of the page can be reached, or its words where it has none', { ...now, free });
            await shot(name);
        }
        await go('genie://dashboard', 'dashboard');

        // ANSWERED: by a real press, once it was read down to its end: before that its answers are held (Tynn #1744).
        await sleep(1_500);
        const held = () => page.evaluate(() => ({ ok: document.querySelector('[data-approval-toast] [data-approval-option][data-tone="ok"]')?.disabled ?? null, more: Boolean(document.querySelector('[data-approval-toast] [data-action="card-read-on"]')) }));
        const unread = await held(), MORE = '[data-approval-toast] [data-action="card-read-on"]'; let presses = 1;
        // THE WINDOW GOES AND COMES BACK (Tynn #1744): another window of this computer takes the focus for a moment, and the browser gives it again to the button that was pressed.
        await press(MORE); await sleep(600);
        await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
        await page.evaluate((sel) => {
            const seen = window.back1744 = { left: 0, came: 0, again: 0, on: document.activeElement === document.querySelector(sel), focused: () => document.hasFocus() };
            window.addEventListener('blur', () => { seen.left += 1; }); window.addEventListener('focus', () => { seen.came += 1; });
            document.addEventListener('focusin', (e) => { if (e.target === document.querySelector(sel)) seen.again += 1; }, true);
            return true;
        }, MORE);
        /** In the app's main process: this window to the front, and another one before it that is closed again. */
        const windows = (what, own = '') => main.evaluate((act, page) => {
            const { BrowserWindow } = process.getBuiltinModule('module').createRequire(`${process.cwd()}/`)('electron');
            if (act === 'this one') {
                globalThis.front1744 = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().split('#')[0] === page);
                if (!globalThis.front1744) throw new Error(`no window of ${BrowserWindow.getAllWindows().map((w) => w.webContents.getURL())}`);
                globalThis.front1744.show();
            }
            if (act === 'another') { globalThis.other1744 = new BrowserWindow({ width: 300, height: 200, show: true }); globalThis.other1744.focus(); return true; }
            if (act === 'this one again') globalThis.other1744.destroy();
            globalThis.front1744.focus();
            return true;
        }, what, own);
        const own = await page.evaluate(() => location.href.split('#')[0]);
        await windows('this one', own);
        await until('the window in front', () => page.evaluate(() => window.back1744.focused()), 20_000).catch(() => null);
        await page.evaluate(() => { Object.assign(window.back1744, { left: 0, came: 0, again: 0 }); return true; });
        await windows('another');
        await until('the window to lose the focus', () => page.evaluate(() => window.back1744.left > 0 && !window.back1744.focused()), 20_000).catch(() => null);
        await sleep(600);
        await windows('this one again');
        await until('the focus again', () => page.evaluate(() => window.back1744.came > 0 && window.back1744.focused()), 20_000).catch(() => null);
        await sleep(600);
        const back = { ...await page.evaluate(() => { const { left, came, again, on } = window.back1744; return { left, came, again, on }; }), ...await held() };
        await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        check('CONTROL-the-focus-came-back', back.on && back.left > 0 && back.came > 0 && back.again > 0, 'another window had the focus, and the button that was pressed was given it again', back);
        check('coming-back-is-no-reading', back.ok === true && back.more, 'the window comes back to the front: the answers are held as before', back);
        for (; presses < 40 && (await held()).ok; presses += 1) { await press(MORE); await sleep(200); }
        const readDown = await held();
        check('held-until-read', unread.ok === true && unread.more && presses > 1 && readDown.ok === false, 'the answers are held until the long command was read down to its end', { unread, readDown, presses });
        // WHAT GENIE SAYS BESIDE IT STAYS IN VIEW (Tynn #1768), however the column is scrolled, and covers and moves nothing (Tynn #1744).
        const was = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        const beside = () => page.evaluate(() => {
            const px = (n) => Math.round(n * 10) / 10, c = document.querySelector('[data-toast-column]'), b = c.getBoundingClientRect(), card = document.querySelector('[data-toast-corner]').getBoundingClientRect(), foot = document.querySelector('[data-toast-corner] [data-card-foot]').getBoundingClientRect();
            const said = c.querySelector('[data-toast-holds]'), at = said?.getBoundingClientRect(), hit = at ? document.elementFromPoint(at.left + 30, at.top + at.height / 2) : null;
            return { held: c.hasAttribute('data-alert-held'), columnTop: px(b.top), page: px(c.parentElement.getBoundingClientRect().height), scroll: px(c.scrollTop), ends: c.scrollTop >= -1, cardTop: px(card.top), footTop: px(foot.top), inner: [...c.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).length, said: at ? { top: px(at.top), bottom: px(at.bottom), whole: at.top >= b.top - 1 && at.bottom <= b.bottom + 1 && said.contains(hit) } : null };
        });
        const tells = (n) => page.evaluate((i) => { window.genieAlertProbe({ kind: 'broken', workspace: 'sample', agent: `helper-${i}`, agentId: null, detail: 'Codex is not installed on this computer' }); return true; }, n);
        await size(1440, 900);
        const inCard = await page.evaluate(() => { const b = document.querySelector('[data-toast-corner]').getBoundingClientRect(), c = document.querySelector('[data-toast-column]').getBoundingClientRect(); return { x: c.left + 120, y: Math.max(b.top, c.top) + 60 }; });
        await wheel(inCard, -2_000);
        const without = await beside(); await tells(1); await tells(2);
        await until('what Genie says', () => page.evaluate(() => document.querySelectorAll('[data-alert-toast]').length === 2)); await sleep(500);
        const told = await beside();
        check('an-alert-moves-nothing', without.said === null && told.held && told.said?.whole && told.scroll === without.scroll && told.cardTop === without.cardTop && told.footTop === without.footTop && told.columnTop < without.columnTop && told.inner === 0, 'two alerts come in: the column is higher at its top, the card and its answers stand where they stood', { without, told });
        await wheel(inCard, 2_000);
        const ended = await beside();
        check('an-alert-stays-in-view', ended.ends && ended.cardTop < ended.columnTop && ended.said?.whole && Math.abs(ended.said.top - ended.columnTop) <= 1 && ended.footTop === without.footTop && ended.inner === 0, 'the column scrolled to its end: the newest is whole at its top edge', ended);
        await shot('11a-an-alert-beside-1440');
        await size(1024, 768); const small = await beside();
        check('an-alert-stays-in-view-1024', small.held && small.said?.whole && small.inner === 0, 'at 1024 it is a line, and stays too', small);
        await shot('11b-an-alert-beside-1024');
        await size(1440, 420); const low = await beside();
        check('a-low-window-gives-an-alert-no-place', !low.held && low.inner === 0, 'with no room for both it scrolls with the rest', low);
        await shot('11c-an-alert-in-a-low-window');
        await size(1440, 900);
        for (let i = 0; i < 2; i++) { await press('[data-alert-toast-dismiss]'); await sleep(300); }
        const after = await beside();
        check('an-alert-that-goes-moves-nothing', after.said === null && !after.held && after.columnTop === without.columnTop && after.footTop === without.footTop, 'both closed: the column and the answers are where they were', { without, after });
        await size(was.width, was.height);
        await press('[data-approval-toast] [data-approval-option][data-tone="ok"]');
        now = await until('the answer', async () => { const o = await over(); return [...o.cards, ...o.lines].every((x) => x.id !== ASK) ? o : null; }, 20_000).catch(over);
        check('answered', one(now) && now.lines.length === 1 && waiting.every((id) => [...now.cards, ...now.lines].some((x) => x.id === id)), 'the approval is gone, the next card is open, and the two still wait', now);
        await shot('11-answered-1024');

        // A PRESS WHILE SOMETHING HAPPENS TO THE CARDS (Tynn #1744), in a large window.
        await size(1440, 900); now = await over();
        const first = now.cards[0]?.id, other = now.lines[0]?.id, dismiss = (id) => `[data-notice-toast="${id}"] [data-approval-option="dismiss"]`;
        check('two-at-1440', now.cards.length === 1 && now.lines.length === 1 && waiting.includes(first) && waiting.includes(other), 'two that wait: one card and one line', now);
        const middleOf = (selector) => until(selector, () => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el || el.disabled) return null; const b = el.getBoundingClientRect(); return b.width > 0 ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; }, selector));
        const mouse = (type, at) => page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        // The turn whose command was allowed goes on; a new one asks again.
        await page.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), wren.id);
        await until('the agent to run again', () => page.evaluate((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true && !d.session.pendingApproval), wren.id), 60_000);
        const askNow = async (what) => {
            writeFileSync(join(tmpdir(), 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command: what }));
            await page.evaluate((id) => window.genieTest.prompt(id, 'go on').then((r) => JSON.stringify(r)), wren.id);
        };
        const ids = (o) => [...o.cards, ...o.lines].map((x) => x.id);
        const aim = await middleOf(dismiss(first));
        await mouse('mouseMoved', aim);
        // In every frame: what of the cards lies under the mouse, and where it is.
        await page.evaluate((at) => {
            const seen = window.seen1744 = { frames: 0, under: {}, stop: false };
            const look = () => { const el = document.elementFromPoint(at.x, at.y)?.closest('button'), b = el?.getBoundingClientRect(); const key = el ? `${el.closest('[data-toast-id]')?.getAttribute('data-toast-id')} ${el.getAttribute('data-approval-option')} ${Math.round(b.left)},${Math.round(b.top)}` : 'nothing'; seen.under[key] = (seen.under[key] ?? 0) + 1; seen.frames += 1; if (!seen.stop) requestAnimationFrame(look); };
            requestAnimationFrame(look); return true;
        }, aim);
        await askNow('node scripts/clean-build.mjs --all');
        now = await until('the request', async () => { const o = await over(); return ids(o).includes(ASK) ? o : null; }, 60_000).catch(over);
        await sleep(600); now = await over();
        const frames = await page.evaluate(() => { window.seen1744.stop = true; return { frames: window.seen1744.frames, under: window.seen1744.under }; });
        const lineOf = await page.evaluate((id) => { const el = document.querySelector(`[data-toast-line="${id}"]`), all = [...document.querySelectorAll('[data-toast-line]')]; return el ? { urgent: el.hasAttribute('data-urgent'), lowest: all.every((l) => l.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom), says: el.textContent } : null; }, ASK);
        check('an-arrival-moves-nothing-under-the-mouse', now.cards[0]?.id === first && frames.frames > 20 && Object.keys(frames.under).length === 1 && Object.keys(frames.under)[0].startsWith(`${first} dismiss `), 'a more urgent request arrives while the mouse is on Dismiss of the open card: in every frame that same button is under it', { ...now, frames });
        check('what-is-urgent-is-the-first-line', lineOf?.urgent === true && lineOf.lowest && lineOf.says.startsWith('Urgent: '), 'the request is the line right above the open card, and looks and says urgent', lineOf);
        await shot('25-urgent-behind-the-open-card-1440');
        await mouse('mousePressed', aim); await mouse('mouseReleased', aim);
        now = await until('the first to go', async () => { const o = await over(); return ids(o).includes(first) ? null : o; }, 15_000).catch(over);
        check('the-press-answers-the-card-it-was-for', !ids(now).includes(first) && ids(now).includes(ASK) && ids(now).includes(other), 'the press took that card away, and no other', now);

        // THE OPEN CARD IS ANSWERED ELSEWHERE. Where the next one's Dismiss will stand is read first.
        if (now.lines.some((l) => l.id === other)) await press(`[data-toast-line="${other}"]`);
        const there = await middleOf(dismiss(other));
        await press(`[data-toast-line="${ASK}"]`); await sleep(1_800);
        await mouse('mouseMoved', there);
        const wait = page.evaluate((sel, at) => new Promise((done) => {
            const end = performance.now() + 20_000, look = () => { const el = document.querySelector(sel), hit = document.elementFromPoint(at.x, at.y); if (el && hit && (hit === el || el.contains(hit))) done({ under: true, rests: el.disabled }); else if (performance.now() > end) done({ under: false }); else requestAnimationFrame(look); };
            requestAnimationFrame(look);
        }), dismiss(other), there);
        const took = await page.evaluate((id) => window.genieTest.agentDetail(id).then((d) => { const a = d.session.pendingApproval; return window.genieTest.answerApproval(id, a.options[0].id, '', a.request ?? null); }).then((r) => JSON.stringify(r)), wren.id);
        const cameUp = await wait;
        await mouse('mousePressed', there); await mouse('mouseReleased', there);
        const stillRests = await page.evaluate((sel) => document.querySelector(sel)?.disabled ?? null, dismiss(other));
        await sleep(200); await shot('26-the-next-card-rests-1440');
        await sleep(2_500); now = await over();
        check('a-press-on-the-next-card-that-came-up-answers-nothing', cameUp.under && cameUp.rests === true && stillRests === true && now.cards[0]?.id === other, 'its Dismiss came up right under the mouse, looked off, and the press at once did nothing: the card still waits', { took, cameUp, stillRests, ...now });
        await mouse('mousePressed', there); await mouse('mouseReleased', there);
        now = await until('it to go', async () => { const o = await over(); return ids(o).includes(other) ? null : o; }, 15_000).catch(over);
        check('CONTROL-the-same-press-later-answers-it', !ids(now).includes(other), 'the same press on the same place a moment later takes it away', now);
    };
    await (FORM ? form() : COST ? cost() : LOW ? low() : PAGES ? pages() : notices());
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) {
    failure = e.stack ?? String(e); console.error(failure);
    const last = await page?.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
    if (last) writeFileSync(join(OUT, 'stopped-here.png'), Buffer.from(last.data, 'base64'));
}
finally {
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch {}
    for (const s of sessions) try { s.socket.close(); } catch {}
    if (COST) rmSync(join(tmpdir(), 'genie-stub-codex-ticker'), { force: true });
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch {} }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch {} }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, head, platform: process.platform, failure, checks }, null, 2));
    console.log(`NOTICES_NARROW_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
