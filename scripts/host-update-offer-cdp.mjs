#!/usr/bin/env node
/**
 * A CLIENT OFFERS TO UPDATE AN OUT-OF-DATE HOST (Tynn #1108), in a real window on a TEST MACHINE, never a desktop.
 *
 *   node scripts/host-update-offer-cdp.mjs [out-dir]     (an Azure queue job runs it; it refuses anywhere but CI or a test machine)
 *
 * The other machines are small fakes over real sockets that answer Genie's hello and its calls (as device-link-cdp.mjs
 * does): STUDIO welcomes this window as its OWNER on an older build (2.0.0-beta.61, the same wire schema), answers
 * `host.version` and `host.update`, and after `host.update` drops every link and comes back on this window's own build,
 * as a host restarting on its update does (nothing answers for 8 s). A PIN pairing mints a token, which the window's host
 * keeps in the row's test keyring; after the update the row types NOTHING, so the window can come back only through it. GUEST welcomes the same way but NOT as its owner, on a link to one workspace; PARTNER on one to the whole workstation. All are opened the real way
 * (window.genie.remoteWindows.open) and paired with a PIN in the window's own form; nothing is written to a keychain.
 *
 * (2c) First STUDIO holds it back, three files there have edits that are only in memory: the window says how many,
 * with Update anyway and Cancel; Cancel asks nothing more, and only Update anyway starts it (Tynn #1360).
 *
 * Checks: (1) the owner's window shows the prompt, naming both builds, with Update host; (2) the REMOTE badge has the host's
 * menu, says the host is behind, and the menu offers Update host; (3) Update host asks STUDIO's `host.update` and says the
 * host's words; (4) while STUDIO restarts the window still says where the update stands; (5) once it is back on the new
 * build, the result is said IN the host: connected, the shell drawn, no pairing error, no PIN form, the badge no longer
 * offering the update; (2b) at 1280, 720 and 480 px the badge, with its update and its buttons, is whole and inside the window (Tynn #1317); (5b) it came back through the saved token, with no second PIN; (6) `host.update` was asked exactly once; (7) CONTROL: the window of a guest of ONE workspace on an older
 * host shows neither the prompt nor the menu, and never asks `host.update`; (8) with control of the whole workstation it shows both.
 * Out: 1-prompt.png, 2-host-menu.png, 2c-unsaved-there.png (light, 480 px), 3-updating.png, 4-restarting.png, 5-done.png, 6-guest.png, 7-full-control.png, proof.json.
 * Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { READ_TITLE_BAR, buttonsFollow, titleBarWhole } from './title-bar-read.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'host-update-offer'));
const PORT = Number(process.env.HOST_UPDATE_OFFER_CDP_PORT ?? 9376);
const WIDTH = 1280;
const HEIGHT = 720;
const PIN = '246810';
/** What a test host mints on a PIN pairing: the window's host keeps it in the test keyring, and the next dial says it. */
const MINTED = 'tok_minted_by_a_test_host';
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
/** So many files at the test host are in memory only. */
const UNSAVED = 3;
const OLD_BUILD = '2.0.0-beta.61+0123abcd4567';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });
const require = createRequire(import.meta.url);

const root = mkdtempSync(join(tmpdir(), 'host-update-offer-'));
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

/**
 * A FAKE HOST: welcomes a PIN hello (as its owner or not, on a link to one workspace or to the whole workstation), answers `host.version` and `host.update`, and refuses every other
 * call in words that are not a version skew. `restart()` drops every link and comes back on `next`.
 */
function fakeHost(name, isOwner, workspaceId = null) {
    const { WebSocketServer } = require('ws');
    const server = createServer();
    const wss = new WebSocketServer({ server });
    const heard = { hellos: 0, pinHellos: 0, tokenHellos: 0, refusedHellos: 0, updates: 0, held: [], calls: [], build: OLD_BUILD, sockets: new Set(), downUntil: 0 };
    wss.on('connection', (socket) => {
        // Restarting on its update: nothing answers for a while, as a host whose launcher is swapping it.
        if (Date.now() < heard.downUntil) { socket.terminate(); return; }
        heard.sockets.add(socket);
        socket.on('close', () => heard.sockets.delete(socket));
        let offer = null;
        socket.on('message', (raw) => {
            let frame;
            try { frame = JSON.parse(String(raw)); } catch { return; }
            if (frame.kind === 'hello') {
                heard.hellos++;
                const pin = frame.auth?.kind === 'pin' && frame.auth.code === PIN;
                const token = frame.auth?.kind === 'token' && frame.auth.token === MINTED;
                if (!pin && !token) { heard.refusedHellos++; socket.send(JSON.stringify({ kind: 'refused', reason: `${name} needs the PIN` })); return; }
                if (pin) heard.pinHellos++; else heard.tokenHellos++;
                // The same wire schema as this window: the host is behind by its BUILD, and everything else works.
                offer = { schema: frame.schema, minSchema: frame.minSchema, capabilities: frame.capabilities ?? [] };
                socket.send(JSON.stringify({ kind: 'welcome', connectionId: `c${heard.hellos}`, host: name, isOwner, workspaceId, protocol: 2, build: heard.build, track: 'host', ...offer, ...(pin ? { token: MINTED } : {}) }));
                return;
            }
            if (frame.kind !== 'call') return;
            heard.calls.push(frame.method);
            const answer = (value) => socket.send(JSON.stringify({ kind: 'result', id: frame.id, ok: true, value }));
            const refuse = (reason) => socket.send(JSON.stringify({ kind: 'result', id: frame.id, ok: false, reason }));
            switch (frame.method) {
                case 'host.version': return answer({ track: 'host', build: heard.build, schema: offer?.schema, minSchema: offer?.minSchema, capabilities: offer?.capabilities ?? [], windowDays: 30 });
                case 'host.update':
                    if (!isOwner) return refuse(`only ${name}'s owner may update it`);
                    // Windows there have edits that are only in memory: it starts only when this window's person says so (Tynn #1360).
                    if (frame.args?.[0]?.anyway !== true) { heard.held.push(frame.args?.[0] ?? null); return answer({ started: false, reason: `${UNSAVED} files are not saved`, unsaved: UNSAVED }); }
                    heard.updates++;
                    answer({ started: true, reason: `${name} is updating to ${VERSION}: its agents pause at a safe moment and come back after.` });
                    // Its install drains, then the launcher swaps it: the link drops, and it comes back on the new build.
                    setTimeout(() => { heard.build = `${VERSION}+fedcba987654`; heard.downUntil = Date.now() + 8_000; for (const s of heard.sockets) s.terminate(); }, 5_000);
                    return undefined;
                case 'baton.watch': case 'baton.take': case 'baton.release': return answer(null);
                default: return refuse(`${name} (a test host) does not answer ${frame.method}`);
            }
        });
    });
    return { heard, server };
}
const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server.address().port; };
const studio = fakeHost('studio', true);
const guest = fakeHost('guestbox', false, 'ws_shared');
// Control of the whole workstation is full control of it (the owner, 2026-12-23), its update too.
const partner = fakeHost('partnerbox', false);
const STUDIO_URL = `ws://127.0.0.1:${await listen(studio.server)}/genie`;
const GUEST_URL = `ws://127.0.0.1:${await listen(guest.server)}/genie`;
const PARTNER_URL = `ws://127.0.0.1:${await listen(partner.server)}/genie`;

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
    for (const f of [studio, guest, partner]) { try { f.server.close(); f.server.closeAllConnections?.(); } catch { /* gone */ } }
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
setTimeout(() => { say('FAIL the run\'s own deadline, 7 minutes'); void finish(1); }, 7 * 60_000).unref?.();

const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; } };
/**
 * A new window gets its place from the desktop first (1280 wide, then 1000 beside another one on the Linux test machine). A page
 * that is held at a width before that goes on saying where the window's buttons were, and the bar leaves room for three.
 */
async function placed(cdp, label) {
    const read = () => cdp.evaluate(() => { const o = navigator.windowControlsOverlay, r = o?.visible ? o.getTitlebarAreaRect() : null; return { page: window.innerWidth, window: window.outerWidth, right: r ? r.x + r.width : null }; });
    let last = '', same = 0, now = null;
    for (const end = Date.now() + 20_000; same < 4 && Date.now() < end;) {
        now = await read().catch(() => null);
        const settled = now !== null && (process.platform !== 'linux' || now.page === now.window) && (now.right === null || now.right <= now.page), text = JSON.stringify(now);
        same = settled && text === last ? same + 1 : 0; last = text;
        await sleep(250);
    }
    if (same < 4) throw new Error(`${label} did not come to rest: ${JSON.stringify(now)}`);
}
async function attach(pick, label, ms = 60_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        const t = (await targets()).find(pick);
        if (t?.webSocketDebuggerUrl) {
            const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
            await cdp.send('Runtime.enable');
            await cdp.send('Page.enable');
            await placed(cdp, label);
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
/** The remote window's own PIN form (FeatureSurfaces ConnectRemote): the PIN typed, and sent as a person does. */
const PAIR = (url, pin) => {
    const form = [...document.querySelectorAll('form')].find((f) => f.querySelector('input[name="pin"]'));
    if (!form) return false;
    const set = (name, value) => {
        const input = form.querySelector('input[name="' + name + '"]');
        if (!input) return;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // The address as written (a bare host would be dialled as wss://, and these test hosts speak ws://).
    set('host', url);
    set('pin', pin);
    form.requestSubmit();
    return true;
};
/** Pair until `done` holds; the host refuses a dial until it has heard Tynn once (fail closed), so the PIN may be sent twice. */
async function pairUntil(cdp, url, label, done, ms = 90_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        if (await cdp.evaluate(done).catch(() => false)) return true;
        // One attempt at a time: a second PIN sent while the first still dials closes the first connection.
        if (await cdp.evaluate(PAIR, url, PIN).catch(() => false)) {
            const settled = Date.now() + 10_000;
            while (Date.now() < settled && !(await cdp.evaluate(`Boolean(document.querySelector('[data-remote-badge]'))`).catch(() => false))) await sleep(300);
        }
        await sleep(1_000);
    }
    proof.notes.push(`timed out pairing: ${label}`);
    return false;
}
const TEXT = (selector) => (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const EXISTS = (selector) => Boolean(document.querySelector(selector));
const OPEN_REMOTE = (url, name) => window.genie.remoteWindows.open(url, name).then(() => true);
/** A click as a person makes it, What's new out of the way first (scripts/cdp-whats-new.mjs). */
async function press(cdp, selector) {
    await closeWhatsNew((e) => cdp.evaluate(e), { log: say });
    return cdp.evaluate(CLICK, selector);
}
const CLICK = (selector) => { const el = document.querySelector(selector); if (!el) return false; el.click(); return true; };
const PROMPT = '[data-host-update-prompt]';

let code = 0;
try {
    const main = await attach((t) => mainWindow([t]) !== null, 'the main window', 90_000);
    await waitFor(main, 'window.genie', 'typeof window.genie === "object"', 60_000);
    await waitForPageProbe(main);

    say(`opening studio (${STUDIO_URL}) the real way`);
    await main.evaluate(OPEN_REMOTE, STUDIO_URL, 'studio');
    const studioPort = STUDIO_URL.split(':')[2].split('/')[0];
    const win = await attach((t) => t.type === 'page' && String(t.url).includes('remote=') && String(t.url).includes(studioPort), 'studio\'s window');
    const connected = await pairUntil(win, STUDIO_URL, 'studio', `Boolean(document.querySelector('[data-remote-badge]'))`);
    check('0-CONTROL-the-window-connected-to-studio', connected, { hellos: studio.heard.hellos });

    // (1) The prompt on connection.
    await waitFor(win, 'the prompt', [EXISTS, PROMPT], 20_000);
    const promptText = await win.evaluate(TEXT, PROMPT);
    proof.seen.prompt = promptText;
    check('1-the-owner-is-offered-the-update-naming-both-builds', promptText.includes(`studio runs Genie 2.0.0-beta.61, older than this Genie (${VERSION}).`) && promptText.includes('Update host') && !promptText.includes('0123abcd'), promptText);
    await shot(win, '1-prompt');

    // (2) The host's menu on the REMOTE badge.
    const behind = await win.evaluate(`document.querySelector('[data-action="host-menu"]')?.getAttribute('data-host-behind') ?? null`);
    await press(win, '[data-action="host-menu"]');
    const menuOpen = await waitFor(win, 'the host menu', `Boolean(document.querySelector('[data-host-menu] [data-action="update-host"]'))`, 10_000);
    proof.seen.menu = await win.evaluate(TEXT, '[data-host-menu]');
    check('2-the-badge-has-the-hosts-menu-with-update-host', behind === 'true' && menuOpen && proof.seen.menu.includes('older than this Genie'), { behind, menu: proof.seen.menu });
    await shot(win, '2-host-menu');
    await press(win, '[data-action="host-menu"]');
    await sleep(400);

    // (2b) The title bar with the badge, in a window that gets narrower (Tynn #1317).
    // Windows draws three buttons; on Linux the desktop's own setting says which are there (39 px on the test machine, one button's width).
    const taken = await buttonsFollow(win), least = process.platform === 'win32' ? 60 : 30;
    for (const width of [1280, 720, 480]) {
        await win.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
        await sleep(1_000);
        const bar = proof.seen[`bar${width}`] = await win.evaluate(READ_TITLE_BAR);
        check(`2b-at-${width}-the-badge-is-whole-in-the-window`, taken >= least && taken <= 200 && bar.inset === taken && titleBarWhole(bar) && (bar.badge ?? '').includes('studio') && bar.badge.includes('Update available'), bar);
        await shot(win, `2b-badge-${width}`);
    }
    await win.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await sleep(1_000);

    // (2c) Update host, from the prompt: held back over edits that are only in memory there; Cancel; and once more, with Update anyway.
    const HELD = `${PROMPT} [data-unsaved-there]`, held = () => waitFor(win, 'the question', [EXISTS, HELD], 15_000);
    await press(win, `${PROMPT} [data-action="update-host"]`);
    const asked = await held();
    proof.seen.held = await win.evaluate(TEXT, HELD);
    await shot(win, '2c-unsaved-there');
    await win.evaluate(() => { document.documentElement.classList.remove('dark'); document.documentElement.setAttribute('data-theme', 'light'); });
    await shot(win, '2c-unsaved-there-light');
    await win.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.setAttribute('data-theme', 'dark'); });
    await win.send('Emulation.setDeviceMetricsOverride', { width: 480, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await shot(win, '2c-unsaved-there-480');
    const wide = await win.evaluate((at) => { const r = document.querySelector(at)?.getBoundingClientRect(); return r ? r.left >= 0 && r.right <= window.innerWidth : null; }, HELD);
    await win.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await press(win, `${HELD} [data-action="cancel-update"]`);
    const offeredAgain = await waitFor(win, 'Update host again', [EXISTS, `${PROMPT} [data-action="update-host"]`], 10_000);
    check('2c-held-back-over-unsaved-edits-it-says-how-many-and-cancel-starts-nothing', asked && wide === true && offeredAgain && studio.heard.updates === 0 && studio.heard.held.length === 1
        && proof.seen.held === `${UNSAVED} files on that computer have edits that are not saved.Update anywayCancel`, { said: proof.seen.held, wide, held: studio.heard.held, updates: studio.heard.updates });

    // (3) Update host again, and this time Update anyway.
    await press(win, `${PROMPT} [data-action="update-host"]`);
    await held();
    await press(win, `${HELD} [data-action="update-anyway"]`);
    const updating = await waitFor(win, 'updating', [EXISTS, `${PROMPT} [data-host-update="updating"]`], 15_000);
    proof.seen.updating = await win.evaluate(TEXT, PROMPT);
    check('3-update-host-asks-the-host-and-says-its-words', updating && studio.heard.updates === 1 && proof.seen.updating.includes(`studio is updating to ${VERSION}`), { updates: studio.heard.updates, said: proof.seen.updating });
    await shot(win, '3-updating');

    // (4) STUDIO restarts: the link drops, and the window still says where the update stands.
    const restarting = await waitFor(win, 'restarting', `Boolean(document.querySelector('[data-host-update="restarting"]'))`, 30_000);
    proof.seen.restarting = await win.evaluate(`(document.querySelector('[data-host-update="restarting"]')?.textContent ?? '').trim()`);
    check('4-while-the-host-restarts-the-window-says-so', restarting && proof.seen.restarting.includes('studio is restarting on its update.'), proof.seen.restarting);
    await shot(win, '4-restarting');

    // (5) No PIN is typed again: the window comes back through the token its host kept at the pairing, on the new build,
    // and the result is said IN the host (connected, the shell drawn), never on the connecting screen or beside a pairing error.
    await waitFor(win, 'the result', `Boolean(document.querySelector('[data-host-update="done"]'))`, 90_000);
    await waitFor(win, 'the window to be connected again', `Boolean(document.querySelector('[data-remote-badge]'))`, 20_000);
    await sleep(1_500);
    const after = JSON.parse(await win.evaluate(`JSON.stringify({
      said: (document.querySelector('[data-host-update="done"]')?.textContent ?? '').trim(),
      connected: Boolean(document.querySelector('[data-remote-badge]')),
      shell: Boolean(document.querySelector('[data-remote-badge]')) && !document.querySelector('[data-remote-window]') && Boolean(document.querySelector('nav, [data-surface]')),
      connectingScreen: Boolean(document.querySelector('[data-remote-window]')),
      pairingError: /type the PIN|has not paired/i.test(document.body.innerText) || Boolean(document.querySelector('[data-problem="connect"]')),
      pinForm: Boolean(document.querySelector('input[name="pin"]')),
      behind: document.querySelector('[data-action="host-menu"]')?.getAttribute('data-host-behind') ?? null,
      badge: (document.querySelector('[data-remote-badge]')?.textContent ?? '').replace(/\\s+/g, ' ').trim(),
    })`));
    proof.seen.done = after;
    check('5-the-result-is-said-in-the-host-connected-with-no-pairing-error',
        after.said === `studio is updated: it runs Genie ${VERSION}.` && after.connected && after.shell && !after.connectingScreen && !after.pairingError && !after.pinForm
        && after.behind === 'false' && !after.badge.includes('Update available'), after);
    check('5b-it-came-back-through-the-saved-token-no-pin-typed', studio.heard.pinHellos === 1 && studio.heard.tokenHellos >= 1, { pinHellos: studio.heard.pinHellos, tokenHellos: studio.heard.tokenHellos });
    // (5c) And it STAYS in the host: a second dialer (the update flow beside the window's own redial) closed the connection
    // the first had just brought back, a second after the result (run 1216-203126-083de5: 3 hellos, one refused).
    const hellosAtDone = studio.heard.hellos;
    await sleep(6_000);
    const later = JSON.parse(await win.evaluate(`JSON.stringify({
      connected: Boolean(document.querySelector('[data-remote-badge]')),
      connectingScreen: Boolean(document.querySelector('[data-remote-window]')),
      pinForm: Boolean(document.querySelector('input[name="pin"]')),
      done: Boolean(document.querySelector('[data-host-update="done"]')),
    })`));
    proof.seen.doneLater = { ...later, hellosAtDone, hellos: studio.heard.hellos, refused: studio.heard.refusedHellos, open: studio.heard.sockets.size };
    check('5c-it-stays-in-the-host-one-reconnection-no-extra-dial', later.connected && !later.connectingScreen && !later.pinForm && later.done
        && studio.heard.hellos === hellosAtDone && studio.heard.refusedHellos === 0 && studio.heard.tokenHellos === 1 && studio.heard.sockets.size === 1, proof.seen.doneLater);
    await shot(win, '5-done');
    check('6-host-update-was-asked-exactly-once', studio.heard.updates === 1, { updates: studio.heard.updates, hellos: studio.heard.hellos, calls: studio.heard.calls.filter((m) => m.startsWith('host.')) });

    // (7) CONTROL: a guest of one workspace on an older host is offered nothing, and asks nothing. (8) One with control of the
    // whole workstation is offered the update, as its owner is; nothing is asked before they press it.
    const seenBy = async (url, host, shotName) => {
        await main.evaluate(OPEN_REMOTE, url, host);
        const port = url.split(':')[2].split('/')[0];
        const w = await attach((t) => t.type === 'page' && String(t.url).includes('remote=') && String(t.url).includes(port), `${host}'s window`);
        const connected = await pairUntil(w, url, host, `Boolean(document.querySelector('[data-remote-badge]'))`);
        await sleep(2_000);
        const seen = JSON.parse(await w.evaluate((prompt) => JSON.stringify({ prompt: Boolean(document.querySelector(prompt)), menu: Boolean(document.querySelector('[data-action="host-menu"]')), badge: (document.querySelector('[data-remote-badge]')?.textContent ?? '').trim() }), PROMPT));
        await shot(w, shotName);
        return { connected, ...seen };
    };
    proof.seen.guest = await seenBy(GUEST_URL, 'guestbox', '6-guest');
    check('7-CONTROL-a-guest-of-one-workspace-is-offered-nothing-and-asks-nothing', proof.seen.guest.connected && !proof.seen.guest.prompt && !proof.seen.guest.menu && guest.heard.updates === 0 && !guest.heard.calls.includes('host.update'), proof.seen.guest);
    proof.seen.partner = await seenBy(PARTNER_URL, 'partnerbox', '7-full-control');
    check('8-control-of-the-whole-workstation-is-offered-the-update-and-nothing-is-asked-yet', proof.seen.partner.connected && proof.seen.partner.prompt && proof.seen.partner.menu && !partner.heard.calls.includes('host.update'), proof.seen.partner);
} catch (error) {
    check('the-run-threw', false, error instanceof Error ? error.message : String(error));
}
code = proof.checks.every((c) => c.ok) ? 0 : 1;
say(`### host-update-offer=${code === 0 ? 'PASS' : 'FAIL'}`);
await finish(code);
