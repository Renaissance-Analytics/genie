#!/usr/bin/env node
/**
 * A NEW PATCH TAKES THE OLDER ONE'S PLACE, IN THE REAL APP (Tynn #1237). The app and its genie-host on a home of their own, on a
 * test machine, with real PHP, real sites and a real click. Three PHP sites are served and asked ten times a second all the while:
 *
 *   shop.gen   set to the line 8.4        plain.gen   the default PHP        held.gen   set to exactly the oldest 8.4
 *
 *   1. BEFORE: two older patches of 8.4; the sites answer from them.
 *   2. "Update to <php.net's newest 8.4>": Genie downloads (Windows) or builds (Linux) it. Then shop and plain answer from it, the
 *      default is on it, the older patch is off the disk, and held keeps its own, whose row names it. No request failed.
 *   3. A PATCH THAT DOES NOT SERVE (its php-cgi ends at once), put there by the row as an update cut short leaves it, found by "Check for updates": shop and
 *      plain go on answering from the one before, the bad one is gone, and the page says why. No request failed.
 *
 *   node scripts/toolchain-patch-cdp.mjs [out-dir]
 *
 * The older patches: Windows, php.net's own archived builds; Linux, built by the row from php.net's source with nothing in it.
 * One picture of each state. Prints a PASS/FAIL line per check, then `### toolchain-patch=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

if (process.env.GENIE_TEST_MACHINE !== '1' && !['genie'].includes(process.env.USERNAME ?? process.env.USER ?? '')) {
    console.error('refusing: this starts Electron and installs PHP; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}

const PORT = Number(process.env.TOOLCHAIN_PATCH_CDP_PORT ?? 9486);
const WIN = process.platform === 'win32';
const OS = WIN ? 'windows' : 'linux';
const OUT = process.argv[2] ?? join('ci-out', 'toolchain-patch');
const RUN_BEGAN = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const failures = [];
const note = (line) => console.log(`  ${line}`);
const check = (ok, name, detail = '') => { console.log(`### toolchain-patch ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// The page's full bridge as window.genieTest (preload.ts: --genie-page-probe), as the other *-cdp rows have it.
process.env.GENIE_PAGE_PROBE ??= '1';
const root = mkdtempSync(join(tmpdir(), 'toolchain-patch-'));
const home = join(root, 'home');
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));
const log = join(root, 'electron.log');
const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    // Genie's own pass (a minute after start) stays out of it: here the person clicks.
    GENIE_TEST_MACHINE: '1',
    GENIE_TEST_STARTUP_UPDATE_MS: '1',
    GENIE_PHP_PATCH_FIRST_MS: '7200000',
};
for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete env[key];
const electron = createRequire(import.meta.url)('electron');

// A PHP site is served by Genie's own Caddy. The row fetches the pinned one (scripts/fetch-caddy.ts writes build/runtime/); it is
// put beside this tree's Electron, where an unpackaged app looks (process.resourcesPath/runtime), and taken out at the end. On
// Linux :443 is made bindable without root, as in scripts/dashboard-notices-cdp.mjs.
const fetchedCaddy = join('build', 'runtime', WIN ? 'caddy.exe' : 'caddy');
if (!existsSync(fetchedCaddy)) { console.log(`### toolchain-patch caddy-is-there=FAIL  none at ${fetchedCaddy}`); console.log('### toolchain-patch=FAIL  failed: caddy-is-there'); process.exit(1); }
const caddyDir = join(dirname(electron), 'resources', 'runtime');
const placedCaddy = join(caddyDir, WIN ? 'caddy.exe' : 'caddy');
mkdirSync(caddyDir, { recursive: true });
copyFileSync(fetchedCaddy, placedCaddy);
if (!WIN) {
    chmodSync(placedCaddy, 0o755);
    const ports = spawnSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=0'], { encoding: 'utf8' });
    note(`ports: ${(ports.stdout || ports.stderr || '').trim()}`);
}

function launch() {
    const out = openSync(log, 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    return spawn(electron, args, { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32', windowsHide: false });
}
function hostPid() {
    try {
        const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8'));
        return typeof raw.pid === 'number' ? raw.pid : null;
    } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
async function stop(app) {
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        if (!ended.ok) problems.push(`left running: ${ended.words}`);
    } else {
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ }
    }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (host !== null && alive(host)) {
        try { process.kill(host, 'SIGTERM'); } catch { /* gone */ }
        for (const end = Date.now() + 15_000; alive(host) && Date.now() < end;) await sleep(100);
        if (alive(host)) { try { process.kill(host, 'SIGKILL'); } catch { /* gone */ } }
    }
}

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
            const timer = setTimeout(() => rej(new Error('the debugger socket did not open within 15 s')), 15_000);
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
    /** Fixed code, or a function with its values as arguments (cdp-call.mjs). */
    async evaluate(code, ...args) {
        const f = typeof code === 'function' ? await callFunction((method, params) => this.send(method, params), code, args)
            : await this.send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    close() { this.#ws.close(); }
}
/** Until the page says yes. `asked`: fixed code, or [function, ...its values]. */
async function waitFor(cdp, asked, ms = 30_000, every = 250) {
    for (const until = Date.now() + ms; Date.now() < until;) {
        if (await cdp.evaluate(...[asked].flat())) return true;
        await sleep(every);
    }
    return false;
}
/** A real mouse click on what the selector finds, scrolled into view first; false when the mouse would not reach it. */
async function click(cdp, selector) {
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const at = await cdp.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))), under: hit ? hit.outerHTML.slice(0, 120) : null };
    }, selector);
    if (!at) { note(`no ${selector} on the page`); return false; }
    if (!at.reaches) { note(`the mouse at ${selector} would reach: ${at.under}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    return true;
}

// THE OLDER PATCHES ON DISK.
const phpRoot = join(home, '.genie', 'genie2-toolchain', 'php-versions');
const cgi = (v) => join(phpRoot, v, WIN ? 'php-cgi.exe' : 'php-cgi');
const onDisk = () => readdirSync(phpRoot).filter((n) => /^[0-9]/.test(n) && existsSync(cgi(n))).sort();
const get = async (url) => { const answer = await fetch(url, { signal: AbortSignal.timeout(120_000) }); if (!answer.ok) throw new Error(`${url}: ${answer.status}`); return answer; };
const NEWEST = WIN
    ? (await (await get('https://windows.php.net/downloads/releases/releases.json')).json())['8.4'].version
    : Object.keys(await (await get('https://www.php.net/releases/index.php?json&version=8.4&max=1')).json())[0];
const patchOf = (v) => Number(v.split('.')[2]);
const older = [];
for (let n = patchOf(NEWEST) - 1; n >= 0 && older.length < 2; n -= 1) {
    const version = `8.4.${n}`;
    const dir = join(phpRoot, version);
    if (WIN) {
        const zip = join(root, `${version}.zip`);
        try {
            writeFileSync(zip, Buffer.from(await (await get(`https://windows.php.net/downloads/releases/archives/php-${version}-nts-Win32-vs17-x64.zip`)).arrayBuffer()));
        } catch (error) { note(String(error)); continue; }
        mkdirSync(dir, { recursive: true });
        execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dir]);
    } else {
        // The smallest PHP that serves a page: no extension, so it is a minute's work.
        const source = join(root, `php-${version}`);
        const tarball = `${source}.tar.gz`;
        writeFileSync(tarball, Buffer.from(await (await get(`https://www.php.net/distributions/php-${version}.tar.gz`)).arrayBuffer()));
        const run = (command, args) => execFileSync(command, args, { cwd: existsSync(source) ? source : root, stdio: ['ignore', 'ignore', 'inherit'] });
        run('tar', ['-xzf', tarball, '-C', root]);
        run('./configure', ['-q', '--disable-all', '--disable-cli', '--disable-phpdbg', '--enable-cgi']);
        run('make', ['-s', `-j${availableParallelism()}`]);
        mkdirSync(dir, { recursive: true });
        copyFileSync(join(source, 'sapi', 'cgi', 'php-cgi'), cgi(version));
    }
    older.push(version);
}
const [OLD, HELD] = older;
/** The number a php-cgi gives itself: what a site on it answers. */
const says = (v) => /^PHP ([0-9.]+)/m.exec(execFileSync(cgi(v), ['-n', '-v'], { encoding: 'utf8' }))?.[1] ?? null;
const OLD_SAYS = says(OLD), HELD_SAYS = says(HELD);
note(`php.net's newest 8.4 is ${NEWEST}; on disk ${OLD} (says ${OLD_SAYS}) and ${HELD} (says ${HELD_SAYS})`);

// THE SITES.
const ws = join(root, 'shop');
mkdirSync(join(ws, 'public'), { recursive: true });
writeFileSync(join(ws, 'public', 'index.php'), '<?php echo "[php ", PHP_VERSION, "]";');
const entry = (name, version) => ({ repo: '', runMode: 'host', kind: 'http', enabled: true, name, genName: `${name}.gen`, hostServe: { mode: 'php', root: 'public', ...(version ? { version } : {}) } });
writeFileSync(join(ws, 'project.json'), JSON.stringify({ name: 'shop', repos: [], sites: { shopaaaaaaaaaaaa: entry('shop', '8.4'), plainaaaaaaaaaaa: entry('plain', null), heldaaaaaaaaaaaa: entry('held', `=${HELD}`) } }));
const runtime = join(home, '.genie', 'runtime');
mkdirSync(runtime, { recursive: true });
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'shop', path: ws }]));

const SITES = ['shop', 'plain', 'held'];
const ports = {};
const asked = {};
let asking = true;
/** One request, as a browser's: the PHP that answered it, or what went wrong. */
async function answer(name) {
    try {
        const reply = await fetch(`http://127.0.0.1:${ports[name]}/`, { headers: { host: `${name}.gen` }, signal: AbortSignal.timeout(20_000) });
        const text = await reply.text();
        return /[[]php ([0-9.]+)[^\]]*]/.exec(text)?.[1] ?? `status ${reply.status}: ${text.slice(0, 120)}`;
    } catch (error) { return `no answer: ${error instanceof Error ? error.message : String(error)}`; }
}
async function keepAsking(name) {
    asked[name] = { answers: 0, slowest: 0, bad: [], from: [] };
    while (asking) {
        const at = Date.now();
        const said = await answer(name);
        const seen = asked[name];
        seen.answers += 1;
        seen.slowest = Math.max(seen.slowest, Date.now() - at);
        if (!/^[0-9.]+$/.test(said)) seen.bad.push(said);
        else if (seen.from.at(-1) !== said) seen.from.push(said);
        await sleep(100);
    }
}
const story = () => SITES.map((n) => `${n}: ${asked[n].answers} answers, slowest ${asked[n].slowest} ms, from ${asked[n].from.join(' then ')}${asked[n].bad.length ? `, ${asked[n].bad.length} BAD: ${asked[n].bad[0]}` : ''}`).join('; ');
const noneBad = () => SITES.every((n) => asked[n].answers > 20 && asked[n].bad.length === 0);

const act = (action) => cdp.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => true), action);
const sites = () => cdp.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((s) => ({ id: s.id, host: s.host, port: s.port, state: s.state }))));
const has = (selector) => [(sel) => Boolean(document.querySelector(sel)), selector];
const gone = (selector) => [(sel) => !document.querySelector(sel), selector];
const words = (selector) => cdp.evaluate((sel) => document.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim() ?? null, selector);
const row = (v) => `[data-php-version="${v}"]`;
const PANEL = '[data-toolchain-panel="php"]';
async function panel() {
    await cdp.evaluate(() => { window.location.hash = '#genie://settings/toolchain'; });
    if (!(await waitFor(cdp, has('[data-surface="toolchain"] [data-tool-card="php"]'), 180_000, 500))) throw new Error('the Toolchain never drew its PHP card');
    if (await cdp.evaluate(...has(PANEL))) return;
    if (!(await click(cdp, '[data-select-tool="php"]')) || !(await waitFor(cdp, has(PANEL), 15_000))) throw new Error('the PHP panel did not open');
}
async function shot(name) {
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!s.result?.data) { check(false, `picture-${name}`); return; }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(s.result.data, 'base64'));
    note(`picture: ${join(OUT, `${OS}-${name}.png`)}`);
}
/** Where the running php-cgi are, as this system tells it. */
function workers() {
    try {
        const out = WIN
            ? execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='php-cgi.exe'\" | ForEach-Object { $_.ExecutablePath }"], { encoding: 'utf8' })
            : execFileSync('sh', ['-c', 'for p in $(pgrep php-cgi); do readlink /proc/$p/exe; done'], { encoding: 'utf8' });
        const by = {};
        for (const line of out.split(/\r?\n/).filter(Boolean)) by[line.replace(root, '')] = (by[line.replace(root, '')] ?? 0) + 1;
        return JSON.stringify(by);
    } catch (error) { return `could not be read: ${error instanceof Error ? error.message : String(error)}`; }
}

const app = launch();
let cdp = null;
const askers = [];
try {
    if (!OLD || !HELD) throw new Error('two older patches of 8.4 could not be put on this machine');
    cdp = await Cdp.connect();
    if (!(await waitFor(cdp, has('[data-route]'), 90_000))) throw new Error('the app did not come up');
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await panel();
    await act({ kind: 'toolchain.setDefault', lang: 'php', version: OLD });
    // Each site's first start on a machine is the person's.
    for (const name of SITES) {
        let site = null;
        for (const end = Date.now() + 90_000; Date.now() < end && !(site?.state === 'running' && site.port);) {
            site = (await sites()).find((s) => s.host === `${name}.gen`) ?? null;
            if (site && !['running', 'starting', 'restarting'].includes(site.state)) await act({ kind: 'hosting.startSite', siteId: site.id });
            await sleep(500);
        }
        if (site?.state !== 'running') throw new Error(`${name}.gen did not start: ${JSON.stringify(site)}`);
        ports[name] = site.port;
    }

    // 1. BEFORE
    const before = { shop: await answer('shop'), plain: await answer('plain'), held: await answer('held') };
    check(before.shop === OLD_SAYS && before.held === HELD_SAYS && /^[0-9.]+$/.test(before.plain), '1a-the-three-sites-answer-from-the-older-patches', JSON.stringify(before));
    note(`workers: ${workers()}`);
    const update = `[data-patch-update="php:${OLD}"]`;
    check(await waitFor(cdp, has(`${update}:not([disabled])`), 90_000), '1b-the-newer-patch-is-offered');
    check((await words(update)) === `Update to ${NEWEST}`, '1c-by-its-number', String(await words(update)));
    await shot('1-before');
    for (const name of SITES) askers.push(keepAsking(name));

    // 2. THE UPDATE
    const at = Date.now();
    check(await click(cdp, update), '2a-clicked-with-the-mouse');
    check(await waitFor(cdp, has('[data-panel-busy="php"]'), 20_000), '2b-the-page-says-it-is-working', String(await words('[data-panel-busy="php"]')));
    await shot('2-updating');
    const replaced = await waitFor(cdp, [(fresh, old) => Boolean(document.querySelector(fresh)) && !document.querySelector(old), row(NEWEST), row(OLD)], 25 * 60_000, 1000);
    check(replaced, '2c-the-new-one-is-in-the-list-and-the-older-one-is-not', `${Math.round((Date.now() - at) / 1000)} s after the click`);
    if (!replaced) note(`the panel says: ${await words(PANEL)}`);
    check(JSON.stringify(onDisk()) === JSON.stringify([HELD, NEWEST].sort()), '2d-the-older-one-is-off-the-disk', onDisk().join(' '));
    const after = { shop: await answer('shop'), plain: await answer('plain'), held: await answer('held') };
    check(after.shop === NEWEST && after.plain === NEWEST, '2e-shop-and-plain-answer-from-the-new-one', JSON.stringify(after));
    check(after.held === HELD_SAYS, '2f-held-answers-from-its-own', after.held);
    const why = await words(`[data-patch-kept="php:${HELD}"]`);
    check(why === 'Still here: held.gen is set to exactly this version.', '2g-the-kept-one-s-row-names-the-site', String(why));
    const current = realpathSync(join(home, '.genie', 'genie2-toolchain', 'current', 'php'));
    check(current.endsWith(NEWEST), '2h-the-default-is-the-new-one', current.replace(root, ''));
    note(`workers: ${workers()}`);
    await sleep(1000);
    check(noneBad(), '2i-no-request-failed-all-the-while', story());
    await panel();
    await shot('3-updated');

    // 3. ONE THAT DOES NOT SERVE
    const BAD = `8.4.${patchOf(NEWEST) + 1}`;
    mkdirSync(join(phpRoot, BAD), { recursive: true });
    if (WIN) {
        writeFileSync(join(root, 'ends.cs'), 'class P { static int Main() { return 1; } }');
        execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${cgi(BAD)}`, join(root, 'ends.cs')], { stdio: 'inherit' });
    } else {
        writeFileSync(cgi(BAD), '#!/bin/sh\nexit 1\n');
        chmodSync(cgi(BAD), 0o755);
    }
    // The one in use is what an update to it would have replaced: a check looks at no other.
    writeFileSync(join(phpRoot, '..', 'patch-marks.json'), JSON.stringify({ own: [], replaced: [`php:${NEWEST}`] }));
    for (const name of SITES) Object.assign(asked[name], { answers: 0, slowest: 0, bad: [], from: [] });
    check(await click(cdp, '[data-action="toolchain-check-updates"]'), '3a-check-for-updates-clicked-with-the-mouse');
    const said = await waitFor(cdp, [(text) => (document.querySelector('[data-surface="toolchain"]')?.textContent ?? '').includes(text), `PHP ${BAD} was taken away again`], 5 * 60_000, 500);
    check(said, '3b-the-page-says-it-was-taken-away-and-why', String(await words('[data-toolchain-result]')));
    check(await waitFor(cdp, gone(row(BAD)), 10_000) && !onDisk().includes(BAD) && onDisk().includes(NEWEST), '3c-it-is-gone-and-the-one-before-stays', onDisk().join(' '));
    const still = { shop: await answer('shop'), plain: await answer('plain'), held: await answer('held') };
    check(still.shop === NEWEST && still.plain === NEWEST && still.held === HELD_SAYS, '3d-the-sites-answer-as-before', JSON.stringify(still));
    check(noneBad(), '3e-no-request-failed-all-the-while', story());
    await shot('4-one-that-does-not-serve');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('error'); } catch { /* gone */ }
} finally {
    asking = false;
    await Promise.all(askers);
    if (cdp) cdp.close();
    const life = join(runtime, 'lifecycle.log');
    if (existsSync(life)) for (const line of readFileSync(life, 'utf8').split(/\r?\n/).filter((l) => /older patches/.test(l))) note(`log: ${line}`);
    await stop(app);
    try { rmSync(placedCaddy, { force: true, maxRetries: 10, retryDelay: 500 }); } catch (error) { problems.push(`its Caddy is still in use: ${String(error)}`); }
    for (const p of problems) check(false, 'ended-what-it-started', p);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-patch=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
process.exit(failures.length === 0 ? 0 : 1);
