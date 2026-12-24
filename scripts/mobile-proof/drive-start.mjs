#!/usr/bin/env node
/**
 * THE PHONE'S PAGE IS NEVER LEFT BLANK, run INSIDE the test VM by `MOBILE_PROOF=start scripts/mobile-proof/run.sh`, never on
 * a desktop. An iPhone 13 profile in headless Chromium opens Genie's own page while its script is dropped, is dropped again,
 * is slow, or while a network interface appears (what a phone that changes networks sees).
 *
 * Pictures in `mobile-evidence/start/`; a failed check fails the run.
 */
import { execFile } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { genieWindow } from './genie-cdp.mjs';

const OUT = join(process.cwd(), 'mobile-evidence', 'start');
const IP = process.env.TAILNET_IP ?? '100.100.7.7';
const DNS = 'omarchy-test.tailnet-proof.ts.net';
const PAGE = `https://${DNS}:7421/mobile`;
const CERT = join(homedir(), '.genie', 'runtime', 'mobile-tls', 'cert.pem');
const ENTRY = /\/assets\/index-[^/]+\.js$/;
const SAID = '[data-mobile-start="failed"]', APP = '[data-mobile="pair"]';
mkdirSync(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const act = (g, action) => g.call((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action);
const { defaultBrowserType: _b, ...PHONE } = devices['iPhone 13'];

/** A phone that never saw this page; `loads` counts how often the page itself was asked for. */
async function phone(spki, use) {
    rmSync('/tmp/phone-start', { recursive: true, force: true });
    const context = await chromium.launchPersistentContext('/tmp/phone-start', { ...PHONE, executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${DNS} ${IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
    const page = context.pages()[0] ?? await context.newPage();
    const seen = { loads: 0, failed: [], refused: [] };
    page.on('request', (r) => { if (r.isNavigationRequest()) seen.loads++; });
    page.on('requestfailed', (r) => seen.failed.push(`${r.url().split('/').pop()} ${r.failure()?.errorText}`));
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) seen.refused.push(m.text()); });
    try { return await use(page, seen); } finally { await context.close(); }
}
const there = (page, selector, ms) => page.waitForSelector(selector, { timeout: ms }).then(() => true, () => false);
const shot = async (page, name) => { await page.screenshot({ path: join(OUT, `${name}.png`) }); console.log(`SCREENSHOT ${name}`); };

async function drive() {
    const spki = createHash('sha256').update(new X509Certificate(readFileSync(CERT)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');

    await phone(spki, async (page, seen) => {
        let drop = 1;
        await page.route(ENTRY, (r) => (drop-- > 0 ? r.abort('connectionreset') : r.continue()));
        await page.goto(`${PAGE}#pin=000000`).catch(() => {});
        const drawn = await there(page, '[data-mobile]', 20_000);
        check('its script is dropped once: the page loads itself again and draws', drawn && seen.loads === 2, JSON.stringify(seen));
        check('the page’s policy refused nothing', seen.refused.length === 0, seen.refused.join(' | '));
    });

    await phone(spki, async (page, seen) => {
        let drop = true;
        await page.addInitScript(() => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new Error('storage is blocked'); } }); });
        await page.route(ENTRY, (r) => (drop ? r.abort('connectionreset') : r.continue()));
        await page.goto(PAGE).catch(() => {});
        const said = await there(page, SAID, 20_000);
        await sleep(6000);
        check('dropped every time, storage blocked: it says so, and never loads a third time by itself', said && seen.loads === 2, JSON.stringify({ said, loads: seen.loads }));
        for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: PHONE.viewport.height });
            await sleep(300);
            const at = await page.evaluate((sel) => {
                const box = document.querySelector(sel), b = box?.querySelector('button');
                if (!b) return null;
                const r = b.getBoundingClientRect(), words = document.createRange();
                words.selectNodeContents(b);
                return { wide: document.documentElement.scrollWidth, button: [Math.round(r.width), Math.round(r.height)], lines: words.getClientRects().length, inside: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, text: box.innerText };
            }, SAID);
            check(`it fits a screen ${width} px wide, its button one line for a thumb`, at && at.wide <= width && at.lines === 1 && at.button[1] >= 44 && at.inside, JSON.stringify(at));
            await shot(page, `did-not-load-${width}`);
        }
        if (said) await page.tap(`${SAID} button`);
        await sleep(3000);
        check('Try again asks once more, and says it again', seen.loads === 3 && await there(page, SAID, 5000), `${seen.loads} loads`);
    });

    await phone(spki, async (page, seen) => {
        let drop = true;
        await page.route(ENTRY, (r) => (drop ? r.abort('connectionreset') : r.continue()));
        await page.goto(PAGE).catch(() => {});
        const said = await there(page, SAID, 20_000);
        drop = false;
        if (said) await page.tap(`${SAID} button`);
        check('Try again draws the page once its script arrives', said && await there(page, APP, 20_000), JSON.stringify(seen));
    });

    await phone(spki, async (page, seen) => {
        await page.route(ENTRY, async (r) => { await sleep(20_000); await r.continue(); });
        await page.goto(PAGE, { timeout: 60_000 }).catch(() => {});
        check('a script that takes 20 s: the page waits for it, loaded once, and draws', await there(page, APP, 30_000) && seen.loads === 1, JSON.stringify(seen));
    });

    // A real change of network, from the moment the page is asked for to a second after.
    const tally = { drawn: 0, said: 0, blank: 0, again: 0 };
    for (let i = 1; i <= 40; i++) {
        await phone(spki, async (page, seen) => {
            const change = sleep((i - 1) * 25).then(() => new Promise((done) => execFile('sudo', ['sh', '-c', `ip link add start${i} type dummy && ip addr add 10.98.${i}.1/24 dev start${i} && ip link set start${i} up`], (e) => done(e))));
            await page.goto(PAGE).catch(() => {});
            await there(page, `${APP}, ${SAID}`, 10_000);
            const what = await page.locator(APP).count() ? 'drawn' : await page.locator(SAID).count() ? 'said' : 'blank';
            tally[what]++;
            if (seen.loads > 1) tally.again++;
            if (seen.failed.length || what !== 'drawn') console.log(`CHANGE ${i} ${what} ${JSON.stringify(seen)}`);
            if (await change) throw new Error(`interface ${i} was not added`);
        });
    }
    check('40 openings while the network changes: not one is left blank', tally.blank === 0, JSON.stringify(tally));
}

try {
    const g = await genieWindow();
    let remote = await act(g, { kind: 'settings.set', key: 'remote_access', value: true });
    for (let i = 0; i < 40 && !remote.url; i++) { await sleep(500); remote = await g.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote)'); }
    check('remote access listens on the tailnet name', remote.url === `wss://${DNS}:7421/genie`, `url=${remote.url}`);
    await drive();
    g.close();
} catch (error) { check('the drive ran to its end', false, String(error?.stack ?? error)); }
writeFileSync(join(OUT, 'start-checks.json'), JSON.stringify({ checks }, null, 2));
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} phone start checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
