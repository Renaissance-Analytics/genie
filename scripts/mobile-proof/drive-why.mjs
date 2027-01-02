#!/usr/bin/env node
/**
 * THE PHONE SAYS WHY AN AGENT DID NOT START, FOR EVERY CAUSE THERE IS A CARD FOR (Tynn #1220), run INSIDE the test VM by
 * `MOBILE_PROOF=why scripts/mobile-proof/run.sh`, never on a desktop. Each agent of seed-why.mjs is really started and really does not
 * start; an iPhone 13 profile in headless Chromium, paired as the other drives do it, then shows its chat at 390 and at 320 wide. The machine
 * has a long name. In the end the machine sets the phone to View: the reason stands, and there is nothing to press.
 *
 * One state per picture, in `mobile-evidence/why/`; a failed check fails the run.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { answerPairOnDesktop, genieWindow } from './genie-cdp.mjs';
import { WHY } from './seed-why.mjs';

const OUT = join(process.cwd(), 'mobile-evidence', 'why');
const IP = process.env.TAILNET_IP ?? '100.100.7.7';
const DNS = 'omarchy-test.tailnet-proof.ts.net';
const PAGE = `https://${DNS}:7421/mobile`;
const CERT = join(homedir(), '.genie', 'runtime', 'mobile-tls', 'cert.pem');
/** Where Claude Code's own installer puts it, which goes before the PATH. */
const VENDORS = join(homedir(), '.local', 'bin', 'claude');
const CLAUDE = join(homedir(), 'fakebin', 'claude'), NEXT = '/tmp/genie-stub-why.json';
mkdirSync(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (ms, what, p) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms))]);
const act = (g, action) => within(60_000, `features.act ${action.kind}`, g.call((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action));
const failureOf = (g, id) => g.call((a) => (window.genieTest ?? window.genie).agentDetail(a).then((d) => ({ running: d?.session?.running ?? null, start: d?.session?.failure?.start ?? null, reason: d?.session?.failure?.reason ?? null })), id);
const until = async (ms, look) => { for (const end = Date.now() + ms; Date.now() < end;) { const got = await look(); if (got) return got; await sleep(300); } return null; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Starts it, until the host has its card, the same one for three seconds: why a program does not run is asked of it a moment later. */
async function doesNotStart(g, w) {
    if (w.is === 'broken') { renameSync(CLAUDE, `${CLAUDE}.aside`); writeFileSync(CLAUDE, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 3]), { mode: 0o755 }); }
    if (w.is === 'not-installed') rmSync(CLAUDE);
    writeFileSync(NEXT, JSON.stringify({ says: w.says, plugin: w.plugin }));
    await g.call((id) => { window.answered = null; void (window.genieTest ?? window.genie).agents.restart(id, 'graceful').then((r) => { window.answered = r ?? 'nothing'; }, (e) => { window.answered = String(e); }); return true; }, w.id);
    if (w.plugin) {
        await until(30_000, async () => (await failureOf(g, w.id)).running === true);
        await g.call((id) => { void (window.genieTest ?? window.genie).prompt(id, 'Look at the spring catalogue before it goes out.').catch(() => {}); return true; }, w.id);
    }
    let was = null, since = 0;
    return until(45_000, async () => {
        const now = await failureOf(g, w.id);
        if (now.start === null || !same(now, was)) { was = now; since = Date.now(); return null; }
        return Date.now() - since > 3_000 ? now : null;
    }).then(async (got) => { const answered = await g.evaluate('window.answered'); console.log(`  ${w.is}: the start answered ${JSON.stringify(answered)?.slice(0, 400)}`); return got ?? failureOf(g, w.id); });
}

/** What the phone shows of it. */
const seen = (page) => page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
    /** Its words alone: an icon beside them, or the box they stand in, is no line. */
    const lines = (el) => {
        const tops = new Set(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
        for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) { r.selectNodeContents(n); for (const c of r.getClientRects()) tops.add(Math.round(c.top)); }
        return tops.size;
    };
    const card = document.querySelector('[data-mobile-start-failure]'), chat = document.querySelector('[data-mobile-panel="chat"]');
    if (!card) return null;
    const at = box(card), room = chat ? box(chat) : null;
    const talk = [...document.querySelectorAll('[data-chat-message]')].filter((el) => { const b = box(el); return b.height > 0 && b.bottom > (room?.top ?? 0) + 8 && b.top < at.top - 8; }).length;
    const out = [...card.querySelectorAll('p, pre, span, button')].filter((el) => { const b = box(el); return b.width > 0 && (b.right > window.innerWidth + 0.5 || b.left < -0.5); }).length;
    return {
        cause: card.querySelector('[data-start-failure]')?.getAttribute('data-start-failure') ?? null, words: card.querySelector('[data-start-words]')?.textContent ?? '', said: card.querySelector('[data-start-said]')?.textContent ?? '',
        instead: card.querySelector('[data-start-instead]')?.textContent ?? null, text: card.innerText,
        buttons: [...card.querySelectorAll('button')].map((b) => { return { text: b.textContent.trim(), high: Math.round(box(b).height), lines: lines(b), whole: box(b).bottom <= window.innerHeight }; }),
        /** Below what is seen of it: it scrolls. */
        below: Math.max(0, card.scrollHeight - card.clientHeight), talk, out, back: lines(document.querySelector('[data-action="back"]')), wide: document.documentElement.scrollWidth - window.innerWidth, state: document.querySelector('header [data-running]')?.textContent ?? '',
        presses: [...document.querySelectorAll('footer button, [data-mobile-start-failure] button')].filter((b) => !b.disabled).map((b) => b.textContent.trim()),
    };
});
async function open(page, w) {
    await page.goto('about:blank');
    await page.goto(`${PAGE}#agent=${w.id}`);
    await page.waitForSelector(`[data-mobile-agent-view="${w.id}"]`, { timeout: 60_000 });
    await page.waitForSelector('[data-chat-message]', { timeout: 60_000 });
    await page.waitForSelector('[data-mobile-start-failure]', { timeout: 20_000 }).catch(() => {});
    await sleep(700);
}
const WIDE = [[390, 664], [320, 568]];
async function pictures(page, name, look) {
    for (const [width, height] of WIDE) {
        await page.setViewportSize({ width, height });
        await sleep(500);
        const s = await seen(page);
        await page.screenshot({ path: join(OUT, `${name}-${width}.png`) });
        console.log(`SCREENSHOT ${name}-${width}`);
        look(s, width);
    }
}

async function drive(g, page) {
    const remote = await act(g, { kind: 'remote.issuePin' });
    await page.goto(`${PAGE}#pin=${remote.pin.code}`);
    await answerPairOnDesktop(g, true);
    await page.waitForSelector('[data-mobile="shell"] [data-mobile-agent]', { timeout: 60_000 });

    for (const w of WHY) {
        const got = await doesNotStart(g, w);
        check(`${w.is}: the host has its card`, got.start?.cause === w.cause && w.words.test(got.start.words), JSON.stringify(got).slice(0, 700));
        await open(page, w);
        await pictures(page, w.is, (s, width) => {
            check(`${w.is} at ${width}: the reason, in the host's own words, and not "running"`, s !== null && s.words === got.start?.words && s.cause === w.cause && s.state !== 'running', JSON.stringify(s)?.slice(0, 900));
            if (s === null) return;
            if (w.says) check(`${w.is} at ${width}: what Claude Code said is quoted`, s.said === (w.quoted ?? w.says).join('\n'), s.said);
            if (w.button === null) check(`${w.is} at ${width}: nothing to press, and the machine to do it on by its name`, s.buttons.length === 0 && s.instead === `Sign in again in Genie on ${hostname()}.`, `${s.instead}`);
            else check(`${w.is} at ${width}: its one button, in one line and for a thumb`, s.buttons.length === 1 && s.buttons[0].text === w.button && s.buttons[0].high >= 44 && s.buttons[0].lines === 1, JSON.stringify(s.buttons));
            check(`${w.is} at ${width}: the button back is one line beside a name of any length`, s.back === 1, `${s.back}`);
            check(`${w.is} at ${width}: some of the conversation stands above it, and nothing runs out of the screen`, s.talk > 0 && s.out === 0 && s.wide <= 0, JSON.stringify({ talk: s.talk, out: s.out, wide: s.wide, below: s.below }));
        });
        if (w.is === 'switch-off' || w.is === 'plugin') await onlyLooks(g, page, w);
    }
    check('no other Claude Code came in meanwhile', !existsSync(VENDORS), VENDORS);
}

/** The machine sets the phone to View while it looks, and back. */
async function onlyLooks(g, page, w) {
    const label = (await g.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote.connections.map((c) => c.label))'))[0];
    await act(g, { kind: 'remote.setMode', label, mode: 'view' });
    await sleep(1_500);
    await pictures(page, `${w.is}-only-looks`, (s, width) => check(`${w.is}, only looking, at ${width}: the reason stands, nothing can be pressed, and it says why`, s !== null && w.words.test(s.words) && s.presses.length === 0 && s.buttons.length === 0, JSON.stringify({ presses: s?.presses, text: s?.text })));
    const says = await page.evaluate(() => document.body.innerText.includes('set you to View'));
    check(`${w.is}, only looking: the page says who set it so`, says);
    await act(g, { kind: 'remote.setMode', label, mode: 'control' });
    const back = await until(10_000, async () => (await seen(page))?.buttons.length === 1);
    check(`${w.is}: let act again, its button is back (CONTROL)`, back === true);
}

let context = null;
try {
    const g = await within(300_000, 'Genie’s window (CDP 9222, its preload bridge)', genieWindow());
    let remote = await act(g, { kind: 'settings.set', key: 'remote_access', value: true });
    for (let i = 0; i < 40 && !remote.url; i++) { await sleep(500); remote = await within(30_000, 'features.snapshot', g.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote)')); }
    check('remote access listens on the tailnet name', remote.url === `wss://${DNS}:7421/genie`, `url=${remote.url}`);
    const copies = (process.env.PATH ?? '').split(':').map((dir) => join(dir, 'claude')).filter((file) => existsSync(file));
    check('the Claude Code of this check is the only one here', same([...new Set(copies)], [CLAUDE]) && !existsSync(VENDORS), copies.join(', '));
    check('this machine has a long name', hostname().length >= 40, hostname());
    const spki = createHash('sha256').update(new X509Certificate(readFileSync(CERT)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    rmSync('/tmp/phone-why', { recursive: true, force: true });
    const { defaultBrowserType: _b, ...emulation } = devices['iPhone 13'];
    context = await chromium.launchPersistentContext('/tmp/phone-why', { ...emulation, executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${DNS} ${IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
    const page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', (e) => check('no error in the page', false, e.message));
    try { await drive(g, page); } catch (error) { await page.screenshot({ path: join(OUT, 'zz-failure.png') }).catch(() => {}); throw error; }
    g.close();
} catch (error) { check('the drive ran to its end', false, String(error?.stack ?? error)); }
await context?.close().catch(() => {});
rmSync(NEXT, { force: true });
console.log(`\n${checks.filter(Boolean).length}/${checks.length} phone why-it-did-not-start checks passed`);
process.exit(checks.length > 60 && checks.every(Boolean) ? 0 : 1);
