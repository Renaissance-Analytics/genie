#!/usr/bin/env node
/**
 * GENIE MAIL IS EMPTIED ONE WORKSPACE AT A TIME (Tynn #1431), in the real app with a real Docker and a real Mailpit. TEST MACHINE only
 * (Linux): it makes, pauses and removes a container.
 *
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/mail-empty-cdp.mjs [out-dir]
 *
 * Ten workspaces, two of them with mail at first: 16 and 240; and 2 of an inbox that is gone, so of no workspace. The question about the 240 is open while one more arrives. A gate of this
 * script stands before Mailpit's port meanwhile: it slows the deleting so that it is seen, and stops it half way. What is left is asked of Mailpit itself, not of the page.
 *
 * Pictures of each state, light and dark: the page at the mockup's 1080 x 800, the window at 1024 with the chat open, and at 390.
 * Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { hash } from 'bcryptjs';
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { appVersion, closeWhatsNew, WHATS_NEW_SEEN } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and uses Docker; a test machine only'); process.exit(2); }
if (process.platform !== 'linux') { console.error('refused: Linux test machines only'); process.exit(2); }

const PORT = 9533, OUT = resolve(process.argv[2] ?? 'ci-out/mail-empty'), started = Date.now();
const SAME_IMAGE = 'ghcr.io/axllent/mailpit@sha256:d5ecbb067db3705fa953d79e1b7f81ef84038df67aba6c52825d8c02a1ea748a'; // test/mailpit-measure/mailpit-image.ts
const IMAGE = 'axllent/mailpit:v1.30', OWN = 'genie-shared-mailpit-1.30', PASSWORD = ['invented', 'for', 'this', 'run'].join('-');
const LONG = 'customer-support-and-onboarding-for-the-northern-region';
const WORKSPACES = ['storefront', 'billing-portal', LONG, 'warehouse', 'newsletter', 'careers', 'status-page', 'partner-api', 'loyalty', 'returns'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const checks = [];
function check(id, ok, label, detail) {
    if (typeof label === 'object') return check(id, ok, '', label);
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
}
async function wait(read, ms = 30_000, every = 150) { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(read).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } }
async function until(label, read, ms) { const v = await wait(read, ms); demand(v, `${label} was not ready`); return v; }
function docker(...args) { const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 180_000 }); return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; }

/** Before Mailpit's API, for new connections of this machine: `before` each delete waits or refuses. Everything else passes as it is. */
const GATE = 31431;
const gate = { before: async () => true, deletes: 0, server: null, rule: null };
function sudo(...args) { const r = spawnSync('sudo', ['-n', ...args], { encoding: 'utf8', timeout: 60_000 }); demand(r.status === 0, `sudo ${args.join(' ')}: ${(r.stderr ?? '').trim()}`); }
async function gateUp() {
    const ip = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', OWN).out;
    gate.server = createServer(async (req, res) => {
        if (req.method === 'DELETE') { gate.deletes += 1; if (!(await gate.before(gate.deletes))) { req.resume(); res.writeHead(503).end('stopped by the test'); return; } }
        const on = request({ host: ip, port: 8025, method: req.method, path: req.url, headers: req.headers }, (from) => { res.writeHead(from.statusCode, from.headers); from.pipe(res); });
        on.on('error', () => res.destroy());
        req.pipe(on);
    });
    await new Promise((ok, no) => { gate.server.once('error', no); gate.server.listen(GATE, '127.0.0.1', ok); });
    const rule = ['OUTPUT', '-p', 'tcp', '-d', '127.0.0.1', '--dport', String(own().publishedPorts.ui), '-j', 'REDIRECT', '--to-ports', String(GATE)];
    sudo('iptables', '-t', 'nat', '-I', ...rule); gate.rule = rule;
    await sleep(7_000); // what Genie still had open goes past it
}
function gateDown() {
    if (gate.rule) { try { sudo('iptables', '-t', 'nat', '-D', ...gate.rule); } catch (e) { console.log(`NOTE ${e.message}`); } gate.rule = null; }
    gate.server?.close(); gate.server?.closeAllConnections(); gate.server = null;
}

/** Mails over SMTP as apps send them. Whoever sends a mail has it too (core/mail-routing), so each is sent by the inbox it is for. */
async function send(port, mails) {
    for (let i = 0; i < mails.length;) {
        let end = i;
        while (end < mails.length && mails[end].to === mails[i].to) end++;
        await sendAs(mails[i].to, port, mails.slice(i, end));
        i = end;
    }
}
function sendAs(user, port, mails) {
    const talk = ['EHLO app.example.test'], login = Buffer.from(['', user, PASSWORD].join(String.fromCharCode(0))).toString('base64');
    for (const m of mails) talk.push(`MAIL FROM:<${m.address ?? 'noreply@example.test'}>`, `RCPT TO:<${m.to}>`, ...(m.too ? [`RCPT TO:<${m.too}>`] : []), 'DATA', `From: ${m.from} <${m.address ?? 'noreply@example.test'}>\r\nTo: ${[m.to, ...(m.too ? [m.too] : [])].join(', ')}\r\nSubject: ${m.subject}\r\n\r\n${m.text}\r\n.`);
    talk.push('QUIT');
    return new Promise((ok, no) => {
        const s = connect(port, '127.0.0.1');
        let first = true;
        s.setTimeout(20_000, () => { s.destroy(); no(new Error('SMTP did not answer')); });
        s.on('error', no);
        s.on('data', (d) => {
            const said = d.toString().trimEnd(), last = said.split('\r\n').at(-1) ?? '';
            if (!/^\d{3} /.test(last)) return;
            if (/^[45]/.test(last)) { s.destroy(); no(new Error(`SMTP refused: ${last}`)); return; }
            if (first && /AUTH/.test(said)) { first = false; s.write(`AUTH PLAIN ${login}\r\n`); return; }
            const next = talk.shift();
            if (next === undefined) { s.end(); ok(); } else s.write(`${next}\r\n`);
        });
    });
}

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data), done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); });
        return c;
    }
    send(method, params = {}) {
        const id = ++this.next;
        return new Promise((ok, no) => {
            const t = setTimeout(() => { this.pending.delete(id); no(new Error(`CDP ${method} timed out`)); }, 60_000);
            this.pending.set(id, (frame) => { clearTimeout(t); if (frame.error) no(new Error(frame.error.message)); else ok(frame.result); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression, ...args) {
        const called = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p).then((result) => ({ result }), (e) => ({ error: { message: e.message } })), expression, args) : null;
        if (called?.error) throw new Error(called.error.message);
        const r = called ? called.result : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
}

let app = null, page = null, hostRecord = null, failure = null, code = 1, dockerMine = false;
const root = mkdtempSync(join(tmpdir(), 'mail-empty-1431-')), runtime = join(root, '.genie', 'runtime'), SERVICES = join(runtime, 'services.json'), SETTINGS = join(runtime, 'settings.json');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The app and the host this run started, and no other. */
async function endGenie() {
    try { page?.socket.close(); } catch { /* gone */ }
    page = null;
    if (app?.pid) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    const record = json(join(runtime, 'host.json'));
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch { /* gone */ } await wait(() => !alive(record.pid), 20_000); }
}
const own = () => (json(SERVICES)?.instances ?? []).find((i) => i.engine === 'mailpit' && i.scope.kind === 'shared') ?? null;
const held = async () => (await (await fetch(`http://127.0.0.1:${own().publishedPorts.ui}/api/v1/messages?limit=1000`, { signal: AbortSignal.timeout(5000) })).json()).messages;
const heldFor = async (workspace) => (await held()).filter((m) => (m.To ?? []).some((t) => t.Address === `app@${workspace}.mail.gen`));

const ev = (expression, ...args) => page.evaluate(expression, ...args);
const there = (selector, ms = 20_000) => wait(() => ev((s) => document.querySelector(s) !== null, selector), ms);
const gone = (selector, ms = 20_000) => wait(() => ev((s) => document.querySelector(s) === null, selector), ms);
const textOf = (selector) => ev((s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ').trim() ?? null, selector);
const says = async (selector, want, ms = 20_000) => (await wait(async () => { const t = await textOf(selector); return t?.includes(want) ? t : null; }, ms)) ?? false;
const chips = () => ev(() => [...document.querySelectorAll('[data-mail-show]')].map((c) => `${c.textContent.replace(/\s+/g, ' ').trim()}${c.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
const chip = async (want, ms = 20_000) => (await wait(async () => { const c = await chips(); return c.includes(want) ? c : null; }, ms)) !== null;
const go = (route) => ev((r) => { window.location.hash = `#${r}`; return true; }, route);
/** A real press in the middle of it, once nothing lies on top of it. */
async function press(selector) {
    const at = await wait(() => ev((s) => {
        const b = document.querySelector(s);
        if (!b || b.disabled) return null;
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    }, selector), 15_000);
    if (!at) { console.log(`NOTE nothing to press: ${selector}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, button: 'none' });
    return true;
}
const show = (name) => press(name === 'all' ? '[data-mail-show="all"]' : `[data-mail-show="${name}"]`);
const size = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
const theme = (to) => ev((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
async function shot(name, clip) {
    await sleep(350);
    const s = await page.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`);
}
const both = async (name, clip) => { for (const to of ['light', 'dark']) { await theme(to); await shot(`${name}_${to}`, clip); } };
const box = () => ev(() => { const r = document.querySelector('[data-person-inbox]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; });
/** The page at the mockup's size: 1080 x 800 of it. */
async function wide() {
    await size(1800, 860);
    const now = await box();
    await size(1800 + Math.round(1080 - now.width), 860 + Math.round(800 - now.height));
    return await box();
}
async function pictures(name, where = ['wide', '1024', '390']) {
    if (where.includes('wide')) { const b = await wide(); check(`${name}: the page is as wide as the mockup's`, Math.round(b.width) === 1080 && Math.round(b.height) === 800, b); await both(`${name}_page-1080`, b); }
    for (const [width, height] of [[1024, 768], [390, 844]]) if (where.includes(String(width))) { await size(width, height); await fits(`${name} at ${width}`); await both(`${name}_window-${width}`); }
    await wide();
}
/** Nothing is wider than its place, and the list has room under what is over it. */
async function fits(name) {
    const m = await ev(() => {
        const at = (s) => { const e = document.querySelector(s); const r = e?.getBoundingClientRect(); return r && r.width > 0 ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), across: e.scrollWidth - e.clientWidth } : null; };
        return { window: innerWidth, page: at('[data-person-inbox]'), acts: at('[data-mail-acts]'), shows: at('[data-mail-shows]'), list: at('[data-mail-list] ul'), wide: document.documentElement.scrollWidth };
    });
    const inside = (b) => b === null || (b.left >= m.page.left - 1 && b.right <= m.page.right + 1 && b.across <= 1);
    check(`${name}: it fits`, m.page !== null && m.wide <= m.window && [m.acts, m.shows, m.list].every(inside) && (m.shows === null || m.shows.bottom - m.shows.top <= 110) && (m.list === null || m.list.bottom - m.list.top >= 150), m);
}

/** What is painted of the chosen one of the buttons that say whose mail is shown, in both themes, with the mouse on it and not (Tynn #1447). */
async function chosen(id) {
    const seen = [];
    for (const to of ['light', 'dark']) for (const hover of [false, true]) {
        await theme(to);
        const at = await ev(() => { const r = document.querySelector('[data-mail-show][aria-pressed="true"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(hover ? at : { x: 1, y: 1 }), button: 'none' });
        await sleep(500);
        seen.push({ to, hover, ...await ev(() => {
            const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
            const rgb = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const lum = (c) => { const [r, gg, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gg + 0.0722 * b; };
            const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10; };
            const el = document.querySelector('[data-mail-show][aria-pressed="true"]'), back = rgb(getComputedStyle(el).backgroundColor);
            const texts = [...el.querySelectorAll('span')].filter((s) => s.children.length === 0).map((s) => { const o = Number(getComputedStyle(s).opacity); return rgb(getComputedStyle(s).color).map((v, i) => v * o + back[i] * (1 - o)); });
            return { on: el.matches(':hover'), text: rgb(getComputedStyle(el).color), back, contrast: texts.map((t) => ratio(t, back)) };
        }) });
    }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, button: 'none' });
    check(id, seen.every((s) => s.on === s.hover && s.contrast.length === 2 && s.contrast.every((c) => c >= 4.5)), 'whose mail is shown can be read, light and dark, the mouse on it and not (4.5:1)', seen);
}

const env = { ...process.env, HOME: root, GENIE_HOME: join(root, '.genie'), XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1' };
async function launch() {
    const began = Date.now(), fd = openSync(join(OUT, 'electron.log'), 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(root, 'profile')}`, '--no-sandbox'];
    if (['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    app = spawn(resolve('node_modules/electron/dist/electron'), args, { env, detached: true, stdio: ['ignore', fd, fd] }); closeSync(fd);
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(2000) })).json()), 180_000)).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => ev('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = await until("this start's host", () => { const r = json(join(runtime, 'host.json')); return r?.startedAt >= began ? r : null; }, 30_000);
    await size(1800, 860);
    await closeWhatsNew((expression) => page.evaluate(expression));
    await ev(() => { localStorage.setItem('genie.chat.width', '520'); return true; });
}
const TO = (workspace) => `app@${workspace}.mail.gen`;
const INVITE = { from: 'Storefront', to: TO('storefront'), subject: 'You are invited to join the Winter Sale team', text: 'Accept the invitation to start working' };
const bill = (subject, text) => ({ from: 'Billing', to: TO('billing-portal'), subject, text });
const shop = (subject, text) => ({ ...INVITE, subject, text });
/** Oldest first: 240 for one, 16 for the other, one of them for both; the last of them as in the mockup. */
const GONE = TO('old-project');
const FIRST = [
    ...['For no workspace', 'For no workspace either'].map((subject) => ({ from: 'Sample', to: GONE, subject, text: 'Its inbox was deleted since' })),
    ...Array.from({ length: 234 }, (_, i) => ({ ...bill(`Invoice 2026-${String(100 + i).padStart(4, '0')}`, 'Your invoice is attached to this mail'), ...(i === 0 ? { too: TO('storefront') } : {}) })),
    ...Array.from({ length: 11 }, (_, i) => shop(`Your order ${10400 + i} is on its way`, 'Two parcels, expected on Tuesday')),
    bill('Your weekly usage', '1,204 requests, 12 seats'), shop('Your order 10482 is on its way', 'Two parcels, expected on Tuesday'),
    bill('Payment failed, we try again on Friday', 'Nothing to do if your card is valid'), bill('Invoice 2026-0417', 'Your invoice is attached to this mail'),
    shop('Reset your password', 'Someone asked to reset the password'), bill('Your card ends next month', 'Add another card so nothing stops'), bill('Payment received', 'Thank you. We received 48.00 for invoice 2026-0417'),
    bill('Invoice 2026-0418 for the annual plan with twelve seats, the priority support add-on and the credit carried over from October', 'Hello,\r\n\r\nyour invoice 2026-0418 is attached. It covers the annual plan with twelve seats and the priority support add-on.\r\n\r\nThere is nothing to pay today: we take the amount from your card on Friday.'),
    INVITE, INVITE,
];

try {
    mkdirSync(OUT, { recursive: true }); mkdirSync(runtime, { recursive: true });
    demand(docker('version').ok, 'Docker does not answer');
    demand(!docker('container', 'inspect', OWN).ok, `a container named ${OWN} is already here; nothing was touched`);
    dockerMine = true;
    const pulled = docker('pull', SAME_IMAGE); demand(pulled.ok, `the Mailpit image did not come from GHCR: ${pulled.out.slice(-300)}`);
    demand(docker('tag', SAME_IMAGE, IMAGE).ok, 'the image could not be named');
    demand(FIRST.filter((m) => m.from === 'Billing').length === 240 && FIRST.length === 257, 'the mails are not 240, 16 and 2, one of them twice');

    const hashed = await hash(PASSWORD, 10), BOOK = join(runtime, 'mail-inboxes.json');
    const inbox = (name, i) => ({ id: `inbox_${i}`, workspaceId: `ws-${name}`, name: 'app', address: TO(name), smtpUser: TO(name), createdAt: 0, hash: hashed });
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(WORKSPACES.map((name) => { const path = join(root, 'work', name); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'project.json'), JSON.stringify({ name })); return { id: `ws-${name}`, path }; })));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{ id: `agent_${'a'.repeat(32)}`, workspaceId: 'ws-storefront', provider: 'claude', name: 'builder', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null }]));
    writeFileSync(BOOK, JSON.stringify({ inboxes: [...WORKSPACES, 'old-project'].map(inbox) }), { mode: 0o600 });
    writeFileSync(SETTINGS, JSON.stringify({ theme: 'light', default_agent: 'claude', [WHATS_NEW_SEEN]: appVersion(resolve('.')) }));

    // A GENIE MAIL THAT WAS THERE BEFORE THE SETTING: made by one Genie, filled, and opened by the next with nothing chosen.
    await launch();
    await go('genie://mail');
    demand(await there('[data-mail-empty]', 120_000), 'Genie Mail was not set up');
    check('0', own() !== null && (await held()).length === 0, "CONTROL: Genie's own Mailpit is there and empty");
    await endGenie();
    docker('start', OWN);
    demand(await wait(async () => (await held()).length === 0), 'Mailpit is not up without Genie');
    await send(own().publishedPort, FIRST);
    demand((await held()).length === 257, `Mailpit holds ${(await held()).length} of 257`);
    { const book = json(BOOK); demand(book.inboxes.length === 11, 'the book of inboxes is not as it was written'); writeFileSync(BOOK, JSON.stringify({ ...book, inboxes: book.inboxes.filter((i) => i.address !== GONE) }), { mode: 0o600 }); }
    { const s = json(SETTINGS); delete s.mail_kept_days; writeFileSync(SETTINGS, JSON.stringify(s)); }
    await launch();
    await go('genie://mail');

    check('1a', await says('[data-mail-ask-keep]', 'Genie can delete mail after 30 days.', 60_000), 'asked once how long mail is kept', await textOf('[data-mail-ask-keep]'));
    await pictures('7-asked-once-after-the-update');
    await press('[data-action="mail-keep-all"]');
    check('1b', await gone('[data-mail-ask-keep]') && await wait(() => json(SETTINGS)?.mail_kept_days === 'none', 10_000), 'Keep them is kept, and the question goes');
    check('1c', (await held()).length === 257, 'nothing went by age');

    check('2a', JSON.stringify(await wait(async () => { const c = await chips(); return c.length === 4 ? c : null; })) === JSON.stringify(['All 257*', 'billing-portal 240', 'storefront 16', 'No workspace 2']), 'a button for each workspace that has mail', await chips());
    check('2b', await says('[data-mail-total]', '257 mails') && await says('[data-mail-newest]', 'The newest 100 of 257'), 'all of it is counted, past the page');
    await chosen('2c');
    await press('[data-mail-item]:nth-child(1)');
    await ev(() => { const r = [...document.querySelectorAll('[data-mail-item]')].find((x) => x.textContent.includes('Invoice 2026-0418')); r?.click(); return true; });
    await there('[data-mail-open]');
    await pictures('1-the-list', ['wide']);
    await go('genie://mail');
    await pictures('1-the-list', ['1024', '390']);

    await press('[data-action="mail-pick"]');
    const picks = await ev(() => [...document.querySelectorAll('[data-mail-item]')].filter((r) => r.textContent.includes('storefront')).slice(0, 3).map((r) => r.getAttribute('data-mail-item')));
    for (const id of picks) await press(`[data-mail-item="${id}"]`);
    check('3a', await says('[data-mail-picked]', '3 picked'), 'three with a tick are counted');
    await pictures('2-three-picked');
    await show('ws-billing-portal');
    check('3b', await says('[data-mail-picked]', '0 picked') && (await held()).length === 257, 'another workspace shown: no tick is left, and nothing went');
    await show('all');
    await wait(() => ev((id) => document.querySelector(`[data-mail-item="${id}"]`) !== null, picks[0]));
    for (const id of picks) await press(`[data-mail-item="${id}"]`);
    await press('[data-action="mail-delete-picked"]');
    check('3c', await says('[data-mail-total]', '254 mails') && await chip('storefront 13'), 'they go, and the counts with them', await chips());
    const left = (await held()).map((m) => m.ID);
    check('3d', left.length === 254 && picks.every((id) => !left.includes(id)), 'Mailpit has the others, all of them');

    await show('ws-billing-portal');
    check('4a', await chip('billing-portal 240*') && await says('[data-mail-newest]', 'The newest 100 of 240'), 'one workspace shown', await chips());
    await pictures('1b-one-workspace-chosen');
    await gateUp();
    await press('[data-action="mail-empty"]');
    check('4b', await says('[data-mail-question]', 'Delete all 240 mails of billing-portal?') && await says('[data-mail-question]', '1 of them is another workspace’s too. This cannot be undone.'), 'the question names how many, and whose');
    await pictures('3-the-question');
    await send(own().publishedPort, [bill('It came while the question was open', 'Late')]);
    check('4c', await chip('billing-portal 241*') && await textOf('[data-action="mail-empty-confirm"]') === 'Delete 240 mails', 'one more arrives: it is counted, and the question is about the 240', await chips());
    // The first hundred go once the picture is taken; the next are refused.
    let let1 = () => {};
    const first = new Promise((ok) => { let1 = ok; });
    gate.deletes = 0; gate.before = async (n) => { if (n === 1) await first; return n === 1; };
    await press('[data-action="mail-empty-confirm"]');
    check('4d', await says('[data-action="mail-empty-confirm"]', 'Deleting 240 mails', 5_000), 'it says that it works');
    await pictures('4-deleting', ['wide', '390']);
    let1();
    check('4e', await says('[data-action-refused="mail.delete"]', '140 of the 240 are still here.') && await says('[data-action="mail-empty-confirm"]', 'Delete 140 mails') && await chip('billing-portal 141*'), 'STOPPED HALF WAY: why, how many are left, and the counts follow', { said: await textOf('[data-action-refused="mail.delete"]'), chips: await chips(), deletes: gate.deletes });
    await pictures('4b-stopped-half-way', ['wide', '390']);
    // Again, for the rest; the question is closed with Escape while they go.
    let go2 = () => {};
    const second = new Promise((ok) => { go2 = ok; });
    gate.before = async () => { await second; return true; };
    await press('[data-action="mail-empty-confirm"]');
    await says('[data-action="mail-empty-confirm"]', 'Deleting 140 mails', 5_000);
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check('4f', await gone('[data-mail-question]') && await says('[data-mail-emptying]', 'Deleting 140 mails of billing-portal'), 'closed with Escape while they go: the page says that it goes on', await textOf('[data-mail-emptying]'));
    await pictures('4c-deleting-with-the-question-closed', ['wide', '390']);
    go2();
    check('4g', await gone('[data-mail-emptying]', 30_000) && await chip('billing-portal 1*') && await wait(async () => (await ev(() => document.querySelectorAll('[data-mail-item]').length)) === 1), 'they are gone, from the list and the counts', await chips());
    check('4h', (await heldFor('billing-portal')).map((m) => m.Subject).join() === 'It came while the question was open' && (await heldFor('storefront')).length === 12, 'Mailpit has the late one, and all of the other workspace');

    check('5a', await chip('No workspace 2'), 'mail of no workspace has a button', await chips());
    await show('');
    await wait(async () => (await ev(() => document.querySelectorAll('[data-mail-item]').length)) === 2);
    await pictures('11-no-workspace', ['wide', '390']);
    await press('[data-action="mail-read-all"]');
    check('5b', await wait(async () => (await held()).filter((m) => !m.Read).every((m) => (m.To ?? [])[0]?.Address !== GONE)) && (await heldFor('storefront')).some((m) => !m.Read), 'Mark these read marks those, and no other workspace’s');
    await press('[data-action="mail-empty"]');
    check('5c', await says('body', 'Delete all 2 mails of no workspace?'), 'the question about them');
    await press('[data-action="mail-empty-confirm"]');
    check('5d', await wait(async () => (await held()).length === 13) && await chip('All 13*'), 'they can be emptied by themselves; then all is shown again', await chips());

    await send(own().publishedPort, WORKSPACES.slice(2).flatMap((name, i) => Array.from({ length: i + 1 }, () => ({ from: 'Sample', to: TO(name), subject: 'A sample mail', text: 'From a workspace of its own' }))));
    check('6a', await wait(async () => (await chips()).length === 11), 'ten workspaces with mail', await chips());
    await pictures('8-ten-workspaces');
    await size(1024, 768);
    await show(`ws-${LONG}`);
    check('6b', await wait(async () => (await chips()).some((c) => c.endsWith('*') && c.startsWith('customer-support'))), 'the longest name can be pressed at 1024');
    await pictures('9-a-long-name', ['1024', '390']);

    // Refused once its question was put away with the cross.
    await wide();
    await show('ws-returns');
    let go3 = () => {};
    const third = new Promise((ok) => { go3 = ok; });
    gate.before = async () => { await third; return false; };
    await press('[data-action="mail-empty"]');
    await says('[data-mail-question]', 'Delete all 8 mails of returns?');
    await press('[data-action="mail-empty-confirm"]');
    await says('[data-action="mail-empty-confirm"]', 'Deleting 8 mails', 5_000);
    await press('[data-mail-question] [aria-label="Close"]');
    await gone('[data-mail-question]');
    go3();
    check('6c', await says('[data-mail-emptying]', '8 of the 8 are still here.') && (await heldFor('returns')).length === 8, 'refused with the question closed: the page says why', await textOf('[data-mail-emptying]'));
    await pictures('4d-stopped-with-the-question-closed', ['wide', '390']);
    await press('[data-action="mail-emptying-dismiss"]');
    check('6d', await gone('[data-mail-emptying]'), 'and it can be put away');
    gateDown();
    await sleep(7_000);

    await show('all');
    docker('stop', '-t', '1', OWN);
    await press('[data-action="mail-empty"]');
    const why = await wait(() => textOf('[data-action-refused="mail.whose"]'), 40_000);
    check('7a', why !== null && why.length > 0, 'Mailpit is gone: why nothing was deleted is said at the button', why);
    if (why) await both('10-refused_page-1080', await box());
    docker('start', OWN);
    demand(await wait(async () => (await held()).length > 0, 30_000), 'Mailpit did not come back');
    await go('genie://dashboard'); await sleep(500); await go('genie://mail');
    await there('[data-action="mail-empty"]', 60_000);
    await press('[data-action="mail-empty"]');
    check('7b', await says('body', 'Delete all 49 mails?'), 'all of it is asked about too', (await held()).length);
    await press('[data-action="mail-empty-confirm"]');
    check('7c', await there('[data-mail-empty]') && (await held()).length === 0, 'nothing is left');
    await pictures('5-nothing-left');

    await go('genie://settings/general');
    const at = await wait(() => ev(() => { const e = [...document.querySelectorAll('*')].find((x) => x.children.length === 0 && x.textContent.trim() === 'Keep Genie Mail for'); if (!e) return null; e.scrollIntoView({ block: 'center' }); return true; }), 20_000);
    check('8', at === true, 'the setting is on General');
    await size(1440, 900);
    await both('6-the-setting_window-1440');
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) {
    failure = e.stack ?? String(e); console.error(failure);
    try { await shot('99-failed'); } catch { /* no window */ }
} finally {
    gateDown();
    await endGenie();
    try { writeFileSync(join(OUT, 'genie-host.log'), readFileSync(join(root, '.genie', 'logs', 'genie-host.log'))); } catch { /* none */ }
    if (dockerMine) { docker('rm', '-f', '-v', OWN); docker('volume', 'rm', `${OWN}-data`); }
    writeFileSync(join(OUT, 'proof.json'), JSON.stringify({ code, failure, checks }, null, 2));
    console.log(`MAIL_EMPTY_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exit(code);
}
