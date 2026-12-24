#!/usr/bin/env node
/**
 * A MAIL WITH HTML IS READ AS IT LOOKS (Tynn #1247), in the real app with a real Mailpit. CI/test VM only.
 *
 *   Linux, with a real Docker:   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/mail-html-cdp.mjs [out-dir]
 *   Windows, whose test machines have none: MAIL_HTML_MAILPIT=<mailpit.exe> node scripts/mail-html-cdp.mjs [out-dir]
 *                                                                                                (the `mail-html` row of each)
 *
 * The mail sent here tries everything: scripts, handlers, a frame, a refresh, a form, style sheets, pictures and a video, each
 * pointing at a server of this row's own that counts what reaches it. Nothing may, from opening it to pressing Show pictures.
 *  - it is drawn as it looks, with the picture that came in it; its text is one press away;
 *  - a click on its link goes to the person's browser, and nowhere before the click (shell.openExternal is a stand-in that notes it);
 *  - Show pictures brings the one from the public internet, not the one that is on this machine, and says so;
 *  - opened again, its pictures are off; a mail that is one picture is not empty any more; one whose pictures are all over plain
 *    http says they could not be loaded, with nothing to press;
 *  - at 1280 px with the chat open the mail has the page to itself, and Back, by a real click, leads to the list; on a wide window
 *    the two stand side by side.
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
import { join, resolve } from 'node:path';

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
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1' };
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
    check('7', JSON.stringify(shown.pictures?.slice(0, 3)) === JSON.stringify([['The shop', true], ['From the internet', true], ['From this machine', false]]), 'Show pictures brings the one from the internet, and not the one on this machine', { pictures: shown.pictures, never: shown.never });
    check('8', /2 pictures could not be loaded/.test(shown.barWords ?? ''), 'what did not come is said', shown.barWords);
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
    check('10b', old.barWords === '2 pictures could not be loaded.' && !(await page.evaluate(() => Boolean(document.querySelector('[data-action="mail-pictures"]')))), 'pictures over plain http are said to be missing, with nothing to press', { bar: old.barWords, never: old.never });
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
