#!/usr/bin/env node
/**
 * THE DASHBOARD TABLE AT 1130 PX (Tynn #769), measured in a real window on a TEST MACHINE, never a desktop.
 *
 *   node scripts/dashboard-table-cdp.mjs [out-dir]     (an Azure queue job runs it; it refuses anywhere but CI or a test machine)
 *
 * The owner's report (2026-11-29, a ~1130 px window, ~20 agents): the AGENT column cut every name to a letter, Workspace and
 * Current target were cut, Latest delivery and Context were empty on every row, Comms was a column of zeros. This opens the
 * built app on a seeded home: five workspaces (long names), twenty stub-codex agents (scripts/stub-codex.mjs, PLAN MODE: each
 * turn reports its own plan, so each row has its own Current target, and keeps streaming), nothing delivered, no mail. The
 * window is sized to 1130 px and the table is measured from the DOM. It reads the columns by GEOMETRY (each header cell's
 * x-range, whatever the markup calls it), so the same script measures the board before the fix and after it.
 *
 * Checks: (0c) it opens on the Agents tab beside Activity, no notice strip (Tynn #1134); (1) twenty agent rows (the control); (2) every agent name is whole (its box is not narrower than its text);
 * (3) no column is empty on every row; (4) no Comms cell reads "0"; (5) every text cut with an ellipsis carries its whole
 * text as a tooltip; (6) the header's columns line up with every row's cells (the control for 2-3); (7) no blank width at
 * the right: the last column ends at the table's edge; (8) nothing scrolls sideways; (10) a message between agents not read yet comes and goes, and no
 * row moves (Tynn #1266): every frame's row positions, with the page at its top; (11) an agent stopped from its row, and started there again
 * (Tynn #1771).
 *
 * Two shapes, genie's chat dock (on every page) narrowed to its minimum with its own separator and the window sized so the
 * BOARD measures: A, ~1130 px (the owner's report); B, ~600 px (the fallback: Workspace, Status and Current target still
 * drawn). Out: A-1-window.png, A-2-table.png, B-1-window.png, B-2-table.png, and of each, of C (~480 px, the least beside the chat) and of D (~400 px, the chat folded to its strip, Tynn #1306), -3-no-line.png and -4-line.png, proof.json. Exit 0 all proven; 1 a check failed;
 * 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'dashboard-table'));
const PORT = Number(process.env.DASHBOARD_TABLE_CDP_PORT ?? 9365);
const WIDTH = Number(process.env.DASHBOARD_TABLE_WIDTH ?? 1130);
const HEIGHT = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'dashboard-table-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
mkdirSync(runtime, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });

// THE SEED. Fixture names only (no person, no address).
const WORKSPACES = [
    { id: 'northwind', name: 'Operation Northwind Platform' },
    { id: 'storefront', name: 'Atlas Web Storefront Rewrite' },
    { id: 'docsguides', name: 'lumen-docs-and-guides' },
    { id: 'orbitapi', name: 'orbit-api' },
    { id: 'tools', name: 'tools' },
];
const NAMES = [
    'release-captain', 'migration-shepherd', 'billing-reconciler', 'docs-gardener', 'flaky-test-hunter',
    'perf-budget-keeper', 'dependency-wrangler', 'onboarding-guide', 'security-sentinel', 'api-contract-keeper',
    'design-system-steward', 'localization-scout', 'search-indexer', 'payments-auditor', 'mobile-shell-builder',
    'changelog-writer', 'infra-cost-watcher', 'accessibility-checker', 'schema-cartographer', 'incident-scribe',
];
const hex = (n) => n.toString(16).padStart(2, '0').repeat(16);
const AGENTS = NAMES.map((name, i) => ({ name, id: `agent_${hex(0xd0 + i)}`, ws: WORKSPACES[i % WORKSPACES.length].id }));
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
seedSettings(genieHome, { theme: 'dark' });

/** Each agent's own plan: 9 steps, 2 done, step 3 in progress, its text long enough to need the width. */
const TARGETS = ['NOW: engine release notes for the beta line, then the changelog', 'Move the billing tables to the new schema', 'Reconcile the invoices against the ledger export', 'Prune stale pages', 'Quarantine the flaky upload test'];
const planOf = (a, i) => Array.from({ length: 9 }, (_, s) => ({ content: s === 2 ? `${TARGETS[i % TARGETS.length]} (${a.name})` : `Step ${s + 1} for ${a.name}`, status: s < 2 ? 'completed' : s === 2 ? 'in_progress' : 'pending' }));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
const PLAN_MARKER = join(tmpdir(), 'genie-stub-codex-plan');
rmSync(PLAN_MARKER, { force: true });
rmSync(`${PLAN_MARKER}.result`, { force: true });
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
/** Every process now, each known by its number AND when it began: a number is given out again. */
function table() {
    if (!WIN) return (spawnSync('ps', ['-eo', 'pid=,ppid=,lstart=,comm='], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout ?? '').split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), began: m[3], name: m[4] }));
    const out = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CreationDate.Ticks)|$($_.Name)" }'], { encoding: 'utf8', timeout: 60_000, windowsHide: true }).stdout ?? '';
    return out.split(/\r?\n/).map((l) => l.split('|')).filter((p) => p.length === 4).map(([pid, ppid, began, name]) => ({ pid: Number(pid), ppid: Number(ppid), began, name }));
}
/** The programs of one agent's run: what Genie wrote down as it started them, and everything those have started since. */
function programsOf(agentId) {
    let records = [];
    try { records = JSON.parse(readFileSync(join(runtime, 'children.json'), 'utf8')).records.filter((r) => r.kind === 'agent' && r.ownerId === agentId); } catch { /* none written */ }
    const all = table(), roots = new Set(records.flatMap((r) => r.processes.map((p) => p.pid))), own = all.filter((p) => roots.has(p.pid));
    for (let more = true; more;) { const next = all.filter((p) => !own.includes(p) && own.some((o) => o.pid === p.ppid)); own.push(...next); more = next.length > 0; }
    return own;
}
const stillThere = (programs) => { const now = table(); return { read: now.length > 10, left: programs.filter((p) => now.some((q) => q.pid === p.pid && q.began === p.began)) }; };

async function endEverything() {
    let left = false;
    rmSync(PLAN_MARKER, { force: true });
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
setTimeout(() => { say('FAIL the run\'s own deadline, 9 minutes'); void finish(1); }, 9 * 60_000).unref?.();

const proof = { width: WIDTH, checks: [], notes: [], seen: {} };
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
async function shot(name, clip, settle = 700) {
    await sleep(settle);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}`);
}
async function sizeWindow(width) {
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = mainWindow(t);
    const browser = await Cdp.connect((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    const w = await browser.send('Browser.getWindowForTarget', { targetId: page.id });
    if (w.result?.windowId) await browser.send('Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: 'normal', left: 0, top: 0, width, height: HEIGHT } });
    browser.close();
    const hypr = (...args) => (WIN ? { status: 1, stdout: '' } : spawnSync('hyprctl', args, { encoding: 'utf8', env: process.env }));
    const active = hypr('activewindow', '-j');
    if (active.status === 0) {
        try { if (JSON.parse(active.stdout).floating === false) hypr('dispatch', 'togglefloating'); } catch { /* not json */ }
        hypr('dispatch', 'resizeactive', 'exact', String(width), String(HEIGHT));
        hypr('dispatch', 'moveactive', 'exact', '0', '0');
    }
    await sleep(2000);
    const inner = JSON.parse(await ev('JSON.stringify({ w: window.innerWidth, h: window.innerHeight })'));
    proof.seen.windowInner = inner;
    // The page itself is made exactly WIDTH wide: the claim is about a 1130 px board, whatever frame the OS draws round it.
    if (inner.w !== width) await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    proof.seen.pageInner = JSON.parse(await ev('JSON.stringify({ w: window.innerWidth, h: window.innerHeight })'));
}

/**
 * THE TABLE, measured. The header is the element whose children read "Agent" and "Status" (always drawn); each header child is a column,
 * its x-range read from the layout. A row's content is its visible leaves (text, an icon, a bar), each placed in the column
 * its centre falls in.
 */
const MEASURE = `(() => {
  const surface = document.querySelector('[data-surface="dashboard"]');
  if (!surface) return JSON.stringify({ error: 'no dashboard' });
  const header = [...surface.querySelectorAll('div')].find((d) => { const t = [...d.children].map((c) => (c.textContent ?? '').trim()); return t.includes('Agent') && t.includes('Status'); });
  if (!header) return JSON.stringify({ error: 'no header' });
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
  const columns = [...header.children].map((c) => ({ label: (c.textContent ?? '').trim() || c.getAttribute('title') || c.getAttribute('aria-label') || '?', ...box(c) }));
  const rows = [...surface.querySelectorAll('[role="row"][data-agent]')];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
  const leavesOf = (row) => [...row.querySelectorAll('*')].filter((el) => {
    if (!visible(el)) return false;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return false;
    if (el.tagName.toLowerCase() === 'svg') return true;
    if (el.childElementCount === 0 && (el.textContent ?? '').trim() !== '') return true;
    const bg = getComputedStyle(el).backgroundColor;
    return el.childElementCount === 0 && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
  });
  const columnAt = (x) => columns.findIndex((c) => x >= c.left - 0.5 && x <= c.right + 0.5);
  const filled = columns.map(() => 0);
  const zeros = [];
  const cutNoTip = [];
  const planCut = [];
  const commsAt = columns.findIndex((c) => /^comms$/i.test(c.label));
  for (const row of rows) {
    const seen = new Set();
    for (const leaf of leavesOf(row)) {
      const r = leaf.getBoundingClientRect();
      const at = columnAt(r.left + r.width / 2);
      if (at >= 0) seen.add(at);
      if (at === commsAt && (leaf.textContent ?? '').trim() === '0') zeros.push(row.querySelector('[data-agent-name]')?.textContent ?? row.getAttribute('data-agent'));
    }
    for (const at of seen) filled[at] += 1;
    for (const el of row.querySelectorAll('*')) {
      if (!visible(el) || getComputedStyle(el).textOverflow !== 'ellipsis' || el.scrollWidth <= el.clientWidth + 1) continue;
      const words = (el.textContent ?? '').trim();
      // A target under its plan's hover: the hover lists the whole plan; it is opened and read below, with a real pointer.
      if (el.closest('[data-plan-hover]')) { planCut.push({ agent: row.getAttribute('data-agent'), words }); continue; }
      const tip = el.closest('[title]')?.getAttribute('title') ?? '';
      if (!tip.includes(words)) cutNoTip.push({ text: words.slice(0, 60), tip: tip.slice(0, 60), column: columns[columnAt(el.getBoundingClientRect().left + 2)]?.label ?? null });
    }
  }
  const names = rows.map((row) => { const n = row.querySelector('[data-agent-name]'); return { name: (n?.textContent ?? '').trim(), shown: n ? n.clientWidth : 0, needs: n ? n.scrollWidth : 0 }; });
  // Every row's cells start where the header's columns start (direct children of the row, against the header's).
  const lefts = columns.map((c) => c.left);
  const misaligned = rows.filter((row) => { const own = [...row.children].map((c) => c.getBoundingClientRect().left); return own.length !== lefts.length || own.some((x, i) => Math.abs(x - lefts[i]) > 1.5); }).length;
  const hs = getComputedStyle(header);
  const contentRight = header.getBoundingClientRect().right - parseFloat(hs.paddingRight) - parseFloat(hs.borderRightWidth);
  // Anything scrolled sideways, from the table up through the board's scroll containers: the board does not fit.
  const sideways = [];
  for (let el = header.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) sideways.push({ tag: el.tagName.toLowerCase(), attrs: [...el.attributes].map((a) => a.name).filter((n) => n.startsWith('data-')).join(' '), over: el.scrollWidth - el.clientWidth });
  }
  return JSON.stringify({
    sideways, boardWidth: Math.round(surface.getBoundingClientRect().width),
    rows: rows.length, columns: columns.map((c, i) => ({ label: c.label, left: Math.round(c.left), width: Math.round(c.width), filledRows: filled[i] })),
    names, zeros, cutNoTip, planCut, misaligned, rightGap: Math.round(contentRight - columns.at(-1).right),
    table: (() => { const list = rows[0]?.parentElement; const top = header.getBoundingClientRect().top; const bottom = Math.max(...rows.map((r) => r.getBoundingClientRect().bottom)); const l = surface.getBoundingClientRect(); return { x: Math.max(0, l.left), y: Math.max(0, top - 4), width: l.width, height: Math.max(40, bottom - top + 8) }; })(),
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
    await sizeWindow(WIDTH);
    const seen = JSON.parse(await ev(`window.genieTest.snapshot().then((s) => JSON.stringify({ agents: (s.agents ?? []).filter((a) => a.name !== 'genie').length }))`));
    if (seen.agents < AGENTS.length) throw new Error(`the seed was not read: ${JSON.stringify(seen)}`);
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    // Tynn #1134: the Dashboard opens on its Agents tab, beside Activity and, since Tynn #1611, Pinned, and since Tynn #1555 Contacts, and the notice strip is not over the table.
    await waitFor('the Dashboard tabs', `Boolean(document.querySelector('[data-dashboard-tab="agents"]') && document.querySelector('[data-dashboard-table]'))`, 15_000);
    const tabs = JSON.parse(await ev(`JSON.stringify({ tabs: [...document.querySelectorAll('[data-dashboard-tab]')].map((t) => [t.getAttribute('data-dashboard-tab'), t.getAttribute('data-selected')]), strip: Boolean(document.querySelector('[data-surface="dashboard"] [data-sound-activity], [data-surface="dashboard"] [data-cue-group]')), table: Boolean(document.querySelector('[data-dashboard-table]')) })`));
    check('0c. the Dashboard opens on its Agents tab, with Activity, Pinned and Contacts beside it and no notice strip over the table', JSON.stringify(tabs.tabs) === JSON.stringify([['agents', 'true'], ['activity', 'false'], ['pinned', 'false'], ['contacts', 'false']]) && !tabs.strip && tabs.table, tabs);

    // Each agent's turn publishes ITS plan (the marker is rewritten before each prompt) and keeps streaming: twenty working
    // rows. Waited on the session, not the board: a board too narrow for Current target does not draw it (Tynn #769).
    for (const [i, a] of AGENTS.entries()) {
        writeFileSync(PLAN_MARKER, JSON.stringify({ owner: process.pid, steps: planOf(a, i), child: true }));
        await ev([(id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), a.id]);
        await waitFor(`${a.name}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), a.id], 60_000);
        await ev([(id) => window.genieTest.prompt(id, 'keep going with the plan').then((r) => JSON.stringify(r)), a.id]);
        await waitFor(`${a.name} working`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.turnState === 'working'), a.id], 20_000);
    }
    await sleep(4000);

    /** One shape of the board: shot, measured, checked. `tag` prefixes its shots and its checks. */
    async function measureShape(tag, words) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: HEIGHT - 5, button: 'none' });
        await sleep(800);
        const m = JSON.parse(await ev(MEASURE));
        proof.seen[tag] = m;
        if (m.error) throw new Error(m.error);
        say(`${tag}: ${words}, board ${m.boardWidth} px, columns ${m.columns.map((c) => `${c.label} ${c.width}`).join(' | ')}`);
        await shot(`${tag}-1-window`);
        await shot(`${tag}-2-table`, m.table);
        const c = (n, name, ok, detail) => check(`${tag}.${n} [${words}, board ${m.boardWidth} px] ${name}`, ok, detail);
        c(1, 'CONTROL: twenty agent rows are on the board', m.rows === AGENTS.length, m.rows);
        const cut = m.names.filter((n) => n.needs > n.shown + 1 || !NAMES.includes(n.name));
        c(2, 'every agent name is whole (its box is as wide as its text)', m.names.length === AGENTS.length && cut.length === 0 && m.names.every((n) => n.shown > 0), { cut: cut.slice(0, 4), narrowest: Math.min(...m.names.map((n) => n.shown)) });
        const empty = m.columns.filter((col) => col.filledRows === 0);
        c(3, 'no column is empty on every row', empty.length === 0, { empty: empty.map((col) => `${col.label} (${col.width}px)`), columns: m.columns.map((col) => `${col.label} ${col.width}px ${col.filledRows}/20`) });
        c(4, 'no Comms cell reads "0"', m.zeros.length === 0, { zeros: m.zeros.length });
        // A cut target with a plan: the pointer on it opens the plan hover, which must hold the whole text (six of them).
        const planMissing = [];
        for (const one of m.planCut.slice(0, 6)) {
            const sel = `[data-surface="dashboard"] [data-agent="${one.agent}"] [data-plan-hover]`;
            const at = await ev([(s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 }; }, sel]);
            if (!at) { planMissing.push({ ...one, why: 'no plan cell' }); continue; }
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none' });
            const open = await waitFor(`${one.agent}'s plan hover`, `Boolean(document.querySelector('[data-plan-full]'))`, 5_000);
            const shows = open ? await ev(`document.querySelector('[data-plan-full]')?.textContent ?? ''`) : '';
            if (!shows.includes(one.words)) planMissing.push({ ...one, why: open ? 'the hover does not hold it' : 'no hover opened' });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: HEIGHT - 5, button: 'none' });
            await waitFor('the plan hover to close', `!document.querySelector('[data-plan-full]')`, 3_000);
        }
        c(5, "every text cut short carries its whole text on hover (a tooltip, or its plan's hover)", m.cutNoTip.length === 0 && planMissing.length === 0, { noTooltip: m.cutNoTip.slice(0, 4), planHover: { cut: m.planCut.length, opened: Math.min(6, m.planCut.length), missing: planMissing.slice(0, 4) } });
        c(6, "CONTROL: the header's columns line up with every row's cells", m.misaligned === 0, { misaligned: m.misaligned });
        c(7, "no blank width at the right: the last column ends at the table's edge", Math.abs(m.rightGap) <= 2 && empty.reduce((sum, col) => sum + col.width, 0) === 0, { rightGap: m.rightGap, blankColumnsPx: empty.reduce((sum, col) => sum + col.width, 0) });
        c(8, 'the board does not scroll sideways: the table fits the width it has', m.sideways.length === 0, { sideways: m.sideways });
        return m;
    }

    /**
     * THE LINE "message between agents, not read yet" COMES AND GOES, AND NO ROW MOVES (Tynn #1266). A real message to an agent in
     * the middle of its turn, which does not read it, then its thread deleted. Every frame drawn meanwhile is measured, not only the
     * two ends: where each row stands, and what is under a pointer that rests on the third row.
     */
    async function lineComesAndGoes(tag, words) {
        const to = AGENTS[7];
        const act = (action) => ev([(a) => window.genieTest.features.act(a).then(() => true), action]);
        await ev([() => {
            const surface = document.querySelector('[data-surface="dashboard"]');
            const rowsNow = () => [...surface.querySelectorAll('[role="row"][data-agent]')];
            surface.closest('main')?.scrollTo(0, 0);
            const third = rowsNow()[2].getBoundingClientRect(), at = { x: third.left + 60, y: third.top + third.height / 2 };
            const seen = window.lineSeen = { frames: 0, shown: 0, scrolled: 0, stood: [], run: true };
            const look = () => {
                if (!seen.run) return;
                const line = surface.querySelector('[data-signal="mail"]') !== null;
                const tops = rowsNow().map((r) => Math.round(r.getBoundingClientRect().top * 10) / 10);
                const under = document.elementFromPoint(at.x, at.y)?.closest('[data-agent]')?.getAttribute('data-agent') ?? null;
                seen.frames += 1; if (line) seen.shown += 1;
                seen.scrolled = Math.max(seen.scrolled, surface.closest('main')?.scrollTop ?? 0);
                const state = { line, first: tops[0], last: tops.at(-1), rows: tops.length, all: tops.join(), under };
                if (JSON.stringify(state) !== JSON.stringify(seen.stood.at(-1)) && seen.stood.length < 40) seen.stood.push(state);
                requestAnimationFrame(look);
            };
            look();
            return true;
        }]);
        await sleep(500);
        await shot(`${tag}-3-no-line`);
        await act({ kind: 'inbox.send', to: to.id, text: 'The staging keys changed today' });
        const came = await waitFor('the line', `Boolean(document.querySelector('[data-signal="mail"]'))`, 20_000);
        await sleep(500);
        await shot(`${tag}-4-line`);
        const line = await ev([() => {
            const el = document.querySelector('[data-signal="mail"]');
            if (!el) return null;
            const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { shows: el.innerText.trim(), title: el.title, presses: Boolean(hit && el.contains(hit)), inside: r.left >= 0 && r.right <= document.querySelector('[data-surface="dashboard"]').getBoundingClientRect().right };
        }]);
        await act({ kind: 'inbox.deleteThread', key: [to.id, 'human'].sort().join('|') });
        const left = await waitFor('the line to go', `!document.querySelector('[data-signal="mail"]')`, 20_000);
        await sleep(500);
        const seen = await ev([() => { window.lineSeen.run = false; return window.lineSeen; }]);
        const stood = seen.stood.map(({ all, ...s }) => s);
        proof.seen[`${tag}Line`] = { line, ...seen, stood };
        check(`${tag}.10a [${words}] CONTROL: the line came and went, at the top of the page, with every row measured`, came && left && seen.shown > 0 && seen.shown < seen.frames && seen.scrolled === 0 && seen.stood.every((s) => s.rows === AGENTS.length), { frames: seen.frames, withLine: seen.shown });
        check(`${tag}.10b [${words}] no row moved, and the same row stayed under the pointer`, new Set(seen.stood.map((s) => s.all)).size === 1 && new Set(seen.stood.map((s) => s.under)).size === 1 && seen.stood[0].under !== null, stood.slice(0, 6));
        check(`${tag}.10c [${words}] the line can be read and pressed`, line !== null && line.title === '1 message between agents, not read yet' && line.presses && line.inside && line.shows !== '', line);
    }

    /**
     * STOP FROM THE ROW (Tynn #1771), with the board full of agents in the middle of their turns: a real press on the third row's Stop,
     * every word that row says from then on and every frame of where the rows stand; then Start, at the same place, by the keyboard. `one`: which agent.
     */
    async function stopFromItsRow(tag, words, one) {
        const at = (sel) => ev([(s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } : null; }, sel]);
        const runs = () => ev([(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), one.id]);
        const stopSel = `[data-stop-agent="${one.id}"]`, startSel = `[data-start-agent="${one.id}"]`;
        const all = await ev([() => { const rows = [...document.querySelectorAll('[role="row"][data-agent]')].map((r) => { const b = r.querySelector('[data-stop-agent]'), at = b?.getBoundingClientRect(); return { name: r.querySelector('[data-agent-name]')?.textContent, button: b?.getAttribute('aria-label') ?? null, w: at?.width ?? 0, h: at?.height ?? 0, seen: at ? b.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)) || at.bottom > window.innerHeight : false }; }); return rows; }]);
        check(`${tag}.11a [${words}] every running agent has a Stop that names it, in sight and big enough to press`, all.length === AGENTS.length && all.every((r) => r.button === `Stop ${r.name}` && r.seen && r.w >= 24 && r.h >= 20), all.filter((r) => !(r.button === `Stop ${r.name}` && r.seen && r.w >= 24 && r.h >= 20)).slice(0, 4));
        await ev([(id) => {
            const row = document.querySelector(`[role="row"][data-agent="${id}"]`), cell = row.querySelector('[data-column="status"]');
            const seen = window.stopSeen = { words: [cell.textContent], places: [], run: true, page: location.hash };
            new MutationObserver(() => { const now = row.querySelector('[data-column="status"]')?.textContent ?? ''; if (seen.words.at(-1) !== now) seen.words.push(now); }).observe(row, { subtree: true, childList: true, characterData: true });
            const look = () => {
                if (!seen.run) return;
                const place = [...document.querySelectorAll('[role="row"][data-agent]')].map((r) => Math.round(r.getBoundingClientRect().top)).join() + ' ' + [...document.querySelectorAll('[data-dashboard-columns] > *')].slice(-1).map((c) => Math.round(c.getBoundingClientRect().left)).join();
                if (seen.places.at(-1) !== place && seen.places.length < 20) seen.places.push(place);
                requestAnimationFrame(look);
            };
            look();
            return true;
        }, one.id]);
        const spot = await at(stopSel), programs = programsOf(one.id), before = stillThere(programs);
        check(`${tag}.11e CONTROL [${words}] before the press its program and what that started run`, programs.length >= 2 && before.left.length === programs.length, programs);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y, button: 'none' });
        // Twice, as an impatient hand does: the second one starts nothing and opens nothing.
        for (const nth of [1, 2]) { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: nth }); await sleep(150); }
        const down = await waitFor(`${one.name} stopped`, [(id) => /^Stopped by you/.test(document.querySelector(`[role="row"][data-agent="${id}"] [data-column="status"]`)?.textContent ?? ''), one.id], 20_000);
        await sleep(500);
        const seen = await ev([() => { window.stopSeen.run = false; return { ...window.stopSeen, now: location.hash }; }]);
        proof.seen[`${tag}Stop`] = seen;
        const stopping = seen.words.findIndex((w) => w.startsWith('Stopping')), gone = stillThere(programs);
        check(`${tag}.11b [${words}] one press ends the agent: Stopping, then Stopped by you, never Working again, and it runs no more`, down && stopping >= 0 && !seen.words.slice(stopping).some((w) => w.startsWith('Working')) && !(await runs()), seen.words);
        check(`${tag}.11f [${words}] its program and what that started are gone, by number and start`, gone.read && gone.left.length === 0, gone);
        check(`${tag}.11c [${words}] no row and no column moved, and no page opened`, new Set(seen.places).size === 1 && seen.page === seen.now, { places: seen.places.length, page: seen.now });
        await shot(`${tag}-5-stopped`);
        // Start, where its Stop was: by the keyboard alone.
        const ready = await ev([(s) => { const el = document.querySelector(s); el?.focus({ focusVisible: true }); return { there: el !== null, named: el?.getAttribute('aria-label') ?? null, focused: document.activeElement === el, last: document.querySelectorAll('[data-start-agent]').length }; }, startSel]);
        const place = await at(startSel);
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
        const up = await waitFor(`${one.name} started`, [(s) => Boolean(document.querySelector(s)), stopSel], 60_000);
        check(`${tag}.11d [${words}] Start stands where its Stop was, and Enter on it starts the agent again`, ready.there && ready.named === `Start ${one.name}` && ready.focused && ready.last === 1 && Math.abs(place.x - spot.x) <= 1 && Math.abs(place.y - spot.y) <= 1 && up && await runs(), { ready, spot, place, up });
        // Back in a turn, as the others are.
        await ev([(id) => window.genieTest.prompt(id, 'keep going with the plan').then((r) => JSON.stringify(r)), one.id]);
        await waitFor(`${one.name} working`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.turnState === 'working'), one.id], 20_000);
    }

    // The chat dock (on every page) narrowed to its minimum with its own separator, one press at a time (a burst all reads
    // the same width), so the window can give the board the width under test.
    const narrowed = await ev(`(() => { const sep = document.querySelector('[data-chat-resize]'); if (!sep) return null; sep.focus(); return Number(sep.getAttribute('aria-valuenow')); })()`);
    for (let i = 0; narrowed !== null && i < 12; i++) {
        await ev(`(() => { document.querySelector('[data-chat-resize]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); return true; })()`);
        await sleep(150);
    }
    await sleep(800);
    const dock = await ev(`Number(document.querySelector('[data-chat-resize]')?.getAttribute('aria-valuenow') ?? 0)`);
    check("0d. genie's chat dock is narrowed to its minimum with its own separator", narrowed !== null && dock > 0 && dock <= 400, { from: narrowed, dock });
    proof.seen.dock = dock;

    /** Size the WINDOW so the BOARD (the Dashboard surface) is `board` px wide, measured. The sidebar and the chat can each fold on
     *  the way (Tynn #1306), which gives the board their room: a pass for each, and one to settle. */
    async function sizeBoard(board) {
        for (let pass = 0; pass < 4; pass++) {
            const now = JSON.parse(await ev(`JSON.stringify({ inner: window.innerWidth, board: Math.round(document.querySelector('[data-surface="dashboard"]').getBoundingClientRect().width) })`));
            if (Math.abs(now.board - board) <= 4) break;
            await sizeWindow(now.inner + (board - now.board));
        }
        return Math.round(await ev(`document.querySelector('[data-surface="dashboard"]').getBoundingClientRect().width`));
    }

    // A. THE OWNER'S BOARD: ~1130 px wide, twenty agents. Every filled column, every name whole, nothing empty.
    const boardA = await sizeBoard(1130);
    check("A.0 the board is sized to the owner's ~1130 px", Math.abs(boardA - 1130) <= 8, { board: boardA });
    const a = await measureShape('A', "the owner's board, ~1130 px");
    const labelsA = a.columns.map((c) => c.label);
    check("A.9 Workspace, Status and Current target are all drawn on the owner's board", ['Workspace', 'Status', 'Current target'].every((l) => labelsA.includes(l)), labelsA);
    await lineComesAndGoes('A', "the owner's board, ~1130 px");
    await stopFromItsRow('A', "the owner's board, ~1130 px", AGENTS[2]);
    const wsCut = a.cutNoTip.filter((x) => x.column === 'Workspace').length;
    proof.seen.workspaceCut = wsCut;
    // B. A NARROWER BOARD, ~600 px: the fallback. Workspace, Status and Current target still all drawn.
    const boardB = await sizeBoard(600);
    check('B.0 the board is sized to ~600 px', Math.abs(boardB - 600) <= 8, { board: boardB });
    const b = await measureShape('B', 'a narrower board, ~600 px');
    const labelsB = b.columns.map((c) => c.label);
    check('B.9 Workspace, Status and Current target are all still drawn at ~600 px', ['Workspace', 'Status', 'Current target'].every((l) => labelsB.includes(l)), labelsB);
    await lineComesAndGoes('B', 'a narrower board, ~600 px');
    // C. BESIDE GENIE'S CHAT, ~480 px: the least the board has there (Tynn #1306: the page keeps room for a form). The line still has its room.
    const widths = async () => JSON.parse(await ev(`JSON.stringify((() => { const wide = (s) => Math.round(document.querySelector(s)?.getBoundingClientRect().width ?? -1); return { window: window.innerWidth, board: wide('[data-surface="dashboard"]'), chat: wide('[data-dock-frame="chat"]') }; })())`));
    await sizeBoard(480);
    const beside = await widths();
    check('C.0 the board is sized to ~480 px, with the chat docked beside it at its least width', Math.abs(beside.board - 480) <= 8 && beside.chat === dock, beside);
    await lineComesAndGoes('C', 'a board beside the chat, ~480 px');
    await stopFromItsRow('C', 'a board beside the chat, ~480 px', AGENTS[4]);
    // D. ~400 px: only in a window so small that the chat is folded to its strip, never beside the chat.
    await sizeBoard(400);
    const alone = await widths();
    check('D.0 the board is sized to ~400 px, and there the chat is folded to its 40 px strip', Math.abs(alone.board - 400) <= 8 && alone.chat === 40, alone);
    await lineComesAndGoes('D', 'a board beside the folded chat, ~400 px');
    // TWO, ONE RIGHT AFTER THE OTHER (Tynn #1771): each its own, both stay in their places, and the others work on.
    await sizeBoard(1130);
    const pair = [AGENTS[8], AGENTS[9]], theirs = pair.flatMap((x) => programsOf(x.id)), order = () => ev([() => [...document.querySelectorAll('[role="row"][data-agent]')].map((r) => r.getAttribute('data-agent')).join()]);
    const wasOrder = await order(), theirsBefore = stillThere(theirs);
    for (const x of pair) {
        const p = await ev([(id) => { const r = document.querySelector(`[data-stop-agent="${id}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, x.id]);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    }
    const bothDown = await waitFor('both stopped', [(ids) => ids.every((id) => /^Stopped by you/.test(document.querySelector(`[role="row"][data-agent="${id}"] [data-column="status"]`)?.textContent ?? '')), pair.map((x) => x.id)], 20_000);
    const theirsAfter = stillThere(theirs), working = await ev([() => document.querySelectorAll('[data-stop-agent]').length]);
    check('12. two agents stopped one right after the other: both stopped in their places, their programs gone, the others work on', bothDown && theirs.length >= 4 && theirsBefore.left.length === theirs.length && theirsAfter.read && theirsAfter.left.length === 0 && working === AGENTS.length - 2 && (await order()) === wasOrder, { programs: theirs.length, left: theirsAfter.left, working });

    // GREY FOR THE PERSON'S OWN STOP, RED FOR ONE THAT ENDED BY ITSELF (Tynn #1771): the program of a third one is ended from outside.
    const fell = AGENTS[12];
    for (const p of programsOf(fell.id)) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    // One that ends by itself goes behind the "Stopped" filter, as every such agent does: it is looked for there.
    const away = await waitFor(`${fell.name} to leave the board`, [(id) => document.querySelector(`[role="row"][data-agent="${id}"]`) === null, fell.id], 30_000);
    await ev([() => { document.querySelector('[data-dashboard-filter="stopped"]').click(); return true; }]);
    await waitFor(`${fell.name} under "Stopped"`, [(id) => document.querySelector(`[role="row"][data-agent="${id}"] [data-fidelity]`) !== null, fell.id], 10_000);
    const looks = await ev([(ids) => { const red = document.createElement('i'); red.style.color = 'var(--danger)'; document.body.append(red); const danger = getComputedStyle(red).color; red.remove(); return ids.map((id) => { const r = document.querySelector(`[role="row"][data-agent="${id}"]`); return r && { says: r.querySelector('[data-column="status"]').textContent, red: getComputedStyle(r).borderLeftColor === danger, dot: getComputedStyle(r.querySelector('[data-fidelity]')).color === danger }; }); }, [pair[0].id, fell.id]]);
    check("13. the person's own stop is not red, and one that ended by itself is", looks[0]?.red === false && looks[0].dot === false && looks[1]?.red === true && looks[1].dot === true, { away, looks });
    const never = await ev([() => { const r = [...document.querySelectorAll('[role="row"][data-agent]')].find((x) => x.querySelector('[data-column="status"]').textContent === 'Not started'); const grey = document.createElement('i'); grey.style.color = 'var(--fg-4)'; document.body.append(grey); const calm = getComputedStyle(grey).color; grey.remove(); return r ? { name: r.querySelector('[data-agent-name]').textContent, grey: getComputedStyle(r).borderLeftColor === calm, start: r.querySelector('[data-start-agent]') !== null } : null; }]);
    check('13b. the one that was never started says so, is grey and can be started there', never?.grey === true && never.start === true, never);
    // Asked for (DASHBOARD_TABLE_PICTURES=1): the full board as the person has it, in three windows and on two boards, light and dark, with agents they stopped beside one that ended by itself (Tynn #1771).
    if (process.env.DASHBOARD_TABLE_PICTURES === '1') {
        await sizeWindow(1440);
        await ev([(id) => { document.querySelector(`[data-stop-agent="${id}"]`).click(); return true; }, AGENTS[3].id]);
        check('E.0 one agent is stopped by the person', await waitFor('Stopped by you', `/Stopped by you/.test(document.querySelector('[data-dashboard-list]')?.textContent ?? '')`, 20_000));
        for (const theme of ['dark', 'light']) {
            await ev([(value) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value }).then(() => true), theme]);
            for (const width of [1440, 1050, 480]) { await sizeWindow(width); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: HEIGHT - 5, button: 'none' }); await shot(`E-${width}-${theme}`); }
            for (const board of [1130, 600]) { await sizeBoard(board); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: HEIGHT - 5, button: 'none' }); await shot(`E-board-${board}-${theme}`); }
        }
        // Stopping beside the other states: taken at once, for it can be over while the picture is made. What the picture has is looked at by whoever asked for it.
        for (const [x, width, theme] of [[AGENTS[5], 1440, 'light'], [AGENTS[6], 480, 'dark']]) {
            await ev([(value) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value }).then(() => true), theme]);
            await sizeWindow(width);
            await sleep(700);
            for (const p of programsOf(x.id)) process.kill(p.pid, 'SIGSTOP');
            await ev([(id) => { document.querySelector(`[data-stop-agent="${id}"]`).click(); return true; }, x.id]);
            const says = () => ev([(id) => document.querySelector(`[role="row"][data-agent="${id}"] [data-column="status"]`)?.textContent ?? '', x.id]);
            const before = await says();
            await shot(`E-stopping-${width}-${theme}`, undefined, 0);
            const over = await waitFor('it to be stopped', [(id) => /^Stopped by you/.test(document.querySelector(`[role="row"][data-agent="${id}"] [data-column="status"]`)?.textContent ?? ''), x.id], 20_000);
            check(`E.1 an agent says Stopping when its picture at ${width} px is asked for, and is stopped after it`, /^Stopping/.test(before) && over, { before, over });
        }
    }
    // THE ONE THAT ENDED BY ITSELF IS STARTED FROM ITS ROW (Tynn #1771), with real clicks. A Start that has just come takes none for half a
    // second (it may be the one meant for the Stop in its place), and says nothing of it; the next one starts it, once.
    await sizeBoard(1130);
    const spotOf = () => ev([(id) => { const r = document.querySelector(`[data-start-agent="${id}"]`)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, fell.id]);
    const realClick = async (p) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); };
    await ev([(id) => {
        const seen = (window.__starts = { came: null, ages: [] });
        const look = () => { const there = document.querySelector(`[data-start-agent="${id}"]`) !== null; if (there && seen.came === null) seen.came = performance.now(); if (!there) seen.came = null; };
        new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
        document.addEventListener('click', (e) => { if (e.target.closest?.(`[data-start-agent="${id}"]`)) seen.ages.push(Math.round(performance.now() - seen.came)); }, true);
        return true;
    }, fell.id]);
    const again = await spotOf(), said = () => ev([(id) => ({ status: document.querySelector(`[role="row"][data-agent="${id}"] [data-column="status"]`)?.textContent, start: document.querySelector(`[data-start-agent="${id}"]`) !== null, wrong: [...document.querySelectorAll('[role="alert"]')].map((x) => x.textContent).join(' | '), at: document.querySelector('[data-surface]')?.getAttribute('data-surface') }), fell.id]);
    const calmBefore = await said();
    if (again) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: again.x, y: again.y, button: 'none' });
    // Its row is drawn anew, and the click is there at once. A click before the row was drawn is made again.
    let early = null;
    for (let i = 0; again && early === null && i < 6; i += 1) {
        const filter = (want) => ev([(on) => { const b = document.querySelector('[data-dashboard-filter="stopped"]'); if ((b.getAttribute('aria-pressed') === 'true') !== on) b.click(); return true; }, want]);
        await filter(false);
        await waitFor('its row to go', [(id) => document.querySelector(`[role="row"][data-agent="${id}"]`) === null, fell.id], 5_000);
        const count = await ev(`window.__starts.ages.length`);
        await filter(true);
        await realClick(again);
        const age = await ev([(n) => window.__starts.ages[n] ?? null, count]);
        if (age !== null && age < 500) early = age;
        else if (age !== null) break;
    }
    await sleep(1_500);
    const calmAfter = await said(), stillDown = programsOf(fell.id).length;
    check('14a. a click on a Start that came less than half a second ago starts nothing and says nothing', early !== null && stillDown === 0 && JSON.stringify(calmAfter) === JSON.stringify(calmBefore), { early, programs: stillDown, before: calmBefore, after: calmAfter });
    if (again) await realClick(again);
    const upAgain = await waitFor(`${fell.name} runs again`, [(id) => document.querySelector(`[data-stop-agent="${id}"]`) !== null, fell.id], 30_000);
    await sleep(1_000);
    const itsPrograms = programsOf(fell.id).length, ages = await ev(`window.__starts.ages`);
    check('14b. the next click starts it, and its program runs', again !== null && upAgain && itsPrograms > 0 && ages.length >= 2 && ages.at(-1) >= 500, { again, upAgain, programs: itsPrograms, ages });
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
