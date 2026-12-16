#!/usr/bin/env node
/**
 * WHAT NEEDS THE PERSON IS AT THE TOP, AND WHAT NO LONGER WAITS IS GONE (Tynn issue #770), in a real window on a TEST
 * MACHINE, never a desktop.
 *
 *   node scripts/dashboard-notices-cdp.mjs [out-dir]     (an Azure queue job runs it; it refuses anywhere but CI or a test machine)
 *
 * The owner's report (2026-11-29): "WHY ARE THESE STUPID NOTIFICATIONS STILL AT THE BOTTOM OF THE DASHBOARD" — under the
 * agent table, a "Genie · items that belong to no agent" row held "<account email>: 95% of the weekly window used", and its
 * Dismiss answered in red "This is no longer waiting here: it was answered, dismissed or withdrawn. Nothing was sent."
 *
 * The seed: three workspaces, three stub-codex agents running, and three kept rate-limit notices (genie-host's
 * limit-alert-notices.json): LIVE (its window resets in 6 days), DEAD (reset an hour before the run: never drawn) and SOON
 * (resets ~40 s after launch: drawn, then it must leave on its own, with no reload).
 *
 * Checks: (0) up, three agent rows (the control); (1) the Genie row is above the agent table; (2) it is open without a
 * click, LIVE drawn with its Dismiss; (3) no address in it; (4) DEAD is not drawn; (5) SOON is drawn at first (the control
 * for 6); (6) SOON leaves when its window resets, with no reload; (7) LIVE's Dismiss clears it; (8) no "no longer waiting"
 * line anywhere. On a tree without the fix, the row opens the Genie row and presses SOON's Dismiss after its reset, so its
 * shots show the owner's screen. Out: 1-top.png, 2-after-reset.png, 3-after-dismiss.png, proof.json. Exit 0 all proven;
 * 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'dashboard-notices'));
const PORT = Number(process.env.DASHBOARD_NOTICES_CDP_PORT ?? 9367);
const WIDTH = 1280;
const HEIGHT = 720;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'dashboard-notices-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
mkdirSync(runtime, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });

// THE SEED. Fixture names only (no person, no address).
const WORKSPACES = [{ id: 'northwind', name: 'northwind' }, { id: 'storefront', name: 'storefront' }, { id: 'orbitapi', name: 'orbit-api' }];
const hex = (n) => n.toString(16).padStart(2, '0').repeat(16);
const AGENTS = ['release-captain', 'docs-gardener', 'flaky-test-hunter'].map((name, i) => ({ name, id: `agent_${hex(0xe0 + i)}`, ws: WORKSPACES[i].id }));
const wsPaths = {};
for (const w of WORKSPACES) {
    const path = join(homedir(), 'projects', w.id);
    mkdirSync(path, { recursive: true });
    wsPaths[w.id] = path;
    writeFileSync(join(path, 'project.json'), `${JSON.stringify({ name: w.name }, null, 2)}\n`);
}
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(WORKSPACES.map((w) => ({ id: w.id, path: wsPaths[w.id] })), null, 2));
const nowIso = new Date().toISOString();
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(AGENTS.map((a) => ({
    id: a.id, workspaceId: a.ws, provider: 'codex', name: a.name, instructions: null, threadId: null,
    createdAt: nowIso, lastUsedAt: null, mode: 'manual', accessScope: 'none',
})), null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark', whats_new_seen_version: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version }, null, 2));

// The notices, as genie-host keeps them. The titles are as a tree WITHOUT the fix wrote them (an address first), so the
// before-shots show the owner's screen; with the fix a kept title still carries one, and check 3 proves what is drawn.
const DAY = 86_400_000;
const SOON_MS = 40_000;
const P = 'genie:limit-alert:';
const LIVE = { id: `${P}l1:account_a:7d:${RUN_BEGAN + 6 * DAY}`, title: 'ops@example.test: 95% of the weekly window used', body: 'Passed your 90% alert. Resets 9:00 AM.', at: RUN_BEGAN - 60_000, expiresAtMs: RUN_BEGAN + 6 * DAY, provider: 'claude' };
const DEAD = { id: `${P}l1:account_a:5h:${RUN_BEGAN - 3_600_000}`, title: 'ops@example.test: 97% of the 5-hour window used', body: 'Passed your 90% alert. Resets 8:00 AM.', at: RUN_BEGAN - 4 * 3_600_000, expiresAtMs: RUN_BEGAN - 3_600_000 };
const SOON = { id: `${P}l2:account_b:5h:${RUN_BEGAN + SOON_MS}`, title: 'ops@example.test: 91% of the 5-hour window used', body: 'Passed your 90% alert. Resets soon.', at: RUN_BEGAN - 60_000, expiresAtMs: RUN_BEGAN + SOON_MS };
writeFileSync(join(genieHome, 'limit-alert-notices.json'), JSON.stringify([LIVE, DEAD, SOON]));

const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
rmSync(join(tmpdir(), 'genie-stub-codex-plan'), { force: true });
rmSync(join(tmpdir(), 'genie-stub-codex-ticker'), { force: true });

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
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p, 30_000), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { this.#socket.close(); }
}

const nodeDir = dirname(process.execPath);
const env = {
    ...process.env,
    HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
    PATH: `${nodeDir}${delimiter}${process.env.PATH ?? ''}`,
};
const electron = createRequire(import.meta.url)('electron');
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
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    return left;
}
const finish = async (code) => { const left = await endEverything(); process.exit(left ? 1 : code); };
setTimeout(() => { say('FAIL the run\'s own deadline, 8 minutes'); void finish(1); }, 8 * 60_000).unref?.();

const proof = { checks: [], notes: [], seen: {} };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };

let cdp;
// Code text, or [fn, ...args]: a function run in the page with its arguments.
const ev = (expression) => cdp.evaluate(...[].concat(expression));
async function waitFor(label, expression, ms = 30_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { if (await ev(expression)) return true; } catch { /* no document yet */ }
        await sleep(300);
    }
    proof.notes.push(`timed out waiting for ${label}`);
    say(`NOTE timed out waiting for ${label}`);
    return false;
}
async function shot(name) {
    await sleep(700);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}`);
}
// A notice's row on the Dashboard, found in the page by its id; [fn, ...args] for ev and waitFor.
const shown = (id) => [(i) => Boolean(document.querySelector(`[data-surface="dashboard"] [data-deck-item="${CSS.escape(i)}"]`)), id];
const gone = (id) => [(i) => !document.querySelector(`[data-surface="dashboard"] [data-deck-item="${CSS.escape(i)}"]`), id];
const holds = (id, inner) => [(i, sel) => Boolean(document.querySelector(`[data-surface="dashboard"] [data-deck-item="${CSS.escape(i)}"]`)?.querySelector(sel)), id, inner];
const dismissOf = (id) => [(i) => { const row = document.querySelector(`[data-surface="dashboard"] [data-deck-item="${CSS.escape(i)}"]`); const b = row && [...row.querySelectorAll('button')].find((x) => (x.textContent ?? '').trim() === 'Dismiss'); if (!b) return false; b.click(); return true; }, id];

/** Where the Genie row and the agent table are, from the layout. */
const PLACE = `(() => {
  const surface = document.querySelector('[data-surface="dashboard"]');
  const genie = surface?.querySelector('[data-waiting-genie]');
  const table = surface?.querySelector('[data-dashboard-table]');
  const firstRow = surface?.querySelector('[role="row"][data-agent]');
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
  return JSON.stringify({
    genie: box(genie), table: box(table), firstRow: box(firstRow),
    rows: surface ? surface.querySelectorAll('[role="row"][data-agent]').length : 0,
    genieText: (genie?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 400),
    open: Boolean(surface?.querySelector('[data-waiting-items="genie:"]')),
  });
})()`;

let failed = false;
try {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    check('0. the app is up, on a seeded home of its own', await waitFor('the Dashboard', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 60_000));
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 8_000)) {
        const closed = await closeWhatsNew(ev);
        check("0b. the What's new window was shown and is closed with its Close button", closed.closed);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    // The agents running, so their rows are on the board under the default filters.
    for (const a of AGENTS) {
        await ev([(id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), a.id]);
        await waitFor(`${a.name}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), a.id], 60_000);
    }
    await waitFor('the three agent rows', `document.querySelectorAll('[data-surface="dashboard"] [role="row"][data-agent]').length >= 3`, 30_000);
    await waitFor('the Genie row', `Boolean(document.querySelector('[data-surface="dashboard"] [data-waiting-genie]'))`, 30_000);
    const first = JSON.parse(await ev(PLACE));
    proof.seen.first = first;
    check('0c. CONTROL: three agent rows are on the board', first.rows >= AGENTS.length, first.rows);
    check('1. the Genie row is ABOVE the agent table, before the first agent row', first.genie !== null && first.table !== null && first.genie.bottom <= first.table.top + 1 && first.firstRow !== null && first.genie.bottom <= first.firstRow.top + 1, { genie: first.genie, table: first.table, firstRow: first.firstRow });
    const openAtOnce = first.open && await ev(shown(LIVE.id));
    check('2. the Genie row is open without a click: the live notice and its Dismiss are on screen', openAtOnce && await ev(holds(LIVE.id, 'button')));
    // A tree without the fix keeps the row closed: opened here, so the shots show what the owner saw.
    if (!first.open) { await ev(`(() => { document.querySelector('[data-waiting-genie] [data-waiting-badge]')?.click(); return true; })()`); await sleep(800); }
    const text = JSON.parse(await ev(PLACE)).genieText;
    proof.seen.genieText = text;
    check('3. no address is drawn in the Genie row', !/@/.test(text), text);
    check('3b. the live notice is drawn with its provider logo', await ev(holds(LIVE.id, '[data-deck-provider="claude"]')));
    check('4. the notice whose window had already reset is not drawn', !(await ev(shown(DEAD.id))));
    check('5. CONTROL: the notice about to reset is drawn at first', await ev(shown(SOON.id)));
    await shot('1-top');

    // SOON's window resets ~40 s after launch: it must leave the list then, with nothing pressed and no reload.
    const wait = Math.max(0, SOON.expiresAtMs - Date.now());
    say(`waiting ${Math.round(wait / 1000)} s for the soon notice's window to reset`);
    await sleep(wait);
    const left = await waitFor('the reset notice to leave', gone(SOON.id), 20_000);
    check('6. the notice leaves the list when its window resets, with no reload', left, { resetAt: new Date(SOON.expiresAtMs).toISOString() });
    // Without the fix it is still there: its Dismiss is pressed, as the owner did, and its answer is on screen.
    if (!left) { await ev(dismissOf(SOON.id)); await sleep(2500); }
    await shot('2-after-reset');

    check('7a. the live notice is still there (CONTROL for 7)', await ev(shown(LIVE.id)));
    await ev(dismissOf(LIVE.id));
    check("7. the live notice's Dismiss clears it", await waitFor('the dismissed notice to leave', gone(LIVE.id), 15_000));
    await sleep(1000);
    const body = await ev(`document.querySelector('[data-surface="dashboard"]')?.textContent ?? ''`);
    check('8. no "no longer waiting" line anywhere on the Dashboard', !/no longer waiting/.test(body));
    check('8b. with nothing left that belongs to no agent, the Genie row is gone', !(await ev(`Boolean(document.querySelector('[data-surface="dashboard"] [data-waiting-genie]'))`)));
    await shot('3-after-dismiss');
} catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
    proof.error = String(error?.message ?? error);
    try { await shot('99-failed'); } catch { /* no window */ }
}

proof.ok = !failed && proof.checks.every((c) => c.ok);
writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
say(proof.ok ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ') || proof.error}`);
await finish(proof.ok ? 0 : 1);
