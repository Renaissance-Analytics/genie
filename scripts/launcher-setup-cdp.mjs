#!/usr/bin/env node
/**
 * THE LAUNCHER'S SETUP WINDOW, DRIVEN AND PHOTOGRAPHED (Tynn #1058 L3; the launcher-install row on Windows). In a test VM
 * only. The window is WebView2 (native/launcher/src/ui.rs); the row starts it with
 * WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>, and this connects to that page:
 *
 *   1. choose: the page as it opens -> <out>/launcher-setup-choose.png; it offers no kind of install (Tynn #1801); then Install is pressed
 *   2. installing: the page while the ring and the bar move -> launcher-setup-installing.png
 *   3. ready -> launcher-setup-ready.png; then Open Genie pressed
 *
 *   node scripts/launcher-setup-cdp.mjs <port> <out dir> [fail]
 *     fail: the packages are tampered (scripts/ci/tamper-package.mjs): Install is pressed, the failure screen is
 *     photographed (launcher-setup-failed.png) and checked (the failed step, plain words, Try again and Close), then Close
 * Prints `### setup-cdp=PASS|FAIL <why>`; exits 1 on a failure, with the page's own error words when it shows one.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [port, out, mode = 'ok'] = process.argv.slice(2);
if (!port || !out) { console.error('usage: launcher-setup-cdp.mjs <port> <out dir> [fail]'); process.exit(2); }
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (why) => { console.log(`### setup-cdp=FAIL ${why}`); process.exit(1); };

let target = null;
for (let i = 0; i < 240 && !target; i++) {
    try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find((t) => t.type === 'page' && /Set up Genie/.test(t.title ?? '')) ?? null;
    } catch { /* not up yet */ }
    if (!target) await sleep(500);
}
if (!target) fail(`no "Set up Genie" page on port ${port} within 120 s`);
console.log(`the setup page: ${target.title} (${target.url.slice(0, 40)}...)`);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('the page\'s debugger did not open')); });
let next = 1;
const waiting = new Map();
ws.onmessage = (m) => { const v = JSON.parse(String(m.data)); if (v.id && waiting.has(v.id)) { waiting.get(v.id)(v); waiting.delete(v.id); } };
const call = (method, params = {}) => new Promise((res) => { const id = next++; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => (await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const shot = async (name) => {
    const r = await call('Page.captureScreenshot', { format: 'png' });
    if (!r.result?.data) fail(`no screenshot for ${name}`);
    const path = join(out, name);
    writeFileSync(path, Buffer.from(r.result.data, 'base64'));
    console.log(`SCREENSHOT ${path}`);
};
const state = () => js('window.genieSetup ? window.genieSetup.state() : null');

for (let i = 0; i < 60 && !(await state()); i++) await sleep(250);
const s0 = await state();
if (!s0 || s0.screen !== 's-choose') fail(`the window did not open on the choice (it shows ${JSON.stringify(s0)})`);
await sleep(1500);
await shot('launcher-setup-choose.png');
const first = await js(`({ text: document.getElementById('s-choose').innerText, press: [...document.querySelectorAll('#s-choose :is(button, label, a, input):not(.tb-ctl *)')].map((b) => b.innerText.trim()) })`);
console.log(`the first screen: ${JSON.stringify(first)}`);
if (JSON.stringify(first.press) !== JSON.stringify(['Install'])) fail(`the first screen offers more than Install: ${JSON.stringify(first.press)}`);
if (/Genie only|choose|change it later/i.test(first.text)) fail(`the first screen speaks of a choice: ${first.text}`);
await js(`document.getElementById('install').click()`);

if (mode === 'fail') {
    let s = null;
    for (let i = 0; i < 480 && !(s = await state())?.error; i++) await sleep(250);
    if (!s?.error) fail(`no failure shown within 2 minutes for a tampered package (last: ${JSON.stringify(s)})`);
    await sleep(1200);
    await shot('launcher-setup-failed.png');
    /** The lamp's ring ends above the heading, and the page's last line can be seen, by scrolling when it does not fit. */
    const laidOut = async (when) => {
        const at = await js(`(() => {
            const box = (e) => e.getBoundingClientRect(), hero = box(document.getElementById('install-hero')), ring = parseFloat(getComputedStyle(document.getElementById('install-hero'), '::before').height);
            const body = document.querySelector('#s-install .body'), from = body.scrollTop;
            body.scrollTop = 0;
            const top = { ringTop: box(document.getElementById('install-hero')).top + hero.height / 2 - ring / 2, ringEnds: box(document.getElementById('install-hero')).top + hero.height / 2 + ring / 2, bar: box(document.querySelector('#s-install .tb')).bottom, heading: box(document.getElementById('install-title')).top };
            body.scrollTop = body.scrollHeight;
            const end = { last: box(document.querySelector('#s-install .foot')).bottom, window: window.innerHeight };
            body.scrollTop = from;
            return { ...top, ...end };
        })()`);
        console.log(`the failure screen, ${when}: ${JSON.stringify(at)}`);
        if (!(at.ringTop >= at.bar && at.ringEnds <= at.heading)) fail(`${when}: the lamp's ring lies over what is beside it: ${JSON.stringify(at)}`);
        if (!(at.last <= at.window)) fail(`${when}: its last line cannot be seen: ${JSON.stringify(at)}`);
    };
    await laidOut('details closed');
    const seen = await js(`({ step: document.querySelector('#steps li.failed')?.textContent, title: document.getElementById('install-title').textContent, words: document.getElementById('why').textContent,
        actions: [...document.querySelectorAll('#fail-actions .btn')].filter((b) => !b.hidden).map((b) => b.textContent),
        actionsShown: !document.getElementById('fail-actions').hidden, detail: document.getElementById('details').textContent })`);
    console.log(`the failure screen: ${JSON.stringify(seen)}`);
    if (!seen.step) fail('no step is marked failed');
    // The check is what failed: no green "Checked that everything is from Genie" above it (Tynn #1777), and what comes after waits.
    const rows = await js(`[...document.querySelectorAll('#steps li')].map((l) => ({ mark: l.className, says: l.textContent }))`);
    console.log(`the steps: ${JSON.stringify(rows)}`);
    if (rows[0]?.mark !== 'failed' || rows.some((r) => r.mark === 'done' || r.mark === 'now' || /^Checked that|…/.test(r.says))) fail(`the steps do not say that the check failed: ${JSON.stringify(rows)}`);
    // The damaged-package failure (src/ui.rs failure_view): its title, and plain words that say what to do.
    if (!/damaged/.test(seen.title) || !/Download the installer again/.test(seen.words)) fail(`not the damaged-package failure: ${seen.title} / ${seen.words}`);
    // A damaged installer: trying it again cannot help, so Get the installer and Close (never Try again).
    if (!seen.actionsShown || JSON.stringify(seen.actions) !== JSON.stringify(['Get the installer', 'Close'])) fail(`not Get the installer and Close: ${JSON.stringify(seen.actions)}`);
    if (!/do not match its signed manifest/.test(seen.detail)) fail('the launcher\'s own words are not under Show details');
    // By keyboard alone (Tynn #1777): Tab to Show details, Enter opens them; back to Close, and Space closes the window.
    const key = async (name, vk, text, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: vk, modifiers, ...(text && type === 'keyDown' ? { text } : {}) }); await sleep(200); };
    const focusTo = async (id, modifiers = 0) => { let at = ''; for (let i = 0; i < 8 && at !== id; i++) { await key('Tab', 9, '', modifiers); at = await js('document.activeElement.id'); } if (at !== id) fail(`Tab does not reach ${id} (it is on "${at}")`); };
    await focusTo('show-details');
    await shot('launcher-setup-keys.png');
    await key('Enter', 13, String.fromCharCode(13));
    await sleep(400);
    if (!(await js(`document.getElementById('details').getClientRects().length > 0`))) fail('Enter on Show details did not open them');
    await shot('launcher-setup-keys-details.png');
    await laidOut('details open');
    await js(`window.detailsWere = document.getElementById('details').textContent; document.getElementById('details').textContent = Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of a long reason, with the name of a file that is not the one in the list.').join(String.fromCharCode(10)); true`);
    await sleep(200);
    await shot('launcher-setup-long-details.png');
    await laidOut('long details open');
    await js(`document.getElementById('details').textContent = window.detailsWere; true`);
    await focusTo('fail-close', 8);
    await key(' ', 32, ' ');
    console.log('### setup-cdp=PASS the failure screen: the failed step marked, plain words, Get the installer and Close, the launcher\'s words under Show details, opened and closed by keyboard');
    ws.close();
    process.exit(0);
}

let shotInstalling = false;
let last = null;
for (let i = 0; i < 1200; i++) {
    last = await state();
    if (last.error) { await shot('launcher-setup-failed.png'); fail(`the window says the install failed: ${last.error}`); }
    if (last.screen === 's-install' && !shotInstalling && last.percent >= 8) { await sleep(300); await shot('launcher-setup-installing.png'); shotInstalling = true; }
    if (last.screen === 's-ready') break;
    await sleep(250);
}
if (last?.screen !== 's-ready') fail(`no ready screen within 5 minutes (last: ${JSON.stringify(last)})`);
if (!shotInstalling) fail('the installing screen never showed with progress on it');
await sleep(1800);
await shot('launcher-setup-ready.png');
await js(`document.getElementById('open').click()`);
console.log(`### setup-cdp=PASS choose, installing and ready shown and photographed; Open Genie pressed`);
ws.close();
process.exit(0);
