#!/usr/bin/env node
/**
 * ONLY HOST, CLIENT AND LAUNCHER, AS A PERSON SEES IT (Tynn #893; the owner, 2026-11-18: the Pilot/Drone roles go away).
 * The real app, signed in to a FAKE Tynn that still sends a role for this machine and for every machine it lists, and the
 * two places a role used to show: the title bar's connect menu (the host picker) and Settings → Remote access.
 *
 *   node scripts/connect-roles-cdp.mjs     (Linux: under xvfb-run, with an unlocked test keyring: scripts/with-test-keyring.sh)
 *
 * It starts the app itself, with a home folder and a debugger port of its own (as accounts-popover-cdp.mjs does). Tynn is a
 * small fake over real TLS, as agent-never-minted-cdp.mjs has it: the host reaches it through HTTPS_PROXY, a local CONNECT
 * proxy that sends tynn.ai to it, and trusts its CA through SSL_CERT_FILE. Nothing reaches the network. The pairing key is a
 * test word, put in the test keyring before the launch; the sign-in record beside it is the one a window leaves.
 *
 * The fake answers who you are (/api/v1/me), what this machine is (/api/v1/workstations/me: role pilot), registering this
 * machine (self-register + enroll), and the machines this person can reach (/api/v1/workstations/connectable): two of their
 * own (one with Tynn's role pilot, online; one drone, offline) and one shared by invite. Then:
 *
 *   1. the connect menu opens with the three rows → no role badge, no role change, no Pilot/Drone or "Make" anywhere in it
 *      → ci-out/connect-roles/connect-menu.png
 *   2. Settings → Remote access shows this machine's Tynn line → no role badge, no Pilot/Drone in the section
 *      → ci-out/connect-roles/remote-access.png
 *
 * Prints a PASS/FAIL line per check, then `### connect-roles=PASS|FAIL`; exits non-zero on FAIL. Run on CI and the test VMs,
 * never on a desktop. All names and addresses are fixtures.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.GENIE_PAGE_PROBE ??= '1';

if (process.env.GENIE_TEST_MACHINE !== '1' && !process.env.CI && userInfo().username !== 'genie') {
    console.error('refusing: this writes a keychain entry and starts the app; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}

const PORT = Number(process.env.CONNECT_ROLES_CDP_PORT ?? 9389);
const OUT = join('ci-out', 'connect-roles');
const RUN_BEGAN = Date.now();
const failures = [];
function check(ok, label, detail = '') {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const require = createRequire(`${process.cwd()}/`);

// THE FIXTURES. No person: a fixture account, fixture machines.
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'fixture-user-1', name: 'Fixture Owner', email: 'owner@example.test' };
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:inbox'];
const THIS_MACHINE = 'ws_this_machine_0001';
const MACHINES = [
    { id: 'ws_studio_desktop_01', name: 'Studio desktop', status: 'active', connectable: true, is_local: true, source: 'owner', registered_by_you: true, online: true, role: 'pilot' },
    { id: 'ws_build_box_000002', name: 'Build box', status: 'active', connectable: true, is_local: true, source: 'owner', registered_by_you: true, online: false, role: 'drone' },
    { id: 'ws_design_laptop_03', name: 'Design laptop', status: 'active', connectable: true, is_local: true, source: 'invite', registered_by_you: false, online: true, role: 'drone' },
];
const ROLE_WORDS = /\b(pilot|drone)s?\b/i;

/** What the host asks Tynn, answered and counted; only for the bearer it was given (Tynn answers anything else 404). */
const asked = { me: 0, role: 0, connectable: 0, register: 0, enroll: 0, other: new Map() };
function tynnAnswers(req, res) {
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    req.on('end', () => {
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        const path = (req.url ?? '').split('?')[0];
        // /api/meta is the dated-API check (PM GC-1): Tynn answers it to anyone, with no bearer, before any auth check. A Tynn
        // that does not is "older than this Genie", and the host then refuses every later Tynn call as a version mismatch.
        if (path === '/api/meta' && req.method === 'GET') return reply(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (path === '/api/v1/me') { asked.me += 1; return reply(200, USER); }
        if (path === '/api/v1/workstations/me' && req.method === 'GET') { asked.role += 1; return reply(200, { role: 'pilot', workstation: { id: THIS_MACHINE, name: 'This machine' } }); }
        if (path === '/api/v1/workstations/connectable' && req.method === 'GET') { asked.connectable += 1; return reply(200, { workstations: MACHINES }); }
        if (path === '/api/v1/workstations/self-register' && req.method === 'POST') {
            asked.register += 1;
            return reply(200, { workstation: { id: THIS_MACHINE }, enrollment: { workstation_id: THIS_MACHINE, secret: 'fixture-enrollment-secret' } });
        }
        if (path === `/api/v1/workstations/${THIS_MACHINE}/enroll` && req.method === 'POST') { asked.enroll += 1; return reply(200, { ok: true }); }
        const key = `${req.method} ${path}`;
        asked.other.set(key, (asked.other.get(key) ?? 0) + 1);
        return reply(404, { message: 'Not Found' });
    });
}

/** A home of its own: a fresh folder, What's new seen, and an environment that points only at it. */
const root = mkdtempSync(join(tmpdir(), 'connect-roles-'));
const home = join(root, 'home');
const log = join(root, 'electron.log');
mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));

const servers = [];
let app = null;
let cdp = null;
let keyring = null;

class Cdp {
    #ws; #id = 1; #pending = new Map();
    static async connect() {
        const until = Date.now() + 90_000;
        let page = null;
        let last = 'no attempt';
        while (Date.now() < until && !page) {
            try {
                const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5_000) })).json();
                page = mainWindow(targets);
                last = `no page yet (${targets.length})`;
            } catch (error) { last = String(error); }
            if (!page) await sleep(500);
        }
        if (!page) throw new Error(`no window on the debugger port: ${last}`);
        const c = new Cdp();
        c.#ws = new WebSocket(page.webSocketDebuggerUrl);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        await new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('the page\'s debugger socket did not open within 15 s')), 15_000);
            c.#ws.addEventListener('open', () => { clearTimeout(timer); res(); }, { once: true });
            c.#ws.addEventListener('error', () => { clearTimeout(timer); rej(new Error('CDP socket error')); }, { once: true });
        });
        return c;
    }
    send(method, params = {}) {
        const id = this.#id++;
        return new Promise((r, rej) => {
            const timer = setTimeout(() => { this.#pending.delete(id); rej(new Error(`no answer to ${method} within 120 s`)); }, 120_000);
            this.#pending.set(id, (f) => { clearTimeout(timer); r(f); });
            this.#ws.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Constant page code as text, or a fixed function whose values go in as CDP arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const f = typeof expression === 'function'
            ? await callFunction((m, p) => this.send(m, p), expression, args)
            : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    close() { this.#ws.close(); }
}
async function waitFor(c, expression, ms = 30_000, args = []) {
    for (const until = Date.now() + ms; Date.now() < until;) {
        if (await c.evaluate(expression, ...args)) return true;
        await sleep(250);
    }
    return false;
}
/** A real click, as a person's: the mouse pressed and released at the middle of what the selector finds. */
async function click(c, selector) {
    await closeWhatsNew((expression) => c.evaluate(expression));
    const at = await c.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, selector);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await c.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    return true;
}
const escape = async (c) => { for (const type of ['keyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
/** The whole window, as a PNG a person can read. */
async function shoot(c, name) {
    try {
        const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        if (!shot.result?.data) { console.log(`  screenshot ${name}: none (${JSON.stringify(shot.error ?? null)})`); return false; }
        mkdirSync(OUT, { recursive: true });
        writeFileSync(join(OUT, name), Buffer.from(shot.result.data, 'base64'));
        console.log(`  SHOT ${join(OUT, name)}`);
        return true;
    } catch (error) { console.log(`  screenshot ${name}: none (${String(error)})`); return false; }
}

function hostPid() {
    try {
        const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8'));
        return typeof raw.pid === 'number' ? raw.pid : null;
    } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
async function stopHost(pid) {
    if (pid === null || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch { /* it has gone */ }
    for (const end = Date.now() + 15_000; alive(pid) && Date.now() < end;) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ } }
}
async function stop() {
    if (!app) return;
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING: ${ended.words}`);
    } else {
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* it has gone */ }
    }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* it has gone */ } }
    await stopHost(host);
}

async function finish() {
    try { cdp?.close(); } catch { /* gone */ }
    await stop().catch(() => {});
    for (const server of servers) { try { server.closeAllConnections(); server.close(); } catch { /* gone */ } }
    // The test word out of the keyring again; the VM is thrown away anyway.
    try { await keyring?.deletePassword(); } catch { /* gone */ }
    if (failures.length > 0) {
        if (existsSync(log)) console.log(`  electron.log (end):\n${readFileSync(log, 'utf8').slice(-2000)}`);
        const hostLog = join(home, '.genie', 'logs', 'genie-host.log');
        if (existsSync(hostLog)) console.log(`  genie-host.log (tynn, workstation, relay):\n    ${readFileSync(hostLog, 'utf8').split(/\r?\n/).filter((l) => /tynn|workstation|relay|keychain|keyring/i.test(l)).slice(-30).map((l) => l.slice(0, 240)).join('\n    ')}`);
    }
    console.log(`  fake Tynn was asked: /me ${asked.me}, workstations/me ${asked.role}, connectable ${asked.connectable}, self-register ${asked.register}, enroll ${asked.enroll}; other (404): ${JSON.stringify(Object.fromEntries(asked.other))}`);
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    console.log(`### connect-roles=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(' | ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the 7-min cap'); void finish(); }, 420_000).unref();

console.log('\nONLY HOST, CLIENT AND LAUNCHER (Tynn #893) — the connect menu and Remote access, in the real app, signed in to a fake Tynn\n');
try {
    // A CA and a leaf for tynn.ai, by Genie's own builder (as agent-never-minted-cdp.mjs).
    const x509 = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: ['src/main/x509.ts'], bundle: true, platform: 'node', format: 'esm', outfile: x509, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(x509).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Connect Roles Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    const caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);

    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const proxy = createHttpServer();
    servers.push(proxy);
    let tunnels = 0;
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        tunnels += 1;
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

    // The sign-in a window leaves: the pairing key in the keyring, who is signed in on disk (never the key).
    const { AsyncEntry } = require('@napi-rs/keyring');
    keyring = new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } });
    await keyring.setPassword(PAIRING);
    check(await keyring.getPassword() === PAIRING, '0a. the test keyring holds the fixture pairing key');
    mkdirSync(join(home, '.genie', 'credentials'), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, '.genie', 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

    const env = {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_DATA_HOME: join(home, '.local', 'share'),
        GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`,
        SSL_CERT_FILE: caFile,
    };
    for (const key of ['https_proxy', 'NO_PROXY', 'no_proxy', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete env[key];
    const out = openSync(log, 'a');
    app = spawn(require('electron'), ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32' });

    cdp = await Cdp.connect();
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '0b. the app is up, on a home of its own');
    const signedIn = await waitFor(cdp, (name) => (window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name === name), 60_000, [USER.name]);
    check(signedIn, '0c. the host signed in to the fake Tynn over real TLS, through the proxy', `/me asked ${asked.me} time(s); tunnels ${tunnels}`);
    // Registered, by the answer that still carries the old value; the window is given nothing of it.
    const own = await waitFor(cdp, `(window.genieTest ?? window.genie).features.snapshot().then((d) => (d?.remote?.tynnWorkstation?.registered === true ? JSON.stringify(d.remote.tynnWorkstation) : null))`, 45_000);
    check(Boolean(own) && asked.role > 0, '0d. CONTROL: Tynn answered for this machine, with the old value', `workstations/me asked ${asked.role} time(s)`);
    check(Boolean(own) && !/pilot|drone|"role"/i.test(String(own)), '0e. and the window is told nothing of that value', String(own));

    // 1. THE CONNECT MENU (the host picker): the title bar's Connect icon.
    const BUTTON = '[data-title-bar] [data-system-icon="Connect"], [data-system-icon="Connect"]';
    const present = (sel) => Boolean(document.querySelector(sel));
    check(await waitFor(cdp, present, 30_000, [BUTTON]), '1a. the title bar has the Connect icon');
    const MENU = '[data-connect-menu]';
    const rowsUp = (sel, count) => document.querySelectorAll(sel).length === count;
    const ROWS = `${MENU} [data-tynn-workstation-row]`;
    let open = false;
    for (let i = 0; i < 3 && !open; i++) {
        if (i > 0) { console.log(`  the menu is not up after a click: Escape, then clicking again (${i})`); await escape(cdp); await sleep(400); }
        await click(cdp, BUTTON);
        open = await waitFor(cdp, present, 5_000, [MENU]);
    }
    check(open, '1b. a click on it opens the connect menu');
    if (!open) throw new Error('the connect menu never opened');
    const listed = await waitFor(cdp, rowsUp, 30_000, [ROWS, MACHINES.length]);
    // Positioned on screen (a popover is drawn off screen until it is placed): the picture is taken there.
    await waitFor(cdp, (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return Boolean(r && r.left >= 0 && r.top >= 0 && r.width > 0); }, 5_000, [MENU]);
    await sleep(400);
    const menu = await cdp.evaluate((sel) => {
        const m = document.querySelector(sel);
        return {
            rows: [...m.querySelectorAll('[data-tynn-workstation-row]')].map((r) => r.getAttribute('data-tynn-workstation-row')),
            role: m.querySelectorAll('[data-workstation-role]').length,
            change: m.querySelectorAll('[data-action="change-role"]').length,
            text: m.innerText,
            labels: [...m.querySelectorAll('[title], [aria-label]')].map((e) => (e.getAttribute('title') ?? '') + ' ' + (e.getAttribute('aria-label') ?? '')).join(' | '),
            shared: Boolean(m.querySelector('[data-tynn-workstations-heading="shared"]')),
            dots: [...m.querySelectorAll('[data-online]')].map((d) => d.getAttribute('data-online')),
            opens: m.querySelectorAll('[data-action="open-workstation"]').length,
        };
    }, MENU);
    console.log(`  menu: ${JSON.stringify({ ...menu, text: menu.text.replace(/\s+/g, ' ').slice(0, 300) })}`);
    check(listed && JSON.stringify(menu.rows) === JSON.stringify(MACHINES.map((w) => w.id)), '1c. the three machines are listed: Studio desktop, Build box (yours), Design laptop (shared)', JSON.stringify(menu.rows));
    check(menu.shared && JSON.stringify(menu.dots) === JSON.stringify(['online', 'offline', 'online']) && menu.opens === 3, '1d. CONTROL: the rows are drawn in full (online dots, the shared heading, an Open on each)', `dots ${JSON.stringify(menu.dots)}, shared heading ${menu.shared}, Open x${menu.opens}`);
    check(menu.role === 0, '1e. no role badge ([data-workstation-role]) in the menu', `found ${menu.role}`);
    check(menu.change === 0, '1f. no role change ([data-action="change-role"]) in the menu', `found ${menu.change}`);
    check(!ROLE_WORDS.test(menu.text) && !ROLE_WORDS.test(menu.labels), '1g. no Pilot/Drone word in the menu (its text, titles and labels)', (menu.text.match(ROLE_WORDS) ?? menu.labels.match(ROLE_WORDS) ?? ['none'])[0]);
    check(!/\bMake\b/.test(menu.text), '1h. no "Make …" in the menu', (menu.text.match(/\bMake\b.{0,20}/) ?? ['none'])[0]);
    check(await shoot(cdp, 'connect-menu.png'), '1i. the picture of the open menu is taken');

    // 2. SETTINGS → REMOTE ACCESS.
    await escape(cdp);
    await sleep(300);
    await cdp.evaluate(`window.location.hash = '#genie://settings'; true`);
    if (await waitFor(cdp, `Boolean(document.querySelector('[data-settings-nav="remote"]'))`, 15_000)) await click(cdp, '[data-settings-nav="remote"]');
    else await cdp.evaluate(`window.location.hash = '#genie://settings/remote'; true`);
    const section = await waitFor(cdp, `Boolean(document.querySelector('[data-remote]'))`, 20_000);
    check(section, '2a. Settings → Remote access is open');
    const registered = await waitFor(cdp, `Boolean(document.querySelector('[data-remote] [data-tynn-workstation="registered"]'))`, 45_000);
    const remote = JSON.parse(await cdp.evaluate(`JSON.stringify((() => {
        const s = document.querySelector('[data-remote]');
        if (!s) return null;
        s.scrollIntoView({ block: 'start' });
        const t = s.querySelector('[data-tynn-workstation]');
        return {
            tynn: t ? t.getAttribute('data-tynn-workstation') : null,
            tynnText: t ? t.innerText : null,
            role: s.querySelectorAll('[data-workstation-role]').length,
            text: s.innerText,
            labels: [...s.querySelectorAll('[title], [aria-label]')].map((e) => (e.getAttribute('title') ?? '') + ' ' + (e.getAttribute('aria-label') ?? '')).join(' | '),
        };
    })())`));
    console.log(`  remote access: ${JSON.stringify(remote ? { ...remote, text: remote.text.replace(/\s+/g, ' ').slice(0, 300) } : null)}`);
    check(Boolean(remote?.tynn), '2b. this machine\'s Tynn line ([data-tynn-workstation]) is there', `${remote?.tynn ?? 'absent'}${registered ? '' : ' (never "registered" within 45 s)'}`);
    check(registered && String(remote?.tynnText ?? '').includes(THIS_MACHINE), '2c. CONTROL: it says this machine is registered with Tynn, as the workstation the fake enrolled', String(remote?.tynnText ?? '').replace(/\s+/g, ' ').slice(0, 160));
    check(remote !== null && remote.role === 0, '2d. no role badge ([data-workstation-role]) in Remote access', `found ${remote?.role}`);
    check(remote !== null && !ROLE_WORDS.test(remote.text) && !ROLE_WORDS.test(remote.labels), '2e. no Pilot/Drone word in the Remote access section', (String(remote?.text ?? '').match(ROLE_WORDS) ?? String(remote?.labels ?? '').match(ROLE_WORDS) ?? ['none'])[0]);
    await sleep(300);
    check(await shoot(cdp, 'remote-access.png'), '2f. the picture of Remote access is taken');
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.message : String(error));
    try { if (cdp) console.log(`  on screen: ${String(await cdp.evaluate(`document.body?.innerText?.slice(0, 600) ?? ''`)).replace(/\s+/g, ' ')}`); } catch { /* the page has gone */ }
}
await finish();
