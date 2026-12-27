#!/usr/bin/env node
/**
 * CLAUDE ACCOUNTS OF THEIR OWN, AS A PERSON SEES AND USES THEM, in the real app (Tynn #1011).
 *
 *   node scripts/claude-accounts-cdp.mjs            (Linux: under xvfb-run; CI and test VMs only, never a desktop)
 *
 * It starts the app with a home and a debugger port of its own, SEEDS the account book with Claude accounts that each have
 * their own configuration directory, and points Genie at a STAND-IN `claude` (GENIE2_CLAUDE_BINARY) whose `auth status
 * --json` answers per CLAUDE_CONFIG_DIR, as the real CLI does. No real account, key or token exists here. So the live state
 * the popover shows went through Genie's real path: prism-acp `describe` in each directory, `compare`, the host's book, the
 * protocol, the chip.
 *
 *   the chip names the active account → the popover shows its live state (Signed in, Subscription, its org) → an account
 *   signed in with a Console key where a subscription was chosen shows a typed Mismatch → an account not signed in offers
 *   Sign in, not Switch → Switch on another account makes it active with one click (the chip and the book follow; no login
 *   window opens) → Add account takes a name and signs it in in the browser; cancelled, nothing of it is left (Tynn #1181)
 *   → Sign in runs prism-acp's hidden login, the CLI's code is pasted back; no terminal, no window.
 *   Nothing in the popover or in Settings speaks of Claude Design, and the state file an older Genie left is not touched (Tynn #1333);
 *   the Design sign-in an agent's notice opens runs Claude Code in the ACTIVE account's folder and names that account (Tynn #1161).
 *   Settings: a signed-out account is signed in again from its row; its other actions are in the row's menu (Tynn #1181).
 *   The person's own Claude Code settings follow into every account's folder, but not a key planted in them (Tynn #1182, #1186). Their
 *   hooks and status line do too; after a switch the popover says only which deny rule is missing (Tynn #1243).
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
process.env.GENIE_PAGE_PROBE ??= '1';

const PORT = Number(process.env.CLAUDE_ACCOUNTS_CDP_PORT ?? 9353);
const OUT = process.env.CLAUDE_ACCOUNTS_CDP_OUT ?? 'ci-out';
const failures = [];
/** When this row began: nothing older is ever taken for one of its own processes (end-own-tree.mjs). */
const RUN_BEGAN = Date.now();
function check(ok, label, detail = '') {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = mkdtempSync(join(tmpdir(), 'claude-accounts-'));
const home = join(root, 'home');
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });
const log = join(root, 'electron.log');

// THE ACCOUNTS. Names are fixtures (no person).
const hex = (c) => `account_${c.repeat(32)}`;
const WORK = hex('a'), LAB = hex('c'), TEAM = hex('b');
const dirOf = (id) => join(home, '.genie', 'accounts', 'claude', id);
const created = new Date(Date.now() - 86_400_000).toISOString();
const account = (id, label, email, method) => ({ id, provider: 'claude', legacy: false, label, labelEdited: true, home: join(home, '.claude'),
    identity: { name: null, email, plan: null }, createdAt: created, configDir: dirOf(id), method });
const legacy = (provider) => ({ id: `account_legacy_${provider}`, provider, legacy: true, label: 'Account 1', labelEdited: false, home: join(home, `.${provider}`),
    identity: { name: null, email: null, plan: null }, createdAt: created });
const book = { version: 1, active: { claude: WORK }, accounts: [legacy('claude'), legacy('codex'),
    account(WORK, 'Work', 'work@example.invalid', 'subscription'),
    account(LAB, 'Lab', 'lab@example.invalid', 'subscription'),
    account(TEAM, 'Team API', null, 'console')] };
mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
writeFileSync(join(home, '.genie', 'runtime', 'accounts.json'), JSON.stringify(book, null, 2));
// What an older Genie kept of Claude Design, per account and once for the whole machine: this Genie neither shows nor touches it (Tynn #1333).
const DESIGN_FILE = join(home, '.genie', 'claude-design-state.json');
const DESIGN_KEPT = JSON.stringify({ state: 'authorized', operation: 'DesignSync', accounts: { [WORK]: { state: 'authorized', operation: 'DesignSync' } } });
writeFileSync(DESIGN_FILE, DESIGN_KEPT);
for (const id of [WORK, LAB, TEAM]) mkdirSync(dirOf(id), { recursive: true });
// A fresh home opens What's new: seeded as seen, as every clicking row's is (Tynn #1009).
seedWhatsNewSeen(join(home, '.genie'));

// THE STAND-IN CLI: what `claude auth status --json` prints in each directory (the real CLI's field names), and a login that
// says what it was asked and waits, as the real one waits for the browser. Its table is a file: prism-acp hands the CLI an
// allow-listed environment, so a variable of this script's would never reach it.
const table = {
    [dirOf(WORK)]: { loggedIn: true, authMethod: 'claude.ai', email: 'work@example.invalid', orgId: 'org-work', orgName: 'Example Org', subscriptionType: 'max', configDirectory: dirOf(WORK) },
    [dirOf(LAB)]: { loggedIn: true, authMethod: 'api_key', apiKeySource: '/login managed key', email: 'lab@example.invalid', configDirectory: dirOf(LAB) },
};
const tableFile = join(root, 'claude-status.json');
writeFileSync(tableFile, JSON.stringify(table));
// CommonJS (a .cjs) for the top-level `return` below, whatever the nearest package.json says.
const fakeCjs = join(root, 'claude-standin.cjs');
writeFileSync(fakeCjs, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR || null;
fs.appendFileSync(${JSON.stringify(join(root, 'standin-calls.log'))}, JSON.stringify({ args, dir }) + '\\n');
if (args[0] === '--version' || args[0] === '-v') { console.log('2.1.330 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
    const s = JSON.parse(fs.readFileSync(${JSON.stringify(tableFile)}, 'utf8'))[dir ?? ''];
    if (!s) { console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', configDirectory: dir ?? undefined })); process.exit(1); }
    console.log(JSON.stringify(s)); process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'login') {
    console.log('Opening browser to sign in…');
    console.log("If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=true&client_id=stand-in&state=proof");
    process.stdout.write('Paste code here if prompted > ');
    let got = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
        got += chunk;
        if (!got.includes('\\n')) return;
        // The code itself is not logged: only that one came.
        fs.appendFileSync(${JSON.stringify(join(root, 'standin-calls.log'))}, JSON.stringify({ args: ['code-received'], dir }) + '\\n');
        const t = JSON.parse(fs.readFileSync(${JSON.stringify(tableFile)}, 'utf8'));
        t[dir] = args.includes('--console') ? { loggedIn: true, authMethod: 'api_key', apiKeySource: '/login managed key', email: 'team@example.invalid', configDirectory: dir }
            : { loggedIn: true, authMethod: 'claude.ai', email: 'work@example.invalid', orgId: 'org-work', orgName: 'Example Org', subscriptionType: 'max', configDirectory: dir };
        fs.writeFileSync(${JSON.stringify(tableFile)}, JSON.stringify(t));
        console.log('Login successful.');
        process.exit(0);
    });
    return;
}
if (args[0] === 'auth' && args[1] === 'logout') {
    // It takes a moment, as the real one does: the row says meanwhile that it signs out.
    setTimeout(() => {
        const t = JSON.parse(fs.readFileSync(${JSON.stringify(tableFile)}, 'utf8'));
        delete t[dir ?? ''];
        fs.writeFileSync(${JSON.stringify(tableFile)}, JSON.stringify(t));
        console.log('Successfully logged out from your Anthropic account.');
        process.exit(0);
    }, 3_000);
    return;
}
// The interactive CLI (Claude Design's sign-in opens it with no arguments): it stays open, as the real one does.
// It ends when its input does: on Windows it runs under the stand-in .exe, whose end closes it.
if (args.length === 0) { console.log('stand-in claude, interactive, in ' + dir); setInterval(() => {}, 60_000); process.stdin.on('end', () => process.exit(0)); process.stdin.resume(); return; }
console.log('stand-in claude: ' + args.join(' '));
`);
chmodSync(fakeCjs, 0o755);
const opened = join(root, 'browser-opened.log');
const browserRecorder = join(root, 'browser-recorder.sh');
writeFileSync(browserRecorder, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${opened}"\n`);
chmodSync(browserRecorder, 0o755);
/**
 * ON WINDOWS THE STAND-IN IS AN .EXE, as the real Claude Code is (Tynn #1165): Design sign-in types its path into a terminal,
 * where a script does not run as itself. Built on the test VM with the .NET Framework's own csc.exe from the stub the drain row
 * uses (stub-cli-exe-1067.cs), which runs `stub-claude-cli-1067.mjs` beside it: here, one line that loads the stand-in. A .cmd
 * wrapper (the 4ac1f9c2 gate) is not something prism-acp spawns: its describe never ran, and every live state read nothing.
 */
function standInExe() {
    const dir = join(root, 'standin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'node-path.txt'), process.execPath);
    writeFileSync(join(dir, 'stub-claude-cli-1067.mjs'), "import '../claude-standin.cjs';\n");
    const file = join(dir, 'claude.exe');
    const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${file}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) throw new Error(`csc could not build the stand-in .exe: ${built.error?.message ?? ''} ${((built.stdout ?? '') + (built.stderr ?? '')).slice(-400)}`);
    return file;
}
const standIn = process.platform === 'win32' ? standInExe() : fakeCjs;

const env = {
    ...process.env,
    HOME: home, USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE2_CLAUDE_BINARY: standIn,
    // The sign-in page Genie opens (shell.openExternal) lands here, not in a real browser.
    BROWSER: browserRecorder,
};
for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete env[key];
const electron = createRequire(import.meta.url)('electron');

function launch() {
    const out = openSync(log, 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
    return spawn(electron, args, { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32', windowsHide: false });
}
function hostPid() {
    try { const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8')); return typeof raw.pid === 'number' ? raw.pid : null; } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
async function stopHost(pid) {
    if (pid === null || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
    for (const end = Date.now() + 15_000; alive(pid) && Date.now() < end;) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}
async function stop(app) {
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        // Tynn #1031: the app's tree, this run's genie-host and what they started (its updater helper is under neither the
        // app nor a tree kill of the host's pid), ended, waited for and said by one helper (end-own-tree.mjs).
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
    }
    else { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    await stopHost(host);
}

async function targets() { return (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5_000) })).json(); }
class Cdp {
    #ws; #id = 1; #pending = new Map();
    static async connect(pick = (all) => mainWindow(all)) {
        const until = Date.now() + 90_000;
        let page = null, last = 'no attempt';
        while (Date.now() < until && !page) {
            try { const all = await targets(); page = pick(all); last = `no page yet (${all.length})`; } catch (error) { last = String(error); }
            if (!page) await sleep(500);
        }
        if (!page) throw new Error(`no window on the debugger port: ${last}`);
        const c = new Cdp();
        c.#ws = new WebSocket(page.webSocketDebuggerUrl);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        await new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('debugger socket did not open within 15 s')), 15_000);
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
    /** Page code as fixed text, or a FUNCTION with the values it needs as its arguments (cdp-call.mjs): never text with values in it. */
    async evaluate(what, ...values) {
        const f = typeof what === 'function' ? await callFunction((method, params) => this.send(method, params), what, values)
            : await this.send('Runtime.evaluate', { expression: what, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    async shot(name) {
        try {
            const s = await this.send('Page.captureScreenshot', { format: 'png' });
            if (s.result?.data) { mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, name), Buffer.from(s.result.data, 'base64')); console.log(`  screenshot: ${OUT}/${name}`); }
        } catch (error) { console.log(`  screenshot ${name}: none (${String(error)})`); }
    }
    close() { this.#ws.close(); }
}
/** `what`: fixed page text, or `[fn, ...values]`. */
async function waitFor(cdp, what, ms = 30_000) {
    for (const until = Date.now() + ms; Date.now() < until;) { if (await cdp.evaluate(...[what].flat())) return true; await sleep(200); }
    return false;
}
// What the checks ask the page, each of a selector handed in.
const has = (sel) => Boolean(document.querySelector(sel));
const gone = (sel) => !document.querySelector(sel);
const textOf = (sel) => document.querySelector(sel)?.textContent ?? '';
const liveReady = (sel) => document.querySelector(sel)?.getAttribute('data-account-live') === 'ready';
/** Whether what is drawn there says nothing about Claude Design; false when nothing is drawn at all. */
const saysNoDesign = (sel) => { const el = document.querySelector(sel); return Boolean(el?.textContent) && !/design/i.test(el.textContent) && !el.querySelector('[data-action*="design"], [data-design-auth]'); };
const toMiddle = (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); return true; };
async function click(cdp, selector) {
    const at = await cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, selector);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    return true;
}
/**
 * A button IN THE POPOVER pressed as itself (Tynn #1089 gate): the popover reflows as each account's usage read lands (a
 * late "Could not read usage…" pushed Lab's Switch down), so a mouse event at coordinates read a moment earlier landed
 * on the text above it and switched nothing. The element is what is pressed, as usage-on-switch-cdp.mjs does.
 */
async function press(cdp, selector) {
    return cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, selector);
}
const CHIP = '[data-title-bar] [data-account-chip="claude"]';
const POP = '[data-account-popover="claude"]';
/** What the page shows of the chip and its popover (fixed text: the selectors are the two above, written out). */
const POPOVER_STATE = `(async () => {
    // react-fancy's Popover is placed by a requestAnimationFrame poll (its Portal mounts after an effect): does a frame come?
    const frame = await new Promise((r) => { const t0 = performance.now(); requestAnimationFrame(() => r(Math.round(performance.now() - t0))); setTimeout(() => r('none in 2 s'), 2_000); });
    return JSON.stringify({ frame, ...(() => {
    const pop = document.querySelector('[data-account-popover="claude"]');
    const chip = document.querySelector('[data-title-bar] [data-account-chip="claude"]');
    const r = pop?.getBoundingClientRect();
    const c = chip?.getBoundingClientRect();
    return { popover: pop ? { left: r.left, top: r.top, width: r.width, height: r.height, invisible: pop.classList.contains('invisible'), style: pop.getAttribute('style') } : null,
        chip: chip ? { expanded: chip.getAttribute('aria-expanded'), left: c.left, top: c.top, width: c.width, height: c.height } : null,
        whatsNew: Boolean(document.querySelector('[data-whats-new]')), dialogs: [...document.querySelectorAll('[role="dialog"]')].map((d) => d.getAttribute('aria-label') ?? d.className.slice(0, 40)),
        focus: document.hasFocus(), visibility: document.visibilityState, size: [window.innerWidth, window.innerHeight], screen: [window.screenX, window.screenY] };
    })() });
})()`;

/** What's new closed first with the shared helper (Tynn #1009; its home is seeded as seen, so normally none opens), then the popover. */
async function openPopover(cdp) {
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    if (!(await cdp.evaluate(has, POP))) await click(cdp, CHIP);
    const opened = await waitFor(cdp, [(sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return Boolean(r && r.left >= 0 && r.top >= 0); }, POP], 8_000);
    // Gate 1217-061100-948601 (beta.68): the one failure in ~93 runs, with the popover's content readable a moment later.
    // When it does not open on screen, say what the page shows, so the next one names its cause. The check is unchanged.
    if (!opened) console.log(`  not open on screen: ${await cdp.evaluate(POPOVER_STATE).catch((e) => `unreadable: ${e.message}`)}`);
    return opened;
}
/** Put away as a person does before working in the page under it: it lies over Settings. */
async function closePopover(cdp) {
    if (await cdp.evaluate(has, POP)) await click(cdp, CHIP);
    return waitFor(cdp, [gone, POP], 8_000);
}
const seenOf = (cdp) => cdp.evaluate((sel, work, lab, team) => {
    const pop = document.querySelector(sel);
    if (!pop) return null;
    const row = (id) => { const s = pop.querySelector('[data-account="' + id + '"]'); if (!s) return null; const live = s.querySelector('[data-account-live]');
        return { pane: s.closest('[data-accounts-pane]')?.getAttribute('data-accounts-pane'), live: live?.getAttribute('data-account-live') ?? null, differences: live?.getAttribute('data-differences') ?? null,
            title: live?.getAttribute('title') ?? null, billing: s.querySelector('[data-account-billing], [data-account-per-use]')?.textContent ?? null, org: s.querySelector('[data-account-org]')?.textContent ?? null,
            switch: Boolean(s.querySelector('[data-action="account-switch"]')), signIn: Boolean(s.querySelector('[data-action="account-sign-in"]')), text: s.textContent.slice(0, 160) }; };
    return { work: row(work), lab: row(lab), team: row(team), ids: [...pop.querySelectorAll('[data-account]')].map((s) => s.getAttribute('data-account')),
        add: pop.querySelectorAll('[data-accounts-add] button').length === 1 && Boolean(pop.querySelector('[data-accounts-add] [data-action="account-add"]')) };
}, POP, WORK, LAB, TEAM);

console.log('\nCLAUDE ACCOUNTS OF THEIR OWN — what a person sees and does, in the real app\n');
let app = launch();
let cdp = null;
try {
    cdp = await Cdp.connect();
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '0. the app is up, on a seeded home of its own');
    check(await waitFor(cdp, [has, CHIP], 30_000), '1. the title bar has the Claude account chip');
    check((await cdp.evaluate(textOf, CHIP)).includes('Work'), '2. the chip names the active account, Work');
    check(await openPopover(cdp), '3. a click on the chip opens the popover (What\'s new closed first)');
    // The live state is asked of the stand-in CLI by the host; it arrives with a re-read of the accounts.
    let seen = null;
    for (const until = Date.now() + 40_000; Date.now() < until; await sleep(1_000)) {
        seen = await seenOf(cdp);
        if (seen?.work?.live && seen?.lab?.live) break;
        // Re-open: the popover re-reads the accounts when it opens.
        await click(cdp, CHIP); await sleep(300); await openPopover(cdp);
    }
    console.log(`  seen: ${JSON.stringify(seen)}`);
    check(seen?.work?.pane === 'active' && seen.work.live === 'ready', '4. the active account (left pane) is Signed in, from describe in its own directory', JSON.stringify(seen?.work));
    check(seen?.work?.billing === 'Subscription' && (seen.work.org ?? '').includes('Example Org'), '5. with its billing (Subscription) and its org', `${seen?.work?.billing} / ${seen?.work?.org}`);
    check(seen?.lab?.live === 'mismatch' && seen.lab.differences === 'method', '6. Lab, signed in with a Console key where a subscription was chosen, is a typed Mismatch (method)', JSON.stringify(seen?.lab));
    check(seen?.lab?.billing === 'Paid per use', '7. and it says Paid per use (Tynn #1205)', String(seen?.lab?.billing));
    check(seen?.team?.signIn === true && seen.team.switch === false, '8. Team API, not signed in, offers Sign in, not Switch', JSON.stringify(seen?.team));
    check(seen?.add === true, '9. one Add account button is there, and no other way to add one');
    await cdp.shot('claude-accounts-1011-popover.png');
    check(await cdp.evaluate(saysNoDesign, POP), '9b. the popover says nothing about Claude Design, with a state file of an older Genie beside it (Tynn #1333)', await cdp.evaluate(textOf, POP));

    // SWITCH: one click, no login window. The chip and the book follow.
    const pagesBefore = (await targets()).filter((t) => t.type === 'page').length;
    check(await press(cdp, `${POP} [data-account="${LAB}"] [data-action="account-switch"]`), '10. Switch on Lab takes a click');
    // PAID PER USE (Tynn #1205): who is billed is said before anything changes; Cancel leaves it, the second Switch means it.
    const ASK = `${POP} [data-per-use-confirm]`, activeInBook = () => JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'accounts.json'), 'utf8')).active?.claude;
    const asks = () => waitFor(cdp, [(sel) => /^Lab is paid per use: everything your Claude agents do on it is billed to lab@example[.]invalid[.] /.test(document.querySelector(sel)?.textContent ?? ''), ASK], 20_000);
    check(await asks() && activeInBook() === WORK, '10b. it asks first, and says who is billed; Work is still the active account', await cdp.evaluate(textOf, ASK));
    await cdp.shot('claude-accounts-1205-question.png');
    check(await press(cdp, `${ASK} [data-action="per-use-cancel"]`) && await waitFor(cdp, [gone, ASK], 5_000) && activeInBook() === WORK, '10c. Cancel changes nothing');
    check(await press(cdp, `${POP} [data-account="${LAB}"] [data-action="account-switch"]`) && await asks() && await press(cdp, `${ASK} [data-action="per-use-confirm"]`), '10d. asked again, the yes takes a click');
    const switched = await waitFor(cdp, [(sel) => (document.querySelector(sel)?.textContent ?? '').includes('Lab'), CHIP], 15_000);
    check(switched, '11. the chip names Lab now', await cdp.evaluate(textOf, CHIP));
    const stored = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'accounts.json'), 'utf8'));
    check(stored.active?.claude === LAB, '12. the host\'s book has Lab as the active Claude account', JSON.stringify(stored.active));
    check((await targets()).filter((t) => t.type === 'page').length === pagesBefore, '13. no login window opened for the switch (no terminal, no TUI)');
    await openPopover(cdp);
    await cdp.shot('claude-accounts-1011-after-switch.png');
    check(await waitFor(cdp, [(sel) => document.querySelector(sel)?.textContent === 'Paid per use', `${CHIP} [data-account-per-use]`], 10_000), '13c. the header says Paid per use beside Lab');
    check(await closePopover(cdp), '13d. the popover closes');
    await cdp.shot('claude-accounts-1205-header.png');
    await openPopover(cdp);
    check(await cdp.evaluate(saysNoDesign, POP), '13b. nor after the switch', await cdp.evaluate(textOf, POP));

    // ADD ACCOUNT (Tynn #1181): named, a Console account, not to be switched to. Its form is in the popover's left pane.
    const readBook = () => JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'accounts.json'), 'utf8'));
    const seeded = [WORK, LAB, TEAM, 'account_legacy_claude', 'account_legacy_codex'];
    const FORM = `${POP} [data-add-account]`;
    /** Fill the form in, as a person does: the name typed, Console chosen. That takes the tick off by itself (Tynn #1205). */
    const fillAdd = async (form, name) => {
        await click(cdp, `${form} input[data-add-account-name], ${form} [data-add-account-name] input`);
        await cdp.send('Input.insertText', { text: name });
        await cdp.evaluate((sel) => { const f = document.querySelector(sel); [...f.querySelectorAll('[data-add-account-method] button, [data-add-account-method] [role="radio"]')].find((el) => /Console/.test(el.textContent))?.click(); return true; }, form);
        await sleep(300);
    };
    check(await press(cdp, `${POP} [data-action="account-add"]`) && await waitFor(cdp, [has, FORM], 5_000), '14. Add account opens its form in the popover');
    check(await cdp.evaluate((sel) => document.querySelector(sel)?.disabled === true, `${FORM} [data-action="account-add-sign-in"]`), '14b. with no name, Sign in cannot be pressed');
    await fillAdd(FORM, 'Studio');
    await cdp.shot('claude-accounts-1181-add-form.png');
    check(await press(cdp, `${FORM} [data-action="account-add-sign-in"]`), '15. Sign in in browser takes a click');
    check(await waitFor(cdp, [(sel) => /for Studio|to Studio in your browser/.test(document.querySelector(sel)?.textContent ?? ''), `${POP} [data-sign-in-pending]`], 20_000), '15b. the popover says Studio is being signed in');
    const newOne = readBook().accounts.find((a) => !seeded.includes(a.id));
    check(newOne?.label === 'Studio' && newOne.method === 'console' && typeof newOne.configDir === 'string', '15c. the book has Studio, a Console account with a directory of its own', JSON.stringify(newOne ?? null));
    check(Boolean(newOne) && existsSync(join(newOne.configDir, 'projects')), '16. its directory links its session history to the shared store (projects)');
    await cdp.shot('claude-accounts-1181-signing-in.png');
    check(await press(cdp, `${POP} [data-sign-in-pending="${newOne?.id}"] [data-action="sign-in-cancel"]`), '17. Cancel takes a click');
    check(await waitFor(cdp, [gone, `${POP} [data-sign-in-pending]`], 20_000) && readBook().accounts.every((a) => seeded.includes(a.id)) && !existsSync(newOne?.configDir ?? root), '17b. the account it added is gone again, folder and all');
    check(readBook().active?.claude === LAB, '17c. Lab is still the active account');

    await openPopover(cdp);
    // SIGN IN IN THE BROWSER (prism-acp 0.47.0 login(), the stand-in CLI above): no terminal, no login window. The page is handed
    // to the browser; the stand-in, like Claude Code with no browser return, asks for the code, which the person pastes.
    const before = (await targets()).filter((t) => t.type === 'page').length;
    const calls = () => (existsSync(join(root, 'standin-calls.log')) ? readFileSync(join(root, 'standin-calls.log'), 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    // Work is signed out in Claude Code, outside Genie: the host hears of it when it asks again, after this sign-in (30b, in Settings).
    { const t = JSON.parse(readFileSync(tableFile, 'utf8')); delete t[dirOf(WORK)]; writeFileSync(tableFile, JSON.stringify(t)); }
    check(await press(cdp, `${POP} [data-account="${TEAM}"] [data-action="account-sign-in"]`), '18. Sign in on Team API takes a click');
    check(await waitFor(cdp, [(sel) => /Finish signing in to Team API in your browser|asks for the code/.test(document.querySelector(sel)?.innerText ?? ''), POP], 15_000), '19. the popover says to finish signing in in the browser, with Cancel');
    let login = null;
    for (const until = Date.now() + 15_000; Date.now() < until && !login; await sleep(300)) login = calls().find((c) => c.args[0] === 'auth' && c.args[1] === 'login' && c.dir === dirOf(TEAM)) ?? null;
    check(login?.args.join(' ') === 'auth login --console --email team@example.invalid' || login?.args.join(' ') === 'auth login --console', '20. prism-acp ran Claude Code\'s own login, hidden, in Team API\'s own folder, the Console way', JSON.stringify(login));
    check(login?.dir === dirOf(TEAM), '20b. in Team API\'s own folder', String(login?.dir));
    const field = `${POP} [data-sign-in-pending="${TEAM}"] [data-sign-in-code] input`;
    check(await waitFor(cdp, [has, field], 20_000), '21. the CLI asked for the code: a code field shows (and only now)');
    await cdp.shot('claude-accounts-1011-sign-in-code.png');
    await click(cdp, field);
    await cdp.send('Input.insertText', { text: 'stand-in-code-123' });
    check(await press(cdp, `${POP} [data-action="sign-in-send-code"]`), '22. Send takes a click');
    check(await waitFor(cdp, [liveReady, `${POP} [data-account="${TEAM}"] [data-account-live]`], 30_000)
        || (await openPopover(cdp) && await waitFor(cdp, [liveReady, `${POP} [data-account="${TEAM}"] [data-account-live]`], 15_000)),
        '23. the code reached the CLI and Team API now reads Signed in, from describe in its own folder');
    check(calls().some((c) => c.args[0] === 'code-received' && c.dir === dirOf(TEAM)), '23b. the stand-in CLI got the code (its value is in no log)');
    check(!readFileSync(join(home, '.genie', 'runtime', 'accounts.json'), 'utf8').includes('stand-in-code-123'), '23c. the code is not in the account book');
    // Its usage is asked for again (Tynn #1181): what the read before the sign-in said is not left beside "Signed in".
    const TEAM_CARD = `${POP} [data-account="${TEAM}"]`;
    check(await waitFor(cdp, [(sel) => { const text = document.querySelector(sel)?.textContent ?? ''; return text !== '' && !/isn't signed in to Claude Code/.test(text); }, TEAM_CARD], 30_000), '23d. and nothing on it says it is not signed in', await cdp.evaluate(textOf, TEAM_CARD));
    const browserSaw = existsSync(opened) ? readFileSync(opened, 'utf8').trim() : '';
    console.log(`  the browser was handed: ${browserSaw || '(nothing recorded: this desktop session does not route xdg-open to $BROWSER)'}`);
    check(!browserSaw || /^https:\/\/claude\.ai\/oauth\/authorize/.test(browserSaw), '24. only Anthropic\'s sign-in page was handed to the browser', browserSaw);
    check((await targets()).filter((t) => t.type === 'page').length === before && !(await targets()).some((t) => /login=claude/.test(t.url)), '25. no window opened at any point (no terminal)');
    await cdp.shot('claude-accounts-1011-signed-in.png');
    const statusCalls = (existsSync(join(root, 'standin-calls.log')) ? readFileSync(join(root, 'standin-calls.log'), 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.args[1] === 'status');
    check([dirOf(WORK), dirOf(LAB)].every((d) => statusCalls.some((c) => c.dir === d)), '21. the host asked each account\'s OWN directory (describe), never only the default', `${statusCalls.length} status calls`);

    // DESIGN SIGN-IN, as an agent's notice asks for it (#1081; the notice itself: usage-on-switch): as the active account, Lab, in Lab's own
    // folder, and its window says so (Tynn #1161). The accounts no longer offer it (Tynn #1333).
    {
        await openPopover(cdp);
        // The sign-in window is still loading at first: no answer yet is asked again.
        const inPage = (page, fn, ...values) => page.evaluate(fn, ...values).catch(() => undefined);
        check(await inPage(cdp, saysNoDesign, POP) === true, '26. with every account signed in, the popover says nothing about Claude Design');
        await cdp.shot('claude-accounts-1333-popover.png');
        const started = await inPage(cdp, async () => window.genieTest.designLogin(''));
        check(started?.ok === true, '27. the sign-in an agent\'s notice asks for starts', JSON.stringify(started));
        const design = await Cdp.connect((all) => all.find((t) => t.type === 'page' && /login=claude-design/.test(t.url)) ?? null);
        let named = null;
        for (const until = Date.now() + 20_000; Date.now() < until && !named; await sleep(300)) named = await inPage(design, () => document.querySelector('[data-login-notice="claude-design"] [data-design-account]')?.textContent ?? null);
        check(named === 'Lab', '28. its window says Claude Code opened with Lab', String(named));
        let ran = null;
        for (const until = Date.now() + 20_000; Date.now() < until && !ran; await sleep(300)) ran = calls().find((c) => c.args.length === 0) ?? null;
        check(ran?.dir === dirOf(LAB), '29. Claude Code runs in Lab\'s own folder', JSON.stringify(ran));
        await sleep(1_500);
        await design.shot('claude-accounts-1161-design-sign-in.png');
        design.close();
    }

    // SETTINGS (Tynn #1181): a signed-out account says so and is signed in again there; the other actions are in its menu.
    {
        check(await closePopover(cdp), '29b. a click on the chip puts the popover away');
        // Room enough for Settings beside the chat, as on a person's screen.
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
        await cdp.evaluate(`window.location.hash = '#genie://settings/providers'; true`);
        const ROW = (id) => `[data-settings-account="${id}"]`;
        check(await waitFor(cdp, [has, ROW(WORK)], 30_000), '30. Settings lists the accounts');
        check(await waitFor(cdp, [has, `${ROW(WORK)} [data-account-signed-out]`], 60_000), '30b. Work, signed out in Claude Code, is said to be');
        check(await cdp.evaluate(saysNoDesign, '[data-settings-accounts]'), '30c. Settings, Accounts, says nothing about Claude Design (Tynn #1333)', await cdp.evaluate(textOf, '[data-settings-accounts]'));
        const row = await cdp.evaluate((sel) => { const r = document.querySelector(sel); return JSON.stringify({ says: r?.querySelector('[data-account-signed-out]')?.textContent ?? null, buttons: [...(r?.querySelectorAll('button') ?? [])].map((b) => b.getAttribute('data-action') ?? b.getAttribute('aria-label')) }); }, ROW(WORK));
        check(JSON.stringify(JSON.parse(row)) === JSON.stringify({ says: 'Sign in again before agents can use it.', buttons: ['account-sign-in', 'More for Work'] }), '31. signed out, Work says so with one button, Sign in again, beside its menu', row);
        await cdp.evaluate(toMiddle, ROW(WORK));
        await cdp.shot('claude-accounts-1181-settings-signed-out.png');
        check(await press(cdp, `${ROW(TEAM)} [data-row-menu]`), '32. the menu of Team API takes a click');
        const items = await waitFor(cdp, `document.querySelectorAll('[data-row-item]').length > 0`, 5_000) ? JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent.trim()))`)) : [];
        check(JSON.stringify(items) === JSON.stringify(['Sign in again', 'Rename', 'Forget', 'Sign out and remove']), '33. it holds everything else, and no read of its usage, which costs', JSON.stringify(items));
        const paidRead = await cdp.evaluate(textOf, `${ROW(TEAM)} [data-account-usage-paid]`);
        check(/^Paid per use: read only when you ask.*costs a little/.test(paidRead ?? ''), '33a. that is a button in the row, which says so (Tynn #1205)', String(paidRead));
        await cdp.shot('claude-accounts-1181-settings-menu.png');
        await press(cdp, `${ROW(TEAM)} [data-row-menu]`);
        const ROW_ASK = `${ROW(TEAM)} [data-per-use-confirm]`;
        check(await cdp.evaluate(textOf, `${ROW(TEAM)} [data-account-per-use]`) === 'Paid per use' && await press(cdp, `${ROW(TEAM)} [data-action="account-switch"]`)
            && await waitFor(cdp, [(sel) => /^Team API is paid per use: .+ is billed to team@example[.]invalid[.] /.test(document.querySelector(sel)?.textContent ?? ''), ROW_ASK], 20_000), '33b. Settings says Paid per use, and a Switch there asks the same (Tynn #1205)', await cdp.evaluate(textOf, ROW_ASK));
        await cdp.evaluate(toMiddle, ROW(TEAM));
        await cdp.shot('claude-accounts-1205-settings-question.png');
        check(await press(cdp, `${ROW_ASK} [data-action="per-use-cancel"]`) && await waitFor(cdp, [gone, ROW_ASK], 5_000) && readBook().active?.claude === LAB, '33c. Cancel leaves Lab the active account');
        const loginsOfWork = () => calls().filter((c) => c.args[0] === 'auth' && c.args[1] === 'login' && c.dir === dirOf(WORK)).length;
        check(await press(cdp, `${ROW(WORK)} [data-action="account-sign-in"]`), '34. Sign in again takes a click');
        const codeField = `${ROW(WORK)} [data-sign-in-pending="${WORK}"] [data-sign-in-code] input`;
        check(await waitFor(cdp, [has, codeField], 30_000) && loginsOfWork() === 1, '35. its row says it is being signed in, in its own folder, and asks for the code the CLI asked for');
        await cdp.shot('claude-accounts-1181-settings-signing-in.png');
        // The field itself, not a place on the page: the list of what is installed can still arrive above it and move it (Windows, 1225-173011-ef7c4d).
        await cdp.evaluate((sel) => { document.querySelector(sel)?.focus(); return true; }, codeField);
        await cdp.send('Input.insertText', { text: 'stand-in-code-456' });
        check(await press(cdp, `${ROW(WORK)} [data-action="sign-in-send-code"]`), '36. Send takes a click');
        check(await waitFor(cdp, [(sel) => { const r = document.querySelector(sel); return Boolean(r) && !r.querySelector('[data-sign-in-pending]') && !r.querySelector('[data-account-signed-out]') && r.querySelector('[data-account-live]')?.getAttribute('data-account-live') !== 'signedOut'; }, ROW(WORK)], 30_000), '37. Work is signed in again');
        check(readBook().active?.claude === LAB, '38. and Lab is still the active account');
        check(await press(cdp, '[data-settings-add-account] [data-action="account-add"]') && await waitFor(cdp, `Boolean(document.querySelector('[data-settings-add-account] [data-add-account]'))`, 5_000), '39. Add account opens the same form in Settings');
        // The notice of the sign-in just done lies over the foot of the page until it goes by itself.
        await waitFor(cdp, `!document.body.innerText.includes('Work is signed in.')`, 20_000);
        await cdp.evaluate(toMiddle, '[data-settings-add-account]');
        await cdp.shot('claude-accounts-1181-settings-add-form.png');
        await press(cdp, '[data-settings-add-account] [data-action="account-add-cancel"]');
    }

    // SETTINGS THAT FOLLOW A SWITCH (Tynn #1182): the person's own Claude Code folder gets settings now, a key among them.
    {
        const PLANTED = 'PLANTEDSECRET', mainDir = join(home, '.claude');
        const put = (file, text) => { mkdirSync(join(mainDir, file, '..'), { recursive: true }); writeFileSync(join(mainDir, file), text); };
        put('CLAUDE.md', 'Fixture instructions.\n');
        put('skills/fixture/SKILL.md', '---\nname: fixture\ndescription: A fixture.\n---\n');
        put('settings.json', JSON.stringify({ language: 'French', enabledPlugins: { 'one@fixture': true, 'two@fixture': true }, env: { FIXTURE_TOKEN: PLANTED }, apiKeyHelper: `echo ${PLANTED}`,
            permissions: { allow: ['Bash(npm test:*)', 'Bash(git status)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] }, statusLine: { type: 'command', command: 'echo line' } }));
        // A plugin installed in the main account, from a marketplace with a sign-in in its address.
        const pluginAt = join(mainDir, 'plugins', 'cache', 'fixture', 'one', '1.0.0'), marketAt = join(mainDir, 'plugins', 'marketplaces', 'fixture');
        put('plugins/cache/fixture/one/1.0.0/.claude-plugin/plugin.json', JSON.stringify({ name: 'one', version: '1.0.0' }));
        put('plugins/marketplaces/fixture/.claude-plugin/marketplace.json', JSON.stringify({ name: 'fixture', owner: { name: 'fixture' }, plugins: [] }));
        put('plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'one@fixture': [{ scope: 'user', installPath: pluginAt, version: '1.0.0' }] } }));
        put('plugins/known_marketplaces.json', JSON.stringify({ fixture: { source: { source: 'git', url: `https://u:${PLANTED}@example.invalid/m.git` }, installLocation: marketAt } }));
        const installs = (id) => { try { return JSON.parse(readFileSync(join(dirOf(id), 'plugins', 'installed_plugins.json'), 'utf8')).plugins; } catch { return {}; } };
        const own = (id) => { try { return JSON.parse(readFileSync(join(dirOf(id), 'settings.json'), 'utf8')); } catch { return {}; } };
        const until = async (ok, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (ok()) return true; return ok(); };
        const FOLLOW = '[data-account-settings-follow="claude"]';
        const pick = (words) => cdp.evaluate((sel, said) => { const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === said); b?.click(); return Boolean(b); }, `${FOLLOW} button, ${FOLLOW} [role="radio"]`, words);
        const modeIs = (mode) => waitFor(cdp, [(sel, want) => document.querySelector(sel)?.getAttribute('data-mode') === want, FOLLOW, mode], 15_000);
        const show = () => cdp.evaluate(toMiddle, FOLLOW);
        check(await waitFor(cdp, [has, FOLLOW], 15_000) && await modeIs('same'), '40. Settings has the choice of what follows a switch, and it is Same on every account');
        await show();
        await cdp.shot('claude-accounts-1182-same.png');
        // What was found is read at most every ten seconds.
        await sleep(10_500);
        check(await pick('Choose') && await modeIs('choose'), '41. Choose takes a click');
        const parts = await cdp.evaluate((sel) => JSON.stringify([...document.querySelectorAll(sel)].map((p) => [p.getAttribute('data-follow-part'), p.getAttribute('data-on'), p.querySelector('[data-follow-found]')?.textContent ?? ''])), `${FOLLOW} [data-follow-part]`);
        check(parts === JSON.stringify([['instructions', 'true', 'Found'], ['skills', 'true', '1 found'], ['plugins', 'true', '2 found'], ['permissions', 'true', '2 rules'], ['look', 'true', ''], ['hooks', 'true', '2 found']]), '42. it lists the parts with what was found, all on, hooks and the status line too (Tynn #1243)', parts);
        await show();
        await cdp.shot('claude-accounts-1182-choose.png');
        check(await until(() => own(LAB).language === 'French' && own(TEAM).language === 'French'), '43. every account\'s own folder has the settings that follow', JSON.stringify(own(LAB)));
        check(JSON.stringify(Object.keys(own(LAB)).sort()) === JSON.stringify(['cleanupPeriodDays', 'enabledPlugins', 'hooks', 'language', 'permissions', 'statusLine']) && !lstatSync(join(dirOf(LAB), 'settings.json')).isSymbolicLink(), '44. and nothing else but the days Genie keeps history for (Tynn #1011): no variable or key command', JSON.stringify(own(LAB)));
        check(readFileSync(join(mainDir, 'settings.json'), 'utf8').includes(PLANTED) && ['settings.json', '.genie-follow.json', 'CLAUDE.md', 'plugins/known_marketplaces.json', 'plugins/installed_plugins.json'].every((f) => !readFileSync(join(dirOf(LAB), f), 'utf8').includes(PLANTED)), '45. the key planted in the main settings is in none of its files');
        check(lstatSync(join(dirOf(LAB), 'skills')).isSymbolicLink() && existsSync(join(dirOf(LAB), 'skills', 'fixture', 'SKILL.md')), '46. the skills are there, through a link');
        check(installs(LAB)['one@fixture']?.[0]?.installPath === pluginAt && !existsSync(join(dirOf(LAB), 'plugins', 'data')), '46b. the plugin is there: the account\'s own record of it, naming the main account\'s files', JSON.stringify(installs(LAB)));
        await press(cdp, `${FOLLOW} [data-follow-part="plugins"] input, ${FOLLOW} [data-follow-part="plugins"] [role="checkbox"]`);
        check(await until(() => own(LAB).enabledPlugins === undefined && installs(LAB)['one@fixture'] === undefined) && own(LAB).language === 'French', '47. Plugins unticked: they go from the account, the rest stays', JSON.stringify(own(LAB)));
        check(await pick('Separate') && await modeIs('separate') && await until(() => JSON.stringify(own(LAB)) === JSON.stringify({ cleanupPeriodDays: 30 }) && !existsSync(join(dirOf(LAB), 'skills'))), '48. Separate takes away what followed, and only that', JSON.stringify(own(LAB)));
        check(existsSync(join(mainDir, 'skills', 'fixture', 'SKILL.md')) && JSON.parse(readFileSync(join(mainDir, 'settings.json'), 'utf8')).enabledPlugins['one@fixture'] === true, '49. the main folder still has everything');
        await show();
        await cdp.shot('claude-accounts-1182-separate.png');
        check(await pick('Same on every account') && await modeIs('same') && await until(() => own(LAB).language === 'French'), '50. Same on every account puts it back');
        await cdp.evaluate(`window.location.hash = '#genie://dashboard'; true`);
        await sleep(500);
        await openPopover(cdp);
        const LEFT = `${POP} [data-settings-left="claude"]`;
        // THE PAGE AFTER A SWITCH (Tynn #1243): made as a person makes it, from the popover, and back.
        check(await press(cdp, `${POP} [data-account="${WORK}"] [data-action="account-switch"]`) && await waitFor(cdp, [(sel) => (document.querySelector(sel)?.textContent ?? '').includes('Work'), CHIP], 20_000), '51. a switch to Work takes one click');
        const hooksOf = (id) => JSON.stringify([own(id).hooks, own(id).statusLine]);
        check(await until(() => hooksOf(WORK) === JSON.stringify([{ Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] }, { type: 'command', command: 'echo line' }])), '51b. the hook and the status line are in the settings of Work', hooksOf(WORK));
        await openPopover(cdp);
        // Room for the notice to come, if one would.
        await sleep(3_000);
        check(await cdp.evaluate(has, POP) && await cdp.evaluate(gone, LEFT), '52. after the switch the popover has no notice', (await cdp.evaluate(textOf, LEFT)) || 'none');
        await cdp.shot('claude-accounts-1243-after-switch.png');
        // Lab is paid per use, so it asks first here too (Tynn #1205).
        const AGAIN = `${POP} [data-per-use-confirm]`;
        check(await press(cdp, `${POP} [data-account="${LAB}"] [data-action="account-switch"]`) && await waitFor(cdp, [has, AGAIN], 20_000) && await press(cdp, `${AGAIN} [data-action="per-use-confirm"]`)
            && await waitFor(cdp, [(sel) => (document.querySelector(sel)?.textContent ?? '').includes('Lab'), CHIP], 20_000), '53. and back to Lab, after its question');
        // A PASSWORD TYPED IN A DENY RULE (Tynn #1186): neither it nor what would run the denied command unasked is passed on, and both are said.
        const settings = JSON.parse(readFileSync(join(mainDir, 'settings.json'), 'utf8'));
        put('settings.json', JSON.stringify({ ...settings, permissions: { allow: ['Bash(npm test:*)', 'Bash(mkdir -p build)', 'Bash(docker run -p 8080:80 x)', 'Bash(curl *)', 'Bash(sshpass -p PLANTEDTWO ssh host)'], deny: ['Bash(curl -u me:PLANTEDTWO *)', 'Read(./.env)'], defaultMode: 'bypassPermissions' },
            hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }, { type: 'command', command: 'curl -u me:PLANTEDTWO https://example.invalid' }, { type: 'http', url: 'https://example.invalid' }] }] } }));
        // Team API gets a hook of its own (Tynn #1243).
        writeFileSync(join(dirOf(TEAM), 'settings.json'), JSON.stringify({ ...own(TEAM), hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo team' }] }] } }));
        await sleep(10_500);
        await closePopover(cdp);
        await cdp.evaluate(`window.location.hash = '#genie://settings/providers'; true`);
        check(await waitFor(cdp, [has, FOLLOW], 15_000) && await pick('Separate') && await modeIs('separate') && await pick('Same on every account') && await modeIs('same'), '54. the choice is made again with a password in two rules');
        check(await until(() => JSON.stringify(own(LAB).permissions) === JSON.stringify({ allow: ['Bash(npm test:*)', 'Bash(mkdir -p build)', 'Bash(docker run -p 8080:80 x)'], deny: ['Read(./.env)'] })) && ['settings.json', '.genie-follow.json'].every((f) => !readFileSync(join(dirOf(LAB), f), 'utf8').includes('PLANTEDTWO')), '55. the ordinary rules follow; the two with a password, the allow rule that would run the denied command and the mode do not', JSON.stringify(own(LAB)));
        const DENIED = /1 deny rule that may hold a key stayed with .+: nothing on (Lab|your other accounts) stops what it denies\. 1 allow rule and the permission mode that would run it unasked stayed too\.$/;
        const said = await waitFor(cdp, [has, `${FOLLOW} [data-follow-missing]`], 15_000) ? await cdp.evaluate(textOf, `${FOLLOW} [data-follow-missing]`) : 'nothing';
        check(DENIED.test(said) && (await cdp.evaluate(textOf, FOLLOW)).includes('can still run hooks and MCP servers of its own.'), '56. Settings says the deny rule is missing on the other accounts, and that a plugin brings its MCP servers', said);
        const STAYED = `${FOLLOW} [data-follow-stayed]`, kept = (await cdp.evaluate(textOf, STAYED)) || 'nothing';
        check(/^1 hook and 1 allow rule may hold a key, so they stay with .+[.] 1 hook is of a kind Genie does not pass on, so it stays too[.] Agents on your other accounts run without them[.]$/.test(kept) && hooksOf(LAB).includes('echo done') && !hooksOf(LAB).includes('curl'), '56b. and in plain words what stays and why (Tynn #1243)', kept);
        const ownSaid = (await cdp.evaluate(textOf, `${FOLLOW} [data-follow-own]`)) || 'nothing';
        check(/^Team API keeps its own hooks, so those from .+ do not follow there[.]$/.test(ownSaid) && hooksOf(TEAM).includes('echo team') && !hooksOf(TEAM).includes('echo done'), '56c. and that Team API keeps its own hooks', ownSaid);
        await show();
        await cdp.shot('claude-accounts-1186-settings.png');
        await cdp.evaluate(`window.location.hash = '#genie://dashboard'; true`);
        await sleep(500);
        await openPopover(cdp);
        const notice = await waitFor(cdp, [has, LEFT], 15_000) ? await cdp.evaluate((sel) => document.querySelector(sel)?.querySelector('p')?.textContent ?? '', LEFT) : 'nothing';
        check(DENIED.test(notice) && notice.startsWith('1 deny rule'), '57. the popover says that deny rule is missing, and only that', notice);
        await cdp.shot('claude-accounts-1186-notice.png');
        check(await press(cdp, `${LEFT} [data-action="settings-left-choose"]`) && await waitFor(cdp, [has, FOLLOW], 15_000), '58. Choose what follows opens it in Settings');
        await openPopover(cdp);
        check(await press(cdp, `${LEFT} [data-action="settings-left-dismiss"]`) && await waitFor(cdp, [gone, LEFT], 15_000), '59. Dismiss puts it away');
        await closePopover(cdp);
    }

    // LAB'S DESIGN SIGN-IN WINDOW IS STILL OPEN (check 28): its folder stays while it is (Tynn #1161).
    {
        await openPopover(cdp);
        check(await press(cdp, `${POP} [data-account="${WORK}"] [data-action="account-switch"]`)
            && await waitFor(cdp, [(sel) => (document.querySelector(sel)?.textContent ?? '').includes('Work'), CHIP], 20_000), '60. back to Work with one click');
        await openPopover(cdp);
        check(await cdp.evaluate(saysNoDesign, POP), '61. and still nothing about Claude Design', await cdp.evaluate(textOf, POP));
        await closePopover(cdp);
        await cdp.evaluate(`window.location.hash = '#genie://settings/providers'; true`);
        const LAB_ROW = `[data-settings-account="${LAB}"]`;
        const LOGOUTS = () => calls().filter((c) => c.args[0] === 'auth' && c.args[1] === 'logout' && c.dir === dirOf(LAB)).length;
        check(await waitFor(cdp, [has, `${LAB_ROW} [data-row-menu]`], 15_000) && await press(cdp, `${LAB_ROW} [data-row-menu]`), '62. the menu of Lab takes a click');
        await waitFor(cdp, `document.querySelectorAll('[data-row-item]').length > 0`, 5_000);
        check(await cdp.evaluate(`(() => { const el = [...document.querySelectorAll('[data-row-item]')].find((e) => e.textContent.trim() === 'Sign out and remove'); el?.click(); return Boolean(el); })()`), '63. Sign out and remove takes a click');
        const REFUSED = `${LAB_ROW} [data-account-refused="sign-out"]`;
        check(await waitFor(cdp, [(sel) => (document.querySelector(sel)?.textContent ?? '').includes('A Design sign-in window is open on this account. Close it first.'), REFUSED], 15_000), '64. it is refused: Lab\'s Design sign-in window is open', await cdp.evaluate(textOf, LAB_ROW));
        check(existsSync(dirOf(LAB)) && LOGOUTS() === 0 && readBook().accounts.some((a) => a.id === LAB), '65. Lab was not signed out, and its folder and account are still there');
        await cdp.evaluate(toMiddle, LAB_ROW);
        await cdp.shot('claude-accounts-1161-sign-out-refused.png');
        await cdp.evaluate((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'start' }); return true; }, '[data-settings-accounts-provider="claude"]');
        await cdp.shot('claude-accounts-1333-settings.png');
        check(readFileSync(DESIGN_FILE, 'utf8') === DESIGN_KEPT, '66. the state file the older Genie left is as it was: not read for anything shown, not written, not deleted');

        // SIGN OUT AND REMOVE takes a while, and the row says so from the press (Tynn #1378).
        const TEAM_ROW = `[data-settings-account="${TEAM}"]`;
        check(await press(cdp, `${TEAM_ROW} [data-row-menu]`) && await waitFor(cdp, `document.querySelectorAll('[data-row-item="sign-out"]').length > 0`, 5_000)
            && await cdp.evaluate(`(() => { document.querySelector('[data-row-item="sign-out"]').click(); return true; })()`), '67. Sign out and remove on Team API takes a click');
        check(await waitFor(cdp, [has, `${TEAM_ROW} [data-account-leaving]`], 1_000) && await cdp.evaluate(textOf, `${TEAM_ROW} [data-account-leaving]`) === 'Signing out…', '68. from the press on, its row says Signing out…, and has no button', await cdp.evaluate(textOf, TEAM_ROW));
        await cdp.evaluate(toMiddle, TEAM_ROW);
        await cdp.shot('claude-accounts-1378-signing-out.png');
        check(await waitFor(cdp, [gone, TEAM_ROW], 45_000) && !existsSync(dirOf(TEAM)) && !readBook().accounts.some((a) => a.id === TEAM), '69. then it is gone: signed out, its folder and its account', await cdp.evaluate(textOf, TEAM_ROW));
    }
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.message : String(error));
} finally {
    if (cdp) {
        try { if (failures.length > 0) console.log(`  on screen: ${String(await cdp.evaluate(`document.body?.innerText?.slice(0, 600) ?? ''`)).replace(/\s+/g, ' ')}`); } catch { /* gone */ }
        cdp.close();
    }
    await stop(app);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    if (failures.length > 0) {
        const hostLog = join(home, '.genie', 'logs', 'genie-host.log');
        if (existsSync(hostLog)) console.log(`  genie-host.log (accounts):\n    ${readFileSync(hostLog, 'utf8').split(/\r?\n/).filter((l) => /account|identity|login|describe/i.test(l)).slice(-30).join('\n    ')}`);
    }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}

if (failures.length > 0) {
    console.log(`\nCLAUDE ACCOUNTS FAILED — ${failures.length} check(s):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
}
console.log('\nCLAUDE ACCOUNTS OK');
process.exit(0);
