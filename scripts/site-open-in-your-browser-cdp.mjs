#!/usr/bin/env node
/**
 * TYNN #1103 IN THE REAL APP: "Open in your browser" on a site row, on a site panel's bar and in the Genie browser's toolbar,
 * and the row's word on whether the site opens in the person's normal browser, read from the host's real trust store and
 * hosts file. The built app, real genie-host, real Caddy when the job put one beside Electron (see the row in linux.sh).
 *
 * Two launches on one home:
 *   1. As a fresh machine is: Genie's certificate untrusted, the hosts file without the site. The row says "Genie's browser
 *      only — set up". Shots of the row, the panel bar, the Genie browser's toolbar.
 *   2. The same certificate installed into the system store by Genie's own install script, and the hosts file writable so
 *      Genie's own sync writes its block (what the one prompt does). Relaunched: the row says "In your browser". Shot.
 * The OS prompt itself cannot be answered in a VM: the setup path is held by test/site-open-in-your-browser-1103.test.tsx.
 *
 * The window is the owner's size (1858 px wide, as the other rows use), and the row's Open in your browser button is checked
 * to be inside the window as it opens, before any scroll. On Linux the hosts-file notice is shot too, when the OS refuses the
 * hosts write (no polkit agent answers in the VM): it says the site works in Genie's browser and offers Set up, nothing to
 * paste. On Windows (In-Session, the standard user `genie`) the first launch runs as on Linux; the second needs an
 * administrator (the machine's Root store, the hosts file), which this user is not, so it is skipped and says so.
 *
 * It launches Electron and uses sudo, so it refuses to run anywhere but CI or a test machine. Exit 0 all passed; 1 a check
 * failed; 2 cannot run here. Every wait has a deadline, and the whole run has one.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and uses sudo, and runs only on CI or a test machine'); process.exit(2); }

const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();
/** The owner's window (the other rows' size): wide enough that the row's actions are where a person sees them. */
const WIDTH = 1858;
const HEIGHT = 1000;
const PORT = Number(process.env.CDP_PORT ?? 9431);
const BROWSER_PORT = PORT + 1;
const OUT = process.env.OPEN_YOURS_OUT ?? join(process.cwd(), 'ci-out', 'site-open-in-your-browser');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
function check(ok, label, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
async function until(what, ms, read) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await read(); if (v) return v; } catch (error) { console.log(`  (${what}: ${error.message})`); }
        await sleep(500);
    }
    return null;
}
const walk = (dir, found = []) => { let names = []; try { names = readdirSync(dir); } catch { return found; } for (const name of names) { const p = join(dir, name); try { if (statSync(p).isDirectory()) walk(p, found); else found.push(p); } catch { /* gone */ } } return found; };
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });

class Cdp {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const cdp = new Cdp();
        cdp.#socket = new WebSocket(url);
        cdp.#socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = cdp.#pending.get(frame.id); if (typeof done === 'function') { cdp.#pending.delete(frame.id); done(frame); } });
        await new Promise((resolve, reject) => { cdp.#socket.addEventListener('open', resolve, { once: true }); cdp.#socket.addEventListener('error', () => reject(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}) { const id = this.#next++; return new Promise((resolve) => { this.#pending.set(id, resolve); this.#socket.send(JSON.stringify({ id, method, params })); }); }
    async evaluate(expression) {
        const frame = await Promise.race([this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }), sleep(20_000).then(() => { throw new Error(`no answer in 20 s: ${expression.slice(0, 60)}`); })]);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    /** A fixed function run in the page with its values as arguments, never pasted into code text (scripts/cdp-call.mjs). */
    async call(fn, ...args) {
        const frame = await Promise.race([callFunction((method, params) => this.send(method, params), fn, args), sleep(20_000).then(() => { throw new Error(`no answer in 20 s: ${fn.name || 'a page function'}`); })]);
        if (frame?.error) throw new Error(`page call failed: ${frame.error.message}`);
        if (frame?.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame?.result?.result?.value;
    }
    async shot(file, selector = null) {
        let clip;
        // The element on screen first: a row under the fold is scrolled to, as a person would.
        if (selector) await this.call((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); return true; }, selector);
        if (selector) await sleep(300);
        if (selector) {
            const r = await this.call((sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; }, selector);
            if (r && r.width > 0) clip = { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16, scale: 2 };
        }
        const frame = await this.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
        if (!frame.result?.data) { console.log(`  (no screenshot for ${file})`); return; }
        writeFileSync(join(OUT, file), Buffer.from(frame.result.data, 'base64'));
        console.log(`  shot ${join(OUT, file)}`);
    }
    close() { this.#socket.close(); }
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

/** The owner's window size, as dashboard-table-cdp sizes it: the OS window, then (if the frame differs) the page itself. */
async function sizeWindow(cdp, page) {
    const browser = await Cdp.connect((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    const w = await browser.send('Browser.getWindowForTarget', { targetId: page.id });
    if (w.result?.windowId) await browser.send('Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: 'normal', left: 0, top: 0, width: WIDTH, height: HEIGHT } });
    browser.close();
    const hypr = (...args) => (WIN ? { status: 1, stdout: '' } : spawnSync('hyprctl', args, { encoding: 'utf8', env: process.env }));
    const active = hypr('activewindow', '-j');
    if (active.status === 0) {
        try { if (JSON.parse(active.stdout).floating === false) hypr('dispatch', 'togglefloating'); } catch { /* not json */ }
        hypr('dispatch', 'resizeactive', 'exact', String(WIDTH), String(HEIGHT));
        hypr('dispatch', 'moveactive', 'exact', '0', '0');
    }
    await sleep(1500);
    const inner = await cdp.evaluate('({ w: window.innerWidth, h: window.innerHeight })').catch(() => null);
    if (!inner || inner.w !== WIDTH) await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const now = await cdp.evaluate('({ w: window.innerWidth, h: window.innerHeight })').catch(() => null);
    console.log(`  inner size: ${JSON.stringify(now)} (was ${JSON.stringify(inner)})`);
}
/** Where an element is against the window, as it is now (no scroll): inside means the person sees it without scrolling. */
const inView = (cdp, selector) => cdp.call((sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), w: window.innerWidth, h: window.innerHeight, inside: b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight }; }, selector);

const user = mkdtempSync(join(tmpdir(), 'open-yours-user-'));
const home = join(user, '.genie');
const data = mkdtempSync(join(tmpdir(), 'open-yours-data-'));
const ws = mkdtempSync(join(tmpdir(), 'open-yours-ws-'));
const WORKSPACE = 'openyoursws';
const HOST = 'storefront.gen';
const siteServer = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Storefront</title><h1 style="font-family:sans-serif">Storefront</h1><p>a Genie site</p>'); });
await new Promise((r) => siteServer.listen(0, '127.0.0.1', r));
siteServer.unref();
writeFileSync(join(ws, 'project.json'), `${JSON.stringify({ name: 'Storefront', sites: { storefrontaaaaaaa: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'storefront', genName: HOST, hostPort: siteServer.address().port } } }, null, 2)}\n`);
mkdirSync(join(home, 'runtime'), { recursive: true });
writeFileSync(join(home, 'runtime', 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: ws }], null, 2));
seedWhatsNewSeen(home);

const logFile = join(OUT, 'electron.log');
const log = openSync(logFile, 'a');
const inSession = WIN || process.platform === 'linux' && process.env.CI_DISPLAY !== 'xvfb' && process.env.XDG_SESSION_TYPE === 'wayland' && !!process.env.WAYLAND_DISPLAY;
const DISPLAY = ':78';
const xvfb = inSession ? null : spawn('Xvfb', [DISPLAY, '-screen', '0', '1920x1080x24'], { stdio: 'ignore', detached: true });
xvfb?.unref();
if (xvfb) await sleep(1000);
// What this machine's own browser is handed (Tynn #1763), on Linux: an xdg-open of this run's writes the address down.
const yoursLog = join(user, 'opened-in-your-browser.txt');
const yoursBin = join(user, 'yours-bin');
if (!WIN) {
    mkdirSync(yoursBin, { recursive: true });
    writeFileSync(join(yoursBin, 'xdg-open'), `#!/bin/sh\necho "$1" >> '${yoursLog}'\n`);
    chmodSync(join(yoursBin, 'xdg-open'), 0o755);
}
const handedOver = () => { try { return readFileSync(yoursLog, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const env = { ...process.env, ...(WIN ? {} : { PATH: `${yoursBin}:${process.env.PATH ?? ''}` }), ...(inSession ? {} : { DISPLAY }), HOME: user, USERPROFILE: user, GENIE_HOME: home, GENIE_PAGE_PROBE: '1' };

// A REAL FRONT DOOR, when the job gives one (OPEN_YOURS_CADDY: the pinned Caddy, scripts/fetch-caddy.ts): beside this tree's
// Electron, where an unpackaged app looks (process.resourcesPath/runtime), placed here because the row's own setup fetches
// Electron again; and :443 bindable without root. Taken out again at the end.
let placedCaddy = null;
if (process.env.OPEN_YOURS_CADDY) {
    const electronBin = createRequire(join(process.cwd(), 'package.json'))('electron');
    const runtime = join(dirname(electronBin), 'resources', 'runtime');
    mkdirSync(runtime, { recursive: true });
    placedCaddy = join(runtime, WIN ? 'caddy.exe' : 'caddy');
    copyFileSync(process.env.OPEN_YOURS_CADDY, placedCaddy);
    if (!WIN) chmodSync(placedCaddy, 0o755);
    const sysctl = WIN ? { stdout: 'Windows: no privileged ports' } : spawnSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=0'], { encoding: 'utf8' });
    console.log(`  caddy placed at ${placedCaddy}; ${(sysctl.stdout || sysctl.stderr).trim()}`);
}

let app = null;
const electron = createRequire(join(process.cwd(), 'package.json'))('electron');
const launch = () => {
    const args = ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=gnome-libsecret']), `--remote-debugging-port=${PORT}`, `--genie-browser-debug-port=${BROWSER_PORT}`, `--user-data-dir=${data}`];
    app = spawn(electron, args, { env, stdio: ['ignore', log, log], detached: !WIN, windowsHide: false });
};
const hostPid = () => { try { return JSON.parse(readFileSync(join(home, 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
/** Everything of this run's Genie: the window, genie-host, the Genie browser, Caddy. */
const stopAll = async () => {
    if (WIN) {
        // Tynn #1031: the app's tree and this run's genie-host, ended, waited for and said by the one Windows helper.
        if (app) {
            const ended = await endOwnRun({ app, hostPid: hostPid(), since: RUN_BEGAN });
            check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : ended.words);
        }
        app = null;
        await sleep(2500);
        return;
    }
    // A hosts write the OS is still asking about (a polkit agent that did answer) goes with the run.
    spawnSync('sudo', ['-n', 'pkill', '-f', `pkexec.*${home}`]);
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(home) || p.args.includes('--genie-browser')) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const hostPid = JSON.parse(readFileSync(join(home, 'runtime', 'host.json'), 'utf8')).pid; process.kill(hostPid, 'SIGKILL'); } catch { /* none */ }
    try { if (app) process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    app = null;
    await sleep(2500);
};
const end = async (code) => {
    await stopAll();
    if (xvfb) { try { process.kill(xvfb.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (placedCaddy) { try { rmSync(placedCaddy); } catch { /* gone */ } }
    process.exit(code);
};
setTimeout(() => { console.log('FAIL the run\'s own deadline, 420 s'); void end(1); }, 420_000).unref?.();

const act = (cdp, action) => cdp.call((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
const sites = async (cdp) => JSON.parse(await cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((d) => JSON.stringify({ sites: d.hosting?.sites ?? [], frontDoor: d.hosting?.frontDoor ?? null }))`) ?? '{}');

/** Up, the site served, and the Hosting surface showing its row with a reach word. Answers the CDP and the row's reach. */
async function openHosting(label) {
    const page = await until('the window', 60_000, async () => mainWindow(await targets(PORT)));
    if (!page) { check(false, `${label}: the main window came up`); return null; }
    const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await sizeWindow(cdp, page);
    check(await until('window.genie', 60_000, () => cdp.evaluate('typeof window.genie === "object" && document.readyState === "complete"')) === true, `${label}: the main window came up, with its preload`);
    // What's new is closed with the shared helper (the homes are seeded as seen; this is the belt to that).
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const served = await until(`${HOST} served`, 60_000, async () => {
        const s = await sites(cdp);
        const site = (s.sites ?? []).find((x) => x.host === HOST);
        if (!site) return null;
        if (site.state === 'running' || site.state === 'external') return site;
        if (site.state !== 'starting') await act(cdp, { kind: 'hosting.startSite', siteId: site.id });
        return null;
    });
    check(served !== null, `${label}: ${HOST} is served`);
    const door = (await sites(cdp)).frontDoor;
    console.log(`  front door: ${JSON.stringify(door && { running: door.running, reason: door.reason, trusted: door.trusted, resolves: door.resolves, trustError: door.trustError })}`);
    await cdp.evaluate(`window.location.hash = '#genie://hosting'; true`);
    const reach = await until('the row\'s reach word', 30_000, () => cdp.evaluate(`document.querySelector('[data-site] [data-site-reach]')?.getAttribute('data-site-reach') ?? null`));
    return { cdp, reach, door };
}

try {
    // ---- 1. A fresh machine: untrusted certificate, the hosts file without the site ----
    launch();
    const first = await openHosting('fresh');
    if (!first) await end(1);
    const { cdp } = first;
    const words = await cdp.evaluate(`document.querySelector('[data-site] [data-site-reach]')?.textContent ?? ''`);
    const button = await cdp.evaluate(`(() => { const b = document.querySelector('[data-site] [data-site-action="open-in-your-browser"]'); return b ? { label: b.getAttribute('aria-label'), disabled: b.disabled } : null; })()`);
    const openIcon = await cdp.evaluate(`document.querySelector('[data-site] [data-site-action="open"]')?.innerHTML ?? ''`);
    const yoursIcon = await cdp.evaluate(`document.querySelector('[data-site] [data-site-action="open-in-your-browser"]')?.innerHTML ?? ''`);
    check(button !== null && button.label === 'Open in your browser', 'the row offers Open in your browser beside Open', JSON.stringify(button));
    check(yoursIcon !== '' && yoursIcon !== openIcon, 'its icon is not Open\'s');
    if (first.door?.running) {
        check(first.reach === 'setup' && /Genie’s browser only — set up/.test(words), 'a fresh machine: the row says Genie’s browser only — set up', `${first.reach}: ${words}`);
        check(button?.disabled === false, 'and the action is offered (it runs the setup)');
    } else {
        check(first.reach === 'off', 'no front door here: the row says Genie’s browser only, and why in its tooltip', `${first.reach}: ${words}; ${first.door?.reason}`);
    }
    check(await cdp.evaluate(`document.querySelectorAll('[role="dialog"]').length`) === 0, 'nothing covers the row for its shot', await cdp.evaluate(`[...document.querySelectorAll('[role="dialog"]')].map((d) => (d.textContent ?? '').slice(0, 80)).join(' | ')`));
    await sleep(800);
    const where = await inView(cdp, '[data-site] [data-site-action="open-in-your-browser"]');
    check(where?.inside === true, `the row's Open in your browser button is inside the ${WIDTH} px window as Hosting opens, no scroll`, JSON.stringify(where));
    const reachWhere = await inView(cdp, '[data-site] [data-site-reach]');
    check(reachWhere?.inside === true, 'and so is the row\'s reach word', JSON.stringify(reachWhere));
    await cdp.shot('1-hosting-row-setup.png');
    await cdp.shot('1-hosting-row-setup-zoom.png', '[data-site]');

    // The site panel's bar: through the product, a workspace tab with the site in it.
    const tabs = { tabs: [{ id: 'sitetab', name: 'Storefront', layout: 'single', cells: [{ kind: 'site', ref: HOST }] }] };
    await cdp.call((workspace, value) => window.genieTest.workspaces.setSetting(workspace, 'workspace_tabs', value), WORKSPACE, JSON.stringify(tabs));
    await cdp.call((workspace) => { window.location.hash = `#genie://workspace/${workspace}?view=tab:sitetab`; return true; }, WORKSPACE);
    const bar = await until('the panel bar', 30_000, () => cdp.evaluate(`!!document.querySelector('[data-site-bar="panel"] [data-site-action="open-in-your-browser"]')`));
    check(bar === true, 'the site panel’s bar offers Open in your browser');
    await sleep(2500);
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    check(await cdp.evaluate(`document.querySelectorAll('[role="dialog"]').length`) === 0, 'nothing covers the panel for its shot', await cdp.evaluate(`[...document.querySelectorAll('[role="dialog"]')].map((d) => (d.textContent ?? '').slice(0, 80)).join(' | ')`));
    await cdp.shot('2-site-panel-bar.png');
    await cdp.shot('2-site-panel-bar-zoom.png', '[data-site-bar="panel"]');

    // The Genie browser's own window: its toolbar on the .gen tab.
    await cdp.call((host) => window.genie.browserWindow.open(host).then((r) => JSON.stringify(r)), HOST).then((r) => console.log(`  browser open: ${r}`));
    const chrome = await until('the Genie browser chrome', 60_000, async () => (await targets(BROWSER_PORT)).find((t) => t.type === 'page' && /browser\.html/.test(t.url) && !/single/.test(t.url)) ?? null);
    check(chrome !== null, 'the Genie browser window came up');
    if (chrome) {
        const b = await Cdp.connect(chrome.webSocketDebuggerUrl);
        const there = await until('the toolbar button', 30_000, () => b.evaluate(`!!document.querySelector('[data-browser-nav="open-in-your-browser"]')`));
        check(there === true, 'the Genie browser’s toolbar offers Open in your browser on the .gen tab');
        await sleep(2500);
        await b.shot('3-genie-browser-toolbar.png');
        await b.shot('3-genie-browser-toolbar-zoom.png', '[data-browser-toolbar]');
        b.close();
    }

    // The hosts-file notice. A fresh machine often shows it already (the hosts write waiting on the person); when it does
    // not, Linux asks the OS once (pkexec, no polkit agent answers in the VM) and the refusal leaves it. Windows is never
    // asked here: its UAC prompt sits on the secure desktop with nobody to answer. The notice's contract on every OS is
    // test/hosts-notice-sets-up-1103.test.tsx.
    if (first.door?.running) {
        await cdp.evaluate(`window.location.hash = '#genie://hosting'; true`);
        await sleep(1500);
        let tried = 'not asked: the hosts part was already due';
        // The certificate part is due on a fresh machine; the hosts part shows once the hosts write waits or was refused.
        if (!(await cdp.evaluate(`[...document.querySelectorAll('[data-frontdoor-line="set-up"] [data-setup-due]')].some((d) => /hosts file/i.test(d.textContent))`))) {
            tried = WIN ? 'not asked on Windows' : await cdp.evaluate(`Promise.race([(window.genieTest ?? window.genie).features.act({ kind: 'hosting.syncHosts' }).then(() => 'ok', (e) => String(e)), new Promise((r) => setTimeout(() => r('still asking'), 15000))])`);
        }
        console.log(`  hosts sync: ${tried}`);
        const notice = await until('the Set up notice', 15_000, () => cdp.evaluate(`(() => { const l = document.querySelector('[data-frontdoor-line="set-up"]'); return l ? { text: l.textContent, buttons: [...l.querySelectorAll('button')].map((b) => b.textContent.trim()), pre: !!l.querySelector('pre, [data-manual-block]'), due: [...l.querySelectorAll('[data-setup-due]')].map((d) => d.textContent), lines: [...document.querySelectorAll('[data-frontdoor-line]')].map((x) => x.getAttribute('data-frontdoor-line')) } : null; })()`));
        if (notice) {
            check(/in Genie’s browser/.test(notice.text) && !/paste|yourself|\/etc\/hosts/i.test(notice.text) && !notice.pre, 'the hosts notice: works in Genie’s browser, nothing to paste or do by hand', JSON.stringify(notice));
            check(JSON.stringify(notice.buttons) === '["Set up"]', 'its one button is Set up', JSON.stringify(notice.buttons));
            check(!notice.lines.includes('trust') && !/Trust certificate/.test(notice.text), 'ONE notice: no separate Trust certificate line beside it', JSON.stringify(notice.lines));
            check(notice.due.some((d) => /certificate/i.test(d)) && notice.due.some((d) => /hosts file/i.test(d)) && notice.due.every((d) => /^[A-Z]/.test(d)), 'its grey lines say both parts are due (untrusted, hosts write waiting), in sentence case', JSON.stringify(notice.due));
            await cdp.shot('5-hosts-notice.png');
            await cdp.shot('5-hosts-notice-zoom.png', '[data-frontdoor-line="set-up"]');
        } else {
            console.log(`NOTE no hosts notice in this run (the OS did not refuse the hosts write: ${tried}); the notice is held by its unit test`);
        }
    }
    cdp.close();
    await stopAll();

    // ---- 2. What the one prompt does, done by Genie's own install script and Genie's own hosts sync ----
    if (WIN) {
        console.log('NOTE Windows: phase 2 needs an administrator (the machine Root store and the hosts file); this VM runs as the standard user genie, as a person does, so it is skipped. The setup path is held by the unit tests.');
    } else if (first.door?.running) {
        const ca = walk(home).find((f) => /gen-ca[\\/]ca\.crt$/.test(f));
        check(!!ca, 'Genie made its certificate authority', ca ?? 'none under the home');
        const install = 'if command -v update-ca-certificates >/dev/null 2>&1; then cp -f "$1" /usr/local/share/ca-certificates/genie-local-development-ca.crt && update-ca-certificates; else trust anchor --store "$1"; fi';
        const trusted = spawnSync('sudo', ['-n', 'sh', '-c', install, 'sh', ca ?? '/nonexistent'], { encoding: 'utf8' });
        check(trusted.status === 0, 'its certificate installed with Genie’s own install script', (trusted.stderr || trusted.stdout).slice(-300));
        const writable = spawnSync('sudo', ['-n', 'chmod', 'a+w', '/etc/hosts'], { encoding: 'utf8' });
        check(writable.status === 0, 'the hosts file made writable, so Genie’s own sync writes its block', writable.stderr.slice(-200));
        launch();
        const second = await openHosting('after setup');
        if (second) {
            const hostsNow = readFileSync('/etc/hosts', 'utf8');
            check(hostsNow.includes(HOST), 'Genie wrote the site into the hosts file', hostsNow.split('\n').filter((l) => l.includes('.gen')).join(' | '));
            const words2 = await second.cdp.evaluate(`document.querySelector('[data-site] [data-site-reach]')?.textContent ?? ''`);
            check(second.reach === 'browser' && /In your browser/.test(words2), 'trusted + in the hosts file: the row says In your browser', `${second.reach}: ${words2}`);
            await second.cdp.shot('4-hosting-row-in-your-browser-zoom.png', '[data-site]');
            await second.cdp.shot('4-hosting-row-in-your-browser.png');

            // THE PAGE THE PERSON IS ON (Tynn #1763), from the panel and from Genie's browser; the row has none, and opens the site.
            const AT = [`https://${HOST}/orders/7?tab=paid`, `https://${HOST}/orders/8?tab=open`];
            const goTo = async (port, what, url) => {
                const t = await until(what, 30_000, async () => (await targets(port)).find((x) => x.webSocketDebuggerUrl && x.url.startsWith(`https://${HOST}`)) ?? null);
                if (t === null) return false;
                const page = await Cdp.connect(t.webSocketDebuggerUrl);
                await page.send('Page.navigate', { url });
                const there = await until(`${what} at ${url}`, 15_000, async () => ((await page.evaluate('location.href')) === url ? true : null));
                page.close();
                await sleep(1_000);
                return there === true;
            };
            const press = async (page, selector, expected) => {
                await page.call((sel) => { document.querySelector(sel).click(); return true; }, selector);
                return await until(`${expected} handed to the person's browser`, 20_000, async () => (handedOver().at(-1) === expected ? true : null)) === true;
            };
            check(await press(second.cdp, '[data-site] [data-site-action="open-in-your-browser"]', `https://${HOST}/`), 'CONTROL: the row opens the site itself', handedOver().join(' | '));
            await second.cdp.call((workspace) => { window.location.hash = `#genie://workspace/${workspace}?view=tab:sitetab`; return true; }, WORKSPACE);
            await until('the panel bar', 30_000, () => second.cdp.evaluate(`!!document.querySelector('[data-site-bar="panel"] [data-site-action="open-in-your-browser"]')`));
            check(await goTo(PORT, 'the panel’s page', AT[0]), 'the panel shows a page inside the site');
            check(await press(second.cdp, '[data-site-bar="panel"] [data-site-action="open-in-your-browser"]', AT[0]), 'from the panel, the page the person is on opens in their own browser', handedOver().join(' | '));
            await second.cdp.call((host) => window.genie.browserWindow.open(host).then(() => true), HOST);
            const own = await until('the Genie browser chrome', 60_000, async () => (await targets(BROWSER_PORT)).find((t) => t.type === 'page' && t.url.includes('browser.html') && !t.url.includes('single')) ?? null);
            check(own !== null, 'the Genie browser window came up again');
            if (own) {
                const bar2 = await Cdp.connect(own.webSocketDebuggerUrl);
                await until('the toolbar button', 30_000, () => bar2.evaluate(`!!document.querySelector('[data-browser-nav="open-in-your-browser"]')`));
                check(await goTo(BROWSER_PORT, 'the browser’s page', AT[1]), 'Genie’s browser shows a page inside the site');
                check(await press(bar2, '[data-browser-nav="open-in-your-browser"]', AT[1]), 'from Genie’s browser, the page the person is on opens in their own browser', handedOver().join(' | '));
                bar2.close();
            }
            second.cdp.close();
        }
        // Left as found for any row after this one: the hosts file's mode, and the certificate out of the system store.
        spawnSync('sudo', ['-n', 'chmod', '644', '/etc/hosts']);
        const remove = 'if command -v update-ca-certificates >/dev/null 2>&1; then rm -f /usr/local/share/ca-certificates/genie-local-development-ca.crt && update-ca-certificates --fresh; else trust anchor --remove "$1"; fi';
        spawnSync('sudo', ['-n', 'sh', '-c', remove, 'sh', ca ?? '/nonexistent'], { encoding: 'utf8' });
    } else {
        console.log('NOTE no front door in this run (no Caddy beside Electron, or :443 refused): phase 2 skipped');
    }
} catch (error) {
    check(false, 'the run', error.stack ?? String(error));
}
console.log(failures.length === 0 ? 'site-open-in-your-browser-cdp: all passed' : `site-open-in-your-browser-cdp: FAILED ${failures.join('; ')}`);
await end(failures.length === 0 ? 0 : 1);
