#!/usr/bin/env node
/**
 * THE TRUST STEP, AS A PERSON SEES IT, in the real app (the owner: acceptance is what a person sees, not return codes).
 *
 *   node scripts/trust-step-cdp.mjs            (Linux: under xvfb-run)
 *
 * It starts the app itself, with a home folder and a debugger port of its own, so it touches neither the other smokes nor
 * anything of the person's. Run on CI and the test VMs, never on a desktop.
 *
 *   add a workspace with a hook on its list → the step at the top names the hook → a yes that cannot be saved says why and
 *   offers Retry, still untrusted → Retry shows progress, the step goes, Genie's files go in → after a relaunch it reads
 *   trusted. A second workspace nobody trusted is the control: the step still shows for it, in both runs.
 *   A third one, with a repository inside and nothing to run, gets no step: one line says what Genie does not look into,
 *   with the same yes beside it.
 *   A fourth one, whose remote is a folder, gets the same line about its push. The Repository panel's push says that sentence
 *   and changes nothing; the yes beside it does not push; after it the push goes through, in the same run of the app.
 *   Pictures go to ci-out/trust-step.
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
// The feature snapshot is read on the page's own bridge now (P4 family 11): window.genieTest needs this.
process.env.GENIE_PAGE_PROBE ??= '1';

const PORT = Number(process.env.TRUST_CDP_PORT ?? 9411);
const failures = [];
/** When this row began: nothing older is ever taken for one of its own processes (end-own-tree.mjs). */
const RUN_BEGAN = Date.now();
function check(ok, label, detail = '') {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = mkdtempSync(join(tmpdir(), 'trust-step-'));
const home = join(root, 'home');
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });
// What's new for this version already seen: a fresh home would open it late, over the step (Tynn #1009).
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
const electron = createRequire(import.meta.url)('electron');

function launch() {
    const out = openSync(log, 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
    return spawn(electron, args, { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32', windowsHide: false });
}
/** This run's genie-host, by its own record (`<genieHome>/runtime/host.json`): its pid, or null. */
function hostPid() {
    try {
        const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8'));
        return typeof raw.pid === 'number' ? raw.pid : null;
    } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
/**
 * genie-host is detached: it outlives the window by design. The relaunch must boot a NEW host on both systems (the verdicts
 * then come from its first pass, the path a restart takes), so the host this run started is stopped by the pid in its own
 * record — never by a pattern. Windows' taskkill /T already reaches it (its parent pid is the window); Linux's group signal
 * does not (it is in its own session).
 */
async function stopHost(pid) {
    if (pid === null || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch { /* it has gone */ }
    for (const end = Date.now() + 15_000; alive(pid) && Date.now() < end;) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ } }
    for (const end = Date.now() + 5_000; alive(pid) && Date.now() < end;) await sleep(100);
}
async function stop(app) {
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        // Tynn #1031: the app's tree, this run's genie-host and what they started (its updater helper is under neither the
        // app nor a tree kill of the host's pid), ended, waited for and said by one helper (end-own-tree.mjs).
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
    } else {
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* it has gone */ }
    }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') {
        try { process.kill(-app.pid, 'SIGKILL'); } catch { /* it has gone */ }
    }
    await stopHost(host);
    stopped.push({ host, gone: host === null ? null : !alive(host) });
    // The debugger port and the single-instance lock are free before the next launch.
    await sleep(2000);
}
/** Each stop's host and whether it went: the relaunch rows read them. */
const stopped = [];

class Cdp {
    #ws; #id = 1; #pending = new Map();
    static async connect() {
        const until = Date.now() + 90_000;
        let page = null;
        let last = 'no attempt';
        while (Date.now() < until && !page) {
            try {
                // Bounded (Tynn #692: on the Azure Windows VM this row printed its title and nothing for 60 minutes).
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
            const timer = setTimeout(() => rej(new Error(`the page's debugger socket did not open within 15 s (${page.url?.slice(0, 80)})`)), 15_000);
            c.#ws.addEventListener('open', () => { clearTimeout(timer); res(); }, { once: true });
            c.#ws.addEventListener('error', () => { clearTimeout(timer); rej(new Error('CDP socket error')); }, { once: true });
        });
        return c;
    }
    /** Every request is answered or fails within 120 s, naming what it asked: a page that stops answering is a failure. */
    send(method, params = {}) {
        const id = this.#id++;
        return new Promise((r, rej) => {
            const timer = setTimeout(() => { this.#pending.delete(id); rej(new Error(`no answer to ${method} within 120 s${params.expression ? `: ${String(params.expression).slice(0, 120)}` : ''}`)); }, 120_000);
            this.#pending.set(id, (f) => { clearTimeout(timer); r(f); });
            this.#ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression) {
        const f = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    /** A function in the page, its values passed as data: nothing of them becomes code. */
    async call(functionDeclaration, ...args) {
        const page = await this.send('Runtime.evaluate', { expression: 'globalThis' });
        const f = await this.send('Runtime.callFunctionOn', { functionDeclaration, objectId: page.result.result.objectId, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    close() { this.#ws.close(); }
}
async function waitFor(cdp, expression, ms = 30_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        if (await cdp.evaluate(expression)) return true;
        await sleep(200);
    }
    return false;
}

function workspaceFolder(name, hook) {
    const folder = join(root, name);
    mkdirSync(join(folder, '.claude'), { recursive: true });
    writeFileSync(join(folder, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: hook }] }] } }));
    execFileSync('git', ['init', '-q'], { cwd: folder, windowsHide: true, stdio: 'ignore', timeout: 30_000 });
    return folder;
}
/** A workspace id, as text in an expression: only a word, or this stops here. */
const word = (id) => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`not a workspace id: ${String(id)}`);
    return id;
};
/*
 * Go to a workspace, and stay there: just after a launch the app lands on its own route (the Dashboard, and after a host
 * that did not end cleanly, the safe-mode notice with it), which can replace an address set a moment before. So the
 * address is set again until the workspace's page is what shows (15 s).
 */
const open = async (cdp, id) => {
    const there = `window.location.hash.includes('workspace/${word(id)}') && Boolean(document.querySelector('[data-surface="workspace"]'))`;
    for (const end = Date.now() + 15_000; Date.now() < end;) {
        await cdp.evaluate(`window.location.hash = '#genie://workspace/${word(id)}'; true`);
        if (await waitFor(cdp, there, 1_000)) return true;
    }
    return false;
};
const stepFor = (id) => `document.querySelector('[data-trust-step="${word(id)}"]')`;
/*
 * Adding a folder is the window's call over its local door (the host split: genie-host keeps the workspaces). A call of
 * this run's own replaces the app's connection for its length, so the app's own Retry brings that back afterwards.
 */
const addAll = (cdp, paths) => cdp.evaluate(`(async () => {
    const door = window.genieLocalProtocol;
    if (!door) return JSON.stringify({ refused: 'no local door in this window' });
    const handle = 'trust_step_' + Date.now();
    const frames = [];
    door.onFrame((action, h, text) => { if (h !== handle || action !== 'frame') return; try { frames.push(JSON.parse(text)); } catch { /* not a frame of ours */ } });
    const wait = async (match) => {
        const end = Date.now() + 15000;
        while (Date.now() < end) { const found = frames.find(match); if (found) return found; await new Promise((r) => setTimeout(r, 25)); }
        throw new Error('the local door did not answer');
    };
    door.send('open', handle, '');
    door.send('frame', handle, JSON.stringify({ kind: 'hello', auth: { kind: 'local' }, label: 'trust step' }));
    const hello = await wait((f) => f.kind === 'welcome' || f.kind === 'refused');
    if (hello.kind !== 'welcome') return JSON.stringify([hello]);
    const out = [];
    let id = 1;
    for (const path of ${JSON.stringify(paths)}) {
        const n = id++;
        door.send('frame', handle, JSON.stringify({ kind: 'call', id: n, method: 'workspaces.confirmAdd', args: [path] }));
        out.push(await wait((f) => f.kind === 'result' && f.id === n));
    }
    door.send('close', handle, '');
    return JSON.stringify(out);
})()`);
/** The app's own connection, back through its own Retry (it was replaced by this run's call). */
const reconnect = async (cdp) => {
    const retry = `Array.from(document.querySelectorAll('[role="alert"] button')).find((b) => b.textContent.trim() === 'Retry')`;
    if (await waitFor(cdp, `Boolean(${retry})`, 15_000)) await cdp.evaluate(`${retry}.click(); true`);
    return waitFor(cdp, `Boolean(document.querySelector('[data-route]')) && !(${retry})`, 30_000);
};
/** The id the window's registry gives a folder: it reaches the window from the host, so it is waited for (10 s). */
const idOf = async (cdp, path) => {
    for (const end = Date.now() + 10_000; ;) {
        const id = await idOnce(cdp, path);
        if (id !== null || Date.now() > end) return id;
        await new Promise((r) => setTimeout(r, 200));
    }
};
const idOnce = async (cdp, path) => cdp.call('function (path) { return window.genieTest.snapshot().then((s) => s.workspaces.find((w) => w.path === path)?.id ?? null); }', path);

/** A repository inside another, in git's list. */
function withOneInside(folder) {
    const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'advice.addEmbeddedRepo=false', ...args], { cwd, windowsHide: true, stdio: 'ignore', timeout: 30_000 });
    const inner = join(folder, 'repos', 'website');
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(inner, 'readme.md'), '# Website\n');
    if (!existsSync(join(folder, '.git'))) git(folder, 'init', '-q');
    git(inner, 'init', '-q'); git(inner, 'add', '-A'); git(inner, 'commit', '-qm', 'first');
    git(folder, 'add', 'repos/website');
    return folder;
}
const INSIDE = 'Genie does not look for changes inside the repositories in this workspace until you trust it.';
const PUSH = 'Genie does not push to or pull from a folder on this computer or network until you trust this workspace.';
const PUSH_AGAIN = 'Genie does not push to a folder on this computer or network in a workspace you have not trusted. Trust this workspace, then push again.';
const FETCH = 'Genie does not fetch from a folder on this computer or network in a workspace you have not trusted. Trust this workspace, then try again.';
const BOTH = 'Genie does not look for changes inside the repositories in this workspace, or push to or pull from a folder on this computer or network, until you trust it.';
/** One with a commit of its own and an empty repository beside it as its remote. */
function withAFolderAsRemote(folder) {
    const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
    const far = `${folder}-remote.git`;
    mkdirSync(folder, { recursive: true }); mkdirSync(far);
    git(far, 'init', '-q', '--bare');
    if (!existsSync(join(folder, '.git'))) git(folder, 'init', '-q');
    writeFileSync(join(folder, 'readme.md'), '# Timetable');
    git(folder, 'add', 'readme.md'); git(folder, 'commit', '-qm', 'first'); git(folder, 'remote', 'add', 'origin', far);
    return { folder, arrived: () => git(far, 'for-each-ref', '--format=%(refname)').trim() };
}
const CHECKS = 'This repository has checks (git hooks) that run when you commit. Trust this workspace first.';
const COMMIT_AGAIN = 'This repository has checks (git hooks) that run when you commit. Trust this workspace, then commit again.';
const LEFT = 'This repository has scripts (git hooks) that run after you make a branch. Genie leaves them out until you trust this workspace.';
/** One with a check of its own that runs when somebody commits, a script that runs after a new branch, and a file ready to be committed. */
function withACheck(folder) {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd: folder, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
    mkdirSync(folder, { recursive: true });
    git('init', '-q'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
    writeFileSync(join(folder, 'readme.md'), '# Recipes'); git('add', 'readme.md'); git('commit', '-qm', 'first');
    for (const name of ['bread-with-a-long-rise-and-a-crisp-crust.md', 'soup.md', 'readme.md']) writeFileSync(join(folder, name), `# ${name}`);
    git('add', '-A');
    const ran = join(folder, '.git', 'checked.txt'), check = join(folder, '.git', 'hooks', 'pre-commit');
    mkdirSync(join(folder, '.git', 'hooks'), { recursive: true });
    writeFileSync(check, "#!/bin/sh\necho yes > .git/checked.txt\n"); chmodSync(check, 0o755);
    const after = join(folder, '.git', 'hooks', 'post-checkout'); writeFileSync(after, '#!/bin/sh\nexit 0\n'); chmodSync(after, 0o755);
    return { folder, ran: () => existsSync(ran), last: () => git('log', '-1', '--format=%s').trim() };
}
const saysIt = async (cdp, id, words = INSIDE) => JSON.parse(await cdp.call(`function (id, words) {
    const page = document.querySelector('[data-surface="workspace"]');
    if (!page || page.getAttribute('data-workspace') !== id) return JSON.stringify({ times: -1 });
    const line = page.querySelector('section[data-leaves-out]'), button = line && line.querySelector('[data-action="trust-workspace"]');
    const box = (el) => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.height > 0; };
    return JSON.stringify({ times: page.innerText.split(words).length - 1, alone: Boolean(line), first: page.firstElementChild === line, button: Boolean(button), fits: Boolean(line && button && box(line) && box(button)) });
}`, id, words));
const untilSaid = async (cdp, id, times, ms = 60_000, words = INSIDE) => { let said = null; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { said = await saysIt(cdp, id, words); if (said.times === times) break; } return said; };
const pictures = join('ci-out', 'trust-step');
const size = async (cdp, width) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 800 : 900, deviceScaleFactor: 1, mobile: false }); await sleep(700); };
/** A press as a mouse makes it, on what is there within 15 s and lies under nothing. */
const press = async (cdp, selector) => {
    let at = null;
    for (const end = Date.now() + 15_000; at === null && Date.now() < end; await sleep(200)) {
        at = JSON.parse(await cdp.call(`function (selector) {
            const e = document.querySelector(selector);
            if (!e || e.disabled) return 'null';
            const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
            return JSON.stringify(hit && (hit === e || e.contains(hit)) ? { x, y } : null);
        }`, selector));
    }
    if (at === null) { console.log(`  not to be pressed: ${selector}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
};
/** What a function in the page says, once it says `wanted` or 30 s have gone. */
const until = async (cdp, wanted, declaration, ...args) => { let said; for (const end = Date.now() + 30_000; Date.now() < end; await sleep(200)) { said = await cdp.call(declaration, ...args); if (said === wanted) break; } return said; };
/** Whether something is whole in the window, once it is scrolled to. */
const inView = `function (selector) { const e = document.querySelector(selector); if (!e) return 'none'; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.width > 0 && b.top >= 0 && b.bottom <= innerHeight ? 'whole' : JSON.stringify([b.left, b.top, b.right, b.bottom].map(Math.round)); }`;
/** The refusal in the Repository panel, and whether the yes is beside it. */
const refusal = `function () { const e = document.querySelector('[data-repo-error]'); return !e ? 'nothing' : e.querySelector('p').textContent + (e.querySelector('[data-action="trust-workspace"]') ? ' + yes' : ''); }`;
/** The same in both looks, with the chat beside the page. */
const inBothLooks = async (cdp, name) => {
    for (const look of ['light', 'dark']) {
        await cdp.call("function (look) { return (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: look }).then(() => true, String); }", look);
        check(await until(cdp, look, "function () { return document.documentElement.classList.contains('dark') ? 'dark' : 'light'; }") === look, `${name}: the ${look} look is on`);
        await picture(cdp, `${name}-${look}`, [1000, 1440]);
        console.log(`  the chat is ${await cdp.evaluate(`document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place')`)} at 1440`);
    }
};
const picture = async (cdp, name, widths = [480, 1440]) => {
    mkdirSync(pictures, { recursive: true });
    for (const width of widths) {
        await size(cdp, width);
        if (width === 1000) check(await cdp.evaluate(`document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place') === 'docked'`), `${name}: the chat stands beside the page at 1000`);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (shot.result?.data) writeFileSync(join(pictures, `${name}-${width}.png`), Buffer.from(shot.result.data, 'base64'));
    }
};

console.log('\nTHE TRUST STEP — what a person sees, in the real app\n');
const record = join(home, '.genie', 'runtime', 'workspace-trust.json');
const acme = workspaceFolder('acme', 'echo trust-step-probe');
const other = withOneInside(workspaceFolder('still-waiting', 'echo control-probe'));
const quiet = withOneInside(join(root, 'nothing-to-run'));
const near = withAFolderAsRemote(join(root, 'timetable'));
const both = withAFolderAsRemote(withOneInside(join(root, 'timetable-and-website')));
const recipes = withACheck(join(root, 'recipes'));

let app = launch();
let cdp = null;
try {
    cdp = await Cdp.connect();
    await cdp.evaluate('document.readyState');
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '0. the app is up, on a home of its own');

    console.log(`  add: ${String(await addAll(cdp, [acme, other, quiet, near.folder, both.folder, recipes.folder])).slice(0, 320)}`);
    check(await reconnect(cdp), '0b. the app has its own connection back');
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const acmeId = await idOf(cdp, acme);
    const otherId = await idOf(cdp, other);
    check(typeof acmeId === 'string' && typeof otherId === 'string', '1. two workspaces added', `${acmeId}, ${otherId}`);

    await open(cdp, acmeId);
    check(await waitFor(cdp, `Boolean(${stepFor(acmeId)})`), '2. the step is at the top of the workspace');
    check(await cdp.evaluate(`(${stepFor(acmeId)}?.textContent ?? '').includes('echo trust-step-probe')`), '3. it names what would run');
    check(await cdp.evaluate(`Boolean(document.querySelector('[data-trust-first]'))`), '4. it says it is not trusted yet');
    check(await cdp.evaluate(`document.querySelector('[data-surface="workspace"]').firstElementChild === ${stepFor(acmeId)}`), '5. it comes first on the page');

    // A YES THAT CANNOT BE SAVED: something is in the way of the record.
    rmSync(record, { force: true });
    mkdirSync(record, { recursive: true });
    writeFileSync(join(record, 'in-the-way'), 'x');
    await cdp.evaluate(`document.querySelector('[data-action="trust-workspace"]').click(); true`);
    const refused = await waitFor(cdp, `Boolean(${stepFor(acmeId)}?.querySelector('[role="alert"]'))`, 30_000);
    if (!refused) {
        // What the page and main say, on the way to a failure: the first thing wanted when this row goes red.
        const seen = await cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((data) => JSON.stringify({ step: Boolean(${stepFor(acmeId)}), busy: Boolean(document.querySelector('[data-trust-busy]')), route: document.querySelector('[data-route]')?.textContent ?? null, steps: (data.trust ?? []).map((row) => row.workspaceId) }))`);
        console.log(`  at the failure: ${seen}; the record there now: ${existsSync(record) ? (readdirSync(record, { withFileTypes: false }).join(',') || 'an empty folder') : 'nothing'}`);
    }
    check(refused, '6. a yes that cannot be saved says why');
    check(await cdp.evaluate(`Boolean(document.querySelector('[data-action="trust-workspace-retry"]'))`), '7. and offers Retry');
    check(await cdp.evaluate(`Boolean(${stepFor(acmeId)})`), '8. and the workspace is still not trusted');

    // THE YES, WITH THE WAY CLEAR.
    rmSync(record, { recursive: true, force: true });
    await cdp.evaluate(`(() => {
        window.__trustBusy = false;
        new MutationObserver(() => { if (document.querySelector('[data-trust-busy]')) window.__trustBusy = true; }).observe(document.body, { childList: true, subtree: true });
        document.querySelector('[data-action="trust-workspace-retry"]').click();
        return true;
    })()`);
    check(await waitFor(cdp, `!${stepFor(acmeId)}`), '9. the step goes');
    check(await cdp.evaluate('window.__trustBusy === true'), '10. it showed progress on the way');
    check(existsSync(record), '11. the yes was saved', existsSync(record) ? readFileSync(record, 'utf8').slice(0, 120) : 'no record');

    await open(cdp, otherId);
    check(await waitFor(cdp, `Boolean(${stepFor(otherId)})`), '12. CONTROL: the workspace nobody trusted still has its step');

    // WHAT GENIE DOES NOT LOOK INTO, said once: in the step where there is one, and as a line of its own where nothing was asked.
    const inStep = await untilSaid(cdp, otherId, 1);
    check(inStep.times === 1 && !inStep.alone, '12b. its step says once that Genie does not look inside the repositories there', JSON.stringify(inStep));
    await picture(cdp, 'in-the-step');
    const quietId = await idOf(cdp, quiet);
    await open(cdp, quietId);
    const alone = await untilSaid(cdp, quietId, 1);
    check(alone.times === 1 && alone.alone && alone.first && alone.button, '12c. one with nothing to run has no step, and says it once at the top with the yes beside it', JSON.stringify(alone));
    await picture(cdp, 'a-line');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(400);
    check((await saysIt(cdp, quietId)).fits, '12d. the line and its button fit in a window of 480');
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.call('function () { document.querySelector(\'section[data-leaves-out] [data-action="trust-workspace"]\').click(); }');
    const gone = await untilSaid(cdp, quietId, 0, 30_000);
    check(gone.times === 0, '12e. the yes takes the line away', JSON.stringify(gone));
    check(readFileSync(record, 'utf8').includes(quietId), '12f. and was saved');
    await picture(cdp, 'after-the-yes');

    // A REMOTE THAT IS A FOLDER: the same line, and a push that says the same and goes nowhere until the yes.
    const bothId = await idOf(cdp, both.folder), nearId = await idOf(cdp, near.folder);
    await open(cdp, bothId);
    const one = await untilSaid(cdp, bothId, 1, 60_000, BOTH);
    check(one.times === 1 && one.first && await cdp.evaluate(`document.querySelectorAll('[data-leaves-out]').length === 1 && document.querySelectorAll('[data-surface="workspace"] [data-action="trust-workspace"]').length === 1`), '12g. where both wait there is one line with one button', JSON.stringify(one));
    await inBothLooks(cdp, 'both-wait');
    // Saving to the repository looks for the changes of others first: it says why it could not, with the same yes, and looks again after it.
    const saving = "function () { const e = document.querySelector('[data-save-dialog]'); return !e ? 'nothing' : e.querySelector('[data-save-loading]') ? 'looking' : `${e.querySelector('[data-save-warning]') ? 'told' : 'quiet'}${e.querySelector('[data-action=\"trust-workspace\"]') ? ' + yes' : ''}`; }";
    check(await press(cdp, '[data-action="save-to-repo"]') && await until(cdp, 'told + yes', saving) === 'told + yes', '12ga. Save to repo says what it could not look at, with the yes beside it', await cdp.call(saving));
    check((await cdp.evaluate("document.querySelector('[data-save-warning]')?.textContent ?? ''")).includes(FETCH), '12gb. in the words of the workspace');
    for (const width of [480, 760, 1000, 1440]) { await size(cdp, width); const at = await cdp.call(inView, '[data-save-dialog] [data-action="trust-workspace"]'); check(at === 'whole', `12gc. its button is whole in a window of ${width}`, at); }
    await picture(cdp, 'save-waits', [480, 1440]); await inBothLooks(cdp, 'save-waits');
    check(await press(cdp, '[data-save-dialog] [data-action="trust-workspace"]') && await until(cdp, 'quiet', saving) === 'quiet', '12gd. the yes takes it away', await cdp.call(saving));
    await picture(cdp, 'save-trusted', [1440]);
    check(await press(cdp, '[data-action="save-to-repo-close"]') && await until(cdp, 'nothing', saving) === 'nothing', '12ge. and the dialog closes');
    await open(cdp, nearId);
    const waits = await untilSaid(cdp, nearId, 1, 60_000, PUSH);
    check(waits.times === 1 && waits.alone && waits.first && waits.button, '12h. a workspace whose remote is a folder says once that nothing is pushed there yet', JSON.stringify(waits));
    await inBothLooks(cdp, 'push-waits');
    // The panels of plugins stand among the terminals.
    await cdp.call('function (id) { window.location.hash = `#genie://workspace/${id}?view=terminals`; }', nearId);
    check(await press(cdp, '[data-action="add-plugin-pane"]') && await press(cdp, '[data-plugin-panel="ai.genie.repository/changes"]') && await press(cdp, '[data-action="repo-push"]'), '12i. the Repository panel opens, and its Push is pressed');
    const said = await until(cdp, `${PUSH_AGAIN} + yes`, refusal);
    check(said === `${PUSH_AGAIN} + yes`, '12j. the push says why and what to do, with the yes beside it', said);
    check(near.arrived() === '', '12k. and nothing was pushed', near.arrived());
    await inBothLooks(cdp, 'push-refused');
    check(await press(cdp, '[data-repo-error] [data-action="trust-workspace"]') && await until(cdp, 'nothing', refusal) === 'nothing', '12l. the yes beside it takes the sentence away');
    const quietNow = await untilSaid(cdp, nearId, 0, 30_000, PUSH);
    check(quietNow.times === 0 && readFileSync(record, 'utf8').includes(nearId), '12m. and the line at the top, and is saved', JSON.stringify(quietNow));
    await picture(cdp, 'push-trusted', [1440]);
    // Long enough for a push that nobody pressed to have come.
    await sleep(3000);
    check(near.arrived() === '', '12n. the yes did not push by itself', near.arrived());
    check(await press(cdp, '[data-action="repo-push"]'), '12o. Push again, in the same run of the app');
    let came = '';
    for (const end = Date.now() + 30_000; Date.now() < end && came === ''; await sleep(250)) came = near.arrived();
    check(came.startsWith('refs/heads/') && await cdp.call(refusal) === 'nothing', '12p. and it goes through', came);
    await picture(cdp, 'pushed', [1440]);

    // A COMMIT WHERE A CHECK RUNS: said above the message before anything is pressed, and what was typed stays.
    const recipesId = await idOf(cdp, recipes.folder);
    const commitLine = `function () { const e = document.querySelector('[data-repo-waits]'), field = document.querySelector('[data-git-commit-composer] input'); return !e ? 'nothing' : [e.querySelector('p').textContent, e.querySelector('[data-action="trust-workspace"]') ? 'yes' : 'no yes', e.getAttribute('role') ?? 'quiet', e.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING ? 'above' : 'below'].join(' | '); }`;
    const typed = "function () { return document.querySelector('[data-git-commit-composer] input').value; }";
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await open(cdp, recipesId);
    await cdp.call('function (id) { window.location.hash = `#genie://workspace/${id}?view=terminals`; }', recipesId);
    check(await press(cdp, '[data-action="add-plugin-pane"]') && await press(cdp, '[data-plugin-panel="ai.genie.repository/changes"]'), '12q. the Repository panel of a workspace with a check opens');
    const before12 = await until(cdp, `${CHECKS} | yes | quiet | above`, commitLine);
    check(before12 === `${CHECKS} | yes | quiet | above`, '12r. it is said above the message before anything is pressed, with the yes beside it', before12);
    check(await cdp.evaluate(`document.querySelectorAll('[data-leaves-out]').length`) === 0, '12s. and not a second time at the top');
    const left = await cdp.call("function () { return [...document.querySelectorAll('[data-repo-waits] p')].map((p) => p.textContent).slice(1).join(' | '); }");
    check(left === LEFT, '12sa. what is left out is said there too, once', left);
    for (const width of [480, 760, 1000, 1440]) {
        await size(cdp, width);
        const at = [await cdp.call(inView, '[data-repo-waits]'), await cdp.call(inView, '[data-repo-waits] [data-action="trust-workspace"]')];
        check(at.every((one) => one === 'whole'), `12t. the line and its button are whole in a window of ${width}`, at.join(' '));
        await picture(cdp, 'commit-waits', [width]);
    }
    await inBothLooks(cdp, 'commit-waits');
    // What the yes lets git run is one press away from the yes.
    const runs = "function () { const e = document.querySelector('[data-repo-waits] [data-git-runs]'); return !e ? 'none' : `${e.open ? 'open' : 'folded'} ${[...e.querySelectorAll('li')].map((li) => li.innerText.split(/[^!-~]+/).join(' ').trim()).join(' / ')}`; }";
    check((await cdp.call(runs)).startsWith('folded'), '12ta. what git would run is folded beside the yes', await cdp.call(runs));
    check(await press(cdp, '[data-repo-waits] [data-git-runs] summary') && /^open .*pre-commit/.test(await cdp.call(runs)) && (await cdp.call(runs)).includes('post-checkout'), '12tb. opened, it names the git hooks', await cdp.call(runs));
    for (const width of [480, 760, 1000, 1440]) { await size(cdp, width); const at = await cdp.call(inView, '[data-repo-waits] [data-git-runs] ul'); check(at === 'whole', `12tc. that list is whole in a window of ${width}`, at); await picture(cdp, 'what-git-runs', [width]); }
    check(await press(cdp, '[data-repo-waits] [data-git-runs] summary') && (await cdp.call(runs)).startsWith('folded'), '12td. and it folds again');
    check(await press(cdp, '[data-git-commit-composer] input'), '12u. the message is written');
    await cdp.send('Input.insertText', { text: 'Add bread and soup' });
    check(await cdp.call(inView, '[data-git-commit-composer] button[type="submit"]') === 'whole' && await press(cdp, '[data-git-commit-composer] button[type="submit"]'), '12v. the commit is pressed');
    const pressed = await until(cdp, `${COMMIT_AGAIN} | yes | alert | above`, commitLine);
    check(pressed === `${COMMIT_AGAIN} | yes | alert | above` && await cdp.call(refusal) === 'nothing', '12w. the line says it, and nothing else does', pressed);
    check(await cdp.call(typed) === 'Add bread and soup' && recipes.last() === 'first' && !recipes.ran(), '12x. the message is still there, nothing is committed and no check has run', recipes.last());
    for (const width of [480, 1000, 1440]) { await size(cdp, width); const at = await cdp.call(inView, '[data-repo-waits]'); check(at === 'whole', `12xa. that line is whole in a window of ${width}`, at); await picture(cdp, 'commit-refused', [width]); }
    check(await press(cdp, '[data-repo-waits] [data-action="trust-workspace"]') && await until(cdp, 'nothing', commitLine) === 'nothing', '12y. the yes beside it takes the line away');
    check(await cdp.call(typed) === 'Add bread and soup' && recipes.last() === 'first', '12z. the message is still there, and nothing was committed by itself');
    await picture(cdp, 'commit-trusted', [1440]);
    check(await cdp.call(inView, '[data-git-commit-composer] button[type="submit"]') === 'whole' && await press(cdp, '[data-git-commit-composer] button[type="submit"]'), '12za. the same press again');
    let made = '';
    for (const end = Date.now() + 30_000; Date.now() < end && made !== 'Add bread and soup'; await sleep(250)) made = recipes.last();
    check(made === 'Add bread and soup' && recipes.ran(), '12zb. it is committed, and the check has run', made);
    await picture(cdp, 'committed', [1440]);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    cdp.close();
    cdp = null;
    await stop(app);

    app = launch();
    cdp = await Cdp.connect();
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '13. relaunched');
    // The relaunch is against a NEW genie-host: the one before it is gone, and the record names another.
    const before = stopped.at(-1) ?? { host: null, gone: null };
    let after = hostPid();
    for (const end = Date.now() + 20_000; (after === null || after === before.host) && Date.now() < end;) { await sleep(200); after = hostPid(); }
    check(before.host !== null && before.gone === true && after !== null && after !== before.host, '13b. on a new genie-host (the old one stopped)', `${before.host} -> ${after}`);
    await open(cdp, otherId);
    const stillAsks = await waitFor(cdp, `Boolean(${stepFor(otherId)})`);
    if (!stillAsks) {
        // What the page and main say, on the way to a failure: the first thing wanted when this row goes red.
        const seen = await cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((data) => JSON.stringify({ hash: window.location.hash, trust: (data?.trust ?? []).map((s) => s.workspaceId ?? s.id ?? '?'), surface: (document.querySelector('[data-surface]')?.getAttribute('data-surface') ?? 'none'), text: (document.body?.innerText ?? '').slice(0, 200) }))`);
        console.log(`  at the failure: ${String(seen).slice(0, 600)}`);
        // genie-host's own words: it keeps the verdicts, and a relaunch may have started a new one.
        const hostLog = join(home, '.genie', 'logs', 'genie-host.log');
        const lines = existsSync(hostLog) ? readFileSync(hostLog, 'utf8').split(/\r?\n/).filter((l) => /trust|host|ready|workspace/i.test(l)).slice(-25) : ['no host log at ' + hostLog];
        console.log(`  genie-host.log (filtered):\n    ${lines.map((l) => l.slice(0, 220)).join('\n    ')}`);
    }
    check(stillAsks, '14. CONTROL: after the relaunch that one still asks, so a missing step below means something');
    await open(cdp, acmeId);
    check(await waitFor(cdp, `document.querySelector('[data-surface="workspace"]')?.getAttribute('data-workspace') === '${word(acmeId)}'`), '15. the trusted workspace opens');
    // Long enough for a step that was coming to have come: the control above came in this run.
    await sleep(3000);
    check(await cdp.evaluate(`!${stepFor(acmeId)}`), '16. it reads trusted after a relaunch');
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.message : String(error));
} finally {
    if (cdp) {
        try {
            const text = await cdp.evaluate(`document.querySelector('[data-surface]')?.innerText?.slice(0, 400) ?? '(no surface)'`);
            if (failures.length > 0) console.log(`  on screen: ${String(text).replace(/\s+/g, ' ')}`);
        } catch { /* the page has gone */ }
        cdp.close();
    }
    await stop(app);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    if (failures.length > 0) {
        // Where the record really is: a home the app did not take would make the obstacle above stand in nothing's way.
        const found = [];
        const look = (dir, depth) => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name);
                if (entry.name === 'workspace-trust.json') found.push(`${path}${entry.isDirectory() ? ' (folder)' : ''}`);
                if (entry.isDirectory() && depth < 5) look(path, depth + 1);
            }
        };
        try { look(home, 0); } catch (error) { console.log(`  could not look: ${String(error)}`); }
        console.log(`  the record: expected ${record}; found ${found.join(', ') || 'none under the home'}; os home in this script ${homedir()}`);
    }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}

if (failures.length > 0) {
    console.log(`\nTRUST STEP FAILED — ${failures.length} check(s):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
}
console.log('\nTRUST STEP OK');
process.exit(0);
