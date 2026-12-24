#!/usr/bin/env node
/**
 * THE PHONE'S CHAT GOES BACK TO THE FIRST MESSAGE (Tynn #1254), run INSIDE the test VM by
 * `MOBILE_PROOF=pages scripts/mobile-proof/run.sh`, never on a desktop.
 *
 * An iPhone 13 profile in headless Chromium, paired as drive-scroll.mjs does it, opens an agent whose newest rows hold no
 * message (seed-pages.mjs), and scrolls back with real touch input. The page's own socket goes through Playwright's
 * WebSocket route, which is the SLOW LINK: 400 kbit/s and 300 ms, counted on the bytes that really cross. The same route
 * holds one answer back while the loading picture is taken, and stands in for a host whose disk failed and for one from
 * before it could be asked: those two answers are the route's, in the words a host sends; every other one is Genie's.
 *
 * One state per picture, in `mobile-evidence/pages/`; a failed check fails the run.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { answerPairOnDesktop, genieWindow } from './genie-cdp.mjs';

const OUT = join(process.cwd(), 'mobile-evidence', 'pages');
const IP = process.env.TAILNET_IP ?? '100.100.7.7';
const DNS = 'omarchy-test.tailnet-proof.ts.net';
const PAGE = `https://${DNS}:7421/mobile`;
const CERT = join(homedir(), '.genie', 'runtime', 'mobile-tls', 'cert.pem');
const ATLAS = `agent_${'a1b2c3d4'.repeat(4)}`;
const BITS_PER_S = 400_000, LATENCY_MS = 300;
/** A page is asked for as at most 32 KB of rows; the envelope around it is small. */
const MOST_BYTES = 34 * 1024;
mkdirSync(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (ms, what, p) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))]);
const act = (g, action) => within(60_000, `features.act ${action.kind}`, g.call((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action));

/** The link: `mode` answers the ask itself (`fail`, `old`), `hold` keeps Genie's answers back until `letGo`. */
const link = { mode: null, hold: false, held: [], pages: [] };
const letGo = () => { link.hold = false; for (const go of link.held.splice(0)) go(); };
function slowLink(ws) {
    const server = ws.connectToServer();
    const asked = new Map();
    let free = 0;
    const deliver = (text, then = () => {}) => {
        const now = Date.now();
        free = Math.max(now, free) + (Buffer.byteLength(text) * 8 * 1000) / BITS_PER_S;
        setTimeout(() => { ws.send(text); then(); }, free - now + LATENCY_MS);
    };
    ws.onMessage((text) => {
        const m = JSON.parse(String(text));
        if (m.method === 'agents.olderMessages') {
            if (link.mode === 'fail') { deliver(JSON.stringify({ kind: 'result', id: m.id, ok: false, reason: 'the history could not be read (EIO: i/o error, read)' })); return; }
            if (link.mode === 'old') { deliver(JSON.stringify({ kind: 'result', id: m.id, ok: false, reason: '"agents.olderMessages" is not a bridge method', code: 'unsupported' })); return; }
            asked.set(m.id, { at: Date.now(), ask: m.args[1] });
        }
        server.send(text);
    });
    server.onMessage((text) => {
        const m = JSON.parse(String(text));
        const ask = m.kind === 'result' ? asked.get(m.id) : undefined;
        if (!ask) { deliver(String(text)); return; }
        asked.delete(m.id);
        const held = link.hold;
        const go = () => deliver(String(text), () => link.pages.push({ bytes: Buffer.byteLength(String(text)), ms: Date.now() - ask.at, held, ask: ask.ask }));
        if (held) link.held.push(go); else go();
    });
}

const state = (page) => page.evaluate(() => {
    const s = document.querySelector('[data-mobile-panel="chat"]');
    const box = s?.getBoundingClientRect();
    const all = [...document.querySelectorAll('[data-chat-message]')];
    const seen = box ? all.filter((m) => { const b = m.getBoundingClientRect(); return b.bottom > box.top && b.top < box.bottom; }) : [];
    return { count: all.length, inView: seen.length, first: seen[0] ? { id: seen[0].dataset.chatMessage, top: seen[0].getBoundingClientRect().top } : null, top: document.querySelector('[data-chat-earlier]')?.dataset.chatEarlier ?? null, scrollTop: s?.scrollTop ?? null, text: s?.innerText ?? '' };
});
const topOf = (page, id) => page.evaluate((m) => document.querySelector(`[data-chat-message="${CSS.escape(m)}"]`)?.getBoundingClientRect().top ?? null, id);
/** A finger down the screen: what is above comes into view. */
async function swipeBack(cdp, vp) {
    const x = Math.round(vp.width / 2), from = Math.round(vp.height * 0.3), to = Math.round(vp.height * 0.7);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from, id: 1 }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(from + ((to - from) * i) / 10), id: 1 }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(500);
}
const shot = async (page, name) => { await page.screenshot({ path: join(OUT, `${name}.png`) }); console.log(`SCREENSHOT ${name}`); };
/** How the failed page's row is laid out: the lines its button's words take, and whether all of it is inside the screen. */
const failedRow = (page) => page.evaluate(() => {
    const row = document.querySelector('[data-chat-earlier="problem"]'), button = row.querySelector('[data-chat-earlier-retry]');
    const words = document.createRange();
    words.selectNodeContents(button);
    const lines = new Set([...words.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    const b = button.getBoundingClientRect(), r = row.getBoundingClientRect();
    return { screen: window.innerWidth, lines, button: [Math.round(b.width), Math.round(b.height)], fits: button.scrollWidth <= button.clientWidth && b.left >= 0 && b.right <= window.innerWidth && r.left >= 0 && r.right <= window.innerWidth };
});
const open = async (page) => { await page.goto('about:blank'); await page.goto(`${PAGE}#agent=${ATLAS}`); await page.waitForSelector(`[data-mobile-agent-view="${ATLAS}"]`, { timeout: 60_000 }); };

async function drive(g) {
    const remote = await act(g, { kind: 'remote.issuePin' });
    const spki = createHash('sha256').update(new X509Certificate(readFileSync(CERT)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    rmSync('/tmp/phone-pages', { recursive: true, force: true });
    const { defaultBrowserType: _b, ...emulation } = devices['iPhone 13'];
    const context = await chromium.launchPersistentContext('/tmp/phone-pages', { ...emulation, executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${DNS} ${IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
    const page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));
    const cdp = await context.newCDPSession(page);
    const vp = page.viewportSize();
    await page.routeWebSocket(/:7421\/genie/, slowLink);
    try {
        await page.goto(`${PAGE}#pin=${remote.pin.code}`);
        await answerPairOnDesktop(g, true);
        await page.waitForSelector('[data-mobile="shell"] [data-mobile-agent]', { timeout: 60_000 });

        // 1. AFTER A RESTART.
        await open(page);
        await page.waitForSelector('[data-chat-message]', { timeout: 60_000 });
        await sleep(2500);
        let s = await state(page);
        check('after a restart the phone shows the last of what was said', s.inView >= 1 && s.text.includes('Answer 100') && !s.text.includes('Nothing yet'), JSON.stringify({ count: s.count, inView: s.inView, top: s.top }));
        check('it did not read the whole conversation by itself', s.count < 200 && s.top === 'more', `${s.count} messages`);
        await shot(page, '1-after-a-restart');

        // 2. LOADING OLDER, reached by touch.
        link.hold = true;
        for (let i = 0; i < 120 && s.top !== 'loading'; i++) { await swipeBack(cdp, vp); s = await state(page); }
        check('scrolling up to the top asks for older messages, and says so', s.top === 'loading' && s.text.includes('Loading earlier messages'), JSON.stringify({ top: s.top, scrollTop: s.scrollTop }));
        await shot(page, '2-loading-older');
        const reading = s.first, had = s.count;
        letGo();
        await page.waitForFunction((n) => document.querySelectorAll('[data-chat-message]').length > n, had, { timeout: 30_000 });
        await sleep(600);
        const now = await topOf(page, reading.id);
        check('the message being read did not move when they came', now !== null && Math.abs(now - reading.top) <= 2, `${reading.top.toFixed(1)} -> ${now?.toFixed(1)}, ${had} -> ${(await state(page)).count} messages`);

        // 3. THE BEGINNING.
        for (let i = 0; i < 400; i++) { s = await state(page); if (s.scrollTop === 0 && await page.locator('[data-chat-beginning]').count()) break; await swipeBack(cdp, vp); }
        check('scrolling on reaches the first message, and it says so', s.scrollTop === 0 && s.text.includes('Let us start: read the import job') && s.text.includes('Start of the conversation') && s.count === 200, `${s.count} messages`);
        await shot(page, '3-the-beginning');

        const free = link.pages.filter((p) => !p.held);
        console.log(`PAGES ${JSON.stringify(link.pages)}`);
        check('every request is small', link.pages.length >= 4 && link.pages.every((p) => p.bytes <= MOST_BYTES), `${link.pages.length} pages, the largest ${Math.max(...link.pages.map((p) => p.bytes))} bytes`);
        check('and is there within 2 s on a 400 kbit/s link', free.length >= 3 && free.every((p) => p.ms <= 2000), `the slowest ${Math.max(...free.map((p) => p.ms))} ms`);

        // 4. A PAGE THAT FAILED, and Try again.
        link.mode = 'fail';
        await open(page);
        await page.waitForSelector('[data-chat-earlier="problem"]', { timeout: 60_000 });
        s = await state(page);
        check('a page that failed gives its reason', s.text.includes('could not be loaded: the history could not be read (EIO') && !s.text.includes('Nothing yet'));
        for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: vp.height });
            await sleep(400);
            const row = await failedRow(page);
            check(`its Try again is one line on a screen ${width} px wide`, row.screen === width && row.lines === 1 && row.fits, JSON.stringify(row));
            await shot(page, `4-a-page-failed-${width}`);
        }
        await page.setViewportSize(vp);
        link.mode = null;
        await page.tap('[data-chat-earlier-retry]');
        await page.waitForSelector('[data-chat-message]', { timeout: 30_000 });
        check('Try again reads it', (await state(page)).text.includes('Answer 100'));

        // 5. A HOST TOO OLD TO BE ASKED.
        link.mode = 'old';
        await open(page);
        await page.waitForSelector('[data-chat-earlier="too-old"]', { timeout: 60_000 });
        s = await state(page);
        check('a host too old to page is said plainly, with nothing to press', s.text.includes('runs an older Genie, which cannot send earlier messages') && await page.locator('[data-chat-earlier-retry]').count() === 0, s.text);
        await shot(page, '5-the-host-is-too-old');
    } catch (error) {
        await page.screenshot({ path: join(OUT, 'zz-failure.png') }).catch(() => {});
        throw error;
    } finally { await context.close(); }
}

try {
    const g = await within(300_000, 'Genie’s window (CDP 9222, its preload bridge)', genieWindow());
    let remote = await act(g, { kind: 'settings.set', key: 'remote_access', value: true });
    for (let i = 0; i < 40 && !remote.url; i++) { await sleep(500); remote = await within(30_000, 'features.snapshot', g.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote)')); }
    check('remote access listens on the tailnet name', remote.url === `wss://${DNS}:7421/genie`, `url=${remote.url}`);
    await drive(g);
    g.close();
} catch (error) { check('the drive ran to its end', false, String(error?.stack ?? error)); }
writeFileSync(join(OUT, 'pages-checks.json'), JSON.stringify({ checks, pages: link.pages }, null, 2));
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} phone page checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
