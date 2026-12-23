#!/usr/bin/env node
/**
 * REAL BUTTONS AND REAL MENUS, SEEN (Tynn #1115) — the real app on a test machine, its screens shot over CDP after the last
 * raw <button>s in Shell, Workspace and the Tynn board became react-fancy Buttons, and the hand-built menus react-fancy
 * Dropdowns (the Tynn board's Start choice and Assign picker, the workspace strip's "+ plugin") and a MultiSwitch (the
 * terminal layout). Test machines only: it writes a keychain entry and a seeded profile.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   node scripts/smoke-seed.mjs && dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/real-buttons-shots-cdp.mjs <out-dir>
 *
 * Tynn is a small fake over real TLS (as scripts/agent-never-minted-cdp.mjs): the host reaches it through HTTPS_PROXY, a
 * local CONNECT proxy that sends tynn.ai to it, and trusts its CA through SSL_CERT_FILE. It answers who you are, the board
 * (one backlog story, claims optional so Start is a choice, Assign offered) and the claimants; everything else 404s.
 *
 * Shots, in <out-dir>: 01 the terminals strip, empty; 02 with two terminals (layout switch, tabs, + terminal, + code);
 * 03 the layout switched to columns; 04 the close confirmation; 05 the workspace settings (repos); 06 the Shell's unknown
 * workspace page; 07 the Tynn board; 08 its Start menu open; 09 its Assign menu open; 10 the New story form's Create (a
 * filled primary). The close confirmation and Create are checked filled by their computed background, not only by eye. Prints `### shots <check>=PASS|FAIL`
 * per step and `### shots=PASS|FAIL`. Capped at 6 min; every exit ends what it started.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.env.CI && process.env.GENIE_TEST_MACHINE !== '1' && userInfo().username !== 'genie') { console.error('refusing: this writes a keychain entry and a seeded profile; test machines only'); process.exit(2); }

process.env.XDG_RUNTIME_DIR ??= `/run/user/${userInfo().uid}`;
process.env.DBUS_SESSION_BUS_ADDRESS ??= `unix:path=${process.env.XDG_RUNTIME_DIR}/bus`;
const OUT = resolve(process.argv[2] ?? 'ci-out/real-buttons-shots');
const PORT = Number(process.env.CDP_PORT ?? 9431);
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'VM Person', email: 'vm@example.invalid' };
const PROJECT = 'vm-project-1';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:inbox'];
const home = join(homedir(), '.genie');
const require = createRequire(`${process.cwd()}/`);
const work = mkdtempSync(join(tmpdir(), 'real-buttons-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (line) => console.log(`--- ${line}`);
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### shots ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };
const until = async (what, ms, read) => {
    const end = Date.now() + ms;
    for (;;) {
        const value = await read().catch(() => null);
        if (value) return value;
        if (Date.now() > end) { say(`gave up waiting for ${what} after ${ms / 1000} s`); return null; }
        await sleep(400);
    }
};
const hostRecord = () => { try { return JSON.parse(readFileSync(join(home, 'runtime', 'host.json'), 'utf8')); } catch { return null; } };

let window = null;
let cdp = null;
const servers = [];
async function finish() {
    if (cdp && failures.length > 0) { try { await shot('failure'); } catch { /* gone */ } }
    const host = hostRecord();
    for (const pid of [window?.pid, host?.pid]) { if (pid) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } } }
    await sleep(1500);
    for (const pid of [window?.pid, host?.pid]) { if (pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
    for (const server of servers) { try { server.closeAllConnections(); server.close(); } catch { /* gone */ } }
    try { rmSync(work, { recursive: true, force: true }); } catch { /* gone */ }
    console.log(`### shots=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-6-min-cap'); void finish(); }, 330_000).unref();

class Cdp {
    #ws; #id = 1; #pending = new Map();
    static async connect(url) {
        const c = new Cdp();
        c.#ws = new WebSocket(url);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        await new Promise((res, rej) => { c.#ws.addEventListener('open', res, { once: true }); c.#ws.addEventListener('error', () => rej(new Error('CDP socket error')), { once: true }); });
        return c;
    }
    send(method, params = {}) {
        const id = this.#id++;
        // Every call is bounded: a window that stops answering fails the step by name instead of holding the run to its cap.
        return Promise.race([
            new Promise((r) => { this.#pending.set(id, r); this.#ws.send(JSON.stringify({ id, method, params })); }),
            sleep(20_000).then(() => { throw new Error(`${method} had no answer in 20 s`); }),
        ]).then((f) => {
            if (f.error) throw new Error(`${method}: ${f.error.message}`);
            return f.result;
        });
    }
    async evaluate(expression) {
        const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(`page threw: ${r.exceptionDetails.exception?.description ?? '?'}`);
        return r.result?.value;
    }
    /** Runs a fixed function in the page with values as CDP arguments, never as code text (scripts/cdp-call.mjs). */
    async call(fn, ...args) {
        const raw = (method, params) => this.send(method, params).then((result) => ({ result }), (e) => ({ error: { message: e.message } }));
        const f = await callFunction(raw, fn, args);
        if (f?.error) throw new Error(`Runtime.callFunctionOn: ${f.error.message}`);
        if (f?.result?.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f?.result?.result?.value;
    }
}
async function shot(name) {
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64'));
    console.log(`SHOT ${name}.png`);
}
const present = (sel) => cdp.call((s) => Boolean(document.querySelector(s)), sel);
const press = (sel) => cdp.call((s) => { const el = document.querySelector(s); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, sel);
const go = (hash) => cdp.call((h) => { window.location.hash = h; return true; }, hash);
/** react-fancy's Button marks itself; a raw <button> does not. */
const fancy = (sel) => cdp.call((s) => document.querySelector(s)?.hasAttribute('data-react-fancy-button') ?? null, sel);
/** An element's computed background, to tell a filled (danger, primary) button from a neutral one. */
const fill = (sel) => cdp.call((s) => { const el = document.querySelector(s); return el ? getComputedStyle(el).backgroundColor : null; }, sel);
/** The box of an element, for a size and alignment read beside the shot. */
const box = (sel) => cdp.call((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(',') : null; }, sel);
const rawButtons = () => cdp.evaluate(`[...document.querySelectorAll('button:not([data-react-fancy-button]):not([role=radio]):not([role=menuitem]):not([role=tab]):not([data-react-fancy-dropdown-trigger])')].filter((b) => !b.closest('[data-react-fancy-sidebar], [data-react-fancy-prompt-input], [data-react-fancy-tabs], [data-react-fancy-kanban]')).length`);

const STORY = { id: 's1', story_number: 7, title: 'A backlog story to start', status: 'backlog', order: 0, task_count: 2, tasks_done: 0, claimed_by: null, claimed_by_me: false, can_start: true, can_move_to_qa: false, version_active: true };
const BOARD = {
    project_id: PROJECT, level: 'stories', version_id: 'v1', story_id: null, active_story: null, versions: [], tasks: null,
    active_version: { id: 'v1', number: '0.4', title: 'The line', status: 'active' },
    stories: [STORY, { ...STORY, id: 's2', story_number: 8, title: 'One in progress', status: 'in_progress', claimed_by: { type: 'user', id: 'u2', name: 'Ada Lovelace' } }],
    claims: { mode: 'optional', policy: 'any', can_assign: true },
};
const CLAIMANTS = { claimants: [{ type: 'user', id: 'u2', name: 'Ada Lovelace' }, { type: 'agent', id: 'a1', name: 'Builder Bot' }] };
const asked = [];
function tynnAnswers(req, res) {
    req.on('data', () => {});
    req.on('end', () => {
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        const path = (req.url ?? '').split('?')[0];
        asked.push(`${req.method} ${path}`);
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === `/api/v1/projects/${PROJECT}/board`) return reply(200, BOARD);
        if (path === `/api/v1/projects/${PROJECT}/claimants`) return reply(200, CLAIMANTS);
        return reply(404, { message: 'Not Found' });
    });
}

try {
    mkdirSync(OUT, { recursive: true });
    say(`out ${OUT}; DBUS_SESSION_BUS_ADDRESS=${process.env.DBUS_SESSION_BUS_ADDRESS}; DISPLAY=${process.env.DISPLAY ?? ''}`);
    const out = join(work, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: ['src/main/x509.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Real Buttons Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    const caFile = join(work, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    say(`fake tynn.ai on ${fakePort}, its proxy on ${proxy.address().port}`);

    // Signed in to Tynn, and the seeded workspace (smoke-seed.mjs: `tynn`, this folder) linked to the fake's project.
    const { AsyncEntry } = require('@napi-rs/keyring');
    // A keychain with no default collection asks for one in a GUI prompt and never answers: bounded, and said (exit 3).
    const wrote = await Promise.race([
        new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING).then(() => 'ok', (e) => `threw: ${e instanceof Error ? e.message : String(e)}`),
        sleep(20_000).then(() => 'no answer in 20 s'),
    ]);
    say(`keychain write: ${wrote}`);
    if (wrote !== 'ok') { console.log(`### shots keychain=UNAVAILABLE  ${wrote}`); process.exit(3); }
    mkdirSync(join(home, 'credentials'), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });
    const manifest = join(process.cwd(), 'project.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), tynn: { projectId: PROJECT } }, null, 2));

    say('launching');
    const env = { ...process.env, GENIE_PAGE_PROBE: '1', HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: caFile, XDG_SESSION_TYPE: 'x11', DISPLAY: process.env.DISPLAY ?? ':0' };
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy']) delete env[name];
    window = spawn(require('electron'), ['.', '--no-sandbox', '--ozone-platform=x11', `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' });
    // The main window, never the host-wait page or another of Genie's windows (scripts/cdp-main-window.mjs).
    const page = await until('the main window on the debugger port', 120_000, async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5_000) })).json()));
    if (!page) throw new Error('no main window on the debugger port');
    say(`main window: ${page.url}`);
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await until('window.genie', 30_000, () => cdp.evaluate('typeof window.genie === "object"'));
    say('window.genie is up');
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const signedIn = await until('the Tynn sign-in', 60_000, () => cdp.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)'));
    check(signedIn === USER.name, 'signed-in-to-the-fake-tynn', String(signedIn));

    // THE WORKSPACE STRIP.
    await go('#genie://workspace/tynn?view=terminals');
    check(Boolean(await until('the empty terminals view', 30_000, () => present('[data-terminal-add-empty]'))), 'terminals-view');
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    check(await fancy('[data-terminal-add-empty]') === true, 'open-a-terminal-is-a-fancy-button');
    await sleep(500);
    await shot('01-terminals-empty');
    await press('[data-terminal-add-empty]');
    await until('a terminal tab', 30_000, () => present('[data-terminal-tab]'));
    await press('[data-terminal-add]');
    await until('two terminal tabs', 30_000, () => cdp.evaluate(`document.querySelectorAll('[data-terminal-tab]').length >= 2`));
    await sleep(1500);
    check(await fancy('[data-terminal-add]') === true && await fancy('[data-terminal-close]') === true && await fancy('[data-terminal-hide]') === true, 'strip-controls-are-fancy-buttons');
    check(await present('[data-layout-control] [data-react-fancy-multi-switch][role="radiogroup"]'), 'layout-is-a-multiswitch');
    console.log(`  boxes: strip ${await box('[data-terminal-tabs]')} · layout ${await box('[data-layout-control]')} · tab ${await box('[data-terminal-tab]')} · +terminal ${await box('[data-terminal-add]')}`);
    await shot('02-terminal-strip');
    await cdp.evaluate(`[...document.querySelectorAll('[data-layout-control] [role="radio"]')].find((r) => r.textContent === 'columns')?.click(); true`);
    check(Boolean(await until('columns checked', 10_000, () => cdp.evaluate(`[...document.querySelectorAll('[data-layout-control] [role="radio"]')].find((r) => r.textContent === 'columns')?.getAttribute('aria-checked') === 'true'`))), 'layout-pick-is-kept');
    await sleep(800);
    await shot('03-layout-columns');
    await press('[data-terminal-close]');
    check(Boolean(await until('the close confirmation', 10_000, () => present('[data-action="confirm-close-terminal"]'))), 'close-asks-first');
    check(await fancy('[data-action="confirm-close-terminal"]') === true && await fancy('[data-action="cancel-close-terminal"]') === true, 'confirm-and-cancel-are-fancy-buttons');
    const danger = await fill('[data-action="confirm-close-terminal"]');
    const neutral = await fill('[data-action="cancel-close-terminal"]');
    check(Boolean(danger) && danger !== neutral && danger !== 'rgba(0, 0, 0, 0)', 'close-terminal-keeps-its-danger-fill', `Close terminal ${danger} · Cancel ${neutral}`);
    await shot('04-close-confirm');
    await press('[data-action="cancel-close-terminal"]');
    console.log(`  raw buttons left on the terminals view: ${await rawButtons()}`);

    // THE WORKSPACE SETTINGS (its repos).
    await go('#genie://workspace/tynn?view=settings');
    check(Boolean(await until('the repos list', 20_000, () => present('[data-action="open-repo"]'))), 'workspace-settings');
    check(await fancy('[data-action="open-repo"]') === true, 'repo-open-is-a-fancy-button');
    await cdp.evaluate(`document.querySelector('[data-action="open-repo"]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(500);
    await shot('05-workspace-settings');

    // THE SHELL: a workspace that is not registered.
    await go('#genie://workspace/no-such-workspace');
    check(Boolean(await until('the unknown-workspace page', 20_000, () => present('[data-surface="workspace-unknown"] [data-nav="genie://dashboard"]'))), 'shell-unknown-workspace');
    check(await fancy('[data-surface="workspace-unknown"] [data-nav="genie://dashboard"]') === true, 'back-to-the-dashboard-is-a-fancy-button');
    await shot('06-shell-unknown-workspace');

    // THE TYNN BOARD.
    await go('#genie://workspace/tynn?view=tynn');
    await until('the Tynn page nav', 30_000, () => present('[data-tynn-section="board"]'));
    await press('[data-tynn-section="board"]');
    const card = await until('the board with its backlog card', 45_000, () => present('[data-tynn-start-choice="s1"]'));
    check(Boolean(card), 'tynn-board', asked.filter((a) => a.includes('/board')).slice(0, 3).join(' | '));
    check(await fancy('[data-tynn-start-choice="s1"]') === true && await fancy('[data-tynn-open="s1"]') === true && await fancy('[data-tynn-crumb="versions"]') === true, 'board-controls-are-fancy-buttons');
    await sleep(800);
    await shot('07-tynn-board');
    await press('[data-tynn-start-choice="s1"]');
    const startMenu = await until('the Start menu', 10_000, () => cdp.evaluate(`(() => { const m = document.querySelector('[data-react-fancy-dropdown]'); return m ? [...m.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim()).join(' / ') : null; })()`));
    check(startMenu === 'Claim + Start / Start', 'start-is-a-fancy-dropdown', String(startMenu));
    console.log(`  boxes: start ${await box('[data-tynn-start-choice="s1"]')} · menu ${await box('[data-react-fancy-dropdown]')}`);
    await sleep(400);
    await shot('08-tynn-start-menu');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the Start menu closed', 5_000, async () => !(await present('[data-react-fancy-dropdown]')));
    await press('[data-tynn-assign="s1"]');
    const assignMenu = await until('the Assign menu with its claimants', 15_000, () => cdp.evaluate(`(() => { const m = document.querySelector('[data-react-fancy-dropdown]'); const names = m ? [...m.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim()) : []; return names.length >= 2 ? names.join(' / ') : null; })()`));
    check(Boolean(assignMenu) && assignMenu.includes('Ada Lovelace') && assignMenu.includes('Builder Bot'), 'assign-is-a-fancy-dropdown-with-claimants', String(assignMenu));
    await sleep(400);
    await shot('09-tynn-assign-menu');

    // CREATE: the New story form's submit is a primary (blue) react-fancy Button, filled in dark mode too.
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the Assign menu closed', 5_000, async () => !(await present('[data-react-fancy-dropdown]')));
    await press('[data-tynn-new="story"]');
    check(Boolean(await until('the New story form', 10_000, () => present('[data-tynn-new-form="story"] [data-tynn-submit]'))), 'new-story-form');
    for (const [field, words] of [['input[aria-label="Title"]', 'A story from the shots'], ['textarea[aria-label="Description"]', 'Its description.']]) {
        await cdp.call((s) => { document.querySelector(s)?.focus(); return true; }, `[data-tynn-new-form="story"] ${field}`);
        await cdp.send('Input.insertText', { text: words });
    }
    const enabled = await until('Create enabled', 5_000, () => cdp.evaluate(`document.querySelector('[data-tynn-submit]')?.disabled === false`));
    const primary = await fill('[data-tynn-submit]');
    const plain = await fill('[data-tynn-cancel]');
    check(Boolean(enabled) && await fancy('[data-tynn-submit]') === true && Boolean(primary) && primary !== plain && primary !== 'rgba(0, 0, 0, 0)', 'create-is-a-filled-primary-fancy-button', `Create ${primary} · Cancel ${plain}`);
    await sleep(400);
    await shot('10-tynn-create');
} catch (error) {
    check(false, 'run', error instanceof Error ? error.message : String(error));
}
await finish();
