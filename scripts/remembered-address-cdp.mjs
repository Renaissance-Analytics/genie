#!/usr/bin/env node
/**
 * A MACHINE REACHED OVER ws:// IS REACHED AGAIN FROM THE FORM THAT REMEMBERS IT, AND NOTHING PLAIN IS DIALLED WHERE A SECURE
 * CONNECTION WAS ASKED FOR (Tynn #1273), in the real app on a TEST MACHINE, never a desktop.
 *
 *   node scripts/remembered-address-cdp.mjs [out-dir]     (an Azure queue job runs it; it refuses anywhere but CI or a test machine)
 *
 * STUDIO is a small fake that answers Genie's hello over plain ws:// and nothing else; it counts who came to it speaking TLS.
 * VAULT is a listener that writes down the first byte of every connection and hangs up: 0x16 is TLS, anything else is plain.
 * Mouse presses and typed text are real; nothing is typed in the address field unless the check says so.
 *
 * Checks: (1) STUDIO's own window shows its address whole; (2) the PIN and Connect, with the address as the form had it, reach it;
 * (3) after that the form in the main window ("Other ways...") shows it whole; (4) Connect with nothing typed reaches it with the
 * saved token; (5) VAULT, asked for with wss://, is shown so, and after it fails every connection to it began with TLS; (6) the
 * same with no scheme typed; (7) STUDIO typed with no scheme: its PIN is asked for, and then only TLS reaches it, no hello.
 * (8) an ordinary tailnet address, scheme and path, is seen whole in the field, in the window and in the dialog's width.
 * Out: 1-its-own-window.png, 2-the-form.png, 3-secure-refused.png, proof.json. Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'remembered-address'));
const PORT = Number(process.env.REMEMBERED_ADDRESS_CDP_PORT ?? 9513);
const WIDTH = 1280;
const HEIGHT = 720;
const PIN = '246810';
/** What a test host mints on a PIN pairing: the window's host keeps it in the test keyring, and the next dial says it. */
const MINTED = 'tok_minted_by_a_test_host';
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });
const require = createRequire(import.meta.url);

const root = mkdtempSync(join(tmpdir(), 'remembered-address-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
mkdirSync(runtime, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });
writeFileSync(join(runtime, 'workspaces.json'), '[]');
writeFileSync(join(runtime, 'agents.json'), '[]');
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));
seedWhatsNewSeen(genieHome);

/** STUDIO: a PIN mints a token, the token comes back in; every other call is refused in words that are not a version skew. */
function studioHost() {
    const { WebSocketServer } = require('ws');
    const server = createServer();
    const heard = { pinHellos: 0, tokenHellos: 0, refused: 0, tls: 0 };
    // A TLS client on a plain port: Node says the request line is not HTTP.
    server.on('clientError', (error, socket) => { if (error?.rawPacket?.[0] === 0x16) heard.tls++; socket.destroy(); });
    new WebSocketServer({ server }).on('connection', (socket) => socket.on('message', (raw) => {
        let frame;
        try { frame = JSON.parse(String(raw)); } catch { return; }
        if (frame.kind === 'hello') {
            const pin = frame.auth?.kind === 'pin' && frame.auth.code === PIN, token = frame.auth?.kind === 'token' && frame.auth.token === MINTED;
            if (!pin && !token) { heard.refused++; socket.send(JSON.stringify({ kind: 'refused', reason: 'studio needs the PIN' })); return; }
            if (pin) heard.pinHellos++; else heard.tokenHellos++;
            socket.send(JSON.stringify({ kind: 'welcome', connectionId: `c${heard.pinHellos + heard.tokenHellos}`, host: 'studio', isOwner: true, workspaceId: null, protocol: 2, build: `${VERSION}+fedcba987654`, track: 'host', schema: frame.schema, minSchema: frame.minSchema, capabilities: frame.capabilities ?? [], ...(pin ? { token: MINTED } : {}) }));
            return;
        }
        if (frame.kind !== 'call') return;
        const watched = ['baton.watch', 'baton.take', 'baton.release'].includes(frame.method);
        socket.send(JSON.stringify(watched ? { kind: 'result', id: frame.id, ok: true, value: null } : { kind: 'result', id: frame.id, ok: false, reason: `studio (a test host) does not answer ${frame.method}` }));
    }));
    return { heard, server };
}
const studio = studioHost();
const vault = { first: [], server: createTcpServer((socket) => { socket.on('error', () => {}); socket.once('data', (bytes) => { vault.first.push(bytes[0]); socket.destroy(); }); }) };
const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server.address().port; };
const STUDIO = `127.0.0.1:${await listen(studio.server)}`;
const VAULT = `127.0.0.1:${await listen(vault.server)}`;
const STUDIO_URL = `ws://${STUDIO}/genie`;
const VAULT_URL = `wss://${VAULT}/genie`;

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
        await new Promise((resolveOpen, reject) => { cdp.#socket.addEventListener('open', resolveOpen, { once: true }); cdp.#socket.addEventListener('error', () => reject(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}, ms = 15_000) {
        const id = this.#next++;
        return new Promise((r, reject) => {
            const timer = setTimeout(() => { this.#pending.delete(id); reject(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); r(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a fixed function whose values come in as arguments (scripts/cdp-call.mjs): never code built from values. */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function'
            ? await callFunction((m, p) => this.send(m, p, 30_000), expression, args)
            : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

const nodeDir = dirname(process.execPath);
const env = {
    ...process.env,
    HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE_PAGE_PROBE: '1',
    PATH: `${nodeDir}${delimiter}${process.env.PATH ?? ''}`,
};
delete env.ELECTRON_RUN_AS_NODE;
const electron = require('electron');
const logFd = openSync(join(OUT, 'electron.log'), 'a');
const app = spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });

const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
async function endEverything() {
    let left = false;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (WIN) {
        const ended = await endOwnRun({ app, hostPid, since: RUN_BEGAN, log: say });
        if (!ended.ok) { left = true; say(`FAIL LEFT RUNNING by this row's own cleanup: ${ended.words}`); }
    } else {
        try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    }
    for (const f of [studio, vault]) { try { f.server.close(); f.server.closeAllConnections?.(); } catch { /* gone */ } }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    return left;
}
const proof = { checks: [], notes: [], seen: {} };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };
const finish = async (code) => {
    // A failed run says what the host said about the pairing and its keychain, before its home is removed (gate 948601:
    // the host never listed studio as paired, and nothing kept the host's own words).
    if (code !== 0) {
        try {
            const lines = readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split(/\r?\n/).filter((l) => /device link|keychain|keyring|paired|token/i.test(l));
            proof.hostLog = lines.slice(-40);
            say(`genie-host.log (device link, keychain):\n    ${proof.hostLog.map((l) => l.slice(0, 300)).join('\n    ') || '(nothing on the pairing or the keychain)'}`);
        } catch (error) { say(`NOTE no genie-host.log to read: ${error instanceof Error ? error.message : String(error)}`); }
    }
    writeFileSync(join(OUT, 'proof.json'), JSON.stringify(proof, null, 2));
    const left = await endEverything();
    process.exit(left ? 1 : code);
};
setTimeout(() => { say('FAIL the run\'s own deadline, 6 minutes'); void finish(1); }, 6 * 60_000).unref?.();

const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; } };
async function attach(pick, label, ms = 60_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        const t = (await targets()).find(pick);
        if (t?.webSocketDebuggerUrl) {
            const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
            await cdp.send('Runtime.enable');
            await cdp.send('Page.enable');
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
            return cdp;
        }
        await sleep(500);
    }
    throw new Error(`${label} never appeared on the debugger port`);
}
/** `probe` is fixed code text, or [function, ...its arguments]. */
async function waitFor(cdp, label, probe, ms = 30_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { if (await cdp.evaluate(...[].concat(probe))) return true; } catch { /* no document yet */ }
        await sleep(300);
    }
    proof.notes.push(`timed out waiting for ${label}`);
    say(`NOTE timed out waiting for ${label}`);
    return false;
}
async function shot(cdp, name) {
    await sleep(700);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}`);
}
const EXISTS = (selector) => Boolean(document.querySelector(selector));
const OPEN_REMOTE = (url, name) => window.genie.remoteWindows.open(url, name).then(() => true);
const FORM = 'form[data-form="connect-remote"]';
const HOST = `${FORM} input[name="host"]`;
const PIN_FIELD = `${FORM} input[name="pin"]`;
const CONNECT = `${FORM} button[type="submit"]`;
const BADGE = '[data-remote-badge]';
/** A real press at the middle of what the selector finds, once it stands still. */
async function click(cdp, selector) {
    await closeWhatsNew((e) => cdp.evaluate(e), { log: say });
    const at = await cdp.evaluate(async (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        let r = null;
        for (let i = 0; i < 25; i++) {
            const was = r;
            await new Promise((done) => setTimeout(done, 200));
            r = el.getBoundingClientRect();
            if (was !== null && was.x === r.x && was.y === r.y && was.width === r.width) break;
        }
        const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
        return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))) };
    }, selector);
    if (!at?.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
/** Into a field, over what is in it. */
async function typeIn(cdp, selector, text) {
    if (!(await click(cdp, selector))) return false;
    await cdp.evaluate((sel) => { document.querySelector(sel).select(); return true; }, selector);
    await cdp.send('Input.insertText', { text });
    return (await cdp.evaluate((sel) => document.querySelector(sel).value, selector)) === text;
}
/** What a person reads in the form: the address in the field, those it offers, and why the last try failed. */
const READ = () => { const f = document.querySelector('form[data-form="connect-remote"]'); return f ? { address: f.querySelector('input[name="host"]').value, offers: [...f.querySelectorAll('datalist option')].map((o) => o.value), refusal: f.querySelector('[data-problem="connect"]')?.textContent ?? null } : null; };
/** Connect pressed until `done` holds: the window's host allows no dial until it has heard Tynn once. */
async function connectUntil(cdp, done, ms = 45_000) {
    for (const until = Date.now() + ms; Date.now() < until;) {
        await click(cdp, CONNECT);
        for (const settled = Date.now() + 8_000; Date.now() < settled;) { if (await done()) return true; await sleep(250); }
    }
    return false;
}
const windowOf = (address) => attach((t) => t.type === 'page' && String(t.url).includes('remote=') && String(t.url).includes(address.split(':')[1]), `${address}'s window`);

let code = 0;
try {
    const main = await attach((t) => mainWindow([t]) !== null, 'the main window', 90_000);
    await waitFor(main, 'window.genie', 'typeof window.genie === "object"', 60_000);
    await waitForPageProbe(main);

    say(`studio's own window (${STUDIO_URL})`);
    await main.evaluate(OPEN_REMOTE, STUDIO_URL, 'studio');
    const win = await windowOf(STUDIO);
    await waitFor(win, 'its form', [EXISTS, HOST]);
    const own = proof.seen.own = await win.evaluate(READ);
    check('1-its-own-window-shows-the-address-whole', own?.address === STUDIO_URL, own);
    await shot(win, '1-its-own-window');
    await typeIn(win, PIN_FIELD, PIN);
    const came = await connectUntil(win, () => studio.heard.pinHellos > 0);
    check('2-the-pin-and-connect-reach-it-with-the-address-as-the-form-had-it', came && studio.heard.tls === 0 && await waitFor(win, 'the badge', [EXISTS, BADGE]), { ...studio.heard, refusal: (await win.evaluate(READ))?.refusal ?? null });
    if (!came) {
        // Before the fix: the address typed whole, as a person who knows it does, so the main window has it to remember.
        await typeIn(win, HOST, STUDIO_URL);
        await typeIn(win, PIN_FIELD, PIN);
        await connectUntil(win, () => studio.heard.pinHellos > 0);
    }
    await waitFor(main, 'the pairing to be kept', [(url) => window.genieTest.deviceLink.hosts().then((h) => h.includes(url)), STUDIO_URL], 20_000);

    // Its own window lies on the main one. Windows gives a page that is wholly covered no presses at all (14 of 14 measured, none
    // arrived), and no person could press there either: that window is closed first, and the main one must then be in view.
    const inView = () => document.visibilityState;
    const covered = await main.evaluate(inView);
    await win.evaluate('setTimeout(() => window.close(), 0); true');
    const closed = await (async () => { for (const until = Date.now() + 15_000; Date.now() < until; await sleep(250)) if (!(await targets()).some((t) => t.type === 'page' && String(t.url).includes('remote='))) return true; return false; })();
    const uncovered = await waitFor(main, 'the main window to be in view', () => document.visibilityState === 'visible', 15_000);
    proof.seen.mainWindow = { under: covered, closed, after: await main.evaluate(inView) };
    const mainSeen = JSON.stringify(proof.seen.mainWindow);
    say(`the main window: ${mainSeen}`);
    if (!closed || !uncovered) throw new Error('the main window is not in view, so nothing pressed there would count');

    say('the form in the main window');
    await main.evaluate('location.reload(); true').catch(() => {});
    await sleep(2_000);
    await waitFor(main, 'window.genie again', 'typeof window.genie === "object" && document.readyState === "complete"', 30_000);
    await waitForPageProbe(main);
    const dialog = async () => {
        await waitFor(main, 'the Connect button', [EXISTS, '[data-system-icon="Connect"]']);
        await click(main, '[data-system-icon="Connect"]');
        // The menu's buttons stand under its list, and move when Tynn's answer takes the place of "Asking Tynn...".
        await waitFor(main, 'Other ways, under an answered list', () => document.querySelector('[data-action="open-connect-surface"]') !== null && document.querySelector('[data-tynn-workstations="loading"], [data-tynn-refresh="working"]') === null, 30_000);
        await click(main, '[data-action="open-connect-surface"]');
        await waitFor(main, 'the form', [EXISTS, HOST], 10_000);
        if (await main.evaluate(() => document.querySelector('[data-connect-tailnet]')?.open === false)) { await click(main, '[data-connect-tailnet] > summary'); await sleep(300); }
    };
    await dialog();
    const remembered = proof.seen.remembered = await main.evaluate(READ);
    check('3-the-form-shows-and-offers-it-whole', remembered?.address === STUDIO_URL && JSON.stringify(remembered.offers) === JSON.stringify([STUDIO_URL]), remembered);
    await shot(main, '2-the-form');
    const before = { ...studio.heard };
    const again = await connectUntil(main, () => studio.heard.tokenHellos > before.tokenHellos, 20_000);
    check('4-connect-with-nothing-typed-reaches-it-with-the-saved-token', again && studio.heard.pinHellos === before.pinHellos && studio.heard.tls === before.tls, { before, after: { ...studio.heard }, form: await main.evaluate(READ) });

    say(`a machine asked for securely (${VAULT_URL}), which fails`);
    await main.evaluate(OPEN_REMOTE, VAULT_URL, 'vault');
    const safe = await windowOf(VAULT);
    await waitFor(safe, 'its form', [EXISTS, HOST]);
    const asked = proof.seen.secure = await safe.evaluate(READ);
    await typeIn(safe, PIN_FIELD, PIN);
    const tried = await connectUntil(safe, () => vault.first.length > 0);
    await waitFor(safe, 'the refusal', [(url) => (document.querySelector('[data-problem="connect"]')?.textContent ?? '').includes(url), VAULT_URL], 10_000);
    await sleep(4_000);
    const allTls = () => vault.first.length > 0 && vault.first.every((b) => b === 0x16);
    check('5-asked-for-with-wss-it-is-shown-so-and-only-tls-ever-reached-it', asked?.address === VAULT_URL && tried && allTls(), { asked, first: [...vault.first], form: await safe.evaluate(READ) });
    await shot(safe, '3-secure-refused');
    const soFar = vault.first.length;
    await typeIn(safe, HOST, VAULT);
    await typeIn(safe, PIN_FIELD, PIN);
    const bare = await connectUntil(safe, () => vault.first.length > soFar);
    await sleep(4_000);
    check('6-with-no-scheme-typed-too', bare && allTls(), { first: [...vault.first], form: await safe.evaluate(READ) });

    // STUDIO is remembered with ws://. Its address with no scheme asks for a secure one, and gets no plain one instead.
    const then = { ...studio.heard };
    await typeIn(safe, HOST, STUDIO);
    await typeIn(safe, PIN_FIELD, '');
    await click(safe, CONNECT);
    const wanted = await waitFor(safe, 'the PIN to be asked for', () => /type the PIN/.test(document.querySelector('[data-problem="connect"]')?.textContent ?? ''), 10_000);
    const dialledNothing = JSON.stringify(studio.heard) === JSON.stringify(then);
    await typeIn(safe, PIN_FIELD, PIN);
    const overTls = await connectUntil(safe, () => studio.heard.tls > then.tls);
    await sleep(4_000);
    check('7-a-machine-remembered-with-ws-gets-no-plain-dial-from-its-bare-address', wanted && dialledNothing && overTls && studio.heard.pinHellos === then.pinHellos && studio.heard.tokenHellos === then.tokenHellos && studio.heard.refused === then.refused, { then, after: { ...studio.heard }, wanted, dialledNothing });

    // Shown whole is seen whole: the field is as wide as an ordinary address is long, also at the dialog's width.
    const seenWhole = {};
    await typeIn(safe, HOST, 'ws://studio.your-tailnet.ts.net:7421/genie');
    for (const [at, width] of [['window', ''], ['dialog', '462px']]) seenWhole[at] = await safe.evaluate((selector, w) => { const f = document.querySelector(selector); f.form.style.width = w; const seen = { inside: f.clientWidth, text: f.scrollWidth }; f.form.style.width = ''; return seen; }, HOST, width);
    // CONTROL: in the width the field had before, the same address does not fit, so the measure can say so.
    const tooNarrow = await safe.evaluate((selector) => { const f = document.querySelector(selector), had = f.style.width; f.style.width = '217px'; const seen = { inside: f.clientWidth, text: f.scrollWidth }; f.style.width = had; return seen; }, HOST);
    check('8-an-ordinary-address-is-seen-whole', Object.values(seenWhole).every((f) => f.inside > 0 && f.text <= f.inside) && tooNarrow.text > tooNarrow.inside, { ...seenWhole, tooNarrow });
} catch (error) {
    check('the-run-threw', false, error instanceof Error ? error.message : String(error));
}
code = proof.checks.every((c) => c.ok) ? 0 : 1;
say(`### remembered-address=${code === 0 ? 'PASS' : 'FAIL'}`);
await finish(code);
