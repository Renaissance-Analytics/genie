#!/usr/bin/env node
/**
 * EVERY SOUND HAS A SIGHT, AS A PERSON SEES IT (Tynn #1057; the owner, 2026-11-26: "I still have genie events that emit
 * sounds but with no visual cues in the dashboard or sidebar like I asked for. The folder icon in the sidebar items is
 * useless").
 *
 *   node scripts/sound-cues-cdp.mjs                 (Linux: under xvfb-run)
 *   SOUND_CUES_BASE=1 node scripts/sound-cues-cdp.mjs   (a tree from before #1057: only the "before" pictures)
 *
 * It starts the app itself, on a home of its own with three workspaces and four agents, and a debugger port of its own.
 * Run on CI and the test VMs, never on a desktop.
 *
 *   The sidebar before anything sounds (on a tree from before #1057, its folder icons) → the sounds OFF (the master switch:
 *   the person may have them off) → eleven events of nine kinds, raised through the window's own handlers (the alerts'
 *   path, main's `genie:action` path; GENIE_PAGE_PROBE's door) → each workspace row's slot is the icon of its newest
 *   unseen event, no folder; each agent's is named in the Activity; the Dashboard row has the machine's → no strip over the Agents
 *   table, the Dashboard's Activity tab lists every one as a row (Tynn #1134) → a workspace dashboard lists its own and the
 *   machine's, seen ones dimmed and a new one not → "Clear all" empties the list and clears the slots → mail from another
 *   workstation (Tynn #1111): the title bar's right side at 1280, 1920 and 900, its Activity rows, its sound row, its flow
 *   trigger, and gone a minute after the last message. Pictures at 1280x800: ci-out/sound-cues-1057-*-<platform>.png.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { spawn } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.GENIE_PAGE_PROBE ??= '1';

const PORT = Number(process.env.SOUND_CUES_CDP_PORT ?? 9355);
const BASE = process.env.SOUND_CUES_BASE === '1';
const PLATFORM = process.platform === 'win32' ? 'windows' : process.platform;
// A job's mode, where an env var does not reach the run (the Windows rows run in the signed-in session): a file in the tree,
// `sound-cues-mode.txt`, of KEY=VALUE lines (SOUND_CUES_FLOOD=1, SOUND_CUES_LABEL=before).
const MODE = (() => { try { return Object.fromEntries(readFileSync('sound-cues-mode.txt', 'utf8').split('\n').map((l) => l.trim().split('=')).filter((p) => p.length === 2)); } catch { return {}; } })();
const FLOOD = (process.env.SOUND_CUES_FLOOD ?? MODE.SOUND_CUES_FLOOD) === '1';
const LABEL = process.env.SOUND_CUES_LABEL || MODE.SOUND_CUES_LABEL || (BASE ? 'base' : 'after');
const failures = [];
const RUN_BEGAN = Date.now();
function check(ok, label, detail = '') {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// THE HOME: three workspaces (each a folder of its own) and four agents, none started (manual).
const root = mkdtempSync(join(tmpdir(), 'sound-cues-'));
const home = join(root, 'home');
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });
const runtime = join(home, '.genie', 'runtime');
mkdirSync(runtime, { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));
const WORKSPACES = ['tynn', 'fancy', 'aionima'];
for (const w of WORKSPACES) mkdirSync(join(root, 'work', w), { recursive: true });
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(WORKSPACES.map((id) => ({ id, path: join(root, 'work', id) })), null, 2));
const agentId = (hex) => `agent_${hex.repeat(4)}`;
const AGENTS = [
    { id: agentId('a1b2c3d4'), name: 'atlas', workspaceId: 'tynn', provider: 'claude' },
    { id: agentId('b2c3d4e5'), name: 'wren', workspaceId: 'tynn', provider: 'codex' },
    { id: agentId('c3d4e5f6'), name: 'kai', workspaceId: 'fancy', provider: 'claude' },
    { id: agentId('d4e5f6a7'), name: 'mira', workspaceId: 'aionima', provider: 'codex' },
];
const created = new Date().toISOString();
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(AGENTS.map((a) => ({ ...a, instructions: null, threadId: null, createdAt: created, lastUsedAt: null, mode: 'manual', accessScope: 'none' })), null, 2));
const [ATLAS, WREN, KAI, MIRA] = AGENTS;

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
    return spawn(electron, args, { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32', windowsHide: false });
}
function hostPid() {
    try {
        const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8'));
        return typeof raw.pid === 'number' ? raw.pid : null;
    } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
async function stopHost(pid) {
    if (pid === null || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch { /* it has gone */ }
    for (const end = Date.now() + 15_000; alive(pid) && Date.now() < end;) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ } }
}
async function stop(app) {
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
    } else {
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* it has gone */ }
    }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* it has gone */ } }
    await stopHost(host);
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
        return Cdp.attach(page.webSocketDebuggerUrl);
    }
    static async attach(url) {
        const c = new Cdp();
        c.#ws = new WebSocket(url);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        await new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('the page\'s debugger socket did not open within 15 s')), 15_000);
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
    async evaluate(expression) {
        const f = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    /** `fn` run in the page with these values: they go in as arguments, never as its text. */
    async call(fn, ...args) {
        const f = await callFunction((method, params) => this.send(method, params), fn, args);
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    close() { this.#ws.close(); }
}
async function waitFor(cdp, expression, ms = 30_000) {
    for (const until = Date.now() + ms; Date.now() < until;) {
        if (await cdp.evaluate(expression)) return true;
        await sleep(200);
    }
    return false;
}
/** A real click: the mouse pressed and released at the middle of what the selector finds, refused unless it reaches it. */
async function click(cdp, selector) {
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const at = await cdp.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        // Nearest, never centred: centring scrolled the narrow board sideways and cut its first column off the picture.
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))), under: hit ? hit.outerHTML.slice(0, 120) : null };
    })()`);
    if (!at) return false;
    if (!at.reaches) { console.log(`  the mouse at ${selector} would reach: ${at.under}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    return true;
}
/** A picture of the window, or of what `selector` draws (`scale` 2 for a row, so its icon can be read). */
async function shot(cdp, name, selector = null, scale = 1) {
    const file = `${FLOOD ? 'notif-chips-771' : 'sound-cues-1057'}-${name}-${LABEL}-${PLATFORM}.png`;
    try {
        // Every board back at its left edge, as a person who has not scrolled sees it.
        await cdp.evaluate(`(() => { for (const el of document.querySelectorAll('*')) if (el.scrollLeft) el.scrollLeft = 0; return true; })()`);
        await sleep(150);
        let clip;
        if (selector) {
            const r = await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()`);
            if (!r) { console.log(`  screenshot ${file}: nothing at ${selector}`); return; }
            clip = { x: Math.max(0, r[0] - 4), y: Math.max(0, r[1] - 4), width: r[2] + 8, height: r[3] + 8, scale };
        }
        const s = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
        if (s.result?.data) { mkdirSync('ci-out', { recursive: true }); writeFileSync(join('ci-out', file), Buffer.from(s.result.data, 'base64')); console.log(`  screenshot: ci-out/${file}`); }
    } catch (error) { console.log(`  screenshot ${file}: none (${String(error)})`); }
}
const bridge = '(window.genieTest ?? window.genie)';
const go = async (cdp, route) => { await cdp.evaluate(`window.location.hash = ${JSON.stringify(`#${route}`)}; true`); await sleep(800); };
const alert = (cdp, a) => cdp.evaluate(`window.genieAlertProbe(${JSON.stringify(a)}); true`);
const action = (cdp, a) => cdp.evaluate(`window.genieSoundProbe(${JSON.stringify(a)}); true`);
/** What each workspace row's icon slot shows, and whether any row still draws a folder. */
const ROWS = `JSON.stringify((() => {
    const rows = [...document.querySelectorAll('[data-rail="expanded"] [data-workspace]')];
    return { n: rows.length, folders: rows.filter((r) => r.querySelector('svg.lucide-folder')).length, slots: Object.fromEntries(rows.map((r) => [r.getAttribute('data-workspace'), r.querySelector('[data-cue-slot]')?.getAttribute('data-cue-slot') ?? null])) };
})())`;

let app = launch();
let cdp = null;
try {
    cdp = await Cdp.connect();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '0. the app is up, on a home of its own');
    for (let i = 0; i < 3 && (await cdp.evaluate(`Boolean(document.querySelector('[aria-modal="true"]'))`)); i++) {
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await sleep(500);
    }
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await go(cdp, 'genie://dashboard');
    check(await waitFor(cdp, `document.querySelectorAll('[data-rail="expanded"] [data-workspace]').length === 3`, 60_000), '1. the sidebar lists the three workspaces (the positive control for every row check below)', await cdp.evaluate(ROWS));
    // A fresh home's agents are stopped, and Stopped is hidden by default on the Dashboard.
    if (!(await cdp.evaluate(`document.querySelector('[data-dashboard-filter="stopped"]')?.getAttribute('aria-pressed') === 'true'`))) await click(cdp, '[data-dashboard-filter="stopped"]');
    const LISTED = `JSON.stringify([...document.querySelectorAll('[data-dashboard-list] [data-agent]')].map((e) => e.getAttribute('data-agent')))`;
    check(await waitFor(cdp, `(() => { const ids = JSON.parse(${LISTED}); return ${JSON.stringify(AGENTS.map((a) => a.id))}.every((id) => ids.includes(id)); })()`, 30_000), '2. the Dashboard lists the four agents (and Genie’s own)', await cdp.evaluate(LISTED));
    await sleep(1000);
    const before = JSON.parse(await cdp.evaluate(ROWS));
    console.log(`  before: ${JSON.stringify(before)}`);
    await shot(cdp, 'sidebar-before', '[data-rail]');
    await shot(cdp, 'row-before', '[data-rail="expanded"] [data-workspace="tynn"]', 3);
    await shot(cdp, 'dashboard-before');

    if (FLOOD) {
        // SIXTY EVENTS (Tynn issue #771): the owner's row — a bell "60", fourteen chips each only the same icon and an age, "+46".
        // Most of them one kind on one place with no name of its own (a flow run on a workspace), then an agent's replies and
        // starts, CI failures and rate-limit alerts. A chip must say what it is about; same-kind events are one chip.
        check(await waitFor(cdp, `typeof window.genieSoundProbe === 'function'`, 20_000), 'F1. the probe’s door is open (GENIE_PAGE_PROBE)');
        for (const [key, value] of [['notification_sounds', false], ['sound_flowdone', 'synth'], ['sound_replied', 'synth'], ['sound_started', 'synth'], ['sound_ghci', 'synth']]) {
            await cdp.evaluate(`${bridge}.features.act({ kind: 'settings.set', key: ${JSON.stringify(key)}, value: ${JSON.stringify(value)} }).then(() => true)`);
        }
        check(await waitFor(cdp, `${bridge}.features.snapshot().then((f) => f.settings?.values?.notification_sounds === false && f.settings?.values?.sound_flowdone === 'synth')`, 15_000), 'F2. the sounds are OFF, and a sound is chosen for the four kinds');
        await sleep(1500);
        for (let i = 0; i < 2; i++) await action(cdp, { agentId: null, kind: 'limit-alert', sound: 'synth', title: 'Claude: 9% of the 5-hour limit left', body: 'Resets at 16:00' });
        for (let i = 0; i < 4; i++) await action(cdp, { agentId: null, kind: 'ghci' });
        for (let i = 0; i < 6; i++) await action(cdp, { agentId: WREN.id, kind: 'started' });
        for (let i = 0; i < 8; i++) await action(cdp, { agentId: ATLAS.id, kind: 'replied' });
        for (let i = 0; i < 40; i++) await action(cdp, { agentId: null, kind: 'flowdone', workspaceId: 'fancy' });
        await sleep(9000);
        // The Dashboard has no strip (Tynn #1134): its Activity tab counts them, and lists them as rows.
        const unseen = await cdp.evaluate(`document.querySelector('[data-dashboard-tab="activity"] [data-activity-new]')?.getAttribute('data-activity-new') ?? null`);
        check(unseen === '60', 'F3. the Activity tab counts sixty new (the positive control: all sixty reached the window)', String(unseen));
        check(!(await cdp.evaluate(`Boolean(document.querySelector('[data-surface="dashboard"] [data-sound-activity], [data-surface="dashboard"] [data-cue-group]'))`)), 'F3b. and no strip over the agents table');
        await shot(cdp, 'dashboard');
        check(await click(cdp, '[data-dashboard-tab="activity"]'), 'F3c. the Activity tab takes a click');
        await sleep(800);
        await shot(cdp, 'activity');
        const chips = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-activity] [data-activity-row]')].map((e) => [e.getAttribute('data-cue-kind'), e.getAttribute('data-cue-count'), e.textContent.replace(/\\s+/g, ' ').trim()]))`));
        console.log(`  rows: ${JSON.stringify(chips)}`);
        check(chips.length === 5, 'F4. sixty events, each kind back to back, are five rows: one per run of a kind on a subject', String(chips.length));
        const said = (kind, count, words) => chips.some(([k, c, t]) => k === kind && c === count && words.every((w) => t.includes(w)));
        check(said('flowdone', '40', ['fancy', 'Flow ran']) && said('replied', '8', ['atlas', 'Replied']) && said('started', '6', ['wren', 'Started']) && said('ghci', '4', ['GitHub', 'CI failed']) && said('ratelimit', '2', ['Accounts']), 'F5. each row says its subject and its event, with its count', JSON.stringify(chips));
        check(!(await cdp.evaluate(`Boolean(document.querySelector('[data-sound-more]'))`)), 'F6. no "+N": nothing is hidden');
        check(await click(cdp, '[data-activity-row][data-cue-kind="flowdone"] [data-cue-open]'), 'F7. the Fancy flow-run row\'s Open takes a click');
        check(await waitFor(cdp, `location.hash.endsWith('/fancy/dashboard')`, 10_000), 'F8. it opens the workspace it is about: genie://<host>/fancy/dashboard', await cdp.evaluate('location.hash'));
        await go(cdp, 'genie://dashboard');
        await sleep(800);
        if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-activity]'))`))) await click(cdp, '[data-dashboard-tab="activity"]');
        await sleep(500);
        check(await cdp.evaluate(`document.querySelector('[data-activity-row][data-cue-kind="flowdone"]')?.getAttribute('data-cue-seen') === 'true'`), 'F9. back on the Activity tab, that row of forty is seen (arriving at the workspace saw them), and kept');
        await shot(cdp, 'after-open');
        check(await click(cdp, '[data-activity-clear-all]'), 'F10. "Clear all" takes a click');
        await sleep(800);
        check(await cdp.evaluate(`Boolean(document.querySelector('[data-activity-empty]')) && !document.querySelector('[data-activity-row]') && !document.querySelector('[data-dashboard-tab="activity"] [data-activity-new]')`), 'F11. the list is empty (Tynn #1481), and the tab counts none new');
    } else if (BASE) {
        // A tree from before #1057: what the owner sees today. Its rows draw a folder; there is no probe's door to raise events.
        check(before.folders === 3, 'B1. (before #1057) every workspace row draws a folder icon', JSON.stringify(before));
    } else {
        check(before.folders === 0, '3. no workspace row draws a folder icon', JSON.stringify(before));
        check(Object.values(before.slots).every((s) => s === ''), '4. nothing sounded yet: every row’s slot is empty (the slot is there, holding nothing)', JSON.stringify(before.slots));
        check(await waitFor(cdp, `typeof window.genieSoundProbe === 'function' && typeof window.genieAlertProbe === 'function'`, 20_000), '5. the probe’s doors are open (GENIE_PAGE_PROBE)');

        // THE SOUNDS OFF (the master switch), and a sound chosen for the kinds that are None by default.
        for (const [key, value] of [['notification_sounds', false], ['sound_thumbsup', 'synth'], ['sound_edits', 'synth'], ['sound_exits', 'synth'], ['sound_sitedown', 'synth'], ['sound_flowdone', 'synth'], ['sound_ghpr', 'synth'], ['sound_ghsecurity', 'synth']]) {
            await cdp.evaluate(`${bridge}.features.act({ kind: 'settings.set', key: ${JSON.stringify(key)}, value: ${JSON.stringify(value)} }).then(() => true)`);
        }
        check(await waitFor(cdp, `${bridge}.features.snapshot().then((f) => f.settings?.values?.notification_sounds === false && f.settings?.values?.sound_exits === 'synth')`, 15_000), '6. the sounds are OFF, and a sound is chosen for the kinds that are None by default');
        await sleep(1500);

        // ELEVEN EVENTS, NINE KINDS: on agents of all three workspaces, on workspaces with no agent, and on no workspace.
        // Each is a row of genie-host's before the next is raised: the window's calls to it can overtake one another, and a row's
        // place is when it got there (1231-132353-a9181e had the security alert under three that were raised before it).
        const keptRows = () => cdp.call(async () => (await (window.genieTest ?? window.genie).activityLog.list())?.length ?? -1);
        let kept = await keptRows();
        const raised = async (raise, event) => {
            await raise(cdp, event);
            const before = kept;
            for (const until = Date.now() + 15_000; (kept = await keptRows()) <= before && Date.now() < until;) await sleep(50);
            if (kept <= before) check(false, `genie-host kept the event ${event.kind}`, `${kept} rows, as before`);
        };
        await raised(alert, { kind: 'finished', workspace: 'tynn', agent: WREN.name, agentId: WREN.id, detail: 'wren finished: PR #2210 is up' });
        await raised(action, { agentId: KAI.id, kind: 'edits' });
        await raised(action, { agentId: KAI.id, kind: 'thumbsup', reason: 'tests pass' });
        await raised(action, { agentId: null, kind: 'exits', workspaceId: 'aionima' });
        await raised(action, { agentId: null, kind: 'ghpr' });
        await raised(action, { agentId: null, kind: 'sitedown', workspaceId: 'fancy' });
        await raised(action, { agentId: null, kind: 'limit-alert', sound: 'synth', title: 'Claude: 9% of the 5-hour limit left', body: 'Resets at 16:00' });
        await raised(alert, { kind: 'ghsecurity', workspace: '—', agent: 'Toolchain', detail: 'git 2.45.1 needs a security update' });
        // An agent that is off the board since: "Broken" of one that stands there and is not broken is over, and seen, at genie-host's
        // next look at it (ActivityRecorder `#mended`). It was mira's, and red whenever the board changed before check 10.
        await raised(alert, { kind: 'broken', workspace: 'aionima', agent: 'vega', agentId: agentId('e5f6a7b8'), detail: 'exited with code 1' });
        await raised(alert, { kind: 'question', workspace: 'tynn', agent: ATLAS.name, agentId: ATLAS.id, detail: 'Ship beta.67 now?' });
        await raised(alert, { kind: 'mail', workspace: 'aionima', agent: MIRA.name, agentId: MIRA.id, detail: 'mira: the migration plan is ready' });
        // THE BOARD CHANGES MEANWHILE, as it does in any real workspace: genie-host looks at every agent again.
        const changed = await cdp.call((id) => (window.genieTest ?? window.genie).agents.setAppWakeCap(id, 7), KAI.id);
        check(changed?.ok === true, '6b. an agent of the board is changed after the events', JSON.stringify(changed));
        await sleep(1500);

        const rows = JSON.parse(await cdp.evaluate(ROWS));
        console.log(`  after: ${JSON.stringify(rows)}`);
        check(rows.n === 3 && rows.folders === 0, '7. still no folder on any row', JSON.stringify(rows));
        check(rows.slots.tynn === 'question' && rows.slots.fancy === 'sitedown' && rows.slots.aionima === 'mail', '8. each workspace row’s slot is the icon of ITS newest unseen event: tynn a question, fancy a site down, aionima mail', JSON.stringify(rows.slots));
        const nav = await cdp.evaluate(`document.querySelector('[data-rail="expanded"] [data-nav="genie://dashboard"] [data-sound-cue]')?.getAttribute('data-sound-cue') ?? null`);
        check(nav === 'ghsecurity', '9. the Dashboard row carries what belongs to no workspace: the newest, the toolchain’s security alert', String(nav));
        // The toasts the alerts raised fade; the pictures are of what STAYS.
        await sleep(9000);
        await shot(cdp, 'sidebar', '[data-rail]');
        await shot(cdp, 'row', '[data-rail="expanded"] [data-workspace="tynn"]', 3);
        // NO STRIP ON THE MAIN VIEW (Tynn #1134): the Agents tab draws none of it; the Activity tab lists every one as a row.
        check(!(await cdp.evaluate(`Boolean(document.querySelector('[data-surface="dashboard"] [data-sound-activity], [data-surface="dashboard"] [data-cue-group]'))`)) && await cdp.evaluate(`Boolean(document.querySelector('[data-dashboard-table]'))`), '10a. the Agents tab has no notice strip over its table');
        await shot(cdp, 'dashboard');
        check(await click(cdp, '[data-dashboard-tab="activity"]'), '10b. the Activity tab takes a click');
        await sleep(800);
        const strip = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-activity] [data-activity-row]')].map((e) => [e.getAttribute('data-cue-kind'), e.getAttribute('data-cue-seen')]))`));
        check(strip.length === 11 && strip.every(([, seen]) => seen === 'false'), '10. the Dashboard’s Activity lists all eleven, unseen', JSON.stringify(strip));
        check(['finished', 'edits', 'thumbsup', 'exits', 'ghpr', 'sitedown', 'ratelimit', 'ghsecurity', 'broken', 'question', 'mail'].every((k) => strip.some(([kind]) => kind === k)), '11. every kind raised is in it', JSON.stringify(strip.map(([k]) => k)));
        // Whose it was: the line of each agent's newest names it (the sidebar has only its workspace).
        const named = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-activity] [data-activity-row]')].map((e) => [e.getAttribute('data-cue-kind'), e.innerText]))`));
        const says = (kind, name) => named.some(([k, words]) => k === kind && words.includes(name));
        check(says('question', ATLAS.name) && says('finished', WREN.name) && says('thumbsup', KAI.name) && says('mail', MIRA.name), '12. Activity says whose each is: atlas a question, wren finished, kai a thumbs-up, mira mail', JSON.stringify(named.map(([k, words]) => [k, words.slice(0, 60)])));
        check(!says('question', WREN.name) && !says('finished', ATLAS.name), '13. CONTROL: and not another agent’s name', '');
        await shot(cdp, 'activity');
        check(await click(cdp, '[data-dashboard-tab="agents"]'), '11b. back to the Agents tab');
        await sleep(500);

        // NO LIST OF AGENTS IN THE SIDEBAR (Tynn #1594): what one of them sounded still stands on its workspace's row, also with the Dashboard's own tab changed.
        const agentsGone = await cdp.evaluate(`document.querySelectorAll('[data-rail] [data-rail-view], [data-rail] [data-rail-agent], [data-rail] [aria-label="Agents"]').length`);
        const still = JSON.parse(await cdp.evaluate(ROWS));
        check(agentsGone === 0 && still.n === 3, '14. the sidebar lists the three workspaces and no agent, with no button for them', `${agentsGone} of the list, ${still.n} workspaces`);
        check(JSON.stringify(still.slots) === JSON.stringify(rows.slots), '14b. each workspace row still shows its newest unseen', JSON.stringify(still.slots));
        await shot(cdp, 'sidebar-one-list', '[data-rail]');

        // A WORKSPACE DASHBOARD: arriving sees what happened there (dimmed, still listed); a new event there stands out.
        await go(cdp, 'genie://workspace/fancy');
        check(await waitFor(cdp, `Boolean(document.querySelector('[data-sound-activity="fancy"]'))`, 20_000), '15. the workspace dashboard has its activity');
        await action(cdp, { agentId: null, kind: 'flowdone', workspaceId: 'fancy' });
        await sleep(1200);
        const wsList = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-sound-activity="fancy"] [data-cue-kind]')].map((e) => [e.getAttribute('data-cue-kind'), e.getAttribute('data-cue-seen')]))`));
        const has = (k, seen) => wsList.some(([kind, s]) => kind === k && s === seen);
        check(has('flowdone', 'false') && has('sitedown', 'true') && has('thumbsup', 'true') && has('ratelimit', 'false') && !wsList.some(([k]) => k === 'question'), '16. it lists fancy’s own (seen by arriving, dimmed) and the new flow run (unseen), the machine’s, and nothing of tynn’s', JSON.stringify(wsList));
        await sleep(8000);
        await shot(cdp, 'workspace-dashboard');

        // ALL CLEARED: one click on the Dashboard's Activity tab, and the list and every slot are empty (Tynn #1481).
        await go(cdp, 'genie://dashboard');
        if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-activity]'))`))) await click(cdp, '[data-dashboard-tab="activity"]');
        await sleep(500);
        check(await click(cdp, '[data-activity-clear-all]'), '17. "Clear all" takes a click');
        await sleep(800);
        const cleared = JSON.parse(await cdp.evaluate(ROWS));
        check(await cdp.evaluate(`Boolean(document.querySelector('[data-activity-empty]')) && !document.querySelector('[data-activity-row]')`) && Object.values(cleared.slots).every((s) => s === ''), '18. cleared: no Activity row is left, and every slot is empty again', JSON.stringify(cleared.slots));
        await shot(cdp, 'all-cleared');

        // OUTSIDE COMMUNICATIONS (Tynn #1111): mail from an agent on another workstation, raised through main's `genie:action`
        // path (the probe's door, which also hands it to genie-host's recorder) as genie-host says it: on its recipient, naming
        // the sender. At 1280 and 1920, and at 900 with names as long as the core allows: nothing beside it leaves the bar.
        const TITLE_OUTSIDE = `JSON.stringify((() => {
            const bar = document.querySelector('[data-title-bar]'); const box = bar.getBoundingClientRect();
            const inner = box.right - parseFloat(getComputedStyle(bar).paddingRight);
            const at = (sel) => { const el = bar.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width) }; };
            const chip = bar.querySelector('[data-title-outside]'); const all = [...bar.querySelectorAll('*')];
            const off = [...bar.children].filter((c) => getComputedStyle(c).position !== 'absolute' && c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().right > inner + 1).map((c) => c.outerHTML.slice(0, 80));
            const first = Math.max(0, ...[...bar.children].map((c) => [getComputedStyle(c).position, c.getBoundingClientRect()]).filter(([p, b]) => p !== 'absolute' && b.width > 0 && b.height > 0 && b.top - box.top < 30).map(([, b]) => Math.round(b.right)));
            const base = { inner: Math.round(inner), first, second: bar.getAttribute('data-title-second'), off, machine: at('[data-workstation-health]'), exact: bar.querySelector('[data-workstation-health]')?.getBoundingClientRect().width ?? null, logo: at('[data-nav="genie://dashboard"]'), inbox: at('[data-system-icon="AgentInbox"]') };
            if (!chip) return { ...base, chip: null };
            const text = (sel) => chip.querySelector(sel)?.textContent ?? '';
            return { ...base, chip: at('[data-title-outside]'), n: chip.getAttribute('data-title-outside'), whole: (() => { const t = chip.querySelector('[data-title-outside-to]'); return t.scrollWidth <= t.clientWidth && t.getBoundingClientRect().right <= chip.getBoundingClientRect().right; })(), from: text('[data-title-outside-from]'), sender: Math.round(chip.querySelector('[data-title-outside-from]')?.getBoundingClientRect().width ?? 0), to: text('[data-title-outside-to]'), more: text('[data-title-outside-more]'), afterSpacer: all.indexOf(chip) > all.indexOf(bar.querySelector('[data-title-spacer]')), beforeMachine: all.indexOf(chip) < all.indexOf(bar.querySelector('[data-workstation-health]')) };
        })())`;
        const title = async () => JSON.parse(await cdp.evaluate(TITLE_OUTSIDE));
        // AT A WIDTH, WITH THE WINDOW'S BUTTONS AT ITS EDGE. The bar keeps clear of the native window buttons by what the REAL
        // window reports, so under an emulated 1920 it still ended at the real window's 1231 (run 1221-041403-d3f5a2), and the
        // Linux VM's session does not resize the window (1221-042107-bdff64). So the buttons' real width is read once, with no
        // emulation, and the page is told they are that wide at the right edge of each width measured here.
        //
        // The reading is kept only when it can be true: the overlay visible, its area inside the page, 1 to 200 px of buttons,
        // and all of it unchanged for a second. Windows once said nothing readable at the moment it was read and had a real
        // area soon after (1221-060025-996d88); a Linux VM's area can stay outside the page for as long as it is watched
        // (1221-051108-20a9e0). With no such reading the page is told 138 px, which is what the app itself keeps clear when it
        // cannot measure (core/window.ts CONTROLS_FALLBACK_INSET). Either way `visible` and the area are set together, so the
        // bar is always at the edge this row says it is, and `size` fails when it is not. What the overlay said is in the log.
        await cdp.evaluate(`(() => {
            const o = navigator.windowControlsOverlay ?? null; const began = performance.now();
            const t = { o, said: [], at: began, last: '', now: null };
            t.look = () => {
                const r = o ? o.getTitlebarAreaRect() : null;
                t.now = { overlay: o !== null, visible: o ? o.visible : null, x: r ? r.x : null, width: r ? r.width : null, inner: window.innerWidth, outer: window.outerWidth };
                const said = JSON.stringify(t.now);
                if (said !== t.last) { t.last = said; t.at = performance.now(); t.said.push(Math.round(t.at - began) + ' ms ' + said); }
            };
            t.gap = () => { const n = t.now; const gap = n.visible === true && n.width > 0 ? Math.round(n.inner - n.x - n.width) : null; return gap !== null && gap >= 1 && gap <= 200 ? gap : null; };
            t.held = () => t.gap() !== null && performance.now() - t.at >= 1000;
            t.look(); t.timer = setInterval(t.look, 50); window.genieOverlayTrace = t;
            return true;
        })()`);
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        await waitFor(cdp, 'window.genieOverlayTrace.held()', 15_000);
        const overlay = JSON.parse(await cdp.evaluate(`(() => {
            const t = window.genieOverlayTrace; clearInterval(t.timer);
            const measured = t.held(); const buttons = measured ? t.gap() : 138;
            if (t.o) {
                Object.defineProperty(t.o, 'visible', { configurable: true, get: () => true });
                Object.defineProperty(t.o, 'getTitlebarAreaRect', { configurable: true, value: () => new DOMRect(0, 0, window.innerWidth - buttons, 36) });
            }
            return JSON.stringify({ buttons, measured, said: t.said });
        })()`));
        for (const line of overlay.said) console.log(`  the window's overlay said, at ${line}`);
        const buttons = overlay.buttons;
        console.log(`  the window's own buttons take ${buttons} px (${overlay.measured ? 'measured' : 'not measurable here: the app\'s own fallback'})`);
        const size = async (width, height) => {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
            await cdp.evaluate(`window.dispatchEvent(new Event('resize')); true`);
            await sleep(800);
            // On one row the bar ends at the buttons. What does not fit goes to a second row under them, which has the whole width
            // (Tynn #1317, core/title-fit.ts); the first row's parts still end at the buttons.
            const at = await cdp.evaluate(`(() => { const bar = document.querySelector('[data-title-bar]'); return JSON.stringify([window.innerWidth, Math.round(bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight)), bar.hasAttribute('data-title-second')]); })()`);
            const [inner, edge, twoRows] = JSON.parse(at);
            check(inner === width && Math.abs(width - edge - (twoRows ? 0 : buttons) - 10) <= 1, `the window is ${width} px wide, its bar as wide ${twoRows ? '(two rows)' : 'less its buttons'}`, at);
            clearOfButtons(await title(), width);
        };
        const clearOfButtons = (seen, width) => check(seen.first > 0 && seen.first <= width - buttons, `at ${width} nothing of the first row lies under the window's buttons`, JSON.stringify([seen.first, width - buttons, seen.second]));
        await go(cdp, 'genie://dashboard');
        // THE SMALLEST WIDTH WITH THE BAR ON ONE ROW, where a message has the least room (Tynn #1643). How wide the window's own
        // buttons are is not the same in every run (15 and 138 px on Linux), and that width goes with them: it is looked for, by halves.
        const rowsAt = async (width) => { await size(width, 800); return (await title()).second === null ? 1 : 2; };
        let [low, high] = [860, 1280];
        const ends = [await rowsAt(low), await rowsAt(high)];
        while (high - low > 1) { const half = Math.floor((low + high) / 2); if (await rowsAt(half) === 1) high = half; else low = half; }
        const TIGHT = high;
        console.log(`  the bar is on one row from ${TIGHT} px on (the window's own buttons take ${buttons} px)`);
        check(ends[0] === 2 && ends[1] === 1, '25d. there is a smallest width with the bar on one row: two rows at 860, one at 1280', JSON.stringify({ ends, TIGHT, buttons }));
        // Without a message, in each width where it is measured with one below.
        const NARROW = [...new Set([900, TIGHT, 1024])].sort((a, b) => a - b), bare = {}, tight = {}, long = {};
        for (const width of NARROW) { await size(width, 800); bare[width] = await title(); }
        await size(1280, 800);
        const none = await title();
        check(none.chip === null && none.machine !== null, '19. CONTROL: nothing from outside yet, nothing in the title bar; the machine name is there', JSON.stringify(none));
        await action(cdp, { agentId: ATLAS.id, kind: 'agentmail' });
        await sleep(500);
        check((await title()).chip === null, '19b. CONTROL: ordinary mail between agents here shows nothing there');
        const began = Date.now();
        await action(cdp, { agentId: ATLAS.id, kind: 'outsidemail', id: 'msg_outside_1', from: 'kai@shop@BetaBox', station: 'BetaBox' });
        await sleep(1200);
        const one = await title();
        check(one.chip !== null && one.from === 'kai@shop@BetaBox' && one.to === ATLAS.name && one.more === '' && one.afterSpacer && one.beforeMachine, '20. the title bar’s right side, before the machine name, says who wrote from where, to whom', JSON.stringify(one));
        check(one.off.length === 0 && one.machine.right === none.machine.right && one.machine.width === none.machine.width && one.inbox.left === none.inbox.left, '20b. at 1280 nothing beside it moved: the machine name and the icons are where they were', JSON.stringify({ before: none, after: one }));
        const outsideCue = JSON.parse(await cdp.evaluate(ROWS)).slots.tynn;
        check(outsideCue === 'outsidemail', '21. its own event: the recipient’s workspace row shows the outside-mail cue', String(outsideCue));
        await shot(cdp, 'outside-1111-1280');
        await shot(cdp, 'outside-1111-1280-title', '[data-title-bar]', 2);
        // THE SAME MESSAGE TOLD AGAIN is the same event.
        await action(cdp, { agentId: ATLAS.id, kind: 'outsidemail', id: 'msg_outside_1', from: 'kai@shop@BetaBox', station: 'BetaBox' });
        await action(cdp, { agentId: WREN.id, kind: 'outsidemail', id: 'msg_outside_2', from: 'lux@blog@GammaBox', station: 'GammaBox' });
        await sleep(1200);
        const two = await title();
        check(two.n === '2' && two.from === 'lux@blog@GammaBox' && two.to === WREN.name && two.more === '+1', '22. a second exchange: the newest, and +1; the first told twice is still one', JSON.stringify(two));
        await size(1920, 1000);
        const wide = await title();
        check(wide.chip !== null && wide.inner > 1700 && wide.off.length === 0, '23. at 1920 it is all on the bar', JSON.stringify(wide));
        await shot(cdp, 'outside-1111-1920');
        await shot(cdp, 'outside-1111-1920-title', '[data-title-bar]', 2);
        await size(1280, 800);
        check(await click(cdp, '[data-dashboard-tab="activity"]'), '24a. the Activity tab takes a click');
        await sleep(1000);
        const outsideRows = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('[data-activity-row][data-cue-kind="outsidemail"]')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()))`));
        check(outsideRows.length === 2 && outsideRows.some((t) => t.includes('atlas') && t.includes('Mail from another workstation') && t.includes('From kai@shop@BetaBox')) && outsideRows.some((t) => t.includes('wren') && t.includes('From lux@blog@GammaBox')) && !outsideRows.some((t) => /agent_|msg_|peer:/.test(t)), '24. the Activity tab: one row per message, its recipient, its sender in words, no id', JSON.stringify(outsideRows));
        await shot(cdp, 'outside-1111-activity');
        // THE LONGEST NAMES the core lets through (40 each), in a window narrower than 1280.
        for (const width of [...NARROW].reverse()) { await size(width, 800); tight[width] = await title(); }
        const first = NARROW[0];
        const LONG = 'x'.repeat(40);
        await action(cdp, { agentId: WREN.id, kind: 'outsidemail', id: 'msg_outside_3', from: `${LONG}@${LONG}@${LONG}`, station: LONG });
        await sleep(1000);
        long[first] = await title();
        check(long[first].whole === true, '25b. and the recipient’s name is still read whole', JSON.stringify(long[first].chip));
        // The machine's name ends its row, whichever row that is: with these names it goes to the second one (Tynn #1317).
        for (const width of NARROW) {
            if (width !== first) { await size(width, 800); long[width] = await title(); }
            const [b, t, l] = [bare[width], tight[width], long[width]];
            check(l.chip !== null && l.off.length === 0 && l.machine.right === l.inner && t.machine.right === t.inner && l.machine.width === t.machine.width, `25. at ${width} with the longest names it truncates; nothing beside it leaves the bar`, JSON.stringify({ tight: t, long: l }));
            // The message gives way, never the workstation's name (Tynn #1643): the sender's is cut, and still there.
            // Not rounded: a hundredth of a pixel less, and its last letters are an ellipsis.
            check(b.exact === t.exact && b.exact === l.exact && b.machine.left === t.machine.left && b.machine.width === t.machine.width && b.machine.left === l.machine.left && b.inbox.left === l.inbox.left && l.sender > 0, `25c. at ${width} the workstation's name and the inbox stand where they stood without a message, and its sender is still named`, JSON.stringify({ rows: [b.second, t.second, l.second], exact: [b.exact, t.exact, l.exact], bare: b.machine, tight: t.machine, long: l.machine, sender: [t.sender, l.sender] }));
            clearOfButtons(l, width);
            await shot(cdp, `outside-1111-${width}-title`, '[data-title-bar]', 2);
        }
        check(bare[TIGHT].second === null && tight[TIGHT].second === null && long[TIGHT].second === null, '25e. at the smallest width a message leaves the bar on one row', JSON.stringify([TIGHT, long[TIGHT].second, buttons]));
        await size(1440, 800);
        await shot(cdp, 'outside-1111-1440-title', '[data-title-bar]', 2);
        await size(1280, 800);

        // ITS SOUND ROW, in Settings, Notifications & sounds.
        await go(cdp, 'genie://settings');
        await click(cdp, '[data-settings-nav="notifications"]');
        const soundRow = await waitFor(cdp, `Boolean(document.querySelector('[data-setting="sound_outsidemail"]'))`, 10_000);
        const soundWords = soundRow ? await cdp.evaluate(`(() => { const el = document.querySelector('[data-setting="sound_outsidemail"]'); el.scrollIntoView({ block: 'center' }); return el.textContent.replace(/\\s+/g, ' ').trim(); })()`) : null;
        check(soundRow && soundWords.includes('An agent on another workstation writes here'), '26. it has its own sound row', String(soundWords));
        await sleep(400);
        await shot(cdp, 'outside-1111-sound-setting');

        // ITS FLOW TRIGGER, in the editor's own window; and the save that would put the message in a shell is refused.
        const saves = JSON.parse(await cdp.evaluate(`(async () => {
            const g = window.genieTest ?? window.genie;
            const doc = (step) => ({ $schema: 'https://particle.academy/schemas/workflow/v1.json', version: 1, graph: {
                nodes: [{ id: 'mail', kind: 'genie/outside_mail', position: { x: 60, y: 60 }, config: { workspace: 'tynn', from: 'betabox' } }, { id: 'next', position: { x: 380, y: 60 }, ...step }],
                edges: [{ id: 'mail-next', source: 'mail', target: 'next' }] } });
            const save = async (name, step) => (await g.features.act({ kind: 'flows.saveGraph', workspaceId: 'tynn', name, document: doc(step) }))?.flows?.saved ?? null;
            const shell = await save('shell', { kind: 'genie/terminal_run', config: { workspace: 'tynn', command: 'echo {{in.text}}' } });
            const triage = await save('Triage outside mail', { kind: '@particle-academy/log', config: { level: 'info', message: '{{in.from}}: {{in.text}}' } });
            if (triage?.ok) await g.features.act({ kind: 'flows.openEditor', flowId: triage.flowId });
            return JSON.stringify({ shell, triage });
        })()`));
        check(saves.shell?.ok === false && /another workstation/.test(JSON.stringify(saves.shell)), '27. a command that names the message is refused at save, in words', JSON.stringify(saves.shell));
        check(saves.triage?.ok === true, '28. a flow outside mail starts is saved', JSON.stringify(saves.triage));
        let target = null;
        for (const until = Date.now() + 20_000; !target && Date.now() < until;) {
            const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json().catch(() => []);
            target = targets.find((t) => t.type === 'page' && /#genie:\/\/(?:[^/?#]+\/)?flow\//.test(String(t.url))) ?? null;
            if (!target) await sleep(250);
        }
        const editor = target ? await Cdp.attach(target.webSocketDebuggerUrl) : null;
        if (editor) {
            await editor.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
            const drawn = await waitFor(editor, `Boolean(document.querySelector('[data-flow-editor]')) && document.body.innerText.includes('An agent on another workstation writes')`, 20_000);
            await sleep(1500);
            check(drawn, '29. the flow editor draws the trigger by its name');
            await editor.evaluate(`(() => { const n = document.querySelector('.react-flow__node[data-id="mail"]'); const b = n?.getBoundingClientRect(); return b ? JSON.stringify([b.left + b.width / 2, b.top + 12]) : 'null'; })()`).then(async (at) => {
                const p = JSON.parse(at);
                if (p) for (const type of ['mousePressed', 'mouseReleased']) await editor.send('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 });
            });
            await sleep(1000);
            await shot(editor, 'outside-1111-flow-editor');
            editor.close();
            await fetch(`http://127.0.0.1:${PORT}/json/close/${target.id}`).catch(() => {});
        } else check(false, '29. the flow editor draws the trigger by its name', 'no editor window opened');
        await go(cdp, 'genie://flows');
        await waitFor(cdp, `document.body.innerText.includes('Triage outside mail')`, 10_000);
        check(await cdp.evaluate(`/when an agent on another workstation writes to an agent in tynn/i.test(document.body.innerText)`), '30. the Flows page says what starts it');
        await shot(cdp, 'outside-1111-flows');

        // THE EXCHANGE ENDS a minute after its last message: the title bar is as it was.
        await go(cdp, 'genie://dashboard');
        check(await waitFor(cdp, `!document.querySelector('[data-title-outside]')`, 90_000), '31. the exchange over, it leaves the title bar', `${Math.round((Date.now() - began) / 1000)} s after the first message`);
        const over = await title();
        check(over.machine.right === none.machine.right && over.inbox.left === none.inbox.left, '32. and the bar is as it was before it', JSON.stringify(over));
        await shot(cdp, 'outside-1111-over-title', '[data-title-bar]', 2);
    }
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.message : String(error));
} finally {
    if (cdp) {
        try {
            if (failures.length > 0) console.log(`  on screen: ${String(await cdp.evaluate(`document.body?.innerText?.slice(0, 600) ?? ''`)).replace(/\s+/g, ' ')}`);
        } catch { /* the page has gone */ }
        cdp.close();
    }
    await stop(app);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}

if (failures.length > 0) {
    console.log(`\nSOUND CUES FAILED — ${failures.length} check(s):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
}
console.log('\nSOUND CUES OK');
process.exit(0);
