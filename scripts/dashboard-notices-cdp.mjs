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
 * Since Tynn #1068 a notice of Genie's own is a TOAST, never a Dashboard row; a rate-limit notice is INFO (it only tells).
 * Checks: (0) up, three agent rows (the control); (1) LIVE is an INFO toast in the toast column, with its Dismiss; (2) no
 * Genie row, nothing on the board; (3) no address, the provider's logo; (4) DEAD is not drawn; (5) SOON is a toast too (the
 * control); (5b) Needs you counts none; (6) the toast is on Settings too; (7) the INFO toast times out by itself; (8) after
 * a reload it is not back (put away, not hidden); (9) no "no longer waiting" line. Out: 1-info-toast-1280.png,
 * 1-info-toast-1050.png, 2-info-toast-settings.png, 3-after-timeout.png; then the ACTION notice (10-14): a static site added as
 * the person does makes the real "Open storefront.gen in your browser" ask, which must toast on an agent's terminal tab at 1050
 * wide with its buttons, raise the rail badge by one, outlast the INFO time, and count in Needs you: 4-before-action-1050.png,
 * 5-action-toast-terminal-1050.png, 6-action-toast-still-there-1050.png, 7-action-dashboard-1050.png; then a security alert
 * (Tynn #1118, #1195, 15-19): one an agent has, no toast; a leaked secret GitHub still has open, an ACTION toast
 * saying "tynn says: … (still open on GitHub)"; no strip over the Agents table (Tynn #1134); its red row on the Dashboard's
 * Activity tab saying what the secret waits for, an Open that shows its detail and clears nothing, and the ×
 * that takes it off the list while its toast stays (Tynn #1481) and leaves Genie's own ask's row as it was; the secret's
 * Dismiss ends its toast: 8a-security-marked-still-open-1050.png, 8-security-row-detail-1050.png,
 * 9-security-row-cleared-1050.png, 9c-security-put-away-1050.png; then THE HISTORY OUTLIVES A RESTART (Tynn #1139, 20-25): genie-host's activity log was
 * seeded with an earlier row the person had seen, one still unseen, and one eight days old; the old one is gone from the tab
 * and from the file, the others are drawn as seeded; then the app and genie-host are killed and started again on the same
 * home, and the Activity tab shows the same rows with the same seen state, the cleared one still gone:
 * 10-activity-before-restart-1280.png, 11-activity-after-host-restart-1280.png (toast column hidden for these two); each also
 * at 1920 px (10b-, 11b-…-wide-1920.png), and both widths measured (Tynn #1141, 26-27): Genie's own Deck rows say "Genie"
 * where their workspace goes, no "__gen" is readable, the event text keeps ≥140 px, and wide every column is drawn; then
 * SEVERAL ALERTS THAT NEED THE PERSON (Tynn #1195, 28-34), kept from before that restart, each for its own reason (a leaked
 * secret, an agent's word, a day open): one toast, counted once, every title and reason read off the screen where it is drawn, at
 * 1050 wide and in a narrow window; opened on the Activity tab; on a paired phone (Linux: the phone needs a tailnet, which is a
 * stand-in there); an alert no agent has asks nobody while Tynn has not been heard from; Dismiss all ends them:
 * 12-several-need-you-1050.png, 13-several-need-you-narrow-760.png, 14-several-opened-1050.png, 15-several-on-a-phone.png;
 * then that alert's day ends, and it asks alone: on the phone its Open on GitHub is a link (34): 16-one-on-a-phone.png.
 * proof.json. Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { newHostSince } from './host-record.mjs';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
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
const PHONE_PORT = 9495;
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
    writeFileSync(join(path, 'project.json'), `${JSON.stringify({ name: w.name, ...(w.id === 'storefront' ? { tynn: { projectId: 'proj-storefront' } } : {}) }, null, 2)}\n`);
}
// storefront's own dev server, NOT yet a Genie site: step 10 adds it as the person does (a proxy site on its port), while the
// run watches. A proxy needs no bundled Caddy, which this row does not install (a static site is refused without one).
const siteServer = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>storefront</title><h1>storefront</h1>'); });
await new Promise((r) => siteServer.listen(0, '127.0.0.1', r));
const SITE_PORT = siteServer.address().port;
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

// THREE SECURITY ALERTS genie-host kept (Tynn #1118, #1195; its own file, as it keeps them across a restart): SEC_A an agent
// has, so it asks the person nothing: no toast, no count, only its Activity row; SEC_B GitHub says is closed, dismissed by
// an agent (its row says so); SEC_C is a leaked secret GitHub still has open, so it asks (ACTION) whatever an agent says. This
// run has no GitHub sign-in, so the re-read fails and changes nothing: the states seeded here are what is drawn.
// Fixture repo and titles only.
const SEC = 'genie:security:';
const SEC_A = { projects: ['proj-storefront'], key: 'acme/storefront:code-scanning:7', ref: 'acme/storefront#7', title: 'Uncontrolled data used in path expression', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/code-scanning/7', at: RUN_BEGAN - 5 * 60_000, handled: null, hands: [{ id: 'agent_kept', name: 'tynn', stage: 'has', at: RUN_BEGAN - 5 * 60_000 }] };
const SEC_B = { projects: ['proj-storefront'], key: 'acme/storefront:dependabot:12', ref: 'acme/storefront#12', title: 'Prototype pollution in a test-only helper', repo: 'acme/storefront', severity: 'medium', url: 'https://github.com/acme/storefront/security/dependabot/12', at: RUN_BEGAN, handled: { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: RUN_BEGAN }, github: { state: 'closed', reason: 'dismissed' } };
const SEC_C = { projects: ['proj-storefront'], key: 'acme/storefront:secret-scanning:3', ref: 'acme/storefront#3', title: 'Example API token in a fixture', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/secret-scanning/3', at: RUN_BEGAN - 4 * 60_000, handled: { by: 'tynn', verb: 'handled', note: 'rotated the token', at: RUN_BEGAN - 3 * 60_000 }, github: { state: 'open', reason: null } };
writeFileSync(join(genieHome, 'security-notices.json'), JSON.stringify({ alerts: [SEC_A, SEC_B, SEC_C], dismissed: [] }));
// SEVERAL THAT NEED THE PERSON, put beside the kept ones before the second start (step 28), each for another reason; and one no
// agent has: this run is not signed in to Tynn, so no agent can be offered it, and that is nothing to ask the person about.
const HAD = [{ id: 'agent_kept', name: 'tynn', stage: 'has', at: RUN_BEGAN - 5 * 60_000 }];
const secAlert = (n, kind, title, severity, at, over = {}) => ({ projects: ['proj-storefront'], key: `acme/storefront:${kind}:${n}`, ref: `acme/storefront#${n}`, title, repo: 'acme/storefront', severity, url: `https://github.com/acme/storefront/security/${kind}/${n}`, at, handled: null, github: { state: 'open', reason: null }, ...over });
const SEVERAL = [
    { alert: secAlert(21, 'secret-scanning', 'Cloud access key in a deploy script', 'critical', RUN_BEGAN - 2 * 60_000), why: 'A secret was leaked. Revoke it where it was issued.' },
    { alert: secAlert(22, 'code-scanning', 'Uncontrolled data used in path expression in the upload handler', 'high', RUN_BEGAN - 3 * 3_600_000, { hands: HAD, handled: { by: 'tynn', verb: 'needs-person', note: 'the fix changes the public API, choose which version ships it', at: RUN_BEGAN - 3_600_000 } }), why: 'tynn needs you: the fix changes the public API, choose which version ships it' },
    { alert: secAlert(23, 'dependabot', 'Regular expression denial of service in url-parse', 'medium', RUN_BEGAN - 25 * 3_600_000, { hands: HAD }), why: 'Still open on GitHub a day after it arrived.' },
];
const SEC_UNOFFERED = secAlert(24, 'dependabot', 'Prototype pollution in deep-merge', 'high', RUN_BEGAN - 2 * 3_600_000);
const SEC_GROUP = `${SEC}asking`;
// GENIE-HOST'S ACTIVITY HISTORY (Tynn #1139; its own file, main/activity-log-host.ts), as an earlier run left it: a finish
// the person had already seen (with what it said then), a failed CI run still unseen, and a row eight days old, past the
// seven days the host keeps. In northwind and orbit-api only: this run visits storefront's page, which sees its rows.
const HIST_SEEN = { id: 'hist:finished', kind: 'finished', workspaceId: 'northwind', agentId: AGENTS[0].id, who: AGENTS[0].name, detail: 'Finished', at: RUN_BEGAN - 2 * 3_600_000, context: 'Drafted the release notes for 2.4' };
const HIST_UNSEEN = { id: 'hist:ci', kind: 'ghci', workspaceId: 'orbitapi', agentId: null, who: null, detail: 'CI failed: orbit-api main', at: RUN_BEGAN - 3_600_000 };
const HIST_OLD = { id: 'hist:old', kind: 'finished', workspaceId: 'orbitapi', agentId: AGENTS[2].id, who: AGENTS[2].name, detail: 'Finished', at: RUN_BEGAN - 8 * DAY, context: 'A row past the seven days kept' };
const activityFile = join(genieHome, 'activity-log.json');
writeFileSync(activityFile, JSON.stringify({ version: 1, rows: [HIST_UNSEEN, HIST_SEEN, HIST_OLD], seen: { owner: [HIST_SEEN.id, HIST_OLD.id] } }));
const readActivityFile = () => { try { return JSON.parse(readFileSync(activityFile, 'utf8')); } catch { return null; } };
const about = (a) => ({ ref: a.ref, title: a.title, repo: a.repo, severity: a.severity, url: a.url, deckId: `${SEC}${a.key}` });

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
/** Programs this run brings; empty until step 31. */
const bin = join(root, 'bin');
mkdirSync(bin);
const env = {
    ...process.env,
    HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
    // A test machine that cannot install a browser would add an ask of its own to every count here.
    GENIE_PLAYWRIGHT_AUTO_INSTALL: '0',
    PATH: `${bin}${delimiter}${nodeDir}${delimiter}${process.env.PATH ?? ''}`,
};
const electron = createRequire(import.meta.url)('electron');
// A REAL FRONT DOOR, as Tynn #1103's own row has one: the "Open <name> in your browser" ask (the ACTION notice this row
// proves) is due only once Genie's front door runs and the store says its certificate is untrusted, which needs Caddy.
// The job fetches the pinned one (scripts/fetch-caddy.ts writes build/runtime/); it is put beside this tree's Electron,
// where an unpackaged app looks (process.resourcesPath/runtime), and on Linux :443 is made bindable without root. Taken
// out again at the end. Without it the ACTION steps fail, as they should: nothing here pretends the ask came.
const fetchedCaddy = join(ROOT, 'build', 'runtime', WIN ? 'caddy.exe' : 'caddy');
let placedCaddy = null;
if (existsSync(fetchedCaddy)) {
    const caddyDir = join(dirname(electron), 'resources', 'runtime');
    mkdirSync(caddyDir, { recursive: true });
    placedCaddy = join(caddyDir, WIN ? 'caddy.exe' : 'caddy');
    copyFileSync(fetchedCaddy, placedCaddy);
    if (!WIN) chmodSync(placedCaddy, 0o755);
    const sysctl = WIN ? { stdout: 'Windows: no privileged ports' } : spawnSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=0'], { encoding: 'utf8' });
    say(`caddy placed at ${placedCaddy}; ${(sysctl.stdout || sysctl.stderr || '').trim()}`);
} else say(`NOTE no Caddy at ${fetchedCaddy}: the front door stays off, and the ACTION ask cannot come`);
const logFd = openSync(join(OUT, 'electron.log'), 'a');
const launch = (port) => spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${port}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });
let app = launch(PORT);
let appBegan = RUN_BEGAN;
/** The paired phone's page, kept for step 34. */
let phoneCdp = null;
let phone = null;
const hostNow = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')); } catch { return null; } };
const hostPidNow = () => hostNow()?.pid ?? null;
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
/** The app and its genie-host, killed (no clean quit: what the host kept must already be on disk). `true` = something was left running. */
async function endApp() {
    let left = false;
    const hostPid = hostPidNow();
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (WIN) {
        const ended = await endOwnRun({ app, hostPid, since: appBegan, log: say });
        if (!ended.ok) { left = true; say(`FAIL LEFT RUNNING by this row's own cleanup: ${ended.words}`); }
    } else {
        try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    }
    return left;
}
async function endEverything() {
    if (phone?.pid) { try { process.kill(-phone.pid, 'SIGKILL'); } catch { /* gone */ } }
    const left = await endApp();
    try { siteServer.close(); } catch { /* closed */ }
    if (placedCaddy) { try { rmSync(placedCaddy); } catch { /* gone */ } }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    return left;
}
const finish = async (code) => { const left = await endEverything(); process.exit(left ? 1 : code); };
setTimeout(() => { say('FAIL the run\'s own deadline, 8.5 minutes'); void finish(1); }, 510_000).unref?.();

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
// A notice's toast, in the bottom-left toast column (Tynn #1068), found in the page by its id: [fn, ...args] for ev and
// waitFor. Each function runs in the page, so it names the toast itself; nothing of Node's is spliced into page code.
const toasted = (id) => [(i) => Boolean(document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)), id];
const notToasted = (id) => [(i) => !document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`), id];
const toastClass = (id) => [(i) => document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)?.getAttribute('data-notice-class') ?? null, id];
const toastText = (id) => [(i) => document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)?.textContent ?? '', id];
const toastHolds = (id, inner) => [(i, s) => Boolean(document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)?.querySelector(s)), id, inner];
const toastDismiss = (id) => [(i) => Boolean([...(document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)?.querySelectorAll('button') ?? [])].find((b) => (b.textContent ?? '').trim() === 'Dismiss')), id];
const toastCard = (id) => [(i) => {
    const t = document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`);
    return t ? { cls: t.getAttribute('data-notice-class'), needs: Boolean(t.querySelector('[data-notice-needs]')), text: t.textContent, buttons: [...t.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim()).filter(Boolean) } : null;
}, id];
/** In a small page one card is open and the others are a line each (Tynn #1435): this one is opened, as a click on its line does. */
const openCard = async (id) => { await ev([(i) => { document.querySelector(`[data-toast-column] [data-toast-line="${CSS.escape(i)}"]`)?.click(); return true; }, id]); await sleep(400); };
const onBoard = (id) => [(i) => Boolean(document.querySelector(`[data-surface="dashboard"] [data-deck-item="${CSS.escape(i)}"]`)), id];

/**
 * WHAT IS READ OFF THE SCREEN (Tynn #1195): every line `lineSel` finds in `cardSel`, and whether each piece of its text is drawn
 * inside the window with nothing over it and nothing cut away (the point at both ends of every drawn piece answers with that
 * line). `scroll`: a line may be scrolled to first; without it all of them must be in view together. Runs in the page.
 */
const readLines = (cardSel, lineSel, scroll) => [(cs, ls, may) => {
    const card = document.querySelector(cs);
    if (!card) return null;
    const unread = (within) => {
        const lost = [];
        const texts = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
        for (let n = texts.nextNode(); n; n = texts.nextNode()) {
            if ((n.textContent ?? '').trim() === '') continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const b of range.getClientRects()) {
                if (b.width < 1 || b.height < 1) continue;
                const y = (b.top + b.bottom) / 2;
                const seen = b.left >= 0 && b.right <= innerWidth + 1 && b.top >= 0 && b.bottom <= innerHeight + 1 && [b.left + 1, b.right - 1].every((x) => within.contains(document.elementFromPoint(x, y)));
                if (!seen) lost.push({ text: n.textContent.trim().slice(0, 60), left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) });
            }
        }
        return lost;
    };
    const lines = [...card.querySelectorAll(ls)].map((line) => {
        if (may) line.scrollIntoView({ block: 'nearest' });
        const cut = [line, ...line.querySelectorAll('*')].some((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1);
        return { text: line.innerText.replace(/\s+/g, ' ').trim(), cut, lost: unread(line) };
    });
    const box = card.getBoundingClientRect();
    return { lines, wide: card.scrollWidth > card.clientWidth + 1, box: { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), bottom: Math.round(box.bottom) } };
}, cardSel, lineSel, scroll];
/** Each of the several alerts has its line, saying `said(it)`, and every one is read whole. */
const allRead = (got, said) => got !== null && !got.wide && got.lines.length === SEVERAL.length && got.lines.every((l) => !l.cut && l.lost.length === 0) && SEVERAL.every((s) => got.lines.some((l) => said(s).every((words) => l.text.includes(words))));

/** The app's main window on its debugger port, connected, with its page probe up. */
async function connectWindow(port) {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
}
// Every row on the Activity tab: its id and whether it is drawn seen (the tab must be open).
const activityRows = [() => [...document.querySelectorAll('[data-activity] [data-activity-row]')].map((r) => ({ id: r.getAttribute('data-cue-id'), kind: r.getAttribute('data-cue-kind'), seen: r.getAttribute('data-cue-seen'), text: (r.textContent ?? '').replace(/\s+/g, ' ').trim() }))];
const rowById = (rows, id) => rows.find((r) => r.id === id) ?? null;
// What the Activity table reads as, measured in the page (Tynn #1141): its columns and their drawn widths, its folded
// columns, how many rows say "Genie" where their workspace goes (Genie's own Deck items: the positive control), and whether
// "__gen" is anywhere a person can read it — the text, any tooltip, any accessible name.
const activityLayout = [() => {
    const area = document.querySelector('[data-activity]');
    const t = area?.querySelector('[role="table"]');
    if (!area || !t) return null;
    const width = (col) => Math.round(t.querySelector(`[role="columnheader"][data-activity-col="${col}"]`)?.getBoundingClientRect().width ?? 0);
    const words = [area.innerText, ...[...area.querySelectorAll('[title],[aria-label]')].map((e) => `${e.getAttribute('title') ?? ''} ${e.getAttribute('aria-label') ?? ''}`)].join('\n');
    // Genie's own Deck items (row ids `deck:genie:…`): each must say "Genie" (its Agent cell; wide, its Workspace cell too).
    const deck = [...t.querySelectorAll('[data-activity-row]')].filter((r) => (r.getAttribute('data-cue-id') ?? '').startsWith('deck:genie:'));
    const says = (r, sel) => (r.querySelector(sel)?.textContent ?? '').trim() === 'Genie';
    const deckRows = deck.length;
    const genieRows = deck.filter((r) => says(r, '[data-activity-col="agent"]') && (!r.querySelector('[data-activity-col="workspace"]') || says(r, '[data-activity-workspace-name]'))).length;
    return { board: Math.round(t.getBoundingClientRect().width), columns: [...t.querySelectorAll('[role="columnheader"]')].map((h) => h.getAttribute('data-activity-col')), folded: t.getAttribute('data-activity-folded') ?? '', what: width('what'), context: width('context'), agent: width('agent'), deckRows, genieRows, internal: words.includes('__gen') };
}];
// Pictures of the Activity rows themselves, at 1280x800 with Genie's chat open (the board at its narrowest) and at 1920x1000
// (wide): the ACTION toasts (proven above, and still there) would cover them, so the toast column is hidden for these
// pictures only and shown again at once. Each width is measured as well as pictured (Tynn #1141).
async function shotRows(name, wideName, n) {
    await ev(`(() => { const c = document.querySelector('[data-toast-column]'); if (c) c.style.visibility = 'hidden'; return true; })()`);
    for (const [width, height, file, label] of [[WIDTH, 800, name, 'narrow'], [1920, 1000, wideName, 'wide']]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(600);
        const m = await ev(activityLayout);
        proof.seen[`${file}`] = m;
        check(`${n}${label === 'narrow' ? 'a' : 'b'}. Activity at ${width} px (${label}): Genie's Deck rows say "Genie", no "__gen" readable anywhere, the event text ≥140 px${label === 'wide' ? ', every column with Context ≥100 px' : ', whatever folded is under it'}`,
            m !== null && m.deckRows >= 1 && m.genieRows === m.deckRows && !m.internal && m.what >= 140 && (label === 'wide' ? m.columns.length === 7 && m.context >= 100 : !m.columns.includes('context') || m.context >= 100), m);
        await shot(file);
    }
    await ev(`(() => { const c = document.querySelector('[data-toast-column]'); if (c) c.style.visibility = ''; return true; })()`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
}

let failed = false;
try {
    await connectWindow(PORT);
    check('0. the app is up, on a seeded home of its own', await waitFor('the Dashboard', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 60_000));
    // THE INFO NOTICE IS A TOAST (Tynn #1068), not a Dashboard row. Its time is measured from its first drawing, taken
    // here, before anything that waits: the What's new check below can wait 8 s, and the INFO time runs through it.
    const live = await waitFor('the live notice’s toast', toasted(LIVE.id), 30_000);
    const seenAt = Date.now();
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 8_000)) {
        const closed = await closeWhatsNew(ev);
        check("0b. the What's new window was shown and is closed with its Close button", closed.closed);
    }
    // DEFAULT SOUND SETTINGS, nothing picked (Tynn #1118): a new security alert's sound is None by default, and its chip
    // and its toast must be there anyway. A row that chose a sound would hide exactly the bug the owner hit.
    check('0d. CONTROL: the security alert’s sound is the default (None): nothing was picked for it', await waitFor('the settings', `(window.genieTest ?? window.genie).features.snapshot().then((f) => (f.settings?.values?.sound_ghsecurity ?? 'off') === 'off')`, 15_000));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    check('1. the live rate-limit notice is a toast in the bottom-left toast column, marked INFO', live && (await ev(toastClass(LIVE.id))) === 'info');
    check('1b. with its Dismiss on the toast', await ev(toastDismiss(LIVE.id)));
    check('2. no Genie row on the Dashboard, and the notice is not drawn on the board', !(await ev(`Boolean(document.querySelector('[data-surface="dashboard"] [data-waiting-genie]'))`)) && !(await ev(onBoard(LIVE.id))));
    const text = await ev(toastText(LIVE.id));
    proof.seen.toastText = text;
    check('3. no address is drawn in the toast', !/@/.test(text), text);
    check('3b. the toast carries the provider’s logo', await ev(toastHolds(LIVE.id, '[data-deck-provider="claude"]')));
    check('4. the notice whose window had already reset is not drawn', !(await ev(toasted(DEAD.id))));
    // The stack folds what does not fit behind "+N more from Genie" (components/NoticeToasts.tsx); unfolded, it is drawn.
    const folded = await ev(`document.querySelector('[data-toast-column] [data-notice-more]')?.getAttribute('data-notice-more') ?? null`);
    proof.seen.folded = folded;
    if (folded !== null && !(await ev(toasted(SOON.id)))) await ev(`(() => { document.querySelector('[data-toast-column] [data-notice-more]')?.click(); return true; })()`);
    check('5. CONTROL: the other live notice is a toast too (unfolded from "+N more from Genie" when the stack folds it)', await waitFor('the other live notice’s toast', toasted(SOON.id), 5_000), { folded });
    if (await ev(`Boolean(document.querySelector('[data-toast-column] [data-notice-fewer]'))`)) await ev(`(() => { document.querySelector('[data-toast-column] [data-notice-fewer]')?.click(); return true; })()`);
    const chip = await ev(`document.querySelector('[data-dashboard-filter="needsYou"]')?.textContent ?? ''`);
    // CONTROL beside it: the leaked secret waits on the person; the alert an agent has and the one GitHub closed do not,
    // so Needs you counts exactly one (Tynn #1195).
    check('5b. an INFO notice waits on nobody: Needs you counts none of them, nor the alert an agent has: only the leaked secret', /Needs you 1\b/.test(chip), chip);
    await shot('1-info-toast-1280');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await shot('1-info-toast-1050');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await ev(`window.location.hash = '#genie://settings'; true`);
    check('6. the toast is on any page, not only the Dashboard (Settings)', await waitFor('the toast on Settings', toasted(LIVE.id), 5_000));
    await shot('2-info-toast-settings');
    await ev(`window.location.hash = '#genie://dashboard'; true`);

    // INFO TIMES OUT (12 s on screen), with nothing pressed, and is put away: it does not come back after a reload.
    const leftAt = await waitFor('the INFO toast to time out', notToasted(LIVE.id), 30_000) ? Date.now() : null;
    check('7. the INFO toast leaves by itself, about 12 s after it was drawn', leftAt !== null && leftAt - seenAt >= 9_000, { onScreenMs: leftAt === null ? null : leftAt - seenAt });
    await shot('3-after-timeout');
    await ev(`location.reload(); true`);
    await waitFor('the Dashboard after a reload', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 30_000);
    await sleep(5_000);
    check('8. put away, not hidden: after a reload it is not drawn again (its Dismiss was answered)', !(await ev(toasted(LIVE.id))) && !(await ev(onBoard(LIVE.id))));
    const body = await ev(`document.body?.textContent ?? ''`);
    check('9. no "no longer waiting" line anywhere', !/no longer waiting/.test(body));

    // The agents running (after the INFO checks, so its 12 s are not spent starting them), so their rows are on the board under the default filters.
    for (const a of AGENTS) {
        await ev([(id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), a.id]);
        await waitFor(`${a.name}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), a.id], 60_000);
    }
    await waitFor('the three agent rows', `document.querySelectorAll('[data-surface="dashboard"] [role="row"][data-agent]').length >= 3`, 30_000);
    check('0c. CONTROL: three agent rows are on the board', await ev(`document.querySelectorAll('[data-surface="dashboard"] [role="row"][data-agent]').length`) >= AGENTS.length);

    // ---- THE ACTION NOTICE (Tynn #1068, the owner's screenshot): "Open <name> in your browser" with the computer's ask.
    // It must never be buried: a persistent toast with its own buttons, on whatever page the person is on (here an
    // agent's terminal tab in a workspace, at 1050 wide), and the rail's Dashboard badge rises with it.
    // At 1050 the sidebar is folded to its icons (Tynn #1306): there the count is a dot on the Dashboard's icon with its words
    // ("2 waiting"), and in the whole sidebar it is a number. The title bar has a way to the Dashboard too, without a count. This reads what is drawn, and says which: "folded:2", "whole:2".
    const badge = `(() => {
        const row = document.querySelector('[data-rail] [data-nav="genie://dashboard"]'), rail = row?.closest('[data-rail]')?.getAttribute('data-rail');
        const drawn = (e) => { const r = e?.getBoundingClientRect(); return Boolean(r) && r.width > 0 && r.height > 0; };
        if (rail === 'expanded') { const n = row.querySelector('[data-deck-badge]'); return drawn(n) ? 'whole:' + n.textContent.trim() : null; }
        if (rail !== 'collapsed' || !drawn(row.querySelector('[data-react-fancy-sidebar-dot]'))) return null;
        const words = /^([0-9]+) waiting$/.exec(row.querySelector('[data-react-fancy-sidebar-dot-label]')?.textContent.trim() ?? '');
        return words ? 'folded:' + words[1] : null;
    })()`;
    const reachCount = `document.querySelectorAll('[data-toast-column] [data-notice-toast^="genie:open-in-browser:"]').length`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    // A terminal in storefront, opened as the person does: its Terminals view, "Open a terminal" (a shell: no agent's CLI
    // is needed, and this machine has none).
    await ev(`window.location.hash = '#genie://workspace/storefront?view=terminals'; true`);
    await waitFor('the storefront terminals view', `Boolean(document.querySelector('[data-terminal-add-empty], [data-terminal-add]'))`, 20_000);
    await ev(`(() => { (document.querySelector('[data-terminal-add-empty]') ?? document.querySelector('[data-terminal-add]'))?.click(); return true; })()`);
    const onTerminal = await waitFor('a terminal in storefront', `Boolean(document.querySelector('.xterm'))`, 30_000);
    const before = await ev(badge);
    proof.seen.badgeBefore = before;
    check('10. CONTROL: on a terminal in a workspace, no Reach toast yet; the rail badge counts the leaked secret only', onTerminal && before === 'folded:1' && (await ev(reachCount)) === 0, { before });
    await shot('4-before-action-1050');
    const made = await ev([(repoPath, hostPort) => (window.genieTest ?? window.genie).features.act({ kind: 'hosting.createSite', workspaceId: 'storefront', repoPath, form: { name: 'storefront', mode: 'proxy', devServer: null, hostPort, root: null, spa: false } }).then((r) => JSON.stringify(r ?? null), (e) => 'threw: ' + e), wsPaths.storefront, SITE_PORT]);
    proof.seen.createSite = made;
    const shown = await waitFor('the Open-in-your-browser toast', `document.querySelectorAll('[data-toast-column] [data-notice-toast^="genie:open-in-browser:"]').length > 0`, 45_000);
    if (!shown) proof.seen.deckIds = await ev(`(window.genieTest ?? window.genie).features.snapshot().then((d) => JSON.stringify((d.deckItems ?? d.deck?.items ?? []).map((i) => i.id)))`).catch((e) => String(e));
    const card = shown ? await ev(`(() => { const t = document.querySelector('[data-toast-column] [data-notice-toast^="genie:open-in-browser:"]'); return { id: t.getAttribute('data-notice-toast'), cls: t.getAttribute('data-notice-class'), needs: Boolean(t.querySelector('[data-notice-needs]')), text: t.textContent, buttons: [...t.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim()).filter(Boolean) }; })()`) : null;
    proof.seen.actionToast = card;
    check('11. the site’s "Open … in your browser" ask is a toast over the workspace terminal, marked ACTION and "Needs you"', card !== null && card.cls === 'action' && card.needs && /Open .+ in your browser/.test(card.text) && await ev(`Boolean(document.querySelector('.xterm'))`), card);
    check('11b. with its own buttons on the toast (Open in browser, Not now)', card !== null && card.buttons.includes('Open in browser') && card.buttons.includes('Not now'), card?.buttons);
    const after = await waitFor('the rail badge to rise', `${badge} === 'folded:2'`, 10_000) ? await ev(badge) : await ev(badge);
    proof.seen.badgeAfter = after;
    check('12. the rail’s Dashboard badge rose with it (by one: 1 before, 2 now)', before === 'folded:1' && after === 'folded:2', { before, after });
    // The ask itself, its title plain words (Tynn #1435, genie#2263).
    if (card !== null) await openCard(card.id);
    await shot('5-action-toast-terminal-1050');
    await sleep(15_000);
    check('13. an ACTION toast does not time out: still there after the INFO time and more', (await ev(reachCount)) > 0);
    await shot('6-action-toast-still-there-1050');
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    await waitFor('the Dashboard', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 10_000);
    const needs = await ev(`document.querySelector('[data-dashboard-filter="needsYou"]')?.textContent ?? ''`);
    check('14. reachable afterwards: the Dashboard’s Needs you counts it (2: it and the leaked secret), and no Genie row was drawn', /Needs you 2\b/.test(needs) && !(await ev(`Boolean(document.querySelector('[data-surface="dashboard"] [data-waiting-genie]'))`)), needs);
    await shot('7-action-dashboard-1050');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await waitFor('the whole sidebar', `Boolean(document.querySelector('[data-rail="expanded"]'))`, 5_000);
    const whole = await ev(badge);
    check('14a. in a wider window the whole sidebar says the same count as a number', whole === 'whole:2', { whole });
    await shot('7b-action-dashboard-whole-sidebar');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

    // ---- A SECURITY ALERT (Tynn #1118; the owner: the red-shield chip cleared on a click and showed nothing) ----
    const secId = (a) => SEC + a.key;
    const secCard = await ev(toastCard(secId(SEC_C)));
    proof.seen.securityToast = secCard;
    check('15. a leaked secret is an ACTION toast: Needs you, why the person is asked, its title and severity, Open on GitHub and Dismiss', secCard !== null && secCard.cls === 'action' && secCard.needs && secCard.text.includes('A secret was leaked. Revoke it where it was issued.') && secCard.text.includes(SEC_C.title) && /High severity/.test(secCard.text) && secCard.buttons.includes('Open on GitHub') && secCard.buttons.includes('Dismiss'), secCard);
    // An agent's word never closes an alert (Tynn #1118); it shows beside it.
    check('15a. and says what the agent said of it: "tynn says: … (still open on GitHub)"', secCard !== null && secCard.text.includes('tynn says: rotated the token (still open on GitHub)'), secCard);
    // THE AGENTS FIRST (Tynn #1195): an alert an agent has is no toast at all, action or info.
    check('15b. the alert an agent has is not a toast', !(await ev(toasted(secId(SEC_A)))));
    check('15c. CONTROL: the alert GitHub says is closed asks nothing: no toast for it', !(await ev(toasted(secId(SEC_B)))));
    await shot('8a-security-marked-still-open-1050');
    // The probe's door into the window's own handler (as main's `genie:action`): the security sound with its two alerts.
    await ev([(alerts) => { window.genieSoundProbe({ agentId: null, kind: 'ghsecurity', alerts }); return true; }, [about(SEC_A), about(SEC_B), about(SEC_C)]]);
    // THE DASHBOARD HAS NO STRIP (Tynn #1134; the owner, 2026-12-18: "I don't need this in the dashboard"): the alert is a
    // row on its Activity tab, red, with its own Review; the Agents tab shows nothing of it.
    check('16a. the main view (the Agents tab) has no notice strip over the table, with the alert just raised', !(await ev(`Boolean(document.querySelector('[data-surface="dashboard"] [data-sound-activity], [data-surface="dashboard"] [data-cue-group]'))`)) && await ev(`Boolean(document.querySelector('[data-surface="dashboard"] [data-dashboard-table]'))`));
    const tabNeeds = await ev(`document.querySelector('[data-dashboard-tab="activity"] [data-activity-needs]')?.getAttribute('data-activity-needs') ?? null`);
    check('16b. the Activity tab says it needs him', Number(tabNeeds) >= 1, { tabNeeds });
    await ev(`(() => { document.querySelector('[data-dashboard-tab="activity"]')?.click(); return true; })()`);
    const rowSel = `[data-activity] [data-activity-row][data-cue-kind="ghsecurity"]`;
    const rowUp = await waitFor('the security row', [(s) => Boolean(document.querySelector(s)), rowSel], 10_000);
    const row = await ev([(s) => { const r = document.querySelector(s); const c = r?.querySelector('[data-cue-handled-chip]'); return r ? { needs: r.getAttribute('data-activity-needs'), badge: r.querySelector('[data-activity-badge]')?.textContent ?? null, review: Boolean(r.querySelector('[data-activity-act="review"]')), handled: c ? { text: c.textContent, closed: c.getAttribute('data-cue-closed') } : null } : null; }, rowSel]);
    proof.seen.securityRow = row;
    check('16. the alert is a red row on the Activity tab ("Needs review", its Review), and says the one that needs the person, not the one an agent has or GitHub closed', rowUp && row?.needs === 'bad' && row.badge === 'Needs review' && row.review && row.handled?.text === 'tynn says: rotated the token (still open on GitHub)' && row.handled.closed === 'false', row);
    await ev([(s) => { document.querySelector(s + ' [data-cue-open]')?.click(); return true; }, rowSel]);
    // Fancy draws a popover invisible at -9999 until its first position pass, then scales it in: wait for it to be PLACED.
    const opened = await waitFor('the row’s detail, placed', [() => { const d = document.querySelector('[data-cue-detail]'); const f = d?.closest('[data-react-fancy-popover]'); return Boolean(d && f && !f.classList.contains('invisible') && f.getAnimations().every((a) => a.playState !== 'running')); }], 5_000);
    const detail = opened ? await ev([() => { const d = document.querySelector('[data-cue-detail]'); const r = d.getBoundingClientRect(); return { inRow: d.closest('[data-activity-row]') !== null, inView: r.left >= 0 && r.right <= window.innerWidth, heading: d.querySelector('[data-cue-detail-heading]')?.textContent ?? null, text: d.textContent, links: [...d.querySelectorAll('[data-cue-link]')].map((l) => l.getAttribute('data-cue-link')), handled: [...d.querySelectorAll('[data-cue-handled]')].map((h) => ({ text: h.textContent, closed: h.getAttribute('data-cue-closed') })) }; }]) : null;
    proof.seen.rowDetail = detail;
    check('17. Open shows it: each alert’s title, severity, repo and GitHub link; GitHub’s closed state with the agent’s note, who has the one an agent has, and the agent’s word on the secret', detail !== null && [SEC_A, SEC_B, SEC_C].every((a) => detail.text.includes(a.title) && detail.links.includes(a.url)) && /High severity · acme\/storefront/.test(detail.text) && detail.handled.length === 3 && detail.handled.some((h) => h.closed === 'false' && h.text.includes('tynn has it (still open on GitHub)')) && detail.handled.some((h) => h.closed === 'true' && h.text.includes('Closed on GitHub (dismissed) · tynn: test-only false positive')) && detail.handled.some((h) => h.closed === 'false' && h.text.includes('tynn says: rotated the token (still open on GitHub)')), detail);
    check('17b. the detail floats over the page (not inside the row), fully in view at 1050, with one heading', detail !== null && !detail.inRow && detail.inView && detail.heading === 'Security alert · 3 alerts', { inRow: detail?.inRow, inView: detail?.inView, heading: detail?.heading });
    check('18. and opening it cleared NOTHING: the row is still unseen', await ev([(s) => document.querySelector(s)?.getAttribute('data-cue-seen') === 'false', rowSel]));
    await shot('8-security-row-detail-1050');
    // WITH A REAL MOUSE (Tynn #1285): a press, then its release. Either button closes the detail it opened, and it stays closed: the
    // press is not first an outside press that closes and then a click that opens again.
    const detailUp = () => ev(`document.querySelector('[data-cue-detail]') !== null`);
    const press = async (sel) => {
        const at = await ev([(s) => { const e = document.querySelector(s); const b = e?.getBoundingClientRect(); if (!b || b.width === 0) return null; const x = b.x + b.width / 2; const y = b.y + b.height / 2; const top = document.elementFromPoint(x, y); return top && e.contains(top) ? { x, y } : null; }, sel]);
        if (!at) return false;
        const mouse = (type, button, clickCount) => cdp.send('Input.dispatchMouseEvent', { type, ...at, button, clickCount });
        await mouse('mouseMoved', 'none', 0); await mouse('mousePressed', 'left', 1); await sleep(80); await mouse('mouseReleased', 'left', 1);
        await sleep(800);
        return true;
    };
    for (const [n, name, act] of [['18a', 'Review', '[data-activity-act="review"]'], ['18b', 'Open', '[data-cue-open]']]) {
        const sel = `${rowSel} ${act}`;
        const was = await detailUp();
        const first = await press(sel); const closed = !(await detailUp());
        const second = await press(sel); const again = await detailUp();
        check(`${n}. a real press on ${name} with the detail open closes it, and it stays closed; the next press opens it`, was && first && closed && second && again, { was, first, closed, second, again });
    }
    await ev(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    // WHAT A CLEAR DOES (Tynn #1481): the row leaves the list. What it asks of the person is not over: its toast and the counts
    // beside it stay until it is handled (Tynn #1068), so the alert stops asking only when it is put away.
    const pills = [() => { const pill = (k) => Number(document.querySelector(`[data-dashboard-tab="activity"] [data-activity-${k}]`)?.getAttribute(`data-activity-${k}`) ?? 0); return { tabNew: pill('new'), tabNeeds: pill('needs'), needsYou: Number(/Needs you (\d+)/.exec(document.querySelector('[data-dashboard-filter="needsYou"]')?.textContent ?? '')?.[1] ?? -1) }; }];
    const leaves = async (label, sel) => ({ gone: await waitFor(label, [(s) => !document.querySelector(s), sel], 5_000), is: { ...(await ev(pills)), rail: await ev(badge) } });
    const standsAs = (sel) => [(s) => {
        const r = document.querySelector(s);
        const pill = (k) => Number(document.querySelector(`[data-dashboard-tab="activity"] [data-activity-${k}]`)?.getAttribute(`data-activity-${k}`) ?? 0);
        return r ? { seen: r.getAttribute('data-cue-seen'), needs: r.getAttribute('data-activity-needs'), badge: r.querySelector('[data-activity-badge]')?.textContent ?? null, act: r.querySelector('[data-activity-act]')?.getAttribute('data-activity-act') ?? null, tabNew: pill('new'), tabNeeds: pill('needs') } : null;
    }, sel];
    const clearRow = (sel) => ev([(s) => { const b = document.querySelector(`${s} [data-activity-clear]`); b?.click(); return Boolean(b); }, sel]);
    const askSel = `[data-activity] [data-activity-row="deck:${card?.id}"]`;
    const secBefore = await ev(standsAs(rowSel));
    const askBefore = await ev(standsAs(askSel));
    check('18b. CONTROL: before any Clear both rows are unseen and need the person, and the tab counts the two', secBefore?.seen === 'false' && secBefore.needs === 'bad' && askBefore?.seen === 'false' && askBefore.needs === 'warn' && askBefore.badge === 'Needs you' && secBefore.tabNeeds === 2, { secBefore, askBefore });
    const newBefore = secBefore?.tabNew ?? 0;
    const secRowId = await ev([(s) => document.querySelector(s)?.getAttribute('data-cue-id') ?? null, rowSel]);
    const countsBefore = { ...(await ev(pills)), rail: await ev(badge) };
    const secClicked = await clearRow(rowSel);
    const secCleared = await leaves('the security row to leave', rowSel);
    check('19. its × takes it off the list: one fewer new, one fewer on the tab that needs the person; the counts of what waits (Needs you, the sidebar) are as they were', secClicked && secCleared.gone && secCleared.is.tabNew === newBefore - 1 && secCleared.is.tabNeeds === 1 && secCleared.is.needsYou === countsBefore.needsYou && secCleared.is.rail === countsBefore.rail, { countsBefore, after: secCleared.is });
    check('19b. and its ACTION toast is still there: Activity is the history, never the only place (Tynn #1068)', (await ev(toastClass(secId(SEC_C)))) === 'action');
    await shot('9-security-row-cleared-1050');
    const askAfter = await ev(standsAs(askSel));
    check('19c. CONTROL: the row of Genie’s own ask is as it was, and its ACTION toast is still there', askAfter !== null && askAfter.seen === 'false' && askAfter.needs === 'warn' && (await ev(toastClass(card?.id ?? ''))) === 'action', askAfter);
    const putAway = await ev([(i) => { const b = [...(document.querySelector(`[data-toast-column] [data-notice-toast="${CSS.escape(i)}"]`)?.querySelectorAll('button') ?? [])].find((x) => (x.textContent ?? '').trim() === 'Dismiss'); b?.click(); return Boolean(b); }, secId(SEC_C)]);
    const toastLeft = await waitFor('the dismissed alert’s toast to leave', notToasted(secId(SEC_C)), 10_000);
    const secPutAway = await leaves('the security row to stay away', rowSel);
    check('19d. the secret put away with its notice’s Dismiss: the toast leaves, and its row does not come back', putAway && toastLeft && secPutAway.gone && secPutAway.is.tabNeeds === 1, secPutAway.is);
    await shot('9c-security-put-away-1050');

    // ---- THE HISTORY LIVES ON THE HOST (Tynn #1139, issue #826): it was a window's memory, gone with a restart ----
    const histBefore = await ev(activityRows);
    proof.seen.activityBefore = histBefore;
    const seededSeen = rowById(histBefore, HIST_SEEN.id);
    const seededUnseen = rowById(histBefore, HIST_UNSEEN.id);
    check('20. the earlier rows genie-host kept are drawn as it kept them: the finish seen, with what it said then; the CI failure unseen', seededSeen?.seen === 'true' && seededSeen.text.includes(HIST_SEEN.context) && seededUnseen?.seen === 'false', { seededSeen, seededUnseen });
    const fileNow = readActivityFile();
    check('21. a row past the seven days kept is gone: not drawn, and no longer in the host\'s file', rowById(histBefore, HIST_OLD.id) === null && Array.isArray(fileNow?.rows) && !fileNow.rows.some((r) => r.id === HIST_OLD.id) && !(fileNow.seen?.owner ?? []).includes(HIST_OLD.id), { rows: fileNow?.rows?.map((r) => r.id) });
    // The × above was posted to the host, which keeps it for the person: on disk before anything is killed.
    const sawOnDisk = await (async () => { const until = Date.now() + 10_000; while (Date.now() < until) { const f = readActivityFile(); if (secRowId && f?.rows?.some((r) => r.id === secRowId) && (f.cleared?.owner ?? []).includes(secRowId)) return true; await sleep(300); } return false; })();
    check('22. the security row and its × are in genie-host\'s file: the window keeps no list of its own', sawOnDisk, { secRowId });
    await shotRows('10-activity-before-restart-1280', '10b-activity-before-restart-wide-1920', 26);
    const hostBefore = hostNow();
    cdp.close();
    const leftRunning = await endApp();
    check('23. CONTROL: the app and genie-host were killed, nothing of them left running', !leftRunning, { hostBefore });
    await sleep(2_000);
    // What it kept, with the several beside it, as it would have kept them itself.
    const keptFile = join(genieHome, 'security-notices.json');
    const kept = JSON.parse(readFileSync(keptFile, 'utf8'));
    // The one no agent has asks nobody (step 32) until its day ends, well after the several are put away (33): then it asks alone (34).
    const dayEnds = Date.now() + 170_000;
    writeFileSync(keptFile, JSON.stringify({ ...kept, alerts: [...kept.alerts, ...SEVERAL.map((s) => s.alert), { ...SEC_UNOFFERED, at: dayEnds - DAY }] }));
    appBegan = Date.now();
    app = launch(PORT + 1);
    await connectWindow(PORT + 1);
    await waitFor('the Dashboard after the restart', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 60_000);
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 5_000)) await closeWhatsNew(ev);
    const hostAfter = await (async () => { const until = Date.now() + 30_000; while (Date.now() < until) { const h = newHostSince(hostBefore, hostNow(), runs); if (h) return h; await sleep(500); } return null; })();
    check('24. CONTROL: a new genie-host is serving this window (another number, or the same one started later)', hostAfter !== null && hostBefore !== null, { hostBefore, hostAfter: hostAfter ?? hostNow() });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    await waitFor('the Activity tab', `Boolean(document.querySelector('[data-dashboard-tab="activity"]'))`, 20_000);
    await ev(`(() => { document.querySelector('[data-dashboard-tab="activity"]')?.click(); return true; })()`);
    await waitFor('the rows from before the restart', [(ids) => ids.every((id) => document.querySelector(`[data-activity] [data-activity-row][data-cue-id="${CSS.escape(id)}"]`)), histBefore.map((r) => r.id)], 30_000);
    const histAfter = await ev(activityRows);
    proof.seen.activityAfter = histAfter;
    const same = histBefore.every((b) => { const a = rowById(histAfter, b.id); return a !== null && a.seen === b.seen; });
    check('25. after the restart the Activity tab shows the same rows with the same seen state, and the security row, cleared, is still gone', histBefore.length >= 3 && same && secRowId !== null && rowById(histAfter, secRowId) === null && rowById(histAfter, HIST_UNSEEN.id)?.seen === 'false' && rowById(histAfter, HIST_SEEN.id)?.text.includes(HIST_SEEN.context) && rowById(histAfter, HIST_OLD.id) === null, { before: histBefore.map((r) => [r.id, r.seen]), after: histAfter.map((r) => [r.id, r.seen]) });
    await shotRows('11-activity-after-host-restart-1280', '11b-activity-after-host-restart-wide-1920', 27);

    // ---- SEVERAL ALERTS THAT NEED THE PERSON (Tynn #1195): one notice, each with its page and its reason ----
    const groupCard = `[data-toast-column] [data-notice-toast="${SEC_GROUP}"]`;
    const inNotice = (s) => [s.alert.title, s.alert.ref, s.why];
    const size = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const tab = (name) => ev([(n) => { document.querySelector(`[data-dashboard-tab="${n}"]`)?.click(); return true; }, name]);
    const securityToasts = [() => [...document.querySelectorAll('[data-toast-column] [data-notice-toast^="genie:security:"]')].map((e) => e.getAttribute('data-notice-toast'))];
    /** What Needs you and the rail say, beside the toasts of Genie's own that are not about alerts. */
    const counted = async () => ({ ...(await ev(countedOnPage)), rail: await ev(badge) });
    const countedOnPage = [() => ({
        chip: Number(/Needs you (\d+)/.exec(document.querySelector('[data-dashboard-filter="needsYou"]')?.textContent ?? '')?.[1] ?? -1),
        others: document.querySelectorAll('[data-toast-column] [data-notice-class="action"]:not([data-notice-toast^="genie:security:"])').length,
        folded: document.querySelector('[data-toast-column] [data-notice-more]')?.getAttribute('data-notice-more') ?? null,
    })];
    await tab('agents');
    await size(1050, HEIGHT);
    const groupUp = await waitFor('the one notice of the several', toasted(SEC_GROUP), 15_000);
    await sleep(600);
    const groupToasts = await ev(securityToasts);
    const groupSays = await ev(toastCard(SEC_GROUP));
    proof.seen.several = groupSays;
    check('28. several alerts that need the person are exactly one toast, ACTION, saying how many, with Dismiss all', groupUp && groupToasts.length === 1 && groupSays?.cls === 'action' && groupSays.needs && groupSays.text.includes(`${SEVERAL.length} security alerts need you`) && groupSays.buttons.includes('Dismiss all'), { groupToasts, groupSays });
    const countIs = await counted();
    check('28a. counted once: Needs you and the rail say one for all of them, and one for each other ask', countIs.folded === null && countIs.chip === countIs.others + 1 && countIs.rail === `folded:${countIs.others + 1}`, countIs);
    await openCard(SEC_GROUP);
    const wideRead = await ev(readLines(groupCard, '[data-deck-line]', false));
    proof.seen.severalAt1050 = wideRead;
    check('28b. at 1050 wide every title and reason is in view at once: none cut off, none covered', allRead(wideRead, inNotice), wideRead);
    const links = await ev([(sel) => [...document.querySelectorAll(`${sel} [data-deck-line] a`)].map((a) => a.href), groupCard]);
    check('28c. each opens its own page on GitHub', SEVERAL.every((s) => links.includes(s.alert.url)) && links.length === SEVERAL.length, links);
    await shot('12-several-need-you-1050');

    await size(760, 900);
    await sleep(600);
    await openCard(SEC_GROUP);
    const narrowRead = await ev(readLines(groupCard, '[data-deck-line]', true));
    proof.seen.severalNarrow = narrowRead;
    check('29. in a narrow window every title and reason can be read: nothing wider than the card, none cut off, none covered', allRead(narrowRead, inNotice) && narrowRead.box.left >= 0 && narrowRead.box.right <= 760, narrowRead);
    const narrowButton = await ev([(sel) => { const b = [...document.querySelectorAll(`${sel} button`)].find((x) => (x.textContent ?? '').trim() === 'Dismiss all'); b?.scrollIntoView({ block: 'nearest' }); const q = b?.getBoundingClientRect(); return Boolean(q && b.contains(document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2))); }, groupCard]);
    check('29a. and its Dismiss all can be pressed', narrowButton);
    await ev([(sel) => { const l = document.querySelector(`${sel} [data-deck-lines]`); if (l) l.scrollTop = 0; document.querySelector(sel)?.scrollIntoView({ block: 'nearest' }); return true; }, groupCard]);
    await shot('13-several-need-you-narrow-760');

    // OPENED, on the Activity tab: the row IssueWatch's word makes for alerts that came together, and its list.
    await size(1050, HEIGHT);
    await tab('activity');
    await ev([(alerts) => { window.genieSoundProbe({ agentId: null, kind: 'ghsecurity', alerts }); return true; }, SEVERAL.map((s) => about(s.alert))]);
    const newRow = [(old) => [...document.querySelectorAll('[data-activity] [data-activity-row][data-cue-kind="ghsecurity"]')].map((e) => e.getAttribute('data-cue-id')).find((id) => id !== old) ?? null, secRowId];
    await waitFor('the row of the several', newRow, 10_000);
    const severalRow = await ev(newRow);
    await ev([(id) => { document.querySelector(`[data-activity-row="${CSS.escape(id ?? '')}"] [data-cue-open]`)?.click(); return true; }, severalRow]);
    const listOpen = await waitFor('the list of the several, placed', [() => { const d = document.querySelector('[data-cue-detail]'); const f = d?.closest('[data-react-fancy-popover]'); return Boolean(d && f && !f.classList.contains('invisible') && f.getAnimations().every((a) => a.playState !== 'running')); }], 5_000);
    const openedRead = listOpen ? await ev(readLines('[data-cue-detail]', '[data-cue-about]', false)) : null;
    proof.seen.severalOpened = openedRead;
    const saidInList = { [SEVERAL[0].alert.key]: [], [SEVERAL[1].alert.key]: ['tynn needs you: the fix changes the public API, choose which version ships it (still open on GitHub)'], [SEVERAL[2].alert.key]: ['tynn has it (still open on GitHub)'] };
    check('30. the list opened from its row: every title, its severity and repo, and what is said of it, in view at once, none cut off, none covered', allRead(openedRead, (s) => [s.alert.title, s.alert.ref, ...saidInList[s.alert.key]]), openedRead);
    await shot('14-several-opened-1050');
    await ev(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

    // THE PHONE draws what needs the person too: the page the host serves, paired, over its own connection.
    if (WIN) say('NOTE the phone is not opened on Windows: its tailnet stand-in is a shell script. The page is the same one the Linux run opens');
    else {
        writeFileSync(join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0\nexit 1\n`);
        chmodSync(join(bin, 'tailscale'), 0o755);
        const act = (action) => ev([(a) => window.genieTest.features.act(a).then((d) => d.remote), action]);
        await act({ kind: 'settings.set', key: 'remote_access', value: true });
        const listens = await waitFor('the host to listen', `window.genieTest.features.snapshot().then((d) => Boolean(d.remote?.url))`, 45_000);
        const address = await ev(`window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)`);
        const pin = (await act({ kind: 'remote.issuePin' })).pin?.code;
        if (!listens || !address || !pin) throw new Error(`the host does not listen for a phone: ${JSON.stringify({ address, pin: Boolean(pin) })}`);
        const phoneMain = join(root, 'phone.cjs');
        writeFileSync(phoneMain, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
        const phoneLog = openSync(join(OUT, 'phone.log'), 'a');
        phone = spawn(electron, [phoneMain, '--no-sandbox', `--remote-debugging-port=${PHONE_PORT}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${address.replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', phoneLog, phoneLog], detached: true });
        const phonePage = await (async () => { const end = Date.now() + 60_000; while (Date.now() < end) { try { const f = (await (await fetch(`http://127.0.0.1:${PHONE_PORT}/json/list`)).json()).find((x) => x.type === 'page' && x.url.includes('/mobile')); if (f) return f; } catch { /* not up */ } await sleep(500); } return null; })();
        if (!phonePage) throw new Error('the phone never opened its page');
        await waitFor('the phone to ask', `Boolean(document.querySelector('[data-action="allow-pair"]'))`, 30_000);
        await ev(`(() => { document.querySelector('[data-action="allow-pair"]')?.click(); return true; })()`);
        const desktop = cdp;
        cdp = await Cdp.connect(phonePage.webSocketDebuggerUrl);
        await cdp.send('Runtime.enable');
        await cdp.send('Page.enable');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        const phoneCard = `[data-mobile-item="${SEC_GROUP}"]`;
        const onPhone = await waitFor('the notice on the phone', [(sel) => Boolean(document.querySelector(sel)), phoneCard], 45_000);
        const phoneItems = await ev([() => [...document.querySelectorAll('[data-mobile-item^="genie:security:"]')].map((e) => e.getAttribute('data-mobile-item'))]);
        const phoneRead = await ev(readLines(phoneCard, '[data-approval-lines] > p', true));
        proof.seen.severalOnPhone = phoneRead;
        check('31. on the phone they are one item too, every title and reason read, nothing wider than the phone', onPhone && phoneItems.length === 1 && allRead(phoneRead, inNotice) && await ev(`document.documentElement.scrollWidth <= innerWidth`), { phoneItems, phoneRead });
        const phoneLinks = await ev([(sel) => [...document.querySelectorAll(`${sel} [data-approval-lines] a`)].map((a) => ({ name: a.innerText.trim(), href: a.href, target: a.target, height: Math.round(a.getBoundingClientRect().height) })), phoneCard]);
        check('31a. on the phone each name opens its own page on GitHub, and is tall enough to press', phoneLinks.length === SEVERAL.length && SEVERAL.every((s) => phoneLinks.some((l) => l.name === s.alert.title && l.href === s.alert.url && l.target === '_blank' && l.height >= 44)), phoneLinks);
        const phoneAsks = await ev([(sel) => ({ boxes: document.querySelectorAll(`${sel} input, ${sel} textarea`).length, buttons: [...document.querySelectorAll(`${sel} [data-approval-option]`)].map((b) => b.innerText.trim()) }), phoneCard]);
        check('31b. on the phone the notice has Dismiss all and no box for a note', phoneAsks.boxes === 0 && phoneAsks.buttons.join() === 'Dismiss all', phoneAsks);
        await ev([(sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'start' }); const b = document.querySelector(`${sel} [data-approval-body]`); if (b) b.scrollTop = 0; return true; }, phoneCard]);
        await shot('15-several-on-a-phone');
        phoneCdp = cdp;
        cdp = desktop;
    }

    // NOT HEARD FROM TYNN: whether an agent takes the kept alert cannot be known, so nobody is asked, well past the minute.
    await tab('agents');
    await sleep(Math.max(0, appBegan + 100_000 - Date.now()));
    const quiet = await ev([(id) => window.genieTest.snapshot().then((s) => { const i = (s.deckItems ?? []).find((x) => x.id === id); return i ? { listed: i.listed ?? null, why: i.why ?? null } : null; }), secId(SEC_UNOFFERED)]);
    await openCard(SEC_GROUP);
    const stillSeveral = await ev(readLines(groupCard, '[data-deck-line]', true));
    check('32. an alert no agent has, kept from before the start with Tynn not heard from, asks nobody: listed, and not in the notice', quiet?.listed === 'quiet' && stillSeveral?.lines.length === SEVERAL.length && !stillSeveral.lines.some((l) => l.text.includes(SEC_UNOFFERED.title)) && (await ev(securityToasts)).length === 1, { quiet, lines: stillSeveral?.lines.map((l) => l.text) });

    await ev([(sel) => { [...document.querySelectorAll(`${sel} button`)].find((x) => (x.textContent ?? '').trim() === 'Dismiss all')?.click(); return true; }, groupCard]);
    const allGone = await waitFor('the notice to leave', notToasted(SEC_GROUP), 10_000);
    await sleep(600);
    const countAfter = await counted();
    check('33. Dismiss all ends them: no alert is a toast, and only the other asks are counted', allGone && (await ev(securityToasts)).length === 0 && countAfter.chip === countAfter.others && countAfter.rail === `folded:${countAfter.others}`, countAfter);
    if (Date.now() >= dayEnds) throw new Error('too slow: the last alert may have asked beside the several');

    // ONE ALERT ALONE, on the phone: its page opens there, not on the machine it is paired with.
    if (phoneCdp) {
        cdp = phoneCdp;
        const oneCard = `[data-mobile-item="${secId(SEC_UNOFFERED)}"]`;
        const oneUp = await waitFor('the one alert on the phone', [(sel) => Boolean(document.querySelector(sel)), oneCard], 110_000);
        const one = await ev([(sel) => [...document.querySelectorAll(`${sel} [data-approval-option]`)].map((e) => ({ id: e.getAttribute('data-approval-option'), tag: e.tagName, href: e.href ?? null, target: e.target ?? null, height: Math.round(e.getBoundingClientRect().height) })), oneCard]);
        const opens = one.filter((o) => o.id === 'open');
        check('34. on the phone one alert alone has Open on GitHub as a link to its own page, tall enough to press', oneUp && opens.length === 1 && opens[0].tag === 'A' && opens[0].href === SEC_UNOFFERED.url && opens[0].target === '_blank' && opens[0].height >= 44 && one.some((o) => o.id === 'dismiss' && o.tag === 'BUTTON'), one);
        await ev([(sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'start' }); return true; }, oneCard]);
        await shot('16-one-on-a-phone');
    }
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
