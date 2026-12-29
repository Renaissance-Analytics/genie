#!/usr/bin/env node
/**
 * WHAT THE TOOLCHAIN OFFERS, IN THE REAL APP (Tynn #1239, #1241). The app and its genie-host on a home of their own, on a test
 * machine whose tools are the row's: each says the version the row wrote for it. The newest versions of Composer, npm and Cargo are
 * read from their vendors, by the host and by this row; the package manager's row for Git (and Docker Desktop) is the row's too.
 *
 *   1. .NET 10.0.405 of the machine's own, Genie has 10.0.402: no install button, "Up to date"; the details offer nothing below it.
 *   2. Ruby 4.0.1, Genie has a newer 4.0: "Install Genie's ...", by name.
 *   3. Composer and Cargo behind: "Update to <the newest>". npm at the newest: "Up to date".
 *   4. Git, which nobody can say the newest of: "Could not look for newer versions" and Check now. Then the package manager knows one: a real
 *      click on Check now, and the button is "Update to 2.99.0".
 *   5. Windows: Docker 29.9.3 inside Docker Desktop 4.51.0, the newest: "Up to date".
 *   6. No button anywhere on the page says only "Update".
 *   0. Before all of that (Tynn #1522): from the first drawing of the cards to 5 s later no card moves, and none does when the host
 *      sends word of something else.
 *
 *   node scripts/toolchain-offers-cdp.mjs [out-dir]
 *   node scripts/toolchain-offers-cdp.mjs [out-dir] --still     part 0 alone, with the machine's own tools, at 1440, 1050 and 480, each from a fresh start
 *
 * One picture of each state. Prints a PASS/FAIL line per check, then `### toolchain-offers=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { movesInWords, readStill, watchStill } from './cdp-still.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

if (process.env.GENIE_TEST_MACHINE !== '1' && !['genie'].includes(process.env.USERNAME ?? process.env.USER ?? '')) {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}

const PORT = Number(process.env.TOOLCHAIN_OFFERS_CDP_PORT ?? 9483);
const WIN = process.platform === 'win32';
const OS = WIN ? 'windows' : 'linux';
const STILL = process.argv.includes('--still');
const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join('ci-out', 'toolchain-offers');
const RUN_BEGAN = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const failures = [];
const note = (line) => console.log(`  ${line}`);
const check = (ok, name, detail = '') => { console.log(`### toolchain-offers ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// The page's full bridge as window.genieTest (preload.ts: --genie-page-probe), as the other *-cdp rows have it.
process.env.GENIE_PAGE_PROBE ??= '1';
const root = mkdtempSync(join(tmpdir(), 'toolchain-offers-'));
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
    // This machine's own tools, as the row makes them, come first.
    PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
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

// THIS MACHINE'S TOOLS. Each prints `<name>-<argument>.txt` when one of its arguments has such a file, else `<name>.txt`, else fails.
const bin = join(root, 'bin');
mkdirSync(bin, { recursive: true });
const says = (name, text) => writeFileSync(join(bin, `${name}.txt`), text);
let built = null;
function tool(name) {
    if (!WIN) {
        writeFileSync(join(bin, name), `#!/bin/sh\nfor a in "$@"; do [ -f '${bin}/${name}-'"$a.txt" ] && exec cat '${bin}/${name}-'"$a.txt"; done\n[ -f '${bin}/${name}.txt' ] && exec cat '${bin}/${name}.txt'\nexit 1\n`);
        chmodSync(join(bin, name), 0o755);
        return;
    }
    // npm and composer are batch files on Windows; Genie starts them through cmd.exe.
    if (name === 'npm' || name === 'composer') { writeFileSync(join(bin, `${name}.cmd`), `@type "%~dp0${name}.txt"\r\n`); return; }
    if (built === null) {
        built = join(root, 'tool.exe');
        writeFileSync(join(root, 'tool.cs'), `using System; using System.IO;
class P { static int Main(string[] args) {
  string self = System.Reflection.Assembly.GetExecutingAssembly().Location; string stem = self.Substring(0, self.Length - 4);
  foreach (string a in args) { string f = stem + "-" + a + ".txt"; try { if (File.Exists(f)) { Console.Out.Write(File.ReadAllText(f)); return 0; } } catch { } }
  if (!File.Exists(stem + ".txt")) return 1;
  Console.Out.Write(File.ReadAllText(stem + ".txt")); return 0;
} }`);
        execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${built}`, join(root, 'tool.cs')], { stdio: 'inherit' });
    }
    copyFileSync(built, join(bin, `${name}.exe`));
}

// What the vendors say now: the page must name these.
const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r; };
const newest = {
    composer: (await (await get('https://getcomposer.org/versions')).json()).stable[0].version,
    npm: (await (await get('https://registry.npmjs.org/npm/latest')).json()).version,
    cargo: /^\[pkg\.rustc\]\s*version = "([0-9.]+)/m.exec(await (await get('https://static.rust-lang.org/dist/channel-rust-stable.toml')).text())?.[1],
};
note(`the vendors say: ${JSON.stringify(newest)}`);

if (!STILL) for (const name of ['dotnet', 'ruby', 'git', 'composer', 'npm', 'cargo', ...(WIN ? ['docker', 'winget'] : ['apt-get', 'apt-cache'])]) tool(name);
says('dotnet', '10.0.405\n');
says('ruby', 'ruby 4.0.1 (2026-01-01 revision 0) [x86_64]\n');
says('git', 'git version 2.56.0\n');
says('composer', 'Composer version 2.0.0 2020-10-24 09:46:02\n');
says('npm', `${newest.npm}\n`);
says('cargo', 'cargo 1.90.0 (840b83a10 2025-07-30)\n');
if (WIN) {
    says('docker', 'Docker version 29.9.3, build 0000000\n');
    says('winget', 'v1.9.25200\n');
    says('winget-Docker.DockerDesktop', 'Name Id Version Source\r\n----------------------\r\nDocker Desktop Docker.DockerDesktop 4.51.0 winget\r\n');
    says('winget-Git.Git', 'An unexpected error occurred while executing the command:\r\n0x80072ee7 : unknown error\r\n');
} else {
    says('apt-get', 'apt 2.7.14 (amd64)\n');
}
// Until then the package manager gives no answer about Git: apt-cache fails, winget says an error. One that says it did not install
// this Git is another card, with nothing to press (Tynn #984): toolchain-versions-cdp.mjs 4i looks at that one.
const gitIsKnown = () => (WIN
    ? says('winget-Git.Git', 'Name Id Version Available Source\r\n--------------------------------\r\nGit Git.Git 2.56.0 2.99.0 winget\r\n')
    : says('apt-cache-git', 'git:\n  Installed: 1:2.56.0-1\n  Candidate: 1:2.99.0-1\n'));

async function open(width = 1440, height = 900) {
    const c = await Cdp.connect();
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-route]'))`, 90_000))) throw new Error('the app did not come up');
    await closeWhatsNew((expression) => c.evaluate(expression));
    await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // The window has taken the size before the page is looked at: a resize moves everything, and is not what this looks for.
    await sleep(1_500);
    await watchStill(c, { card: ['[data-surface="toolchain"] [data-tool-card]', 'data-tool-card'], toolbar: ['[data-toolchain-actions] button[aria-label]', 'aria-label'], fix: ['[data-action="toolchain-fix-all"]', 'data-action'] }, '[data-toolchain-main]');
    await c.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-surface="toolchain"] [data-tool-card="git"]'))`, 180_000, 100))) throw new Error('the Toolchain never drew its cards');
    return c;
}
/** One card in the middle of the window, then the picture. */
async function shot(name, key = null) {
    if (key) { await cdp.evaluate((of) => { document.querySelector(`[data-tool-card="${of}"]`)?.scrollIntoView({ block: 'center' }); }, key); await sleep(300); }
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!s.result?.data) { check(false, `picture-${name}`); return; }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(s.result.data, 'base64'));
    note(`picture: ${join(OUT, `${OS}-${name}.png`)}`);
}
/** What a card says, and the words on its buttons (the card's own title button apart). */
const card = (key) => cdp.evaluate((of) => {
    const el = document.querySelector(`[data-tool-card="${of}"]`);
    if (!el) return null;
    const buttons = [...el.querySelectorAll('button:not([data-select-tool])')].map((b) => b.textContent.trim());
    return { state: el.dataset.cardState, words: el.textContent.replace(/\s+/g, ' ').trim(), buttons };
}, key);
const say = (c) => (c === null ? 'no card' : `${c.state}: ${c.words} [${c.buttons.join(' | ')}]`);

/** Part 0, on a page that was just opened. */
async function still(as) {
    if (STILL) await shot(`${as}-1-first-drawing`);
    const came = await readStill(cdp, 'card');
    await sleep(Math.max(0, came.first + 5_500 - came.now));
    const seen = await readStill(cdp, 'card');
    check(seen.things > 5 && movesInWords(seen.moves, 'card') === '', `0a-no-card-moves-in-the-5-s-after-the-first-drawing-${as}`, movesInWords(seen.moves, 'card') || `${seen.things} cards, watched ${seen.now - came.first} ms`);
    check(movesInWords(seen.moves, 'toolbar') === '', `0a2-nor-a-button-of-the-header-${as}`, movesInWords(seen.moves, 'toolbar'));
    if (STILL) await shot(`${as}-2-five-seconds-later`);
    // Any change on the host is sent to the window as a new picture of the whole: here a setting that nothing on this page shows.
    const told = await cdp.evaluate(() => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'dnd_question_sound', value: true }).then(() => 'ok', (e) => String(e)));
    await sleep(2_000);
    const after = (await readStill(cdp, 'card')).moves.slice(seen.moves.length);
    check(told === 'ok' && movesInWords(after, 'card') === '', `0b-and-none-when-the-host-sends-word-of-something-else-${as}`, told === 'ok' ? movesInWords(after, 'card') : told);
    if (!STILL) return;
    await shot(`${as}-3-after-word-from-the-host`);
    // A CHECK FOR UPDATES, from the press to its end: the header has other buttons meanwhile, and the cards say what they are at.
    const from = (await readStill(cdp, 'card')).moves.length;
    const height = () => cdp.evaluate(`Math.round(document.querySelector('[data-toolchain-toolbar]')?.getBoundingClientRect().height ?? 0)`);
    const before = await height();
    check(await click(cdp, '[data-action="toolchain-check-updates"]') && await waitFor(cdp, `Boolean(document.querySelector('[data-action="toolchain-check-stop"]'))`, 20_000, 50), `0c-a-check-for-updates-runs-${as}`);
    const during = await height();
    await shot(`${as}-4-while-it-checks`);
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-action="toolchain-check-updates"]:not([disabled])'))`, 240_000, 100), `0d-and-ends-${as}`);
    await sleep(1_500);
    const ended = (await readStill(cdp, 'card')).moves.slice(from), heights = [before, during, await height()];
    check(new Set(heights).size === 1, `0e-the-header-keeps-its-height-${as}`, heights.join(' '));
    check(['toolbar', 'fix'].every((of) => movesInWords(ended, of) === ''), `0f-and-its-buttons-their-places-${as}`, ['toolbar', 'fix'].map((of) => movesInWords(ended, of)).filter(Boolean).join(' | '));
    check(movesInWords(ended, 'card') === '', `0g-no-card-moves-from-the-press-to-the-end-${as}`, movesInWords(ended, 'card'));
    await shot(`${as}-5-the-check-has-ended`);
}

let app = launch();
let cdp = null;
async function stillAtEachWidth() {
    for (const [width, height, as] of [[1440, 900, 'wide'], [1050, 800, '1050'], [480, 900, '480']]) {
        if (cdp) { cdp.close(); await stop(app); app = launch(); }
        cdp = await open(width, height);
        await still(as);
    }
}
async function offers() {
    cdp = await open();
    await still('wide');
    const dotnet = await card('dotnet');
    check(dotnet?.state === 'ok' && /10\.0\.405/.test(dotnet.words) && /Up to date/.test(dotnet.words) && !dotnet.buttons.some((b) => /Install|Update/.test(b)), '1a-dotnet-newer-than-genie-s-has-no-install-button', say(dotnet));
    await shot('1-dotnet-up-to-date', 'dotnet');
    const ruby = await card('ruby');
    check(ruby?.state === 'update' && ruby.buttons.some((b) => /^Install Genie's 4\.0\.\d+$/.test(b)), '2a-ruby-behind-genie-s-is-offered-it-by-name', say(ruby));
    await shot('2-ruby-behind', 'ruby');
    for (const key of ['composer', 'cargo']) {
        const c = await card(key);
        check(c?.buttons.includes(`Update to ${newest[key]}`), `3a-${key}-behind-names-the-newest`, say(c));
        await shot(`3-${key}-behind`, key);
    }
    const npm = await card('npm');
    check(npm?.state === 'ok' && /Up to date/.test(npm.words) && !npm.buttons.some((b) => /Update|Check/.test(b)), '3b-npm-at-the-newest-is-up-to-date', say(npm));
    await shot('4-npm-up-to-date', 'npm');
    const git = await card('git');
    check(/Could not look for newer versions/.test(git?.words ?? '') && git.buttons.join() === 'Check now', '4a-git-not-known-says-so-with-check-now', say(git));
    await shot('5-git-not-known', 'git');
    gitIsKnown();
    check(await click(cdp, '[data-tool-card="git"] [data-action="toolchain-check-tool"]'), '4b-check-now-clicked-with-the-mouse');
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-tool-card="git"] [data-action="toolchain-update"][data-version="2.99.0"]'))`, 60_000), '4c-then-it-offers-the-version-it-found', say(await card('git')));
    await shot('6-git-known', 'git');
    if (WIN) {
        const docker = await card('docker');
        check(/29\.9\.3/.test(docker?.words ?? '') && /Up to date/.test(docker.words) && docker.buttons.length === 0, '5a-docker-desktop-at-the-newest-is-up-to-date', say(docker));
        await shot('7-docker-up-to-date', 'docker');
    }
    const bare = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-surface="toolchain"] button')].map((b) => b.textContent.trim()).filter((w) => w === 'Update'))`));
    check(bare.length === 0, '6a-no-button-says-only-update', `${bare.length}`);
    // The details of .NET last: Genie's other lines are there, nothing below 10.0.405 on its own.
    check(await click(cdp, '[data-tool-card="dotnet"] [data-open-panel="dotnet"]') && await waitFor(cdp, `Boolean(document.querySelector('[data-toolchain-panel="dotnet"]'))`, 10_000), '1b-its-details-open');
    const offered = await cdp.evaluate(`document.querySelector('[data-toolchain-panel="dotnet"] [data-dotnet-install]')?.dataset.dotnetInstall ?? null`);
    check(offered !== null && !offered.startsWith('10.0.'), '1c-the-details-offer-nothing-below-it-on-its-line', String(offered));
    await shot('8-dotnet-details');
}
try {
    if (STILL) await stillAtEachWidth(); else await offers();
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('error'); } catch { /* gone */ }
} finally {
    if (cdp) cdp.close();
    await stop(app);
    for (const p of problems) check(false, 'ended-what-it-started', p);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-offers=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
process.exit(failures.length === 0 ? 0 : 1);
