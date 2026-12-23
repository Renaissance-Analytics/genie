#!/usr/bin/env node
/**
 * GENIE TOO OLD FOR TYNN (Tynn #1106, beta.68), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tynn-too-old-cdp.mjs [out-dir]
 *
 * The app on a home of its own: a signed-in Tynn pairing (in the throwaway keyring) and one workspace linked to a Tynn
 * project. Tynn is a small fake over real TLS that is CUT OFF as Tynn is at the PM cutover for every Genie before
 * beta.68 (tynn NegotiateTynnVersion, C-4): EVERY /api request, signed in or not, any route, answers
 * 426 {code: "update_genie", message, min_genie: "2.0.0-beta.68"}. Nothing reaches the network: the host reaches tynn.ai
 * through HTTPS_PROXY (a local CONNECT proxy to the fake) and trusts the fake's CA through SSL_CERT_FILE (the harness of
 * GC-1's tynn-tab-cdp.mjs). All names and keys are test words.
 *
 * 0. CONTROL: the fake answers 426 update_genie to a signed request.
 * 1. The host is in ONE state: integrations.tynn.tooOld names 2.0.0-beta.68, signed out, no "unreachable" message.
 * 2. Settings → Tynn shows the notice (no sign-in button); photographed.
 * 3. The Tynn tab shows the notice in place of its pages; photographed.
 * 4. Remote access, turned on: the Tynn row shows the notice, not "Not registered" or "Not reachable"; photographed.
 * 5. NO RETRY: once the state is reached, the fake hears nothing for 75 s (the account's old backoff asked /me again
 *    after 30 s; the relay asked for a ticket again within 5 s).
 * 6. The Update button runs Genie's own updater: clicked, Genie's update state leaves idle; photographed.
 * 7. THE WAY OUT: Tynn rolls back (answers /me 200); the notice's "Ask Tynn again" ends the state, signed in again with
 *    the same pairing, and the notice is gone; photographed.
 *
 * Prints `### tynn-too-old <check>=PASS|FAIL  detail`, then `### tynn-too-old=PASS|FAIL`. Shots and proof.json in
 * ci-out/tynn-too-old/. Capped at 9 min; every exit ends what it started.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
if (process.platform === 'win32') { console.error('refused: Linux test VMs only (the keychain is a throwaway Secret Service)'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'tynn-too-old'));
const PORT = Number(process.env.TYNN_TOO_OLD_CDP_PORT ?? 9378);
const WIDTH = 1440;
const HEIGHT = 1000;
const MIN_GENIE = '2.0.0-beta.68';
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const WORKSPACE = 'tynn';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const require = createRequire(import.meta.url);
mkdirSync(OUT, { recursive: true });

const failures = [];
const proof = { checks: [], seen: {}, shots: [] };
const check = (ok, name, detail = '') => {
    const words = typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log(`### tynn-too-old ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

// ── A HOME OF ITS OWN ──
// ── A HOME OF ITS OWN ─────────────────────────────────────────────────────────────────────────────────────────────────
const root = mkdtempSync(join(tmpdir(), 'tynn-too-old-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{ id: `agent_${'c1d2e3f4'.repeat(4)}`, workspaceId: WORKSPACE, provider: 'codex', name: 'builder', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// ── THE FAKE TYNN, CUT OFF (tynn release/pm-cutover NegotiateTynnVersion: a Genie route with no date is 426) ──────────
const tynn = { seq: 0, log: [], rolledBack: false };
const CUT_OFF = { code: 'update_genie', message: 'This Genie is older than Tynn. Update Genie to keep using Tynn. Scripts: send a Tynn-Version header.', min_genie: MIN_GENIE };
function tynnAnswers(req, res) {
    req.resume();
    req.on('end', () => {
        const url = new URL(req.url ?? '/', 'https://tynn.ai');
        const entry = { seq: ++tynn.seq, at: Date.now(), method: req.method, path: url.pathname, version: req.headers['tynn-version'] ?? null, auth: Boolean(req.headers.authorization), status: 0 };
        tynn.log.push(entry);
        const reply = (status, body) => { entry.status = status; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        // 7. Tynn rolled back: it answers this Genie again (only /me is needed for the way out).
        if (tynn.rolledBack) {
            if (url.pathname === '/api/v1/me' && req.headers.authorization === `Bearer ${PAIRING}`) return reply(200, USER);
            return reply(404, { message: 'Not Found' });
        }
        // Before authentication, and for a path that is not registered: every /api request this Genie sends is cut off.
        if (url.pathname.startsWith('/api/')) return reply(426, CUT_OFF);
        return reply(404, { message: 'Not Found' });
    });
}

// ── CDP ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Cdp {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const cdp = new Cdp();
        cdp.#socket = new WebSocket(url);
        cdp.#socket.addEventListener('message', (event) => {
            const frame = JSON.parse(event.data);
            const done = cdp.#pending.get(frame.id);
            if (typeof done === 'function') { cdp.#pending.delete(frame.id); done(frame); }
        });
        await new Promise((ok, no) => { cdp.#socket.addEventListener('open', ok, { once: true }); cdp.#socket.addEventListener('error', () => no(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}, ms = 15_000) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression) {
        const frame = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

let app = null;
let cdp = null;
const servers = [];
const ev = (expression) => cdp.evaluate(expression);
/** Runs a fixed function in the page with values as CDP arguments, never as code text (scripts/cdp-call.mjs, #2250). */
async function call(fn, ...args) {
    const frame = await callFunction((method, params) => cdp.send(method, params, 30_000), fn, args);
    if (frame?.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
    if (frame?.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
    return frame?.result?.result?.value;
}
/** Polls a fixed page function, its values as arguments, until it answers something truthy or `ms` runs out. */
async function waitForCall(ms, fn, ...args) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await call(fn, ...args); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    return null;
}
/** Opens a workspace route by the hash; the workspace and the query come in as arguments. */
const openWorkspace = (workspace, query = '') => call((ws, q) => { window.location.hash = '#genie://workspace/' + ws + q; return true; }, workspace, query);
async function waitFor(label, expression, ms = 30_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await ev(expression); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    say(`NOTE timed out waiting for ${label}`);
    return null;
}
async function shot(name) {
    await sleep(900);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    proof.shots.push(`${name}.png`);
    say(`shot ${name}.png`);
}
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host (detached by design): ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    const ours = () => processes().filter((p) => p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid).map((p) => p.pid).filter((pid) => pid !== process.pid);
    for (const pid of ours()) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2000);
    for (const pid of ours()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (hostPid && alive(hostPid)) { try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ } }
    await sleep(1000);
    app = null;
    return ours().length === 0 && !(hostPid && alive(hostPid));
}
async function finish() {
    const gone = await endApp();
    if (!gone) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    proof.seen.requests = tynn.log.map((e) => `${e.seq} +${e.at - (tynn.log[0]?.at ?? e.at)}ms ${e.method} ${e.path} ${e.status}`);
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        try {
            const log = readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n');
            console.log('--- the end of the host log');
            for (const line of log.filter((l) => /tynn/i.test(l)).slice(-40)) console.log(line.slice(0, 240));
        } catch (error) { console.log(`--- no host log: ${error instanceof Error ? error.message : String(error)}`); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### tynn-too-old=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-9-min-cap'); void finish(); }, 9 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, SSL_CERT_FILE: caFile,
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    };
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[name];
    const logFd = openSync(join(OUT, `electron-${tag}.log`), 'a');
    app = spawn(require('electron'), ['.', '--no-sandbox', '--password-store=basic', `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: true });
    const page = await (async () => { const end = Date.now() + 90_000; while (Date.now() < end) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error(`${tag}: the window never appeared on its debugger port`);
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 5_000)) await closeWhatsNew(ev);
    return await waitFor('the account to say Genie is too old', '(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.tooOld ? JSON.stringify(d.integrations.tynn) : null)', 60_000);
}

/** The workspace, then its Tynn tab by the tab strip (the hash names it if the strip item is not drawn yet). */
async function openTynnTab() {
    await openWorkspace(WORKSPACE);
    const strip = await waitFor('the Tynn tab in the strip', `Boolean(document.querySelector('[data-workspace-tab="tynn"]'))`, 45_000);
    if (strip) await ev(`document.querySelector('[data-workspace-tab="tynn"]').click(); true`);
    else await openWorkspace(WORKSPACE, '?view=tynn');
    return { strip: Boolean(strip), tab: Boolean(await waitFor('the Tynn tab', `Boolean(document.querySelector('[data-tynn-tab]'))`, 30_000)) };
}

try {
    // A CA and a leaf for tynn.ai, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Tynn Too Old Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const tunnels = [];
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        tunnels.push(req.url ?? '');
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    proxyPort = proxy.address().port;

    // CONTROL: the fake cuts off a signed request, as Tynn does a Genie with no Tynn-Version.
    const probe = (headers) => new Promise((ok) => {
        const r = httpsRequest({ host: '127.0.0.1', port: fakePort, servername: 'tynn.ai', path: `/api/v1/projects/${PROJECT}/home`, method: 'GET', ca: ca.certPem, headers: { Host: 'tynn.ai', Authorization: `Bearer ${PAIRING}`, ...headers } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => ok({ status: res.statusCode, body: t })); });
        r.on('error', (e) => ok({ status: 0, body: String(e) }));
        r.end();
    });
    const bare = await probe({});
    tynn.log.length = 0;
    check(bare.status === 426 && JSON.parse(bare.body).code === 'update_genie' && JSON.parse(bare.body).min_genie === MIN_GENIE, '0-CONTROL-the-fake-cuts-off-a-signed-request-426-update_genie', `${bare.status} ${bare.body.slice(0, 80)}`);

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    say('launching against a Tynn that cuts this Genie off');
    const said = await launch('a');
    const tynnView = said ? JSON.parse(said) : null;
    proof.seen.integrations = tynnView;
    const latchedAt = Date.now();
    const latchedSeq = tynn.seq;
    check(tynnView?.tooOld?.minGenie === MIN_GENIE && tynnView.user === null && tynnView.message === null, '1-one-state-too-old-with-the-minimum-and-no-unreachable-line', `${said}; tunnels ${tunnels.length}`);
    check(tynn.log.some((e) => e.path === '/api/v1/me' && e.status === 426), '1b-the-cut-off-came-from-tynn-over-real-tls', tynn.log.map((e) => `${e.method} ${e.path} ${e.status}`).join(', '));

    // 2. Settings → Tynn.
    await ev(`window.location.hash = '#genie://settings/tynn'; true`);
    const signIn = await waitFor('the notice in Settings → Tynn', `Boolean(document.querySelector('[data-tynn-sign-in] [data-tynn-too-old]'))`, 30_000);
    const signInText = await ev(`(document.querySelector('[data-settings-tynn]')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
    const signInButton = await ev(`Boolean(document.querySelector('[data-action="tynn-sign-in"]'))`);
    check(Boolean(signIn) && !signInButton && signInText.includes(MIN_GENIE) && !/reach/i.test(signInText), '2-settings-tynn-says-update-genie-with-the-version', signInText.slice(0, 260));
    await shot('1-settings-tynn');

    // 3. The Tynn tab.
    const opened = await openTynnTab();
    const tab = await waitFor('the notice in the Tynn tab', `Boolean(document.querySelector('[data-tynn-tab] [data-tynn-too-old]'))`, 30_000);
    const tabText = await ev(`(document.querySelector('[data-tynn-tab]')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
    check(opened.tab && Boolean(tab) && tabText.includes('Update Genie to use Tynn') && !/sign in|reach/i.test(tabText), '3-the-tynn-tab-is-the-notice', `${JSON.stringify(opened)} ${tabText.slice(0, 240)}`);
    await shot('2-tynn-tab');

    // 4. Remote access, on.
    await ev(`window.location.hash = '#genie://settings/remote'; true`);
    await waitFor('Remote access', `Boolean(document.querySelector('[data-remote-enabled]'))`, 30_000);
    const wasOn = await ev(`document.querySelector('[data-remote-enabled]')?.getAttribute('data-remote-enabled') === 'true'`);
    if (!wasOn) await ev(`(() => { const s = document.querySelector('[data-remote-enabled] [role="switch"], [data-remote-enabled] button, [data-remote-enabled] input'); if (!s) return false; s.click(); return true; })()`);
    const row = await waitFor('the notice in the Tynn row', `Boolean(document.querySelector('[data-tynn-workstation] [data-tynn-too-old]'))`, 45_000);
    const rowText = await ev(`(document.querySelector('[data-tynn-workstation]')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
    const remoteText = await ev(`(document.querySelector('[data-remote]')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
    check(Boolean(row) && !/Not registered|Not reachable|could not be reached/i.test(remoteText), '4-remote-access-says-update-genie-not-unreachable', `on before: ${wasOn}; row: ${rowText.slice(0, 220)}`);
    await ev(`document.querySelector('[data-tynn-workstation]')?.scrollIntoView({ block: 'center' }); true`);
    await shot('3-remote-access');

    // 5. No retry: nothing more reaches Tynn for 75 s.
    const quietFrom = tynn.seq;
    say('waiting 75 s: nothing may ask Tynn again');
    await sleep(75_000);
    const after = tynn.log.filter((e) => e.seq > quietFrom);
    const sinceLatch = tynn.log.filter((e) => e.seq > latchedSeq);
    check(after.length === 0, '5-no-retry-nothing-reaches-tynn-for-75-s', `${after.length} in the 75 s${after.length ? `: ${after.slice(0, 8).map((e) => `+${e.at - latchedAt}ms ${e.method} ${e.path}`).join(', ')}` : ''}; ${sinceLatch.length} since the state (${sinceLatch.slice(0, 8).map((e) => `${e.method} ${e.path}`).join(', ') || 'none'}), ${tynn.log.length} in all`);

    // 6. The Update button runs Genie's own updater.
    await openTynnTab();
    await waitFor('the notice again', `Boolean(document.querySelector('[data-tynn-tab] [data-tynn-too-old] button[data-tynn-update]'))`, 30_000);
    const before = await ev(`document.querySelector('[data-tynn-tab] button[data-tynn-update]')?.getAttribute('data-update-phase') ?? null`);
    const links = await ev(`document.querySelectorAll('[data-tynn-too-old] a').length`);
    // The click must make Genie's own updater check NOW: its checkedAt moves past the one before the click (a phase that
    // was already "none" from a background check proves nothing).
    const checkedBefore = await ev('(window.genieTest ?? window.genie).updates.state().then((s) => s?.checkedAt ?? 0)');
    await sleep(1100);
    await ev(`document.querySelector('[data-tynn-tab] button[data-tynn-update]').click(); true`);
    const moved = await waitForCall(30_000, (since) => (window.genieTest ?? window.genie).updates.state().then((s) => s && (s.checkedAt ?? 0) > since ? JSON.stringify({ phase: s.phase, checkedAt: s.checkedAt, error: s.error ?? null }) : null), checkedBefore ?? 0);
    const phaseAfter = await ev(`document.querySelector('[data-tynn-tab] button[data-tynn-update]')?.getAttribute('data-update-phase') ?? null`);
    check(Boolean(moved) && links === 0, '6-the-update-button-runs-genies-updater-no-link', `button phase ${before} -> ${phaseAfter}; updater checkedAt ${checkedBefore} -> ${moved}; links in the notice ${links}`);
    await shot('4-after-update-click');

    // 7. The way out: Tynn rolled back, and "Ask Tynn again".
    tynn.rolledBack = true;
    const askButton = await ev(`(() => { const b = document.querySelector('[data-tynn-tab] button[data-tynn-recheck]'); if (!b) return null; const t = b.innerText; b.click(); return t; })()`);
    const back = await waitFor('the account to be signed in again', '(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user && !d.integrations.tynn.tooOld ? d.integrations.tynn.user.name : null)', 30_000);
    const gone = await waitFor('the notice to go', `!document.querySelector('[data-tynn-too-old]')`, 30_000);
    check(askButton === 'Ask Tynn again' && back === USER.name && Boolean(gone), '7-tynn-rolled-back-ask-tynn-again-ends-it-same-sign-in', `button ${JSON.stringify(askButton)}; signed in as ${back}; notice gone ${Boolean(gone)}`);
    await shot('5-after-rollback');
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('99-failed'); } catch { /* no window */ }
}
await finish();
