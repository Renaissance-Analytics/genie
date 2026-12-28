#!/usr/bin/env node
/**
 * A PHONE OPENS AN AGENT WITH A LONG HISTORY (Tynn #1260), run INSIDE the test VM by `MOBILE_PROOF=long
 * scripts/mobile-proof/run.sh`, never on a desktop. An iPhone 13 profile in headless Chromium, paired as drive-scroll.mjs
 * does it, is the first to open each agent of seed-long.mjs after Genie started, so its history is still being read then.
 * One state per picture, in `mobile-evidence/long/`; a failed check fails the run.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { answerPairOnDesktop, genieWindow } from './genie-cdp.mjs';

const OUT = join(process.cwd(), 'mobile-evidence', 'long');
const IP = process.env.TAILNET_IP ?? '100.100.7.7';
const DNS = 'omarchy-test.tailnet-proof.ts.net';
const PAGE = `https://${DNS}:7421/mobile`;
const CERT = join(homedir(), '.genie', 'runtime', 'mobile-tls', 'cert.pem');
const ATLAS = `agent_${'a1b2c3d4'.repeat(4)}`, BUSY = `agent_${'b2c3d4e5'.repeat(4)}`;
mkdirSync(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (ms, what, p) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))]);
const act = (g, action) => within(60_000, `features.act ${action.kind}`, g.call((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action));
const state = (page) => page.evaluate(() => { const all = [...document.querySelectorAll('[data-chat-message]')]; const box = document.querySelector('[data-mobile-panel="chat"]'); return { count: all.length, newest: (all.at(-1)?.textContent ?? '').slice(0, 80), loading: document.querySelector('[data-mobile-chat-loading]') !== null || /Loading the chat/.test(box?.innerText ?? ''), said: (box?.innerText ?? '').slice(0, 160) }; });
const shot = async (page, name) => { await page.screenshot({ path: join(OUT, `${name}.png`) }); console.log(`SCREENSHOT ${name}`); };
const frames = { sent: 0, largest: 0 };

/** Opened, and looked at until `done` or for a minute: what it shows then, and how long it took. */
async function open(page, id, done) {
    const began = Date.now();
    await page.goto('about:blank');
    await page.goto(`${PAGE}#agent=${id}`);
    await page.waitForSelector(`[data-mobile-agent-view="${id}"]`, { timeout: 60_000 });
    let s = await state(page);
    while (!done(s) && Date.now() - began < 60_000) { await sleep(250); s = await state(page); }
    return { ...s, seconds: (Date.now() - began) / 1000 };
}

async function drive(g) {
    const remote = await act(g, { kind: 'remote.issuePin' });
    const spki = createHash('sha256').update(new X509Certificate(readFileSync(CERT)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    rmSync('/tmp/phone-long', { recursive: true, force: true });
    const { defaultBrowserType: _b, ...emulation } = devices['iPhone 13'];
    const context = await chromium.launchPersistentContext('/tmp/phone-long', { ...emulation, executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${DNS} ${IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
    const page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));
    page.on('websocket', (ws) => ws.on('framereceived', (f) => { frames.sent += 1; frames.largest = Math.max(frames.largest, Buffer.byteLength(f.payload)); }));
    try {
        await page.goto(`${PAGE}#pin=${remote.pin.code}`);
        await answerPairOnDesktop(g, true);
        await page.waitForSelector('[data-mobile="shell"] [data-mobile-agent]', { timeout: 60_000 });

        const first = await open(page, ATLAS, (s) => s.newest.includes('Answer 1100'));
        check('a long history opened for the first time shows its newest messages', first.newest.includes('Answer 1100') && !first.loading, JSON.stringify(first));
        await shot(page, '1-a-long-history');

        await g.call((id) => (window.genieTest ?? window.genie).prompt(id, 'Go on with the import.').then(() => true), ATLAS);
        const began = Date.now();
        let live = await state(page);
        while (!/Go on with the import/.test(live.said + live.newest) && live.newest.includes('Answer 1100') && Date.now() - began < 60_000) { await sleep(250); live = await state(page); }
        await sleep(3_000);
        live = await state(page);
        check('what is said after it arrives', !live.loading && live.count > 0 && !live.newest.includes('Answer 1100'), JSON.stringify(live));
        await shot(page, '2-what-came-after');

        const busy = await open(page, BUSY, (s) => s.newest.includes('Answer 100.') || s.said.includes('Nothing yet'));
        check('an agent whose newest rows are all tool calls shows the last of what was said (Tynn #1254)', !busy.loading && busy.newest.includes('Answer 100.') && !busy.said.includes('Nothing yet'), JSON.stringify(busy));
        await shot(page, '3-newest-rows-all-tools');
    } catch (error) {
        await page.screenshot({ path: join(OUT, 'zz-failure.png') }).catch(() => {});
        throw error;
    } finally { console.log(`FRAMES ${JSON.stringify(frames)}`); await context.close(); }
}

try {
    const g = await within(300_000, 'Genie’s window (CDP 9222, its preload bridge)', genieWindow());
    let remote = await act(g, { kind: 'settings.set', key: 'remote_access', value: true });
    for (let i = 0; i < 40 && !remote.url; i++) { await sleep(500); remote = await within(30_000, 'features.snapshot', g.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote)')); }
    check('remote access listens on the tailnet name', remote.url === `wss://${DNS}:7421/genie`, `url=${remote.url}`);
    await drive(g);
    g.close();
} catch (error) { check('the drive ran to its end', false, String(error?.stack ?? error)); }
console.log(`\n${checks.filter(Boolean).length}/${checks.length} phone long-history checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
