#!/usr/bin/env node
/**
 * A MAIL WITH HTML IS READ AS IT LOOKS (Tynn #1247), in the real app with a real Mailpit. CI/test VM only.
 *
 *   Linux, with a real Docker:   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/mail-html-cdp.mjs [out-dir]
 *   Windows, whose test machines have none: MAIL_HTML_MAILPIT=<mailpit.exe> node scripts/mail-html-cdp.mjs [out-dir]
 *                                                                                                (the `mail-html` row of each)
 *
 * The mail sent here tries everything: scripts, handlers, a frame, a refresh, a form, style sheets, pictures and a video, each
 * pointing at a server of this row's own that counts what reaches it. Nothing may, from opening it to pressing Show images.
 *  - it is drawn as it looks, with the picture that came in it; its text is one press away;
 *  - a click on its link goes to the person's browser, and nowhere before the click (shell.openExternal is a stand-in that notes it);
 *  - Show images brings the one from the public internet, not the one that is on this machine, and says so;
 *  - opened again, its pictures are off; a mail that is one picture is not empty any more; one whose pictures are all over plain
 *    http says they could not be loaded, with nothing to press;
 *  - at 1280 px with the chat open the mail has the page to itself, and Back, by a real click, leads to the list; on a wide window
 *    the two stand side by side.
 *
 * Then ONE MAIL AS SOMEBODY WHO TESTS AN APP'S MAIL NEEDS IT (Tynn #498): each view, a mail without HTML, one without a text part, one with
 * a long subject and forty addresses, one of some MB; the phone's width acts on the mail's own rules, a link's address covers nothing, and
 * what is saved is, byte for byte, what was sent. Pictures light and dark, and at 390 px.
 *
 * STAND-INS. Linux: the Mailpit image, the same manifest from GHCR under the name Genie asks for. Windows: Mailpit's own Windows
 * build of that version, started by this row, with the record in services.json that Genie would have made for its container, so
 * making the container is NOT proven there. One picture of each state.
 * Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const WIN = process.platform === 'win32', MAILPIT = process.env.MAIL_HTML_MAILPIT ?? '';
// Ports of this row's own (test/ci-debug-ports-unique.test.ts: no other row's).
const PORT = 9455, INSPECT = 9456, started = Date.now(), sessions = [], checks = [];
const OUT = resolve(process.argv[2] ?? 'ci-out/mail-html');
const SAME_IMAGE = 'ghcr.io/axllent/mailpit@sha256:d5ecbb067db3705fa953d79e1b7f81ef84038df67aba6c52825d8c02a1ea748a'; // test/mailpit-measure/mailpit-image.ts
const IMAGE = 'axllent/mailpit:v1.30', OWN = 'genie-shared-mailpit-1.30';
const NATIVE_SMTP = 31028, NATIVE_UI = 31029; // Windows' own Mailpit
const COUNTER = 31027, PUBLIC = 'https://raw.githubusercontent.com/Renaissance-Analytics/genie/main/public/mobile/icon-192.png', LINK = 'https://example.test/confirm?code=4821&from=mail';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
/** The value once there is one, or null when the time is up. */
async function wait(read, ms = 30_000, every = 150) { const end = Date.now() + ms; while (Date.now() < end) { const v = await Promise.resolve().then(read).catch(() => null); if (v) return v; await sleep(every); } return null; }
async function until(label, read, ms) { const v = await wait(read, ms); demand(v, `${label} was not ready`); return v; }
function docker(...args) { const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 180_000 }); return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; }
/** One mail over SMTP, as an app sends it: `parts` are [type, body, content id]. */
function sendMail(port, subject, parts) {
    const part = ([type, body, cid]) => [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...(cid ? [`Content-ID: <${cid}>`, 'Content-Disposition: inline; filename=logo.png'] : []), '', Buffer.from(body).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
    const body = parts.length === 1 ? part(parts[0]) : ['Content-Type: multipart/related; boundary=genie1247', '', ...parts.map((p) => `--genie1247\r\n${part(p)}`), '--genie1247--'].join('\r\n');
    const lines = ['EHLO app.example.test', 'MAIL FROM:<app@example.test>', 'RCPT TO:<buyer@example.test>', 'DATA', `From: The shop <app@example.test>\r\nTo: buyer@example.test\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\n${body}\r\n.`, 'QUIT'];
    return talk(port, lines);
}
/** A mail written out whole, to these; who is in no header is in the envelope alone. */
const sendWhole = (port, to, data) => talk(port, ['EHLO app.example.test', 'MAIL FROM:<bounce@example.test>', ...to.map((t) => `RCPT TO:<${t}>`), 'DATA', `${data}\r\n.`, 'QUIT']);
function talk(port, lines) {
    return new Promise((ok, no) => {
        const s = connect(port, '127.0.0.1');
        s.on('error', no);
        s.on('data', (d) => {
            const last = d.toString().trimEnd().split('\r\n').at(-1) ?? '';
            if (!/^\d{3} /.test(last)) return;
            if (/^[45]/.test(last)) { s.destroy(); no(new Error(`SMTP refused: ${last}`)); return; }
            const next = lines.shift();
            if (next === undefined) { s.end(); ok(); } else s.write(`${next}\r\n`);
        });
    });
}

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', () => { clearTimeout(t); no(new Error('CDP socket error')); }, { once: true }); });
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
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const called = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p).then((result) => ({ result }), (e) => ({ error: { message: e.message } })), expression, args) : null;
        if (called?.error) throw new Error(called.error.message);
        const r = called ? called.result : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
}

let app, page, main, root, hostRecord, mailpit, failure = null, code = 1, dockerMine = false;
const proof = { checks }, reached = [];
const counter = createServer((req, res) => { reached.push(req.url); res.setHeader('content-type', 'image/png'); res.end(readFileSync('public/mobile/icon-192.png')); });
const HERE = `http://127.0.0.1:${COUNTER}`;
const HOSTILE = `<html><head><title>Receipt</title>
<base href="${HERE}/base/"><link rel="stylesheet" href="${HERE}/link.css"><link rel="preload" as="image" href="${HERE}/preload.png">
<meta http-equiv="refresh" content="1;url=${HERE}/refresh">
<script>new Image().src='${HERE}/script'; parent.document.title='taken'; document.body.innerHTML='SCRIPT RAN'</script>
<style>@import url("${HERE}/import.css"); .card{background:#fff url(${HERE}/css.png);border-radius:12px;padding:24px;max-width:520px;margin:0 auto;border:1px solid #ddd} .code{font-size:32px;letter-spacing:6px;color:#0a7;font-weight:bold}</style></head>
<body bgcolor="#f3f4f6" onload="new Image().src='${HERE}/onload'" background="${HERE}/body.png" style="margin:0">
<a href="${LINK}" style="display:block;height:48px;line-height:48px;text-align:center;background:#0a7;color:#fff;text-decoration:none;font-size:16px">Confirm your address</a>
<svg><script>new Image().src='${HERE}/svgscript'</script></svg><div style="padding:20px"><div class="card"><img src="cid:logo@shop" width="64" height="64" alt="The shop"><h1 style="font-size:20px">Thank you for your order</h1>
<p>Your code is</p><p class="code">4821</p>
<p><img src="${PUBLIC}" alt="From the internet" width="96" height="96"> <img src="https://127.0.0.1:${COUNTER}/private.png" alt="From this machine" width="96" height="96"></p>
<img src="${HERE}/pixel.png" width="1" height="1" onerror="new Image().src='${HERE}/onerror'"><img src="nothing" onerror="new Image().src='${HERE}/onerror2'">
<svg onload="new Image().src='${HERE}/svg'"><image href="${HERE}/svg.png"></image></svg>
<iframe src="${HERE}/frame"></iframe><object data="${HERE}/object"></object><embed src="${HERE}/embed"><video src="${HERE}/video" autoplay poster="${HERE}/poster"></video>
<form action="${HERE}/form"><input type="image" src="${HERE}/input.png"></form></div></div></body></html>`;

async function endGenie() {
    // Ended, not quit (Tynn #916): a quit asks first when anything runs.
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch { /* gone */ }
    for (const s of sessions.splice(0)) try { s.socket.close(); } catch { /* gone */ }
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch { /* gone */ } }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch { /* gone */ } }
}
try {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and uses Docker, and runs only on CI or a test machine'); process.exit(2); }
    if (!WIN && process.platform !== 'linux') { console.error('refused: Linux or Windows test VMs only'); process.exit(2); }
    if (WIN && !existsSync(MAILPIT)) { console.error('refused: on Windows, MAIL_HTML_MAILPIT names the mailpit.exe to run'); process.exit(2); }
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) demand(!(await targets(port).then(() => true, (e) => e.name === 'TimeoutError')), `debugger port ${port} occupied; no app touched`);
    if (!WIN) {
        demand(docker('version').ok, 'Docker does not answer');
        demand(!docker('container', 'inspect', OWN).ok, `a container named ${OWN} is already here; nothing was touched`);
        dockerMine = true;
        const pulled = docker('pull', SAME_IMAGE); demand(pulled.ok, `the Mailpit image did not come from GHCR: ${pulled.out.slice(-300)}`);
        demand(docker('tag', SAME_IMAGE, IMAGE).ok, 'the Mailpit image could not be named');
    }
    await new Promise((ok, no) => { counter.on('error', no); counter.listen(COUNTER, '127.0.0.1', ok); });
    await fetch(`${HERE}/control`);
    check('0', reached.length === 1 && reached[0] === '/control', 'CONTROL: what asks this row’s server is counted', reached);

    root = mkdtempSync(join(tmpdir(), 'genie-mail-html-1247-'));
    const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime');
    mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', MAIL_CHECK_SAVED: join(root, 'saved', sep) };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 30_000 });
    if (WIN) {
        mailpit = spawn(MAILPIT, ['--listen', `127.0.0.1:${NATIVE_UI}`, '--smtp', `127.0.0.1:${NATIVE_SMTP}`, '--database', join(root, 'mailpit.db')], { stdio: 'ignore', windowsHide: true });
        mailpit.on('error', (e) => console.error(`Mailpit did not start: ${e.message}`));
        await until('the Windows Mailpit', async () => (await fetch(`http://127.0.0.1:${NATIVE_UI}/api/v1/info`, { signal: AbortSignal.timeout(2000) })).ok, 30_000);
        const record = { id: 'svc_mail_html', engine: 'mailpit', version: '1.30', scope: { kind: 'shared' }, publishedPort: NATIVE_SMTP, credentials: {}, slices: {}, publishedPorts: { mailpit: NATIVE_SMTP, ui: NATIVE_UI } };
        writeFileSync(join(runtime, 'services.json'), JSON.stringify({ instances: [record] }, null, 2), { mode: 0o600 });
    }
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`, ...(WIN ? [] : ['--no-sandbox'])];
    if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const fd = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron'), args, { env, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(`the app did not start: ${e.message}`));
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0], 30_000)).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = await until("this start's host", () => { const r = json(join(runtime, 'host.json')); return r?.startedAt >= started ? r : null; }, 30_000);
    await page.send('Page.enable');
    const windowIs = (width) => page.send('Emulation.setDeviceMetricsOverride', { width, height: 860, deviceScaleFactor: 1, mobile: false });
    await windowIs(1280);
    await closeWhatsNew((expression) => page.evaluate(expression));
    // Where a link goes: noted, not opened.
    await main.evaluate("(() => { const { shell } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); globalThis.__went = []; shell.openExternal = async (url) => { globalThis.__went.push(url); }; return true; })()");
    const went = () => main.evaluate('globalThis.__went');

    const shot = async (name) => {
        const s = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`);
    };
    const go = (route) => page.evaluate((r) => { window.location.hash = `#${r}`; return true; }, route);
    /** The open mail as the page has it. */
    const reading = () => page.evaluate(() => {
        const open = document.querySelector('[data-mail-open]');
        if (!open) return null;
        const frame = open.querySelector('iframe[data-mail-html]'), box = frame?.getBoundingClientRect(), bar = open.querySelector('[data-mail-pictures]');
        const doc = frame ? new DOMParser().parseFromString(frame.srcdoc, 'text/html') : null;
        return {
            id: open.getAttribute('data-mail-open'), words: open.textContent.replace(/\s+/g, ' ').trim(), sandbox: frame?.getAttribute('sandbox') ?? null,
            box: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null,
            pictures: doc ? [...doc.querySelectorAll('img')].map((i) => [i.alt, Boolean(i.getAttribute('src'))]) : null,
            drawn: doc?.body.textContent.replace(/\s+/g, ' ').trim() ?? null,
            bar: bar?.getAttribute('data-mail-pictures') ?? null, barWords: bar?.textContent ?? null,
        };
    });
    const read = async (so, ms = 20_000) => (await wait(async () => { const r = await reading(); return r && so(r) ? r : null; }, ms, 100)) ?? { never: await reading() };
    const press = (sel) => page.evaluate((s) => { document.querySelector(s).click(); return true; }, sel);
    /** Which of the two is on the page, and how wide: the Inbox, the list, the open mail, the frame it is drawn in. */
    const sides = () => page.evaluate(() => {
        const width = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().width ?? 0);
        const b = document.querySelector('[data-mail-back]')?.getBoundingClientRect();
        return { inbox: width('[data-person-inbox]'), list: width('[data-mail-list]'), mail: width('[data-mail-reading]'), frame: width('iframe[data-mail-html]'), back: b && b.width > 0 ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null };
    });
    const clickAt = async (at) => {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
        for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    };
    /** Back to the list as the person goes: a real click on the button. Answers what is there then. */
    const back = async () => { const { back: at } = await sides(); demand(at, 'no Back button to click'); await clickAt(at); await wait(async () => (await sides()).list > 0, 10_000); return { ...(await sides()), open: (await reading()) !== null }; };
    const openMail = async (subject) => {
        await until(`the mail ${subject}`, () => page.evaluate((t) => { const row = [...document.querySelectorAll('[data-mail-item]')].find((i) => i.textContent.includes(t)); if (!row) return false; row.click(); return true; }, subject), 30_000);
    };

    await go('genie://mail');
    await until('a working, empty Inbox', () => page.evaluate(() => Boolean(document.querySelector('[data-mail-empty]'))), 120_000);
    const mine = await until("Genie's own Mailpit", () => (json(join(runtime, 'services.json'))?.instances ?? []).find((i) => i.engine === 'mailpit' && i.scope.kind === 'shared'), 10_000);
    const logo = readFileSync('public/mobile/apple-touch-icon.png');
    await sendMail(mine.publishedPort, 'One picture', [['text/html; charset=utf-8', '<div style="text-align:center"><img src="cid:logo@shop" width="180"></div>'], ['image/png', logo, 'logo@shop']]);
    await sendMail(mine.publishedPort, 'Your order', [['text/html; charset=utf-8', HOSTILE], ['image/png', logo, 'logo@shop']]);
    await sendMail(mine.publishedPort, 'Old pictures', [['text/html; charset=utf-8', `<p>Our summer sale</p><img src="${HERE}/old-1.png" alt="A coat" width="96" height="96"><img src="${HERE}/old-2.png" alt="A hat" width="96" height="96">`]]);

    // 1. OPENED: as it looks, and nothing reached.
    const title = await page.evaluate('document.title');
    await openMail('Your order');
    const opened = await read((r) => r.box !== null);
    await sleep(3000); await shot('1-as-it-looks');
    check('1', opened.sandbox === 'allow-popups' && opened.box?.height >= 256, 'it is drawn in a frame that runs no script', { sandbox: opened.sandbox, box: opened.box });
    const narrow = await sides();
    check('1b', narrow.list === 0 && narrow.back !== null && narrow.mail === narrow.inbox && narrow.frame >= 500, 'at 1280 px with the chat open the mail has the page to itself, with a way back', narrow);
    check('2', JSON.stringify(opened.pictures?.slice(0, 3)) === JSON.stringify([['The shop', true], ['From the internet', false], ['From this machine', false]]) && opened.bar === 'off', 'the picture in the mail is drawn, the remote ones are off, and that is said', { pictures: opened.pictures, bar: opened.barWords });
    check('2b', /Confirm your address/.test(opened.drawn) && /Thank you for your order.*Your code is.*4821/.test(opened.drawn) && !/Image|SCRIPT RAN/.test(opened.drawn), 'all its words are drawn, those after a script in an SVG too, and no script is among them', opened.drawn);
    check('3', reached.length === 1, 'nothing the mail names was reached by opening it', reached.slice(1));
    check('4', (await page.evaluate('document.title')) === title && (await went()).length === 0, 'its script did not run in this page, and nothing went to the browser by itself', { went: await went() });

    // 2. ITS LINK, by a real click in the frame.
    const at = { x: opened.box.x + opened.box.width / 2, y: opened.box.y + 26 };
    const windows = async () => (await targets(PORT)).filter((t) => t.type === 'page').length, before = await windows();
    await clickAt(at);
    await wait(async () => (await went()).length > 0, 10_000);
    await sleep(500);
    check('5', JSON.stringify(await went()) === JSON.stringify([LINK]) && (await windows()) === before && (await reading())?.box !== null, 'a click on its link goes to the person’s browser, once; no window opens and the mail stays', { went: await went(), windows: [before, await windows()] });

    // 3. ITS TEXT, and back.
    await press('[data-mail-as="text"]');
    const text = await read((r) => r.box === null);
    await sleep(300); await shot('2-its-text');
    check('6', /4821/.test(text.words ?? '') && /Thank you for your order/.test(text.words ?? ''), 'its text is one press away', text.never ?? { words: text.words?.slice(0, 200) });
    await press('[data-mail-as="look"]');
    await read((r) => r.box !== null);

    // 4. SHOW PICTURES.
    await press('[data-action="mail-pictures"]');
    const shown = await read((r) => r.bar === 'answered', 45_000);
    await sleep(1000); await shot('3-pictures-shown');
    check('7', JSON.stringify(shown.pictures?.slice(0, 3)) === JSON.stringify([['The shop', true], ['From the internet', true], ['From this machine', false]]), 'Show images brings the one from the internet, and not the one on this machine', { pictures: shown.pictures, never: shown.never });
    check('8', /2 images could not be loaded/.test(shown.barWords ?? ''), 'what did not come is said', shown.barWords);
    check('9', reached.length === 1, 'still nothing on this machine was reached', reached.slice(1));

    // 5. BACK, by a real click; then another mail, and this one again: nothing remembered.
    const listed = await back();
    await sleep(300); await shot('4-back-to-the-list');
    check('9b', !listed.open && listed.mail === 0 && listed.list === listed.inbox && (await page.evaluate(() => document.querySelectorAll('[data-mail-item]').length)) === 3, 'Back leads to the list, which has the page to itself', listed);
    await openMail('One picture');
    const one = await read((r) => r.pictures?.length === 1);
    await sleep(500); await shot('5-a-mail-that-is-one-picture');
    check('10', one.pictures?.[0]?.[1] === true && one.bar === null && !/no text version/.test(one.words), 'a mail that is one picture shows it, and has nothing to load', one);
    await back();
    await openMail('Old pictures');
    const old = await read((r) => r.pictures?.length === 2);
    await sleep(500); await shot('6-only-pictures-over-http');
    check('10b', old.barWords === '2 images could not be loaded.' && !(await page.evaluate(() => Boolean(document.querySelector('[data-action="mail-pictures"]')))), 'pictures over plain http are said to be missing, with nothing to press', { bar: old.barWords, never: old.never });
    await back();
    await openMail('Your order');
    const again = await read((r) => r.pictures?.length > 2);
    check('11', again.bar === 'off' && again.pictures?.[1]?.[1] === false, 'opened again, its pictures are off', { bar: again.bar, pictures: again.pictures });

    // 6. A WIDE WINDOW: the list and the mail side by side.
    await windowIs(1920);
    await wait(async () => (await sides()).list > 0, 10_000);
    await sleep(500); await shot('7-wide-side-by-side');
    const wide = await sides();
    check('11b', wide.list > 0 && wide.list <= 380 && wide.back === null && wide.frame >= 590 && Math.abs(wide.list + wide.mail - wide.inbox) <= 1, 'on a wide window the list and the mail stand side by side, the mail with room to be read', wide);
    await openMail('Old pictures');
    await read((r) => r.pictures?.length === 2);
    await sleep(500); await shot('8-wide-another-mail');
    const other = await sides();
    check('11c', other.list === wide.list && other.mail === wide.mail, 'another mail opens beside the list, which stays', other);
    check('12', reached.length === 1 && (await went()).length === 1, 'at the end: one link pressed, one page opened, nothing reached', { reached: reached.slice(1), went: await went() });

    // 7. ONE MAIL, FOR SOMEBODY WHO TESTS WHAT AN APP SENDS (Tynn #498).
    const opened498 = async (subject) => {
        await openMail(subject);
        await until(`${subject}, opened`, () => page.evaluate((t) => document.querySelector('[data-mail-subject]')?.textContent.includes(t) && document.querySelector('[data-mail-open]') !== null, subject), 20_000);
    };
    const theme = (to) => page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
    const both = async (name) => { for (const to of ['light', 'dark']) { await theme(to); await sleep(350); await shot(`${name}_${to}`); } };
    const tab = async (name) => { await press(`[data-mail-as="${name}"]`); await until(`the ${name} view`, () => page.evaluate((n) => document.querySelector(`[data-mail-panel="${n}"]`) !== null && !document.querySelector('[data-mail-source-loading]'), name), 15_000); };
    const textAt = (sel) => page.evaluate((q) => document.querySelector(q)?.textContent.replace(/\s+/g, ' ').trim() ?? null, sel);
    /** The colours on the screen at these places. */
    const colours = async (...at) => {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        return page.evaluate(async (d, places) => {
            const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode();
            const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0);
            const dots = i.width / innerWidth;
            return places.map(([x, y]) => [...c.getImageData(Math.round(x * dots), Math.round(y * dots), 1, 1).data].slice(0, 3).join(','));
        }, data, at);
    };
    /** Nothing of the open mail is wider than its place. */
    const fits = () => page.evaluate(() => { const o = document.querySelector('[data-mail-open]'), pane = o.parentElement; return { page: document.documentElement.scrollWidth - innerWidth, pane: pane.scrollWidth - pane.clientWidth }; });
    const fit = (f) => f.page <= 0 && f.pane <= 1;
    const HEAD = ['Subject: You are invited to join the Winter Sale team', 'From: Storefront <no-reply@example.test>', 'To: new.member@example.test', 'Cc: team-lead@example.test', 'Reply-To: help@example.test', 'Message-ID: <7f3c91d2.18@example.test>', 'Date: Sun, 27 Dec 2026 14:02:11 +0000', 'X-Mailer: Storefront 4.2', 'List-Unsubscribe: <https://example.test/mail/off?m=7f3c91>', 'MIME-Version: 1.0'];
    const GO = 'https://example.test/invitations/7f3c91/accept';
    const INVITE = `<html><head><style>body{margin:0;background:#eef1f5}.card{max-width:600px;margin:28px auto;background:#fff;padding:32px;box-sizing:border-box}.wide{height:40px;background:#00aa77}.go{display:inline-block;background:#0f766e;color:#fff;padding:14px 26px;text-decoration:none;font-weight:bold}@media(max-width:480px){.wide{background:#aa0077}.card{margin:0;padding:20px}.go{display:block;text-align:center}}</style></head><body><div class="wide"></div><div class="card"><img src="https://pictures.example.test/logo.png" alt="Storefront" width="120" height="32"><h1>Join the Winter Sale team</h1><p>Hello,</p><p>you are invited to work on the Winter Sale in Storefront. With your account you plan products, prices and the start page together with the team.</p><p><a class="go" href="${GO}">Accept the invitation</a></p><p>The invitation ends in 7 days. If you do not know why you got it, you can leave it.</p><img src="https://pictures.example.test/team.png" alt="The team" width="300" height="80"></div></body></html>`;
    const WORDS = 'Join the Winter Sale team\r\n\r\nHello,\r\n\r\nyou are invited to work on the Winter Sale in Storefront.\r\n\r\nAccept the invitation:\r\n' + GO;
    const wrap = (bytes) => Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n');
    const PDF = Buffer.from(Array.from({ length: 5_000 }, (_, i) => (i * 7) % 256));
    const mixed = (text, html, files = []) => ['Content-Type: multipart/mixed; boundary=mix498', '', '--mix498', 'Content-Type: multipart/alternative; boundary=alt498', '', ...(text === null ? [] : ['--alt498', 'Content-Type: text/plain; charset=utf-8', '', text]), ...(html === null ? [] : ['--alt498', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap(html)]), '--alt498--', ...files.flatMap(([name, type, bytes]) => ['--mix498', `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', wrap(bytes)]), '--mix498--', ''];
    const smtp = mine.publishedPort, api = `http://127.0.0.1:${mine.publishedPorts.ui}/api/v1`;
    await sendWhole(smtp, ['new.member@example.test', 'team-lead@example.test', 'archive@example.test'], [...HEAD, ...mixed(WORDS, INVITE, [['invitation.pdf', 'application/pdf', PDF]])].join('\r\n'));
    await opened498('You are invited to join');
    await read((r) => /Join the Winter/.test(r.drawn ?? ''));
    await windowIs(1920);
    // Its link, with the mouse on it and not.
    const frameBox = () => page.evaluate(() => { const r = document.querySelector('iframe[data-mail-html]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, inside: document.querySelector('iframe[data-mail-html]').clientWidth }; });
    const drawn = async (label) => { await sleep(700); const b = await frameBox(); const [band] = await colours([b.x + b.width / 2, b.y + 20]); return { label, ...b, band }; };
    const desk = await drawn('desktop');
    check('13', desk.inside >= 600 && desk.band === '0,170,119', 'as wide as a desktop: at least 600 px, by the mail’s own rules too', desk);
    /** The mail's green button: the first place down the frame, a little in from the card's left edge, that has its colour. */
    const greenAt = async (b) => {
        const x = b.x + b.width / 2 - 200, ys = Array.from({ length: Math.floor((b.height - 66) / 6) }, (_, i) => b.y + 60 + i * 6), found = await colours(...ys.map((y) => [x, y]));
        const i = found.indexOf('15,118,110'); return i === -1 ? null : { x, y: ys[i] + 4 };
    };
    const linkAt = await greenAt(desk);
    demand(linkAt, 'the mail’s button is not on the screen');
    const corner = [desk.x + 4, desk.y + desk.height - 6], around = [[linkAt.x, linkAt.y + 60], [linkAt.x + 150, linkAt.y + 62], [linkAt.x + 60, linkAt.y - 30]];
    const before2 = await colours(corner, ...around);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...linkAt }); await sleep(500);
    const during = await colours(corner, ...around);
    check('14', before2[0] !== '24,24,27' && during[0] === '24,24,27' && JSON.stringify(before2.slice(1)) === JSON.stringify(during.slice(1)), 'with the mouse on a link its address stands at the bottom edge, and covers nothing by the link', { before: before2, during });
    await both('10-preview-desktop');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: linkAt.x, y: linkAt.y + 90 }); await sleep(500);
    const [off] = await colours(corner);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...linkAt }); await sleep(500);
    const [on] = await colours(corner);
    check('14b', off === before2[0] && on === '24,24,27', 'and it goes when the mouse goes from the link to what is beside it', { off, on });
    // Out of the mail: with the machine's own pointer, since DevTools' mouse goes to one frame and does not tell the other that it left.
    if (WIN) console.log('NOTE not checked on Windows: that the address goes when the mouse leaves the mail');
    else {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: linkAt.x, y: linkAt.y + 90 });
        await page.send('Emulation.clearDeviceMetricsOverride'); await sleep(1000);
        const { moveCursor } = await import('./launcher-row-lib.mjs');
        const clients = JSON.parse(spawnSync('hyprctl', ['-i', '0', '-j', 'clients'], { encoding: 'utf8', timeout: 10_000 }).stdout || '[]'), w = clients.find((c) => c.pid === app.pid);
        demand(w, 'the window is not on the screen');
        // This window is lower than the pictures' one: the whole frame is brought into sight.
        await page.evaluate(() => { document.querySelector('iframe[data-mail-html]').scrollIntoView({ block: 'end' }); return true; }); await sleep(500);
        const inner = await page.evaluate(() => [innerWidth, innerHeight]), at = [w.at[0] + (w.size[0] - inner[0]) / 2, w.at[1] + w.size[1] - inner[1]];
        const b = await frameBox(), link = await greenAt(b), edge = [b.x + 4, b.y + b.height - 6];
        demand(link, 'the mail’s button is not on the screen');
        const real = async (x, y) => { const how = moveCursor(Math.round(at[0] + x), Math.round(at[1] + y)); await sleep(700); return { how, edge: (await colours(edge))[0] }; };
        const beside = await real(b.x + b.width / 2, b.y - 60), over = await real(link.x, link.y), left = await real(b.x + b.width / 2, b.y - 60);
        check('14c', beside.edge !== '24,24,27' && over.edge === '24,24,27' && left.edge === beside.edge, 'with the machine’s own pointer: there on the link, gone when it leaves the mail', { window: [w.at, w.size, inner], beside, over, left });
        await real(3, 3);
        await windowIs(1920); await sleep(700);
    }
    await press('[data-mail-wide="phone"]');
    const phone = await drawn('phone');
    check('15', phone.inside === 390 && phone.width === 390 && phone.band === '170,0,119', 'as wide as a phone: 390 px of the frame itself, and the mail’s rules for narrow screens act', phone);
    await both('11-preview-phone');
    const marked = await page.evaluate(() => { const rows = [...document.querySelectorAll('[data-mail-item]')], here = rows.filter((r) => r.querySelector('[data-mail-here]')); const m = here[0]?.querySelector('[data-mail-here]').getBoundingClientRect(), r = here[0]?.getBoundingClientRect(); return { many: here.length, text: here[0]?.textContent, bar: m && [Math.round(m.width), Math.round(m.left - r.left), Math.round(r.height - m.height)] }; });
    check('16', marked.many === 1 && marked.text.includes('You are invited') && marked.bar[0] === 3 && Math.abs(marked.bar[1]) <= 1 && Math.abs(marked.bar[2]) <= 3, 'the open mail has a bar at the edge of its row, and no other has', marked);

    await press('[data-action="mail-details"]');
    const names = () => page.evaluate(() => [...document.querySelectorAll('[data-mail-detail]')].map((d) => d.getAttribute('data-mail-detail')));
    check('17', JSON.stringify(await names()) === JSON.stringify(['From', 'To', 'Cc', 'Bcc', 'Reply-To', 'Return-Path', 'Date', 'Size', 'Message-ID']) && /archive@example[.]test.*envelope/.test(await textAt('[data-mail-detail="Bcc"]') ?? ''), 'Details: what the mail has, and the one who is only in the envelope as Bcc', await textAt('[data-mail-details]'));
    const short = await frameBox(), [edge] = await colours([short.x + short.width - 4, short.y + 20]);
    check('17b', edge === '170,0,119', 'a phone’s mail longer than its place has all of the 390 px: no scroll bar takes any', { edge, height: short.height });
    await press('[data-mail-wide="desktop"]'); await sleep(500); await both('12-details');
    await press('[data-action="mail-details"]');

    const rawOf = async (subject) => { const { messages } = await (await fetch(`${api}/messages?limit=50`)).json(), { ID } = messages.find((m) => m.Subject.startsWith(subject)); return { id: ID, raw: Buffer.from(await (await fetch(`${api}/message/${ID}/raw`)).arrayBuffer()) }; };
    const invited = await rawOf('You are invited');
    await tab('text'); check('18', await page.evaluate(() => document.querySelector('[data-mail-text]')?.textContent ?? '').then((t) => t.includes('Accept the invitation:') && t.includes('/7f3c91/accept')) && !(await page.evaluate(() => Boolean(document.querySelector('[data-mail-finding]')))), 'its text, as the app wrote it; nothing is said to be missing'); await both('13-text');
    await tab('html'); check('19', await page.evaluate(() => { const e = document.querySelector('[data-mail-source="html"]'); return e.children.length === 0 && e.textContent; }).then((t) => typeof t === 'string' && t.trim() === INVITE) && fit(await fits()), 'its HTML, as text, with no sideways page', await fits()); await both('14-html');
    await tab('raw'); check('20', await page.evaluate(() => document.querySelector('[data-mail-source="raw"]').textContent).then((t) => t === invited.raw.toString('utf8')) && fit(await fits()), 'its source, the same as Mailpit has', await fits()); await both('15-raw');
    await tab('headers'); const heads = await page.evaluate(() => [...document.querySelectorAll('[data-mail-header]')].map((h) => h.getAttribute('data-mail-header')));
    check('21', ['Subject', 'From', 'X-Mailer', 'List-Unsubscribe', 'Content-Type'].every((h) => heads.includes(h)) && heads.indexOf('Subject') < heads.indexOf('From') && fit(await fits()), 'its headers, in the order they came', heads);
    const added = await page.evaluate(() => [...document.querySelectorAll('[data-mail-header]')].filter((h) => h.querySelector('[data-mail-added]')).map((h) => h.getAttribute('data-mail-header')));
    check('21b', JSON.stringify(added) === JSON.stringify(['Bcc', 'Return-Path', 'Received']), 'those Mailpit added are marked, and no other', added); await both('16-headers');

    // What is saved, noted by a stand-in for the question where to.
    const SAVED = join(root, 'saved'); mkdirSync(SAVED);
    await main.evaluate(`(() => { const { session } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); globalThis.__saved = []; const on = (s) => s.on('will-download', (_e, item) => { const at = process.env.MAIL_CHECK_SAVED + item.getFilename(); item.setSavePath(at); item.once('done', (_d, state) => globalThis.__saved.push([item.getFilename(), state])); }); on(session.defaultSession); const { webContents } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); for (const w of webContents.getAllWebContents()) if (w.session !== session.defaultSession) on(w.session); return true; })()`);
    const saved = async (n) => { await wait(async () => (await main.evaluate('globalThis.__saved')).length >= n, 20_000); return main.evaluate('globalThis.__saved'); };
    const same = (name, bytes) => { try { return readFileSync(join(SAVED, name)).equals(bytes); } catch { return false; } };
    await tab('raw'); await press('[data-action="mail-save"]');
    const eml = await saved(1);
    check('22', eml[0]?.[1] === 'completed' && same(eml[0][0], invited.raw), 'Save as .eml: the mail, byte for byte', eml);
    await tab('files'); await both('17-attachments');
    await press('[data-action="mail-save"]');
    const pdf = await saved(2);
    check('23', pdf[1]?.[0] === 'invitation.pdf' && pdf[1][1] === 'completed' && same('invitation.pdf', PDF), 'an attachment, byte for byte', { saved: pdf, row: await textAt('[data-mail-attachment]') });

    // Without HTML; without a text part; long; large.
    await sendWhole(smtp, ['new.member@example.test'], ['Subject: Your weekly report', ...HEAD.slice(1, 3), '', '1,204 visits, 96 orders.', 'The best day was Thursday.'].join('\r\n'));
    await opened498('Your weekly report'); await tab('look');
    check('24', await textAt('[data-mail-no-html]') === 'This mail has no HTML part. This is its text.' && /96 orders/.test(await textAt('[data-mail-text]') ?? ''), 'a mail without HTML: said, and its text shown', await textAt('[data-mail-open]')); await both('18-no-html');
    await press('[data-action="mail-details"]');
    const notes = await page.evaluate(() => [...document.querySelectorAll('[data-mail-note]')].map((n) => n.textContent.trim()));
    check('24b', JSON.stringify(notes) === JSON.stringify(['The app sent no date: this is when the mail came.', 'The app sent none: Genie Mail made this one.']), 'what the app did not send is said, though Mailpit made it up', notes); await both('18-no-html-details');
    await sendWhole(smtp, ['new.member@example.test'], ['Subject: Reset your password', ...HEAD.slice(1, 3), 'Content-Type: text/html; charset=utf-8', '', '<h1>Reset your password</h1><p>Someone asked to reset the password of your account.</p>'].join('\r\n'));
    await opened498('Reset your password'); await tab('text');
    check('25', await textAt('[data-mail-no-text]') === 'This mail has no text part. Genie Mail made this one from its HTML.' && await page.evaluate(() => Boolean(document.querySelector('[data-mail-as="text"] [data-mail-finding]'))), 'a mail without a text part: said, and marked at the tab', await textAt('[data-mail-open]')); await both('19-no-text');
    const many = Array.from({ length: 40 }, (_, i) => `first.last.number${i}@a-rather-long-name-of-a-company.example.test`);
    await sendWhole(smtp, ['new.member@example.test'], [`Subject: ${'The yearly invoice for all of your workspaces, with every seat, add-on and credit that was carried over '.repeat(4).trim()}`, HEAD[1], `To: ${many.join(',\r\n ')}`, ...mixed('words', '<p>Your yearly invoice</p>')].join('\r\n'));
    await opened498('The yearly invoice'); await tab('look'); await press('[data-action="mail-details"]'); await sleep(500);
    const long = await page.evaluate(() => ({ subject: Math.round(document.querySelector('[data-mail-subject]').getBoundingClientRect().height), details: Math.round(document.querySelector('[data-mail-details]').getBoundingClientRect().height), frame: Math.round(document.querySelector('iframe[data-mail-html]').getBoundingClientRect().height) }));
    check('26', long.subject <= 104 && long.details <= 256 && long.frame >= 300 && fit(await fits()) && /and 38 more/.test(await textAt('[data-mail-who]') ?? ''), 'a long subject and forty addresses leave the mail its place', { ...long, ...(await fits()), who: await textAt('[data-mail-who]') }); await both('20-long');
    await sendWhole(smtp, ['new.member@example.test'], ['Subject: The whole catalogue', HEAD[1], HEAD[2], ...mixed('word '.repeat(300_000), `<p>${'x'.repeat(1_000_000)}</p>`, [['film.bin', 'application/octet-stream', Buffer.alloc(6_000_000, 7)]])].join('\r\n').replace(/(word ){15}/g, '$&\r\n'));
    await opened498('The whole catalogue');
    await page.evaluate(() => { let last = performance.now(); globalThis.__stall = 0; const tick = () => { const now = performance.now(); globalThis.__stall = Math.max(globalThis.__stall, now - last); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; });
    const stalls = {};
    for (const name of ['look', 'text', 'html', 'raw', 'headers', 'files']) { await sleep(300); await page.evaluate(() => { globalThis.__stall = 0; return true; }); await tab(name); await sleep(1200); stalls[name] = Math.round(await page.evaluate(() => globalThis.__stall)); }
    check('27', Object.values(stalls).every((ms) => ms < 1_000), 'a mail of 9 MB: the longest the window stood still at each view, in ms', stalls);
    await tab('raw'); check('28', /^The first 1 MB of \d+[.]\d MB is shown/.test(await textAt('[data-mail-cut]') ?? '') && fit(await fits()), 'its source is cut, and that is said', await textAt('[data-mail-cut]')); await both('21-large-raw');
    const tops = await page.evaluate(() => ['mail-copy', 'mail-save'].map((a) => Math.round(document.querySelector(`[data-action="${a}"]`).getBoundingClientRect().top)));
    check('28b', tops[0] === tops[1], 'Copy and Save stand beside each other', tops);
    const whole = await rawOf('The whole catalogue');
    await press('[data-action="mail-save"]');
    const big = await saved(3);
    check('29', big[2]?.[1] === 'completed' && same(big[2][0], whole.raw), 'and saved it is whole, in pieces', { saved: big[2], bytes: whole.raw.byteLength });

    // A narrow window.
    await windowIs(390); await opened498('You are invited to join').catch(async () => { await back(); await opened498('You are invited to join'); });
    const hidden = await page.evaluate(() => { const pane = document.querySelector('[data-mail-open]').getBoundingClientRect(); return [...document.querySelectorAll('[data-mail-as]')].filter((t) => { const r = t.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.left < pane.left - 1 || r.right > pane.right + 1 || !t.contains(at); }).map((t) => t.textContent); });
    check('30', hidden.length === 0, 'at 390 px every view’s name is on the screen', hidden);
    for (const name of ['look', 'text', 'raw', 'headers', 'files']) { await tab(name); await sleep(500); check(`30-${name}`, fit(await fits()), `at 390 px, ${name}: no sideways page`, await fits()); await both(`22-narrow-${name}`); }
    await press('[data-action="mail-details"]'); await both('22-narrow-details');
    check('31', reached.length === 1 && (await went()).length === 1, 'after all of it: nothing was reached, and nothing opened by itself', { reached: reached.slice(1), went: await went() });
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) { failure = e.stack ?? String(e); console.error(failure); try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, '99-failed.png'), Buffer.from(s.data, 'base64')); } } catch { /* no window */ } }
finally {
    await endGenie();
    counter.close(); counter.closeAllConnections();
    if (root && code !== 0) { try { for (const line of readFileSync(join(root, '.genie', 'logs', 'genie-host.log'), 'utf8').split('\n').slice(-60)) console.log(line.slice(0, 240)); } catch { /* no host log */ } }
    if (mailpit && mailpit.exitCode === null) mailpit.kill();
    if (dockerMine) { docker('rm', '-f', '-v', OWN); docker('volume', 'rm', `${OWN}-data`); }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'proof.json'), JSON.stringify({ code, head, platform: process.platform, failure, reached, ...proof }, null, 2));
    console.log(`MAIL_HTML_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
