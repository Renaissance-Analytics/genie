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
 * It launches Electron and uses sudo, so it refuses to run anywhere but CI or a test machine. Exit 0 all passed; 1 a check
 * failed; 2 cannot run here. Every wait has a deadline, and the whole run has one.
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and uses sudo, and runs only on CI or a test machine'); process.exit(2); }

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
    async shot(file, selector = null) {
        let clip;
        // The element on screen first: a row under the fold is scrolled to, as a person would.
        if (selector) await this.evaluate(`(() => { document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' }); return true; })()`);
        if (selector) await sleep(300);
        if (selector) {
            const r = await this.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`);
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
const inSession = process.platform === 'linux' && process.env.CI_DISPLAY !== 'xvfb' && process.env.XDG_SESSION_TYPE === 'wayland' && !!process.env.WAYLAND_DISPLAY;
const DISPLAY = ':78';
const xvfb = inSession ? null : spawn('Xvfb', [DISPLAY, '-screen', '0', '1440x900x24'], { stdio: 'ignore', detached: true });
xvfb?.unref();
if (xvfb) await sleep(1000);
const env = { ...process.env, ...(inSession ? {} : { DISPLAY }), HOME: user, USERPROFILE: user, GENIE_HOME: home, GENIE_PAGE_PROBE: '1' };

// A REAL FRONT DOOR, when the job gives one (OPEN_YOURS_CADDY: the pinned Caddy, scripts/fetch-caddy.ts): beside this tree's
// Electron, where an unpackaged app looks (process.resourcesPath/runtime), placed here because the row's own setup fetches
// Electron again; and :443 bindable without root. Taken out again at the end.
let placedCaddy = null;
if (process.env.OPEN_YOURS_CADDY) {
    const electronBin = createRequire(join(process.cwd(), 'package.json'))('electron');
    const runtime = join(dirname(electronBin), 'resources', 'runtime');
    mkdirSync(runtime, { recursive: true });
    placedCaddy = join(runtime, 'caddy');
    copyFileSync(process.env.OPEN_YOURS_CADDY, placedCaddy);
    chmodSync(placedCaddy, 0o755);
    const sysctl = spawnSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=0'], { encoding: 'utf8' });
    console.log(`  caddy placed at ${placedCaddy}; ${(sysctl.stdout || sysctl.stderr).trim()}`);
}

let app = null;
const launch = () => {
    app = spawn('npx', ['electron', '.', '--no-sandbox', '--password-store=gnome-libsecret', `--remote-debugging-port=${PORT}`, `--genie-browser-debug-port=${BROWSER_PORT}`, `--user-data-dir=${data}`], { env, stdio: ['ignore', log, log], detached: true });
};
/** Everything of this run's Genie: the window, genie-host, the Genie browser, Caddy. */
const stopAll = async () => {
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(home) || p.args.includes('--genie-browser')) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const hostPid = JSON.parse(readFileSync(join(home, 'runtime', 'host.json'), 'utf8')).pid; process.kill(hostPid, 'SIGKILL'); } catch { /* none */ }
    try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    await sleep(2500);
};
const end = async (code) => {
    await stopAll();
    if (xvfb) { try { process.kill(xvfb.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (placedCaddy) { try { rmSync(placedCaddy); } catch { /* gone */ } }
    process.exit(code);
};
setTimeout(() => { console.log('FAIL the run\'s own deadline, 420 s'); void end(1); }, 420_000).unref?.();

const act = (cdp, action) => cdp.evaluate(`(window.genieTest ?? window.genie).features.act(${JSON.stringify(action)}).then(() => 'ok', (e) => String(e))`);
const sites = async (cdp) => JSON.parse(await cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((d) => JSON.stringify({ sites: d.hosting?.sites ?? [], frontDoor: d.hosting?.frontDoor ?? null }))`) ?? '{}');

/** Up, the site served, and the Hosting surface showing its row with a reach word. Answers the CDP and the row's reach. */
async function openHosting(label) {
    const page = await until('the window', 60_000, async () => mainWindow(await targets(PORT)));
    if (!page) { check(false, `${label}: the main window came up`); return null; }
    const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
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
    await cdp.shot('1-hosting-row-setup-zoom.png', '[data-site]');
    await cdp.shot('1-hosting-row-setup.png');

    // The site panel's bar: through the product, a workspace tab with the site in it.
    const tabs = { tabs: [{ id: 'sitetab', name: 'Storefront', layout: 'single', cells: [{ kind: 'site', ref: HOST }] }] };
    await cdp.evaluate(`window.genieTest.workspaces.setSetting(${JSON.stringify(WORKSPACE)}, 'workspace_tabs', ${JSON.stringify(JSON.stringify(tabs))})`);
    await cdp.evaluate(`window.location.hash = '#genie://workspace/${WORKSPACE}?view=tab:sitetab'; true`);
    const bar = await until('the panel bar', 30_000, () => cdp.evaluate(`!!document.querySelector('[data-site-bar="panel"] [data-site-action="open-in-your-browser"]')`));
    check(bar === true, 'the site panel’s bar offers Open in your browser');
    await sleep(2500);
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    check(await cdp.evaluate(`document.querySelectorAll('[role="dialog"]').length`) === 0, 'nothing covers the panel for its shot', await cdp.evaluate(`[...document.querySelectorAll('[role="dialog"]')].map((d) => (d.textContent ?? '').slice(0, 80)).join(' | ')`));
    await cdp.shot('2-site-panel-bar.png');
    await cdp.shot('2-site-panel-bar-zoom.png', '[data-site-bar="panel"]');

    // The Genie browser's own window: its toolbar on the .gen tab.
    await cdp.evaluate(`window.genie.browserWindow.open(${JSON.stringify(HOST)}).then((r) => JSON.stringify(r))`).then((r) => console.log(`  browser open: ${r}`));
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
    cdp.close();
    await stopAll();

    // ---- 2. What the one prompt does, done by Genie's own install script and Genie's own hosts sync ----
    if (first.door?.running) {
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
