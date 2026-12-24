#!/usr/bin/env node
/**
 * COMPLIANCE FILES GIT WOULD COMMIT WAIT FOR A PERSON (Tynn #511), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/compliance-write-cdp.mjs [out-dir]
 *
 * The app, its genie-host, the OS keyring and git are real, on a home of their own. GitHub is a small fake over real TLS that
 * says which repo is public, on a test sign-in. The writes are answers about a workspace, sent on the window's own
 * connection as a page would send them. One picture a state:
 *   1 a public repo: the warning waits      2 Add to .gitignore: saved, git leaves it out, nothing waits
 *   3 not known to be public or private     4 Write anyway: saved, and the next write asks nobody
 *   5 git already has the file: no line is offered                6 the warning in a narrow window
 * and in the workspace's Compliance tab (Tynn #519, #1290), pressed as a person presses it:
 *   7 the warning where the answer was given     8 added to .gitignore: saved, and what applies is up to date
 *   9 it did not work: why, and Retry            10 git has the files already     11 taken out of git
 *   12 "Write anyway" while Genie works on it    13 written anyway
 *   14 on a phone, the card says the folder that is taken out, and that reports go too (Tynn #1207)
 *   15 on the phone, the workspace's Compliance screen (Tynn #520)
 *
 * Prints a PASS/FAIL line per check, then `### compliance-write=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
if (process.platform === 'win32') { console.error('refused: Linux test VMs only (the keychain is a throwaway Secret Service)'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'compliance-write'));
const PORT = Number(process.env.COMPLIANCE_WRITE_CDP_PORT ?? 9497);
const PHONE_PORT = 9496;
const WIDTH = 1440;
const HEIGHT = 900;
const TOKEN = 'ghu_testtoken00000000000000000000000000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const require = createRequire(import.meta.url);
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### compliance-write ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };


// ── A HOME OF ITS OWN, three workspaces that are git repositories ──
const root = mkdtempSync(join(tmpdir(), 'compliance-write-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const temp = join(root, 'tmp');
for (const d of [runtime, data, temp]) mkdirSync(d, { recursive: true });
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`); return r.stdout; };
const PROFILE = join('.ai', 'compliance', 'profile.json');
const folders = Object.fromEntries(['storefront', 'notes', 'ledger', 'catalog', 'blocked', 'archive', 'gallery'].map((name) => {
    const at = join(root, name);
    mkdirSync(at);
    writeFileSync(join(at, 'project.json'), `${JSON.stringify({ name, repos: [{ name, slug: 'host', path: '.' }] }, null, 2)}\n`);
    git(at, 'init');
    git(at, 'remote', 'add', 'origin', `https://github.com/example/${name}.git`);
    return [name, at];
}));
for (const name of ['ledger', 'archive']) {
    mkdirSync(join(folders[name], '.ai', 'compliance'), { recursive: true });
    writeFileSync(join(folders[name], PROFILE), '{"version":1,"answers":{}}\n');
    git(folders[name], 'add', '.ai');
}
/** One of them has a report in git too (Tynn #1207). */
const REPORT = '.ai/compliance/reports/2026-12-01-gap-review.md';
const reportInGit = (workspace) => { mkdirSync(join(folders[workspace], '.ai', 'compliance', 'reports'), { recursive: true }); writeFileSync(join(folders[workspace], REPORT), '# Gap review\n'); git(folders[workspace], 'add', '-f', REPORT); };
reportInGit('archive');
// THE TAILNET: this machine's loopback, which the host may bind (core/tailscale.ts), by a `tailscale` that reports it.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0\nexit 1\n`, { mode: 0o755 });
process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`;
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(Object.entries(folders).map(([id, path]) => ({ id, path })), null, 2));
writeFileSync(join(runtime, 'agents.json'), '[]');
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'github.json'), JSON.stringify({ version: 1, state: 'signed-in', login: 'example', name: null, source: 'sign-in' }), { mode: 0o600 });

// ── THE FAKE GITHUB: two public repos; of `notes` it says what GitHub says of a repo this sign-in does not see ──
const asked = [];
/** How long GitHub takes to answer: what Genie shows meanwhile can be looked at. */
let slow = 0;
const PUBLIC = ['storefront', 'ledger', 'catalog', 'blocked', 'archive', 'gallery'].map((name) => `/repos/example/${name}`);
function githubAnswers(req, res) {
    const path = (req.url ?? '/').split('?')[0];
    const reply = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    if (path === '/user') return reply(200, { login: 'example', name: null });
    if (path === '/user/installations') return reply(200, { total_count: 0, installations: [] });
    if (path.startsWith('/repos/')) asked.push(path);
    if (PUBLIC.includes(path)) { setTimeout(() => reply(200, { private: false }), slow); return; }
    return reply(404, { message: 'Not Found' });
}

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
    /** Fixed code text, or a function run in the page with its values as CDP arguments (scripts/cdp-call.mjs), never spliced in. */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function'
            ? await callFunction((method, params) => this.send(method, params, 30_000), expression, args)
            : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

let phone = null;
let app = null;
let cdp = null;
const servers = [];
const ev = (expression, ...args) => cdp.evaluate(expression, ...args);
async function until(label, read, ms = 60_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await read(); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    say(`NOTE timed out waiting for ${label}`);
    return null;
}
const waitFor = (label, expression, ms) => until(label, () => ev(expression), ms);
async function shot(name) {
    await sleep(900);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}.png`);
}
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host (detached by design): ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    if (phone?.pid) { try { process.kill(-phone.pid, 'SIGKILL'); } catch { /* gone */ } }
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
    if (!(await endApp())) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    if (failures.length > 0) {
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').slice(-60)) console.log(line.slice(0, 240)); }
        catch (error) { console.log(`--- no host log: ${error instanceof Error ? error.message : String(error)}`); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### compliance-write=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-7-min-cap'); void finish(); }, 7 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        TMPDIR: temp, GENIE_PAGE_PROBE: '1',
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
}

/** What the warning says of "Take out of git" (Tynn #1207). */
const FOLDER = 'takes the whole .ai/compliance/ folder out of git', REPORTS = 'with the reports already in git';
const card = () => ev(() => {
    const t = [...document.querySelectorAll('[data-notice-toast^="genie:compliance:"]')];
    if (t.length !== 1) return t.length === 0 ? null : { many: t.length };
    const r = t[0].getBoundingClientRect();
    return { id: t[0].dataset.noticeToast, text: t[0].textContent, cls: t[0].dataset.noticeClass, buttons: [...t[0].querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean), box: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } };
});
const shown = (words) => until(`the card that says "${words}"`, async () => { const c = await card(); return c?.text?.includes(words) ? c : null; }, 30_000);
const gone = () => until('the card to leave', async () => (await card()) === null, 30_000);
/** A real press on the card's own button. */
const press = (label) => ev((want) => { const b = [...document.querySelectorAll('[data-notice-toast^="genie:compliance:"] button')].find((x) => x.textContent.trim() === want); if (!b) return false; b.click(); return true; }, label);
/** A call on the window's own connection to its host. */
const call = (method, ...args) => ev(async (name, given) => {
    const port = window.genieLocalProtocol;
    const wire = window.__complianceWire ??= (() => {
        const w = { handle: null, next: 9_000_000, answers: new Map() };
        port.onFrame((action, handle, text) => { if (action !== 'frame') return; w.handle = handle; const m = JSON.parse(text); if (m.kind === 'result') w.answers.get(m.id)?.(m); });
        return w;
    })();
    if (wire.handle === null) await window.genieTest.snapshot();
    for (let i = 0; i < 100 && wire.handle === null; i++) await new Promise((r) => setTimeout(r, 50));
    if (wire.handle === null) throw new Error('the window has no connection to its host');
    const id = ++wire.next;
    return await new Promise((done, no) => {
        const timer = setTimeout(() => no(new Error(`no answer to ${name}`)), 20_000);
        wire.answers.set(id, (m) => { clearTimeout(timer); wire.answers.delete(id); done(m); });
        port.send('frame', wire.handle, JSON.stringify({ kind: 'call', id, method: name, args: given }));
    });
}, method, args);
const answer = async (workspace, given) => (await call('compliance.answer', workspace, given)).value;
/** Genie's line is there, once. Beside it are the lines for its agent files (src/main/agent-gitignore.ts), which it writes into every workspace. */
const ignored = (workspace) => { try { return readFileSync(join(folders[workspace], '.gitignore'), 'utf8').split('\n').filter((l) => l === '/.ai/compliance/').length === 1; } catch { return false; } };
const saved = (workspace) => { try { return JSON.parse(readFileSync(join(folders[workspace], PROFILE), 'utf8')).answers; } catch { return null; } };

try {
    // A CA and a leaf for GitHub's API, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Compliance Write Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['api.github.com'], notBefore, notAfter);
    caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, githubAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (req.url !== 'api.github.com:443') { client.end('HTTP/1.1 502 Only GitHub Here\r\n\r\n'); return; }
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    proxyPort = proxy.address().port;

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'github/access', { linux: { store: 'secret-service' } }).setPassword(TOKEN);

    say('launching');
    await launch('a');
    await ev(`window.location.hash = '#genie://dashboard'; true`);

    const signedIn = await waitFor('the GitHub sign-in to be read', "window.genieTest.features.snapshot().then((d) => JSON.stringify(d?.integrations?.github ?? null).includes('signed-in'))");
    check(signedIn === true, '0-the-host-is-signed-in-to-github');

    // 1. A PUBLIC REPO: held, with the warning.
    const first = await until('the host to answer for compliance', async () => { const r = await answer('storefront', { 'Q-CARD-DATA': 'no' }); return r && (r.ok || r.held) ? r : null; });
    check(first?.ok === false && first.held === 'public' && asked.includes('/repos/example/storefront'), '1a-github-says-public-and-the-write-is-held', JSON.stringify(first));
    const warned = await shown('This repo is public. A gap review committed here publishes its weak spots.');
    check(warned?.cls === 'action' && warned.text.includes('storefront') && ['Add to .gitignore', 'Write anyway', 'Don’t save'].every((b) => warned.buttons.includes(b)), '1b-one-card-says-the-warning-names-the-workspace-and-has-the-three-answers', JSON.stringify(warned));
    check(!existsSync(join(folders.storefront, '.ai')), '1c-nothing-is-written');
    await shot('1-public-repo-the-warning-waits');

    // 6. THE SAME CARD, NARROW.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    const box = (await card())?.box ?? null;
    check(box !== null && box.left >= 0 && box.right <= 760 && box.top >= 0 && box.bottom <= 900, '6-the-whole-card-fits-a-narrow-window', JSON.stringify(box));
    await shot('6-narrow-window');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

    // 2. ADD TO .GITIGNORE.
    check(await press('Add to .gitignore'), '2a-the-button-was-pressed');
    check((await gone()) === true && saved('storefront')?.['Q-CARD-DATA']?.answer === 'no', '2b-the-answer-is-saved-and-the-card-is-gone', JSON.stringify(saved('storefront')));
    check(readFileSync(join(folders.storefront, '.gitignore'), 'utf8').split('\n').includes('/.ai/compliance/') && !git(folders.storefront, 'status', '--porcelain', '-uall').includes('.ai/compliance'), '2c-genie-added-the-line-and-git-leaves-it-out');
    await shot('2-added-to-gitignore-nothing-waits');

    // 3. NOT KNOWN: treated as public, and said so.
    const unknown = await answer('notes', { 'Q-CARD-DATA': 'no' });
    const unsure = await shown('Genie cannot tell whether this repo is public.');
    check(unknown?.held === 'not_known' && unsure?.text.includes('notes'), '3-not-known-is-held-too-and-says-so', JSON.stringify(unsure));
    await shot('3-not-known-public-or-private');

    // 4. WRITE ANYWAY, and it is remembered.
    check(await press('Write anyway'), '4a-the-button-was-pressed');
    check((await gone()) === true && saved('notes')?.['Q-CARD-DATA']?.answer === 'no' && !(existsSync(join(folders.notes, '.gitignore')) && readFileSync(join(folders.notes, '.gitignore'), 'utf8').includes('compliance')), '4b-saved-where-git-will-commit-it');
    const next = await answer('notes', { 'Q-SOC2-ASKED': 'yes' });
    await sleep(1_500);
    check(next?.ok === true && (await card()) === null, '4c-the-next-write-asks-nobody', JSON.stringify(next));
    await shot('4-written-anyway-nothing-waits');

    // 5. GIT ALREADY HAS THE FILE: a line would not help, so it is not offered.
    await answer('ledger', { 'Q-CARD-DATA': 'no' });
    const tracked = await shown('ledger');
    check(Boolean(tracked) && !tracked.buttons.includes('Add to .gitignore') && tracked.buttons.includes('Write anyway'), '5-a-file-git-has-gets-no-ignore-button', JSON.stringify(tracked));
    check(tracked?.text.includes(FOLDER) === true && !tracked.text.includes(REPORTS), '5b-it-names-the-folder-and-no-report-where-git-has-none', JSON.stringify(tracked));
    await shot('5-git-already-has-the-file');
    reportInGit('ledger');
    await answer('ledger', { 'Q-SOC2-ASKED': 'yes' });
    const withReports = await shown(REPORTS);
    check(withReports?.text.includes(FOLDER) === true, '5c-with-a-report-in-git-it-says-that-reports-go-too', JSON.stringify(withReports));
    await shot('5c-git-has-a-report-too');

    // ── IN THE WORKSPACE'S COMPLIANCE TAB (Tynn #519, #1290) ──
    /** A real press, where the thing is: what is covered is found here, not by a person. */
    const pressAt = async (sel) => {
        const p = await until(`${sel} to be pressable`, () => ev((s) => { const e = document.querySelector(s); if (!e || e.disabled) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null; }, sel), 15_000);
        if (!p) return false;
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
        return true;
    };
    const waits = () => ev(() => { const w = document.querySelector('[data-compliance-waiting]'); return w ? { text: w.textContent, failed: w.querySelector('[data-waiting-failed]')?.textContent ?? null, buttons: [...w.querySelectorAll('button')].map((b) => b.textContent.trim()), whole: w.getBoundingClientRect().top >= 0 && w.getBoundingClientRect().bottom <= innerHeight, cut: [...w.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') } : null; });
    const settled = (option) => until(`"${option}" to be done`, () => ev((o) => document.querySelector(`[data-compliance-settled="${o}"]`)?.textContent ?? null, option), 20_000);
    const nextAsked = () => ev(() => document.querySelector('[data-compliance-next]')?.getAttribute('data-compliance-next') ?? null);
    /** Opens the tab of one workspace, by hand or by the link its page had, and answers its first question; the warning, once it is there. */
    const answerOnPage = async (workspace, byLink = false) => {
        if (byLink) await ev((ws) => { window.location.hash = `#genie://compliance?workspace=${ws}`; return true; }, workspace);
        else if (!(await pressAt(`[data-nav="genie://workspace/${workspace}"]`)) || !(await pressAt(`[data-surface="workspace"][data-workspace="${workspace}"] [data-workspace-tab="compliance"]`))) return null;
        await until(`the page of ${workspace}`, () => ev((ws) => Boolean(document.querySelector(`[data-compliance-ready="${ws}"] [data-compliance-next]`)), workspace), 20_000);
        await pressAt('[data-compliance-next] [data-answer="yes"]');
        return until('the warning on the page', waits, 20_000);
    };

    // Nothing older is on screen: what these pictures show is the page's own.
    check((await press('Don’t save')) && (await gone()) === true && Object.keys(saved('ledger')).length === 0, '7a-dont-save-drops-it');
    const onPage = await answerOnPage('catalog', true);
    const before = await nextAsked();
    check(onPage?.text.includes('This repo is public.') && ['Add to .gitignore', 'Write anyway', 'Don’t save'].every((b) => onPage.buttons.includes(b)) && !onPage.cut && (await card()) === null, '7-the-page-shows-the-warning-and-no-toast-says-it-again', JSON.stringify(onPage));
    await shot('7-page-the-warning');
    await pressAt('[data-waiting-option="ignore"]');
    const added = await settled('ignore');
    check(added?.startsWith('Saved.') === true && (await until('the next question', async () => (await nextAsked()) !== before, 10_000)) === true && Object.keys(saved('catalog') ?? {}).length === 1 && ignored('catalog'), '8-genie-adds-the-line-saves-the-answer-and-asks-the-next', JSON.stringify({ added, before, now: await nextAsked(), saved: saved('catalog'), ignored: ignored('catalog') }));
    await shot('8-page-added-to-gitignore');

    // Genie wrote its own lines there as it opened the workspace; from now on it cannot write to it.
    rmSync(join(folders.blocked, '.gitignore'), { force: true });
    mkdirSync(join(folders.blocked, '.gitignore'));
    await answerOnPage('blocked');
    await pressAt('[data-waiting-option="ignore"]');
    const refused = await until('why it did not work', async () => { const w = await waits(); return w?.failed ? w : null; }, 20_000);
    check(refused?.failed.includes('could not add the line') === true && refused.buttons.includes('Retry') && !refused.cut && saved('blocked') === null, '9-what-did-not-work-says-why-and-offers-retry', JSON.stringify(refused));
    await shot('9-page-it-did-not-work');
    rmSync(join(folders.blocked, '.gitignore'), { recursive: true });
    await pressAt('[data-waiting-option="ignore"]');
    check((await settled('ignore')) !== null && Object.keys(saved('blocked') ?? {}).length === 1, '9b-retried-it-is-saved');

    const inGit = await answerOnPage('archive');
    check(inGit?.buttons.includes('Take out of git') === true && !inGit.buttons.includes('Add to .gitignore') && inGit.text.includes('deletes them from other people') && inGit.text.includes(FOLDER) && inGit.text.includes(REPORTS) && inGit.whole && !inGit.cut, '10-files-git-has-can-be-taken-out-and-it-says-in-full-what-a-pull-does', JSON.stringify(inGit));
    await shot('10-page-git-has-the-files');
    await pressAt('[data-waiting-option="untrack"]');
    const out11 = await settled('untrack');
    check(out11?.includes('all of .ai/compliance/') === true && !git(folders.archive, 'ls-files').includes('.ai') && Object.keys(saved('archive') ?? {}).length === 1, '11-git-has-them-no-more-and-they-are-still-here', JSON.stringify({ out11, files: git(folders.archive, 'ls-files') }));
    await shot('11-page-taken-out-of-git');

    await answerOnPage('gallery');
    slow = 4_000;
    await pressAt('[data-waiting-option="write"]');
    const busy = await until('its progress', () => ev(() => { const b = [...document.querySelectorAll('[data-compliance-waiting] button')]; return b.length > 0 && b.every((x) => x.disabled) && document.querySelector('[data-waiting-option="write"]')?.getAttribute('aria-busy') === 'true'; }), 3_000);
    check(busy === true, '12-the-button-shows-its-progress-and-no-other-can-be-pressed');
    await shot('12-page-working');
    check((await settled('write')) !== null && Object.keys(saved('gallery') ?? {}).length === 1, '13-written-anyway');
    slow = 0;
    await shot('13-page-written-anyway');

    // ── ON A PHONE (Tynn #1207): the page the host serves, paired, over its own connection. ──
    await answer('ledger', { 'Q-CARD-DATA': 'no' });
    const act = (action) => ev((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
    await act({ kind: 'settings.set', key: 'remote_access', value: true });
    const address = await waitFor('the host to listen', 'window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)');
    const pin = (await act({ kind: 'remote.issuePin' })).pin?.code;
    if (!address || !pin) throw new Error(`the host does not listen for a phone: ${JSON.stringify({ address, pin: Boolean(pin) })}`);
    const phoneMain = join(root, 'phone.cjs');
    writeFileSync(phoneMain, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
    const phoneLog = openSync(join(OUT, 'phone.log'), 'a');
    phone = spawn(require('electron'), [phoneMain, '--no-sandbox', `--remote-debugging-port=${PHONE_PORT}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${address.replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', phoneLog, phoneLog], detached: true });
    const target = await until('the page on the phone', async () => (await (await fetch(`http://127.0.0.1:${PHONE_PORT}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')));
    if (!target) throw new Error('the phone never opened its page');
    check(await pressAt('[data-action="allow-pair"]'), '14a-the-person-lets-the-phone-in');
    cdp.close();
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const onPhone = await until('the card on the phone', () => ev(() => {
        const c = [...document.querySelectorAll('[data-mobile-item^="genie:compliance:"]')];
        if (c.length !== 1) return null;
        const why = c[0].querySelector('[data-approval-why]');
        why?.scrollIntoView({ block: 'center' });
        const r = why?.getBoundingClientRect();
        return { text: why?.textContent ?? '', buttons: [...c[0].querySelectorAll('[data-approval-option]')].map((b) => { const own = b.cloneNode(true); own.querySelector('[data-key-hint]')?.remove(); return own.textContent.trim(); }), whole: Boolean(r && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth), wide: document.documentElement.scrollWidth > innerWidth };
    }), 45_000);
    check(onPhone?.text.includes(FOLDER) === true && onPhone.text.includes(REPORTS) && onPhone.buttons.join('|') === 'Take out of git|Write anyway|Don’t save' && onPhone.whole && !onPhone.wide, '14-the-phone-names-the-folder-and-the-reports-in-full', JSON.stringify(onPhone));
    await shot('14-phone-git-has-a-report-too');

    // Its Compliance screen, as a person gets there: the workspace, then Compliance.
    const there = (await pressAt('[data-mobile-ws="ledger"]')) && (await pressAt('[data-action="open-compliance"]'));
    const screen = there ? await until('the Compliance screen on the phone', () => ev(() => {
        const s = document.querySelector('[data-mobile-compliance]'), tabs = [...(s?.querySelectorAll('[data-compliance-tab]') ?? [])];
        if (!s?.querySelector('[data-compliance-ready="ledger"]') || tabs.length === 0) return null;
        return { tabs: tabs.map((t) => t.textContent.trim()), small: tabs.filter((t) => t.getBoundingClientRect().height < 44).length, wide: document.documentElement.scrollWidth > innerWidth };
    }), 30_000) : null;
    check(screen?.tabs.join('|') === 'This workspace|Runs|Findings|Guides' && screen.small === 0 && !screen.wide, '15-the-compliance-screen-with-its-tabs', JSON.stringify(screen));
    await shot('15-phone-the-compliance-screen');
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
