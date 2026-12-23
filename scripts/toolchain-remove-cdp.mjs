#!/usr/bin/env node
/**
 * REMOVING A TOOLCHAIN VERSION, IN THE REAL APP (Tynn #1240, #1238). The app and its genie-host on a home of their own, on a test
 * machine, with real clicks:
 *
 *   1. A SLOW REMOVAL (.NET: Genie first stops the SDK's own build servers; this one's takes six seconds). "Removing…" with a
 *      spinner within 100 ms of the click, measured in the page; a second click starts nothing; then the row is gone.
 *   2. A BIG ONE (a PHP with 40,000 opcache files below it, as real use leaves them). The row goes, the host answers all the while
 *      (its slowest answer and its own stall lines are both read: none over a second), the files go afterwards.
 *   3. ONE IN USE (Windows: a program running from the folder): why it stayed is on the page and the folder is whole; or, where
 *      Windows lets the folder go, the row is gone. Which of the two is printed.
 *   5. ONE THAT CANNOT BE REMOVED (the default): the row says why beside its grey button, at 1280x800, whole and in its row.
 *   4. A CRASH'S LEFTOVER: a folder set aside by an earlier run is gone after the next start; a version beside it is not touched.
 *
 *   node scripts/toolchain-remove-cdp.mjs [out-dir]
 *
 * One picture of each state. Prints a PASS/FAIL line per check, then `### toolchain-remove=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.GENIE_TEST_MACHINE !== '1' && !['genie'].includes(process.env.USERNAME ?? process.env.USER ?? '')) {
    console.error('refusing: this starts Electron and deletes trees; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}

const PORT = Number(process.env.TOOLCHAIN_REMOVE_CDP_PORT ?? 9480);
const WIN = process.platform === 'win32';
const OS = WIN ? 'windows' : 'linux';
const OUT = process.argv[2] ?? join('ci-out', 'toolchain-remove');
const BIG = 40_000;
const RUN_BEGAN = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const failures = [];
const note = (line) => console.log(`  ${line}`);
const check = (ok, name, detail = '') => { console.log(`### toolchain-remove ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// The page's full bridge as window.genieTest (preload.ts: --genie-page-probe), as the other *-cdp rows have it.
process.env.GENIE_PAGE_PROBE ??= '1';
const root = mkdtempSync(join(tmpdir(), 'toolchain-remove-'));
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
};
for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete env[key];
const electron = createRequire(import.meta.url)('electron');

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

// THE VERSIONS ON DISK, as Genie lists them: a folder with the language's program in it. PHP lines php.net no longer keeps, so
// Genie's own patch pass installs nothing beside them.
const toolchain = join(home, '.genie', 'genie2-toolchain');
// Genie makes the highest PHP the default, and a default cannot be removed: that one is KEPT.
const SLOW = '10.0.402', PHP = '7.3.33', USED = '7.2.34', KEPT = '7.4.33';
const slowDir = join(toolchain, 'dotnet-versions', SLOW);
const phpRoot = join(toolchain, 'php-versions');
const php = (v) => join(phpRoot, v, WIN ? 'php-cgi.exe' : 'php-cgi');
const asked = join(root, 'asked.txt');
for (const d of [slowDir, ...[PHP, USED, KEPT].map((v) => join(phpRoot, v))]) mkdirSync(d, { recursive: true });
/** A program that says it was started, then takes six seconds (or as long as its one argument says). */
function sleeper(to) {
    if (!WIN) { writeFileSync(to, `#!/bin/sh\necho "$@" >> '${asked}'\nsleep 6\n`); chmodSync(to, 0o755); return; }
    const source = join(root, 'sleeper.cs');
    const built = join(root, 'sleeper.exe');
    if (!existsSync(built)) {
        writeFileSync(source, `class P { static void Main(string[] a) { System.IO.File.AppendAllText(@"${asked}", string.Join(" ", a) + System.Environment.NewLine); System.Threading.Thread.Sleep(a.Length == 1 ? int.Parse(a[0]) : 6000); } }`);
        execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${built}`, source], { stdio: 'inherit' });
    }
    copyFileSync(built, to);
}
sleeper(join(slowDir, WIN ? 'dotnet.exe' : 'dotnet'));
writeFileSync(php(PHP), '');
writeFileSync(php(KEPT), '');
if (WIN) sleeper(php(USED)); else writeFileSync(php(USED), '');
const made = new Set();
for (let i = 0; i < BIG; i += 1) {
    const d = join(phpRoot, PHP, 'opcache', `project-${i % 40}`, 'vendor', `package-${Math.floor(i / 40) % 100}`, `src-${i % 7}`);
    if (!made.has(d)) { mkdirSync(d, { recursive: true }); made.add(d); }
    writeFileSync(join(d, `file-${i}.php.bin`), 'x'.repeat(512));
}
note(`seeded ${BIG} files in ${made.size} folders under PHP ${PHP}`);
const said = () => { try { return readFileSync(asked, 'utf8').split('\n').filter((l) => l.includes('build-server')).length; } catch { return 0; } };
const asides = () => { try { return readdirSync(phpRoot).filter((n) => n.startsWith('.removing-')); } catch { return []; } };
const lifecycle = () => { try { return readFileSync(join(home, '.genie', 'runtime', 'lifecycle.log'), 'utf8'); } catch { return null; } };

async function open() {
    const c = await Cdp.connect();
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-route]'))`, 90_000))) throw new Error('the app did not come up');
    await closeWhatsNew((expression) => c.evaluate(expression));
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-surface="toolchain"] [data-tool-card="php"]'))`, 180_000, 500))) throw new Error('the Toolchain never drew its cards');
    return c;
}
async function shot(name) {
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!s.result?.data) { check(false, `picture-${name}`); return; }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(s.result.data, 'base64'));
    note(`picture: ${join(OUT, `${OS}-${name}.png`)}`);
}
const row = (lang, v) => `[data-${lang}-version="${v}"]`;
const button = (lang, v) => `${row(lang, v)} button[aria-label^="Remov"]`;
const has = (selector) => [(sel) => Boolean(document.querySelector(sel)), selector];
const gone = (selector) => [(sel) => !document.querySelector(sel), selector];
async function panel(lang) {
    if (await cdp.evaluate(...has('[data-panel-close]'))) { await click(cdp, '[data-panel-close]'); await sleep(400); }
    if (!(await click(cdp, `[data-select-tool="${lang}"]`)) || !(await waitFor(cdp, has(`[data-toolchain-panel="${lang}"]`), 10_000))) throw new Error(`the ${lang} panel did not open`);
}
/** From now on the page notes when a click lands and when "Removing" is first DRAWN (the frame after it is in the page). */
const WATCH = `(() => {
    window.__removal = { click: null, shown: null };
    document.addEventListener('click', () => { window.__removal.click ??= performance.now(); }, { capture: true, once: true });
    const o = new MutationObserver(() => {
        if (!document.querySelector('[data-removing] .animate-spin')) return;
        o.disconnect(); requestAnimationFrame(() => { window.__removal.shown = performance.now(); });
    });
    o.observe(document.body, { childList: true, subtree: true, attributes: true });
    return true;
})()`;
const ASKING = `(() => {
    window.__asked = { slowest: 0, answers: 0, on: true };
    const bridge = (window.genieTest ?? window.genie).features;
    void (async () => { while (window.__asked.on) { const at = performance.now(); await bridge.snapshot(); window.__asked.answers += 1; window.__asked.slowest = Math.max(window.__asked.slowest, performance.now() - at); await new Promise((r) => setTimeout(r, 50)); } })();
    return true;
})()`;
const seen = (name) => cdp.evaluate((key) => ({ ...window[key] }), name);

let app = launch();
let cdp = null;
let user = null;
try {
    cdp = await open();

    // 1. SLOW
    await panel('dotnet');
    check(await waitFor(cdp, has(`${button('dotnet', SLOW)}:not([disabled])`)), '1a-the-version-can-be-removed');
    await shot('1-before');
    await cdp.evaluate(WATCH);
    check(await click(cdp, button('dotnet', SLOW)), '1b-clicked-with-the-mouse');
    await sleep(400);
    const drawn = await seen('__removal');
    const took = drawn.click === null || drawn.shown === null ? null : Math.round(drawn.shown - drawn.click);
    check(took !== null && took <= 100, '1c-removing-is-drawn-within-100-ms-of-the-click', `${took} ms`);
    check(await waitFor(cdp, [(words) => document.querySelector('[data-panel-busy="dotnet"]')?.textContent.includes(words) === true, `Removing .NET SDK ${SLOW}`], 5_000), '1d-the-host-says-what-it-is-removing');
    await shot('2-removing');
    await click(cdp, button('dotnet', SLOW));
    check(await waitFor(cdp, gone(row('dotnet', SLOW)), 60_000), '1e-the-row-is-gone');
    check(said() === 1 && !existsSync(slowDir), '1f-two-clicks-were-one-removal', `${said()} started`);
    await shot('3-removed');

    // 2. BIG
    await panel('php');
    check(await waitFor(cdp, has(`${button('php', PHP)}:not([disabled])`)), '2a-the-big-version-can-be-removed');
    const earlier = lifecycle();
    check(earlier !== null, '2b-the-host-s-own-log-is-there-to-read');
    await cdp.evaluate(ASKING);
    await sleep(1500);
    const quiet = await seen('__asked');
    const at = Date.now();
    // Pressed only when it can be: a grey button pressed and nothing removed would pass 2f and 2g for nothing.
    const live = await cdp.evaluate((sel, itsRow) => ({ on: document.querySelector(sel)?.disabled === false, byDefault: document.querySelector(itsRow)?.dataset.default }), button('php', PHP), row('php', PHP));
    check(live.on && live.byDefault === 'false', '2c0-its-button-is-live-and-it-is-not-the-default', JSON.stringify(live));
    if (!live.on) throw new Error(`Remove of PHP ${PHP} is off, so nothing big would be removed`);
    await click(cdp, button('php', PHP));
    check(await waitFor(cdp, gone(row('php', PHP)), 60_000, 50), '2c-the-big-version-left-the-list', `${Date.now() - at} ms after the click`);
    const left = asides();
    check(left.length === 1, '2d-its-files-are-still-going', `${left.length} set aside`);
    await shot('4-big-one-gone');
    for (const end = Date.now() + 8 * 60_000; asides().length > 0 && Date.now() < end;) await sleep(500);
    check(asides().length === 0, '2e-all-its-files-went', `${Math.round((Date.now() - at) / 1000)} s after the click`);
    const asking = await seen('__asked');
    await cdp.evaluate('window.__asked.on = false; true');
    check(asking.answers > quiet.answers && asking.slowest < 1000, '2f-the-host-answered-all-the-while', `slowest answer ${Math.round(asking.slowest)} ms (${Math.round(quiet.slowest)} ms before the removal), ${asking.answers} answers`);
    const stalls = [...(lifecycle() ?? '').slice((earlier ?? '').length).matchAll(/stall main ms=([0-9]+)|clock jumped ms=([0-9]+)/g)].map((m) => Number(m[1] ?? m[2]));
    check(stalls.every((ms) => ms < 1000), '2g-no-stall-over-a-second-in-its-own-log', stalls.length ? `${stalls.join(' ')} ms` : 'no stall line');

    // 5. CANNOT BE REMOVED: the default, at the smallest size the app is looked at in.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const held = await cdp.evaluate((itsRow, sel) => {
        const li = document.querySelector(itsRow), why = li?.querySelector('[data-remove-held]'), b = document.querySelector(sel);
        if (!li || !why || !b) return null;
        li.scrollIntoView({ block: 'center' });
        const l = li.getBoundingClientRect(), w = why.getBoundingClientRect(), at = b.getBoundingClientRect();
        return { words: why.textContent, off: b.disabled, inside: w.left >= l.left && w.right <= l.right && at.right <= l.right, beside: Math.abs((w.top + w.bottom) / 2 - (at.top + at.bottom) / 2) < 8 };
    }, row('php', KEPT), button('php', KEPT));
    check(held !== null && held.words === 'Default: choose another first' && held.off && held.inside && held.beside, '5a-the-default-says-why-beside-its-button', JSON.stringify(held));
    // PHP 7.4 gets no fixes: its row and its problem name none (Tynn #1237).
    const words = await cdp.evaluate((itsRow, problem) => ({ row: document.querySelector(itsRow)?.textContent ?? '', problem: document.querySelector(problem)?.textContent ?? '' }), row('php', KEPT), `[data-problem="php:${KEPT}"]`);
    check(/no fixes/.test(words.row) && /gets no security fixes/.test(words.problem) && !/security fix(?!es)/.test(words.row + words.problem), '5b-a-line-without-fixes-promises-none', JSON.stringify(words));
    await shot('6-default-says-why');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);

    // 3. IN USE
    if (WIN) {
        user = spawn(php(USED), ['600000'], { stdio: 'ignore', windowsHide: true });
        await sleep(1000);
        await click(cdp, button('php', USED));
        const refusal = `[data-php-refusal="${USED}"]`;
        await waitFor(cdp, [(listed, why) => !document.querySelector(listed) || Boolean(document.querySelector(why)), row('php', USED), refusal], 60_000);
        const why = await cdp.evaluate((sel) => document.querySelector(sel)?.textContent ?? null, refusal);
        note(`in use: ${why === null ? 'Windows let the folder go' : `it stayed, and the page says: ${why}`}`);
        check(why === null ? !existsSync(php(USED)) : /still uses its files/.test(why) && existsSync(php(USED)), '3a-in-use-ends-in-gone-or-in-why');
        await shot('5-in-use');
        user.kill();
        user = null;
        await sleep(1000);
    }
    cdp.close();
    cdp = null;
    await stop(app);
    app = null;

    // 4. AFTER A CRASH
    mkdirSync(join(phpRoot, '.removing-0a1b2c3d', 'opcache'), { recursive: true });
    writeFileSync(join(phpRoot, '.removing-0a1b2c3d', 'opcache', 'left.bin'), 'x');
    app = launch();
    cdp = await open();
    for (const end = Date.now() + 120_000; asides().length > 0 && Date.now() < end;) await sleep(500);
    check(asides().length === 0, '4a-what-an-earlier-run-left-is-gone', asides().join(' '));
    check(existsSync(php(KEPT)), '4b-the-version-beside-it-is-not-touched');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('error'); } catch { /* gone */ }
} finally {
    if (user) user.kill();
    if (cdp) cdp.close();
    if (app) await stop(app);
    for (const p of problems) check(false, 'ended-what-it-started', p);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-remove=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
process.exit(failures.length === 0 ? 0 : 1);
