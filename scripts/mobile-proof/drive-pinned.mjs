#!/usr/bin/env node
/**
 * WHAT IS PINNED, READ ON THE PHONE (Tynn #1611), run INSIDE the test VM by `MOBILE_PROOF=pinned scripts/mobile-proof/run.sh`,
 * never on a desktop. An iPhone 13 profile in headless Chromium, paired as drive-pages.mjs does it, on Genie's own phone page:
 * the count on its first screen, the list, a long text, a to-do ticked and put back, one taken off, one that comes while it
 * is read, and a phone that may only watch. One state per picture, in `mobile-evidence/pinned/`; a failed check fails the run.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { answerPairOnDesktop, genieWindow } from './genie-cdp.mjs';

const OUT = join(process.cwd(), 'mobile-evidence', 'pinned');
const IP = process.env.TAILNET_IP ?? '100.100.7.7';
const DNS = 'omarchy-test.tailnet-proof.ts.net';
const PAGE = `https://${DNS}:7421/mobile`;
const CERT = join(homedir(), '.genie', 'runtime', 'mobile-tls', 'cert.pem');
const ATLAS = `agent_${'a1b2c3d4'.repeat(4)}`;
mkdirSync(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (ms, what, p) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))]);
const act = (g, action) => within(60_000, `features.act ${action.kind}`, g.call((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action));
const onHost = (g) => g.call(() => window.genieTest.pins.list().then((v) => v.pins.map((p) => p.id)));
const text = (page, selector) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, selector);
/** Each row of the list: which, what stands beside it, and where it is. */
const rows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-pins-list] [data-pin]')].map((b) => ({ id: b.dataset.pin, off: b.hasAttribute('data-pin-off'), mark: b.querySelector('[data-pin-mark]')?.dataset.pinMark ?? null, top: Math.round(b.getBoundingClientRect().top) })));
const ids = async (page) => (await rows(page)).map((r) => r.id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shot = async (page, name) => {
    for (const theme of ['dark', 'light']) {
        await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), theme === 'dark');
        await sleep(200);
        await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) });
        console.log(`SCREENSHOT ${name}-${theme}`);
    }
};
async function swipeUp(page, cdp, selector) {
    const box = await page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height * 0.8), to: Math.round(b.top + b.height * 0.2) }; }, selector);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y, id: 1 }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x, y: Math.round(box.y + ((box.to - box.y) * i) / 10), id: 1 }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
}

async function drive(g) {
    const remote = await act(g, { kind: 'remote.issuePin' });
    const spki = createHash('sha256').update(new X509Certificate(readFileSync(CERT)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    rmSync('/tmp/phone-pinned', { recursive: true, force: true });
    const { defaultBrowserType: _b, ...emulation } = devices['iPhone 13'];
    const context = await chromium.launchPersistentContext('/tmp/phone-pinned', { ...emulation, executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${DNS} ${IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
    const page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));
    const cdp = await context.newCDPSession(page);
    const READER = '[data-pin-reader]', open = async (id) => { await page.tap(`[data-pin="${id}"]`); await page.waitForSelector(`[data-pin-reader="${id}"]`, { timeout: 10_000 }); await sleep(300); };
    try {
        await page.goto(`${PAGE}#pin=${remote.pin.code}`);
        await answerPairOnDesktop(g, true);
        await page.waitForSelector('[data-mobile="shell"] [data-mobile-agent]', { timeout: 60_000 });

        // 1. THE FIRST SCREEN.
        await page.waitForSelector('[data-action="open-pinned"] [data-pins-count]', { timeout: 30_000 });
        check('the first screen says how many are pinned', await text(page, '[data-action="open-pinned"] [data-pins-count]') === '4');
        const needs = await text(page, '[data-mobile-items]');
        check('and what needs the person is told apart from it', needs !== null && !needs.includes('Answers to your three questions'), needs?.slice(0, 80) ?? 'no such list');
        await shot(page, '1-the-first-screen');

        // 2. THE LIST, and a long text read to its end by touch.
        await page.tap('[data-action="open-pinned"]');
        await page.waitForSelector(READER, { timeout: 30_000 });
        await sleep(500);
        let list = await rows(page);
        check('the list is there, newest first', same(list.map((r) => r.id), ['pin_answers', 'pin_payments', 'pin_plan', 'pin_said']), JSON.stringify(list));
        check('the text its agent changed is marked', list.find((r) => r.id === 'pin_plan')?.mark === 'changed');
        const wide = await page.evaluate(() => ({ screen: innerWidth, page: document.querySelector('[data-mobile="pinned"]').scrollWidth, reader: [document.querySelector('[data-pin-reader]').clientWidth, document.querySelector('[data-pin-reader]').scrollWidth] }));
        check('nothing is wider than the screen', wide.page <= wide.screen && wide.reader[1] <= wide.reader[0], JSON.stringify(wide));
        const small = await page.evaluate(() => [...document.querySelectorAll('[data-mobile="pinned"] button')].map((b) => [b.dataset.action ?? b.dataset.pin ?? b.textContent, Math.round(b.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
        check('every button is a thumb’s size', small.length === 0, JSON.stringify(small));
        await shot(page, '2-the-list');
        const end = () => page.evaluate(() => { const r = document.querySelector('[data-pin-reader]'); return r.scrollTop + r.clientHeight >= r.scrollHeight - 2; });
        const long = !(await end());
        for (let i = 0; i < 20 && !(await end()); i++) await swipeUp(page, cdp, READER);
        check('a long text is read to its end by touch', long && await end() && (await text(page, READER)).includes('The end of the answers.'));
        await shot(page, '3-a-long-text-at-its-end');

        // 3. A TO-DO: done, and back.
        await open('pin_payments');
        check('a to-do shows its steps', await page.locator(`${READER} ol > li`).count() === 3);
        await shot(page, '4-a-to-do');
        await page.tap('[data-action="pin-off"]');
        await page.waitForSelector('[data-pin-gone]', { timeout: 15_000 });
        check('Done takes it off on the machine', !(await onHost(g)).includes('pin_payments') && await text(page, '[data-pin-gone]') === 'Done');
        check('and it keeps its place in the list', same(await ids(page), list.map((r) => r.id)), JSON.stringify(await rows(page)));
        await shot(page, '5-done');
        await page.tap('[data-action="pin-back"]');
        await page.waitForSelector('[data-pin-gone]', { state: 'detached', timeout: 15_000 });
        check('Undo puts it back on the machine', (await onHost(g)).includes('pin_payments'));

        // 4. ONE THAT COMES while a text is read; and the changed one.
        await open('pin_plan');
        check('a changed text says so', await text(page, '[data-pin-says="changed"]') === 'atlas changed this after you last read it.', await text(page, '[data-pin-says]') ?? 'nothing said');
        await shot(page, '6-changed');
        list = await rows(page);
        const at = await page.evaluate(() => document.querySelector('[data-pin-reader]').getBoundingClientRect().top);
        await g.call((id) => window.genieTest.pins.act({ kind: 'message', agentId: id, who: 'agent', from: 'atlas', at: Date.now(), text: 'The last order is in.' }).then(() => true), ATLAS);
        await page.waitForFunction((n) => document.querySelectorAll('[data-pins-list] [data-pin]').length > n, list.length, { timeout: 15_000 });
        const then = await rows(page);
        check('one that comes goes below, and nothing moves', same(then.slice(0, list.length).map((r) => [r.id, r.top]), list.map((r) => [r.id, r.top])) && await page.evaluate(() => document.querySelector('[data-pin-reader]').getBoundingClientRect().top) === at, JSON.stringify(then));

        // 5. TAKE OFF, and the count when the phone goes back.
        await open('pin_said');
        await page.tap('[data-action="pin-off"]');
        await page.waitForSelector('[data-pin-gone]', { timeout: 15_000 });
        check('Take off takes it off on the machine', !(await onHost(g)).includes('pin_said') && await text(page, '[data-pin-gone]') === 'Taken off');
        await page.goBack();
        await page.waitForSelector('[data-action="open-pinned"]', { timeout: 15_000 });
        check('the phone’s back button leaves the page, and the count is what is left', await text(page, '[data-action="open-pinned"] [data-pins-count]') === '4');

        // 6. A PHONE THAT MAY ONLY WATCH.
        const label = await g.call(() => document.querySelector('[data-connected-mode]')?.getAttribute('data-connected-mode') ?? null);
        check('this machine’s window names the phone', label !== null);
        await act(g, { kind: 'remote.setMode', label, mode: 'view' });
        await page.tap('[data-action="open-pinned"]');
        await page.waitForSelector(READER, { timeout: 15_000 });
        await page.waitForSelector('[data-action="pin-off"]', { state: 'detached', timeout: 15_000 });
        check('a phone that may only watch reads them and has no button that changes one', (await ids(page)).length === 4 && await page.locator('[data-action="pin-off"], [data-action="pin-back"]').count() === 0);
        await shot(page, '7-only-watching');
        await act(g, { kind: 'remote.setMode', label, mode: 'control' });

        // 7. NOTHING PINNED.
        for (const id of await onHost(g)) await g.call((pin) => window.genieTest.pins.act({ kind: 'off', id: pin }).then(() => true), id);
        await page.goBack();
        await page.waitForSelector('[data-action="open-pinned"] [data-pins-count]', { state: 'detached', timeout: 15_000 });
        await page.tap('[data-action="open-pinned"]');
        await page.waitForSelector('[data-pinned="empty"]', { timeout: 15_000 });
        check('nothing pinned is said, and promises no button the phone does not have', await text(page, '[data-pinned="empty"]') === 'Nothing pinned.', await text(page, '[data-pinned="empty"]') ?? '');
        await shot(page, '8-nothing-pinned');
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
writeFileSync(join(OUT, 'pinned-checks.json'), JSON.stringify({ checks }, null, 2));
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} phone pin checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
