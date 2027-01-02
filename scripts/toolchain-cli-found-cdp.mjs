#!/usr/bin/env node
/**
 * AN AGENT CLI THAT IS NOT THERE, ONE THAT DOES NOT RUN, AND ONE INSTALLED WHILE GENIE RUNS, in the real app and its own genie-host
 * (a customer's Claude Code "keeps showing as not installed", 2026-12-23), with real clicks on a test machine:
 *
 *   1. No `claude` anywhere, and a `codex` that ends with an error: the list at the top and each card say the same of both.
 *   2. `claude` is then installed: on Windows into a folder only the machine's saved PATH names (as npm does), elsewhere as a
 *      script of the person's in ~/.local/bin, which Genie's PATH lacks. "Check for updates" finds it, with no restart of Genie.
 *   3. An agent that could not start for want of it then starts from its Start button, with Genie's MCP server, and answers. The
 *      stand-in is scripts/stub-claude-cli-1067.mjs: a session of it speaks the real CLI's protocol.
 *   4. Not on Windows: its own installer then puts its copy there, a link to a version folder, and that one is found.
 *      On Windows: a program in npm's own folder, with no command for it on PATH, is found (Tynn #1229).
 *   5. Codex is there and does not answer: "did not answer in time" with Check again, never "Not installed" or Repair; it
 *      answers after that, and Check again finds its version (Tynn #1229).
 *   6. Codex is there and this computer will not open it (a link that leads to itself): the card, the list and Settings,
 *      Providers say it could not be checked, with why and Check now, and offer no install. It is then a slow program: "Check now"
 *      works from the press, and ends in its version (Tynn #1259).
 *
 *   7. Claude Code is there and does not run at all (Tynn #1525): its agent's card says so and offers Repair, where it offered Try
 *      again. Pressed on Linux, where the vendor's installer can be stood in for: it repairs, and the agent starts by itself.
 *
 * Settings, Providers is the first page opened: it asks for the check itself and says so, where it stayed two grey bars.
 *
 * In state 1 VS Code and Claude desktop each keep a Claude Code of their own: the card names them, and neither is run.
 *
 *   node scripts/toolchain-cli-found-cdp.mjs [out-dir]
 *
 * One picture of each state. Prints a PASS/FAIL line per check, then `### toolchain-cli-found=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { program, shim } from './stand-in-program.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:https';
import { endOwnRun } from './end-own-tree.mjs';
import { cpSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.GENIE_TEST_MACHINE !== '1' && !['genie'].includes(process.env.USERNAME ?? process.env.USER ?? '')) {
    console.error('refusing: this starts Electron and writes the saved PATH; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}

const PORT = Number(process.env.TOOLCHAIN_CLI_FOUND_CDP_PORT ?? 9484);
const WIN = process.platform === 'win32';
const OS = WIN ? 'windows' : 'linux';
const OUT = process.argv[2] ?? join('ci-out', 'toolchain-cli-found');
const RUN_BEGAN = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const failures = [];
const note = (line) => console.log(`  ${line}`);
const check = (ok, name, detail = '') => { console.log(`### toolchain-cli-found ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// The page's full bridge as window.genieTest (preload.ts: --genie-page-probe), as the other *-cdp rows have it.
process.env.GENIE_PAGE_PROBE ??= '1';
const root = mkdtempSync(join(tmpdir(), 'toolchain-cli-found-'));
const home = join(root, 'home');
const roaming = join(home, 'AppData', 'Roaming');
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
const VERSION = '2.1.300';
const INSTALLED = '2.1.301';
/** Claude Code of this version at `dir/name`: npm's shim on Windows, a script elsewhere, over the stand-in in a folder of its own. Answers its state folder. */
function claudeAt(dir, name, version) {
    const own = join(root, `claude-${version}`), state = join(own, 'state');
    mkdirSync(state, { recursive: true });
    copyFileSync(resolve('scripts/stub-claude-cli-1067.mjs'), join(own, 'cli.mjs'));
    writeFileSync(join(state, 'version.txt'), version);
    writeFileSync(join(state, 'had-a-turn'), '1'); // its first turn is not the long one
    mkdirSync(dir, { recursive: true });
    if (WIN) {
        const inPackage = join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
        mkdirSync(inPackage, { recursive: true });
        writeFileSync(join(inPackage, 'cli.js'), `import(${JSON.stringify(pathToFileURL(join(own, 'cli.mjs')).href)});`);
        writeFileSync(join(dir, `${name}.cmd`), shim('node_modules\\@anthropic-ai\\claude-code\\cli.js'));
    } else {
        writeFileSync(join(dir, name), `#!/bin/sh\nexec "${process.execPath}" "${join(own, 'cli.mjs')}" "$@"\n`);
        chmodSync(join(dir, name), 0o755);
    }
    return state;
}
/** Claude Code at `dir/claude` that ends with an error whatever it is asked, as a damaged one does. */
function brokenClaudeAt(dir) {
    claudeAt(dir, 'claude', '2.1.297');
    if (WIN) writeFileSync(join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'), 'process.exit(1);');
    else writeFileSync(join(dir, 'claude'), BROKEN_SCRIPT, { mode: 0o755 });
}
const BROKEN_SCRIPT = '#!/bin/sh' + String.fromCharCode(10) + 'exit 1' + String.fromCharCode(10);
const readOr = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const broken = join(root, 'broken');
program(broken, 'codex', `console.error('codex: this copy is damaged'); process.exit(1);`);
// The copies VS Code and Claude desktop keep for themselves: each writes a file when it is run, which none may be.
const ownRan = join(root, 'an-own-copy-was-run');
for (const dir of [
    join(home, '.vscode', 'extensions', `anthropic.claude-code-2.1.299-${process.platform}-${process.arch}`, 'resources', 'native-binary'),
    // `<version>/<build id>`, in the data folder the real app uses today (Tynn #1531: measured 2026-12-29).
    join(...(WIN ? [home, 'AppData', 'Local', 'Claude-Data', 'claude_pzs8sxrjxfjjc'] : [home, '.config', 'Claude']), 'claude-code', '2.1.298', 'ed9c665a03a0'),
]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, WIN ? 'claude.exe' : 'claude'), `#!/bin/sh\necho run >> "${ownRan}"\n`, { mode: 0o755 });
}
// The machine's own PATH without a folder that has either CLI, and the damaged Codex.
const folders = (Object.entries(process.env).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '').split(delimiter)
    .filter((dir) => dir && !['claude', 'codex'].some((name) => ['', '.exe', '.cmd'].some((end) => existsSync(join(dir, `${name}${end}`)))));
for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
env.PATH = [broken, ...folders].join(delimiter);
note(`left out of the PATH, as a CLI is in it: ${(process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter((dir) => dir && !folders.includes(dir)).join(' ') || 'none'}`);
// A workspace with a Claude agent, as a person's machine has it.
const workspace = join(root, 'workspace');
mkdirSync(workspace);
execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
const AGENT = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'agents.json'), 'utf8')).find((a) => a.provider === 'claude').id;
const powershell = (command, vars = {}) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', env: { ...process.env, ...vars } }).trim();
const electron = createRequire(import.meta.url)('electron');

/**
 * Windows: the vendor's own copy, an .exe as the real one is, is damaged in its place, and claude.ai, which is this machine, hands over an
 * installer that puts a good one there.
 */
let installer = null;
const asked = [];
async function windowsInstallerStandIn(pfx) {
    const good = join(root, 'claude-good');
    claudeAt(join(root, 'claude-good-npm'), 'claude', INSTALLED);
    mkdirSync(good, { recursive: true });
    writeFileSync(join(good, 'node-path.txt'), process.execPath);
    writeFileSync(join(good, 'stub-claude-cli-1067.mjs'), `await import(${JSON.stringify(pathToFileURL(join(root, `claude-${INSTALLED}`, 'cli.mjs')).href)});\n`);
    execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', `/out:${join(good, 'claude.exe')}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { stdio: 'pipe', timeout: 120_000, windowsHide: true });
    const to = join(home, '.local', 'bin');
    const script = `Start-Sleep 4; New-Item -ItemType Directory -Force '${to}' | Out-Null; Copy-Item '${join(good, '*')}' '${to}' -Force`;
    installer = createServer({ pfx: readFileSync(pfx), passphrase: 'stand-in' }, (req, res) => { asked.push(`${req.headers.host}${req.url}`); res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end(script); });
    await new Promise((done, failed) => { installer.once('error', failed); installer.listen(443, '127.0.0.1', done); });
    // The one from step 4, any program that prints a version, goes: the damaged one is the vendor's own, in its own place.
    rmSync(join(roaming, 'npm', 'node_modules', '@anthropic-ai'), { recursive: true, force: true });
    cpSync(good, to, { recursive: true });
    writeFileSync(join(to, 'stub-claude-cli-1067.mjs'), 'process.exit(1);');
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

async function open() {
    const c = await Cdp.connect();
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-route]'))`, 90_000))) throw new Error('the app did not come up');
    await closeWhatsNew((expression) => c.evaluate(expression));
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    // Settings, Providers first: nobody has opened the Toolchain, and it still says what is installed (Tynn #1259).
    await c.evaluate(`window.location.hash = '#genie://settings/providers'; true`);
    const checking = await waitFor(c, `document.querySelector('[data-tool-scan="checking"]') !== null`, 15_000, 50);
    if (checking) await part(c, '[data-settings-providers]', '10-providers-checking');
    const told = await waitFor(c, `Boolean(document.querySelector('[data-provider="claude"]') && document.querySelector('[data-provider="codex"]'))`, 180_000, 500);
    check(checking && told, '0a-providers-opened-first-checks-by-itself', JSON.stringify({ checking, told }));
    await c.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    if (!(await waitFor(c, `Boolean(document.querySelector('[data-surface="toolchain"] [data-tool-card="claude-code"]'))`, 180_000, 500))) throw new Error('the Toolchain never drew its cards');
    return c;
}
/** One part of the page, so that a picture has one state in it. */
async function part(c, selector, name) {
    const clip = await c.evaluate((sel) => {
        const el = document.querySelector(sel);
        el?.scrollIntoView({ block: 'center' });
        const r = el?.getBoundingClientRect();
        return r ? { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16, scale: 2 } : null;
    }, selector);
    const s = clip === null ? null : await c.send('Page.captureScreenshot', { format: 'png', clip });
    if (!s?.result?.data) { check(false, `picture-${name}`); return; }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(s.result.data, 'base64'));
    note(`picture: ${join(OUT, `${OS}-${name}.png`)}`);
}
async function shot(name) {
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!s.result?.data) { check(false, `picture-${name}`); return; }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(s.result.data, 'base64'));
    note(`picture: ${join(OUT, `${OS}-${name}.png`)}`);
}

/** What the list at the top and the card say of one CLI. */
const says = (key) => cdp.evaluate((k) => {
    const inList = document.querySelector(`[data-problem="${k}"]`), card = document.querySelector(`[data-tool-card="${k}"]`);
    return { list: inList?.textContent ?? null, listButton: inList?.querySelector('button')?.textContent.trim() ?? null, card: card?.textContent ?? null, cardButton: card?.querySelector('[data-card-primary] button, button[data-card-primary]')?.textContent.trim() ?? null };
}, key);

/** The agent's page: what it says of its state, and whether its session runs. */
const agentSays = () => cdp.evaluate((id) => window.genieTest.agentDetail(id).then((d) => ({
    running: d?.session?.running === true && d.session.starting === false, refusal: d?.refusal ?? null,
    diagnosis: document.querySelector('[data-diagnosis-fault]')?.textContent ?? null, refused: document.querySelector('[data-start-refusal]')?.textContent ?? null,
    // The card of a start that failed: its words, and the label of its one button.
    card: document.querySelector('[data-start-words]')?.textContent ?? null, fix: document.querySelector('[data-action="start-fix"]')?.textContent ?? null,
    // The header, the chat's line and the notices: everything here that names a state.
    bar: document.querySelector('[data-pill]')?.textContent ?? null, chat: document.querySelector('[data-chat-context]')?.textContent ?? null,
    toasts: [...document.querySelectorAll('[data-alert-toast]')].map((t) => t.textContent),
    canStart: Boolean(document.querySelector('[data-top-bar] [data-action="start"], [data-agent-row] [data-action="restart"]')) })), AGENT);
/** Start, or Restart on an agent whose last start failed: the bar has the one, the row under it the other. */
const pressStart = () => click(cdp, '[data-top-bar] [data-action="start"], [data-agent-row] [data-action="restart"]');
/** The page as it is now, wide and at the two narrow widths; then as it was. */
async function inThreeWidths(name) {
    for (const [as, width, height] of [['wide', 1440, 900], ['1050', 1050, 800], ['480', 480, 900]]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(700);
        await shot(`${name}-${as}`);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
}
const goTo = (hash) => cdp.evaluate((to) => { window.location.hash = to; return true; }, hash);
async function agentUntil(yes, ms) {
    let said = await agentSays();
    for (const end = Date.now() + ms; !yes(said) && Date.now() < end; said = await agentSays()) await sleep(500);
    return said;
}

let app = launch();
let cdp = null;
let saved = null;
try {
    cdp = await open();

    // 1. NOT THERE, AND NOT RUNNING
    const measured = await waitFor(cdp, `Boolean(document.querySelector('[data-problem="claude-code"]') && document.querySelector('[data-problem="codex"]'))`, 90_000);
    check(measured, '1a-both-are-in-the-list-at-the-top');
    const claude = await says('claude-code'), codex = await says('codex');
    check(/Claude Code isn't installed/.test(claude.list ?? '') && claude.listButton === 'Install', '1b-the-list-says-claude-is-not-installed', JSON.stringify(claude));
    check(/Not installed/.test(claude.card ?? '') && !/does not run/.test(claude.card ?? '') && claude.cardButton === 'Install', '1c-its-card-says-the-same');
    check(/Codex can't run/.test(codex.list ?? '') && codex.listButton === 'Repair', '1d-the-list-says-codex-does-not-run', JSON.stringify(codex));
    check(/Installed, does not run/.test(codex.card ?? '') && !/Not installed/.test(codex.card ?? '') && codex.cardButton === 'Repair', '1e-its-card-says-the-same');
    const OWN = 'Claude desktop and VS Code keep their own copies; Genie needs Claude Code itself.';
    check((claude.list ?? '').includes(OWN) && (claude.card ?? '').includes(OWN), '1j-both-name-the-apps-with-their-own-copy');
    check(!(codex.card ?? '').includes('own cop') && !existsSync(ownRan), '1k-codex-has-no-such-words-and-no-own-copy-was-run');
    await shot('1-list-and-cards');
    await cdp.evaluate(() => { document.querySelector('[data-tool-card="claude-code"]')?.scrollIntoView({ block: 'center' }); return true; });
    await sleep(400);
    await shot('2-the-two-cards');
    await part(cdp, '[data-tool-card="claude-code"]', '11-card-not-installed');

    // What the other two places say of the same two: the tool's own panel, and the Providers page.
    const panelOf = async (key) => {
        await click(cdp, `[data-select-tool="${key}"]`);
        await waitFor(cdp, [(k) => Boolean(document.querySelector(`[data-toolchain-panel="${k}"]`)), key], 15_000);
        const text = await cdp.evaluate((k) => document.querySelector(`[data-toolchain-panel="${k}"]`)?.textContent ?? '', key);
        await shot(`7-panel-${key}`);
        await click(cdp, '[data-panel-close]');
        return text;
    };
    const codexPanel = await panelOf('codex'), claudePanel = await panelOf('claude-code');
    check(codexPanel.includes('Codex is on this machine.') && claudePanel.includes('Claude Code is not on this machine.'), '1l-their-panels-agree', JSON.stringify({ codexPanel, claudePanel }).slice(0, 600));
    await goTo('#genie://settings/providers');
    await waitFor(cdp, `Boolean(document.querySelector('[data-provider="codex"]'))`, 30_000);
    const row = (p) => cdp.evaluate((k) => document.querySelector(`[data-provider="${k}"]`)?.textContent ?? '', p);
    // The page asks again for the one that was not there, and says "checking" meanwhile: what it ends in is what is read.
    await waitFor(cdp, `document.querySelector('[data-provider="codex"]') !== null && document.querySelector('[data-settings-providers] [data-provider-checking]') === null`, 60_000);
    const codexRow = await row('codex'), claudeRow = await row('claude');
    check(/installed/.test(codexRow) && !/not installed/.test(codexRow) && /not installed/.test(claudeRow), '1m-the-providers-page-agrees', JSON.stringify({ codexRow, claudeRow }));
    await shot('8-providers-page');

    // Its agent cannot start, and says why.
    await goTo(`#genie://agent/${AGENT}?tab=stream`);
    await agentUntil((s) => s.canStart, 30_000);
    check(await pressStart(), '1f-start-pressed-without-the-cli');
    const without = await agentUntil((s) => s.card !== null, 60_000);
    check(!without.running && /^Claude Code is not installed on this computer/.test(without.card ?? ''), '1g-the-agent-says-it-is-not-installed', JSON.stringify(without));
    // The page draws the card and the notice one after the other, so a look between the two finds the card alone.
    const cardAt = Date.now(), noticed = await agentUntil((s) => s.toasts.length > 0, 5_000);
    check(noticed.toasts.length === 1 && noticed.toasts[0].includes(`Broken: ${without.card}`), '1i-the-notice-gives-the-same-reason', `${Date.now() - cardAt} ms after the card ${JSON.stringify(noticed.toasts)}`);
    check(without.fix === 'Install Claude Code', '1h-and-offers-to-install-it', without.fix ?? 'no button');
    await shot('3-agent-without-the-cli');

    // 1b. THERE, AND IT DOES NOT RUN AT ALL (Tynn #1525): Try again could only fail again. Its reason, and Repair.
    brokenClaudeAt(broken);
    check(await pressStart(), '1n-start-pressed-with-one-that-does-not-run');
    const REPAIR = 'Repair Claude Code';
    const damaged = await agentUntil((s) => s.fix === REPAIR, 90_000);
    check(!damaged.running && damaged.fix === REPAIR && /^Claude Code is installed but does not run: /.test(damaged.card ?? ''), '1o-the-agent-says-it-does-not-run-and-offers-repair', JSON.stringify(damaged));
    await inThreeWidths('17-agent-cli-does-not-run');
    rmSync(join(broken, WIN ? 'claude.cmd' : 'claude'));
    if (WIN) rmSync(join(broken, 'node_modules'), { recursive: true, force: true });
    await goTo('#genie://settings/toolchain');
    await waitFor(cdp, `Boolean(document.querySelector('[data-surface="toolchain"] [data-tool-card="claude-code"]'))`, 30_000);

    // 2. INSTALLED WHILE GENIE RUNS
    const bin = WIN ? join(root, 'npm') : join(home, '.local', 'bin');
    const state = claudeAt(bin, 'claude', VERSION);
    if (WIN) {
        saved = powershell("[Environment]::GetEnvironmentVariable('Path','User')");
        powershell("[Environment]::SetEnvironmentVariable('Path', ([Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:ADD), 'User')", { ADD: bin });
        note(powershell("foreach ($hive in 'HKCU:\\Environment', 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment') { $key = Get-Item $hive; \"$hive $($key.GetValueKind('Path')): $($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))\" }").replace(/\r?\n/g, '\n  '));
        await sleep(6_000); // the saved PATH is read at most every 5 s
    }
    const host = hostPid();
    check(await click(cdp, '[data-action="toolchain-check-updates"]'), '2a-check-for-updates-clicked');
    const found = await waitFor(cdp, [(version) => document.querySelector('[data-tool-card="claude-code"]')?.textContent.includes(version) === true, VERSION], 120_000);
    const after = await says('claude-code');
    check(found && !/isn't installed/.test(after.list ?? '') && !/Not installed/.test(after.card ?? ''), '2b-it-is-found', JSON.stringify(after));
    check(host !== null && hostPid() === host, '2c-by-the-same-genie-host');
    await cdp.evaluate(() => { document.querySelector('[data-tool-card="claude-code"]')?.scrollIntoView({ block: 'center' }); return true; });
    await sleep(400);
    await shot('4-found');

    // 3. ITS AGENT STARTS, WITH NO RESTART OF GENIE
    await goTo(`#genie://agent/${AGENT}?tab=stream`);
    const ready = await agentUntil((s) => s.canStart && s.diagnosis === null && s.card === null, 30_000);
    check(ready.canStart && !ready.running && !/not installed|Broken/i.test(JSON.stringify(ready)), '3a-the-agent-no-longer-says-not-installed', JSON.stringify(ready));
    if (!ready.running) check(await pressStart(), '3b-start-pressed');
    const runs = await agentUntil((s) => s.running, 60_000);
    check(runs.running && runs.refused === null, '3c-the-agent-runs', JSON.stringify(runs));
    check(!runs.toasts.some((t) => /Broken/.test(t)), '3c2-no-notice-calls-it-broken', JSON.stringify(runs.toasts));
    const events = () => readOr(join(state, 'events.log'));
    const session = () => events().split('\n').find((line) => / session start /.test(line)) ?? '';
    // The session writes its line once its program is up, a moment after the agent counts as running; its files are there until it ends.
    for (const end = Date.now() + 30_000; session() === '' && Date.now() < end;) await sleep(250);
    note(`the stand-in's session: ${session().slice(0, 900)}`);
    let servers = [];
    try { servers = Object.keys(JSON.parse(readFileSync(/--mcp-config (.+?\.json)/.exec(session())?.[1] ?? '', 'utf8')).mcpServers ?? {}); } catch (error) { note(`its MCP file: ${error.code ?? error.message}`); }
    // The settings its launch carries: the text itself, or a file that holds it. The session keeps what it was given word for word.
    let settings = {};
    try { const given = readFileSync(join(state, 'settings.txt'), 'utf8'); settings = JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8')); } catch (error) { note(`its settings: ${error.code ?? error.message}`); }
    check(servers.includes('genie'), '3d-it-was-given-genies-mcp-server', servers.join(' '));
    check(settings.disableRemoteControl === true, '3d2-and-its-settings-arrive-whole', JSON.stringify(settings));
    await cdp.evaluate((id) => { void window.genieTest.prompt(id, 'Say something.'); return true; }, AGENT);
    let answered = false;
    for (const end = Date.now() + 60_000; !answered && Date.now() < end;) { answered = /(?<!reading )turn 1 ended/.test(events()); if (!answered) await sleep(500); }
    check(answered, '3e-it-answers', answered ? '' : events().slice(-600));
    await sleep(1_000);
    await shot('5-agent-runs');
    check(host !== null && hostPid() === host, '3f-still-the-same-genie-host');

    // 4. AS ITS OWN INSTALLER PUTS IT THERE
    if (!WIN) {
        const versions = join(home, '.local', 'share', 'claude', 'versions');
        claudeAt(versions, INSTALLED, INSTALLED);
        rmSync(join(bin, 'claude'));
        symlinkSync(join(versions, INSTALLED), join(bin, 'claude'));
        await goTo('#genie://settings/toolchain');
        check(await waitFor(cdp, `Boolean(document.querySelector('[data-action="toolchain-check-updates"]'))`) && await click(cdp, '[data-action="toolchain-check-updates"]'), '4a-check-for-updates-clicked');
        const own = await waitFor(cdp, [(version) => document.querySelector('[data-tool-card="claude-code"]')?.textContent.includes(version) === true, INSTALLED], 120_000);
        const now = await says('claude-code');
        check(own && !/isn't installed/.test(now.list ?? '') && !/Not installed/.test(now.card ?? ''), '4b-the-installers-copy-is-found', JSON.stringify(now));
        await shot('6-installers-copy');
    } else {
        // npm's own folder, its command gone from PATH. Any program that prints a version stands in: this Node.
        rmSync(join(bin, 'claude.cmd'));
        const inNpm = join(roaming, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
        mkdirSync(inNpm, { recursive: true });
        copyFileSync(process.execPath, join(inNpm, 'claude.exe'));
        await goTo('#genie://settings/toolchain');
        check(await waitFor(cdp, `Boolean(document.querySelector('[data-action="toolchain-check-updates"]'))`) && await click(cdp, '[data-action="toolchain-check-updates"]'), '4c-check-for-updates-clicked');
        const off = await waitFor(cdp, [(version) => document.querySelector('[data-tool-card="claude-code"]')?.textContent.includes(version) === true, process.versions.node], 120_000);
        check(off, '4d-one-in-npms-folder-and-on-no-path-is-found', JSON.stringify(await says('claude-code')));
    }

    // 5. THERE, AND NO ANSWER (more than a minute is waited for it). The check of step 4 has to be over first, or that one meets it.
    await goTo('#genie://settings/toolchain');
    const idle = `Boolean(document.querySelector('[data-action="toolchain-check-updates"]:not([disabled])'))`;
    const over4 = await waitFor(cdp, idle, 60_000);
    const askedPids = join(root, 'silent-codex.txt');
    program(broken, 'codex', `if (process.argv[2] === '--version') require('node:fs').appendFileSync(${JSON.stringify(askedPids)}, process.pid + ' '); setTimeout(() => {}, 600_000);`);
    check(over4 && await click(cdp, '[data-action="toolchain-check-updates"]'), '5a-check-for-updates-clicked');
    // It holds nobody up (Tynn #1769): the check is over with the others, and its own card goes on alone.
    const pressed5 = Date.now();
    const began5 = await waitFor(cdp, `document.querySelector('[data-action="toolchain-check-stop"]') !== null`, 5_000, 50);
    const over5 = await waitFor(cdp, idle, 60_000), took5 = Date.now() - pressed5, alone = await says('codex');
    check(began5 && over5 && /Still checking/.test(alone.card ?? ''), '5g-the-check-is-over-and-its-card-goes-on-alone', JSON.stringify({ took: took5, card: alone.card }));
    await part(cdp, '[data-tool-card="codex"]', '20-card-still-checking');
    // Pressed again and again it is asked anew, and the run before is ended: they do not pile up.
    const pressAgain = async () => await click(cdp, '[data-action="toolchain-check-updates"]') && await waitFor(cdp, `document.querySelector('[data-action="toolchain-check-stop"]') !== null`, 5_000, 50) && await waitFor(cdp, idle, 60_000);
    const runsOfIt = () => { const all = readOr(askedPids).split(' ').filter(Boolean).map(Number); return { started: all.length, alive: all.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }).length }; };
    let pressed = 1;
    while (pressed < 5 && await pressAgain()) pressed += 1;
    const five = runsOfIt();
    check(pressed === 5 && five.started >= 5 && five.alive <= 1, '5i-five-presses-leave-one-run-of-it', JSON.stringify({ pressed, ...five }));
    // Left alone, the row's own question ends after 20 s and the longer one of its health begins: a press ends that one too.
    let later = five;
    for (const end = Date.now() + 60_000; later.started === five.started && Date.now() < end; later = runsOfIt()) await sleep(500);
    const again = await pressAgain(), six = runsOfIt();
    check(later.started > five.started && again && six.started > later.started && six.alive <= 1, '5j-nor-does-the-health-check-of-it-stay', JSON.stringify({ later, six }));
    await cdp.evaluate(() => { window.__stop1769 = 0; new MutationObserver(() => { if (document.querySelector('[data-action="toolchain-check-stop"]')) window.__stop1769 += 1; }).observe(document.body, { subtree: true, childList: true, attributes: true }); return true; });
    const silent = await waitFor(cdp, `document.querySelector('[data-tool-card="codex"]')?.textContent.includes('did not answer in time') === true`, 180_000, 500);
    const quiet = await says('codex');
    check(silent && quiet.cardButton === 'Check again' && !/Not installed|does not run/i.test(quiet.card ?? ''), '5b-its-card-says-it-did-not-answer', JSON.stringify(quiet));
    check(/Codex did not answer/.test(quiet.list ?? '') && quiet.listButton === 'Check again', '5c-so-does-the-list');
    check(await cdp.evaluate(() => window.__stop1769) === 0 && await waitFor(cdp, idle, 100), '5h-and-its-answer-brings-no-stop-back');
    await cdp.evaluate(() => { document.querySelector('[data-tool-card="codex"]')?.scrollIntoView({ block: 'center' }); return true; });
    await sleep(400);
    await shot('9-did-not-answer');
    program(broken, 'codex', `console.log('codex-cli 0.179.0');`);
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-tool-card="codex"] [data-action="toolchain-check-again"]:not([disabled])'))`, 60_000) && await click(cdp, '[data-tool-card="codex"] [data-action="toolchain-check-again"]'), '5d-check-again-clicked');
    const answers = await waitFor(cdp, `document.querySelector('[data-tool-card="codex"]')?.textContent.includes('0.179.0') === true`, 120_000);
    check(answers, '5e-now-it-answers', JSON.stringify(await says('codex')));
    check(!existsSync(ownRan), '5f-no-own-copy-was-ever-run');

    // 6. THERE, AND THIS COMPUTER WILL NOT OPEN IT (a junction on Windows: it needs no right to be made)
    const barred = join(broken, WIN ? 'codex.cmd' : 'codex');
    rmSync(barred);
    symlinkSync(barred, barred, 'junction');
    check(await waitFor(cdp, idle, 60_000) && await click(cdp, '[data-action="toolchain-check-updates"]'), '6a-check-for-updates-clicked');
    const shut = await waitFor(cdp, `document.querySelector('[data-tool-card="codex"]')?.textContent.includes('Could not check') === true`, 120_000);
    const why = await says('codex');
    check(shut && why.cardButton === 'Check now' && (why.card ?? '').includes(`did not let Genie open ${barred}: it is a link that leads to itself.`) && !/Failed|ELOOP/.test(why.card ?? '') && !/not installed|does not run|Repair/i.test(why.card ?? ''), '6b-its-card-says-it-could-not-be-checked', JSON.stringify(why));
    check(/^Genie could not check Codex/.test(why.list ?? '') && why.listButton === 'Check now', '6c-so-does-the-list');
    // The press of step 5 has ended too, so the picture has the button as the person finds it.
    const since = Date.now();
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-tool-card="codex"] [data-action="toolchain-check-again"]:not([disabled]):not([aria-busy="true"])'))`, 60_000), '6h-check-now-can-be-pressed', `${Date.now() - since} ms`);
    await part(cdp, '[data-tool-card="codex"]', '12-card-could-not-check');
    await part(cdp, '[data-problem="codex"]', '13-list-could-not-check');
    await goTo('#genie://settings/providers');
    const inProviders = await waitFor(cdp, `document.querySelector('[data-provider="codex"]')?.textContent.includes('could not check') === true`, 30_000);
    const codexNow = await row('codex');
    check(inProviders && /Check now/.test(codexNow) && !/not installed|Install/.test(codexNow), '6d-so-does-the-providers-page', codexNow);
    await waitFor(cdp, `Boolean(document.querySelector('[data-action="provider-check-codex"]:not([disabled]):not([aria-busy="true"])'))`, 60_000);
    await part(cdp, '[data-provider="codex"]', '14-providers-could-not-check');
    await goTo('#genie://settings/toolchain');
    // THE PRESS DOES THE WORK, NOT THE PAGE'S OWN CHECK (it asks as it opens): once that is over the program is put right, and it
    // writes down when it is started and how. For 5 s nobody asks its version and the card stays as it was; the first such question comes
    // after the press. Genie starts it for other things too (who is signed in to it), which say nothing of what is installed.
    // Its own check goes through every tool that was not there, one at a time, and shows nothing of it: it gets 20 s, and one that is
    // still going then asks for the version in those 5 s, which fails here.
    const now = '[data-tool-card="codex"] [data-action="toolchain-check-again"]';
    await sleep(20_000);
    const free = await waitFor(cdp, idle, 60_000) && await waitFor(cdp, [(sel) => Boolean(document.querySelector(`${sel}:not([disabled]):not([aria-busy="true"])`)), now], 60_000);
    const startsAt = join(root, 'codex-starts.txt');
    const started = () => { try { return readFileSync(startsAt, 'utf8').split(String.fromCharCode(10)).filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const starts = () => started().filter((x) => x.args.join(' ') === '--version').map((x) => x.at);
    unlinkSync(barred);
    program(broken, 'codex', `require('node:fs').appendFileSync(${JSON.stringify(startsAt)}, JSON.stringify({ at: Date.now(), args: process.argv.slice(2) }) + String.fromCharCode(10)); setTimeout(() => console.log('codex-cli 0.180.0'), 6_000);`);
    await sleep(5_000);
    const left = await says('codex');
    check(free && starts().length === 0 && /Could not check/.test(left.card ?? ''), '6i-nobody-looks-before-the-press', JSON.stringify({ free, starts: started(), card: left.card }));
    const pressedAt = Date.now();
    check(await click(cdp, now), '6e-check-now-clicked');
    check(await waitFor(cdp, [(sel) => document.querySelector(sel)?.getAttribute('aria-busy') === 'true', now], 3_000, 50), '6f-it-works-from-the-press');
    await part(cdp, '[data-tool-card="codex"]', '15-card-checking');
    const open6 = await waitFor(cdp, `document.querySelector('[data-tool-card="codex"]')?.textContent.includes('0.180.0') === true`, 120_000);
    const well = await says('codex');
    check(open6 && !/Could not check|Not installed/i.test(well.card ?? ''), '6g-and-ends-in-its-version', JSON.stringify(well));
    check(starts().length > 0 && starts()[0] >= pressedAt, '6j-the-press-started-it', JSON.stringify(started().map((x) => `${x.at - pressedAt} ms after the press: ${x.args.join(' ')}`)));
    await part(cdp, '[data-tool-card="codex"]', '16-card-installed');

    // 7. DAMAGED UNDER A GENIE THAT LAST SAW IT RUN, AND REPAIRED FROM THE AGENT'S CARD (Tynn #1525). On Linux the vendor's installer comes
    // through `curl`, and the one on this PATH hands over a stand-in of it. On Windows it comes through the system's own PowerShell, whatever
    // PATH says, so there the vendor's address itself is a stand-in: a test machine that points claude.ai at itself and trusts the
    // certificate in GENIE_STAND_IN_INSTALLER (a .pfx) has one. Without it nothing is pressed on Windows, and that is said.
    const pfx = process.env.GENIE_STAND_IN_INSTALLER ?? '';
    if (WIN && pfx === '') note('7 is left out: this machine has no stand-in of the installer (GENIE_STAND_IN_INSTALLER)');
    else {
        if (WIN) await windowsInstallerStandIn(pfx);
        else {
            const copy = join(home, '.local', 'share', 'claude', 'versions', INSTALLED), good = join(root, 'claude-good');
            copyFileSync(copy, good);
            writeFileSync(copy, BROKEN_SCRIPT);
            program(broken, 'curl', `require('node:fs').writeFileSync(process.argv[process.argv.indexOf('-o') + 1], ${JSON.stringify(`sleep 4; cp "${good}" "${copy}"`)});`);
        }
        await goTo(`#genie://agent/${AGENT}?tab=stream`);
        // It runs, so its Restart is in the menu.
        const more = '[data-surface="agent"] [data-action="agent-more"]', item = '[role="menuitem"]:has([data-menu-item="restart"])';
        await waitFor(cdp, [(s) => Boolean(document.querySelector(s)), more], 30_000);
        check((await click(cdp, more)) && (await waitFor(cdp, [(s) => Boolean(document.querySelector(s)), item], 10_000)) && (await click(cdp, item)), '7a-restarted-with-a-damaged-cli');
        const late = await agentUntil((s) => s.fix === REPAIR, 90_000);
        check(!late.running && late.fix === REPAIR, '7b-genie-looks-and-offers-repair', JSON.stringify(late));
        check(await click(cdp, '[data-action="start-fix"]'), '7c-repair-pressed');
        check(await waitFor(cdp, `document.querySelector('[data-action="start-fix"]')?.textContent.includes('Repairing') === true`, 5_000, 50), '7d-it-says-that-it-repairs');
        await inThreeWidths('18-repairing');
        const mended = await agentUntil((s) => s.running, 120_000);
        check(mended.running && mended.card === null, '7e-repaired-and-the-agent-runs', JSON.stringify(mended));
        if (WIN) check(asked.includes('claude.ai/install.ps1') && !readOr(join(home, '.local', 'bin', 'stub-claude-cli-1067.mjs')).includes('process.exit(1)'), '7f-by-the-vendors-installer-in-its-own-place', asked.join(' '));
        await inThreeWidths('19-repaired-agent-runs');
    }
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('error'); } catch { /* gone */ }
} finally {
    if (saved !== null) powershell("[Environment]::SetEnvironmentVariable('Path', $env:WAS, 'User')", { WAS: saved });
    installer?.close();
    if (cdp) cdp.close();
    await stop(app);
    for (const p of problems) check(false, 'ended-what-it-started', p);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-cli-found=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
process.exit(failures.length === 0 ? 0 : 1);
