#!/usr/bin/env node
/**
 * WHAT A COUNCIL ASKS THE PERSON (Tynn #866, spec #499 §6 and §9), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/council-notices-cdp.mjs [out-dir]
 *
 * The app, its genie-host, its MCP server, its inbox and the OS keyring are real, on a home of their own. STAND-INS:
 *   - Tynn is a small fake over real TLS that only knows who is signed in;
 *   - the agents are stub-codex: Genie starts them and gives each its own key, and this script then calls Genie's
 *     `council` and `agentinbox` tools with that key, as the agent would;
 *   - the council itself is made before the app starts, by Genie's own HostCouncils over the same keyring, because no page
 *     makes one yet (Tynn #867).
 * One picture of each kind of item, and the run checks that each leaves when it is decided:
 *   1 a proposal at the owner's gate, said once   2 an escalation, and a note refused for an env value in it   3 objections below the threshold   4 a quorum that cannot be met
 *   5 a member that must be asked and is gone
 * And the acceptance: three agents vote, one that was not running is not started by its mail and reads it once the person starts it (Tynn #1868), no item is there while nobody has to decide, and
 * the ruling is checked with Genie ended, by another program that has only the ruling and the public key.
 *
 * `--cards` (the row approval-cards, Tynn #1255; the owner, 2026-12-23: three council approvals covered the page and did not go
 * away after Approve): eleven members, 20 MB of mail, three proposals as long as real ones and one long command. How much of the
 * page the cards take, that nothing scrolls inside something that scrolls, and how long a card is there after its press.
 *
 * Prints a PASS/FAIL line per check, then `### council-notices=PASS|FAIL` (`approval-cards` with --cards); exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
if (process.platform === 'win32') { console.error('refused: Linux test VMs only (the keychain is a throwaway Secret Service)'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CARDS = process.argv.includes('--cards');
const ROW = CARDS ? 'approval-cards' : 'council-notices';
const OUT = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(ROOT, 'ci-out', ROW));
const PORT = Number(process.env.COUNCIL_NOTICES_CDP_PORT ?? 9479);
const WIDTH = CARDS ? 1280 : 1440;
const HEIGHT = CARDS ? 800 : 900;
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const WORKSPACE = 'sample';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const require = createRequire(import.meta.url);
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### ${ROW} ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// ── A HOME OF ITS OWN, one workspace with three agents ──
const root = mkdtempSync(join(tmpdir(), `${ROW}-`));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
/** A value of the workspace's env, for a note that holds it (Tynn #1199). */
const ENV_VALUE = 'plum-tree-sample-9';
writeFileSync(join(workspacePath, '.env'), `SAMPLE_API_KEY=${ENV_VALUE}\n`);
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
/** planner starts things; it and builder must vote on `style`; checker only watches it; none of them runs yet. */
const NAMES = ['planner', 'builder', 'checker', ...(CARDS ? ['watcher-1', 'watcher-2', 'watcher-3', 'watcher-4', 'watcher-5', 'watcher-6', 'watcher-7', 'watcher-8'] : [])];
const AGENTS = Object.fromEntries(NAMES.map((name, i) => [name, `agent_${'123456789ab'[i].repeat(32)}`]));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(Object.entries(AGENTS).map(([name, id]) => ({ id, workspaceId: WORKSPACE, provider: 'codex', name, instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' })), null, 2));
seedSettings(genieHome, { theme: 'dark', default_agent: 'codex' });
if (CARDS) {
    // MAIL AS IT GROWS IN USE: read already, 20 MB of it, all written again with each new message.
    const messages = Array.from({ length: 2_000 }, (_, i) => ({ seq: i + 1, id: `msg_seed_${i}`, from: AGENTS.planner, to: AGENTS.builder, text: `Seeded ${i}. ${'The build is green and the notes are in the plan. '.repeat(210)}`, attachments: [], sentAt: '2026-12-01T10:00:00.000Z', readAt: '2026-12-01T10:01:00.000Z' }));
    mkdirSync(join(runtime, 'inbox'), { recursive: true });
    writeFileSync(join(runtime, 'inbox', 'mail.json'), JSON.stringify({ messages, cursors: { [AGENTS.builder]: messages.length }, lastSeq: messages.length }));
}
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// The stub provider writes here which MCP servers each start was really given (stub-codex.mjs, record mode).
const temp = join(root, 'tmp');
mkdirSync(temp);
const RECORD = join(temp, 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '');
const records = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// ── THE FAKE TYNN: who is signed in, and nothing more ──
function tynnAnswers(req, res) {
    req.resume();
    req.on('end', () => {
        const path = (req.url ?? '/').split('?')[0];
        const reply = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (path === '/api/meta') return reply(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === '/api/v1/me/approvals') return reply(200, { approvals: [] });
        return reply(404, { message: 'Not Found' });
    });
}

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
        await new Promise((ok, no) => { cdp.#socket.addEventListener('open', ok, { once: true }); cdp.#socket.addEventListener('error', () => no(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}, ms = 15_000) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a function run in the page with its values as CDP arguments (scripts/cdp-call.mjs), never spliced in. */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function'
            ? await callFunction((method, params) => this.send(method, params, 30_000), expression, args)
            : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

let app = null;
let cdp = null;
const servers = [];
const ev = (expression, ...args) => cdp.evaluate(expression, ...args);
async function until(label, read, ms = 60_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await read(); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    say(`NOTE timed out waiting for ${label}`);
    return null;
}
const waitFor = (label, expression, ms) => until(label, () => ev(expression), ms);
async function shot(name) {
    await sleep(900);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}.png`);
}
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host (detached by design): ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    const ours = () => processes().filter((p) => p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid).map((p) => p.pid).filter((pid) => pid !== process.pid);
    for (const pid of ours()) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2000);
    for (const pid of ours()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (hostPid && alive(hostPid)) { try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ } }
    await sleep(1000);
    app = null;
    return ours().length === 0 && !(hostPid && alive(hostPid));
}
async function finish() {
    if (!(await endApp())) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    if (failures.length > 0) {
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').slice(-60)) console.log(line.slice(0, 240)); }
        catch (error) { console.log(`--- no host log: ${error instanceof Error ? error.message : String(error)}`); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### ${ROW}=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-7-min-cap'); void finish(); }, 7 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        GENIE2_CODEX_BINARY: stub, TMPDIR: temp, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, SSL_CERT_FILE: caFile,
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    };
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[name];
    const logFd = openSync(join(OUT, `electron-${tag}.log`), 'a');
    app = spawn(require('electron'), ['.', '--no-sandbox', '--password-store=basic', `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: true });
    const page = await (async () => { const end = Date.now() + 90_000; while (Date.now() < end) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error(`${tag}: the window never appeared on its debugger port`);
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 5_000)) await closeWhatsNew(ev);
    return await waitFor('the account to be signed in', '(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)', 60_000);
}

/** The toast of the one item whose id has `part` in it. */
const toast = (part) => ev((want) => [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((t) => t.getAttribute('data-approval-toast').includes(want))?.textContent ?? null, part);
const shown = (part) => until(`the toast of ${part}`, () => toast(part), 45_000);
const gone = (part) => until(`the toast of ${part} to leave`, async () => (await toast(part)) === null, 45_000);
/** A press on the toast's own button, once it takes one: a request's answers are off for its first half second (Tynn #1332). */
const press = (part, option) => ev(async (want, opt) => { const find = () => [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((x) => x.getAttribute('data-approval-toast').includes(want))?.querySelector(`[data-approval-option="${opt}"]`); let b = find(); for (let i = 0; i < 60 && (!b || b.disabled); i += 1) { await new Promise((r) => setTimeout(r, 50)); b = find(); } if (!b || b.disabled) return false; b.click(); return true; }, part, option);
/** Its "Add a note" pressed, when its field is not there yet (Tynn #1255). */
const openNote = async (part) => {
    await ev((want) => { [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((x) => x.getAttribute('data-approval-toast').includes(want))?.querySelector('[data-approval-note-open]')?.click(); return true; }, part);
    await sleep(200);
};
/** On the page of a proposal: its Reject or Approve over what was objected, or the answer only that page has. */
const onPage = async (ref, selectors) => {
    await ev((slug, r) => { window.location.hash = `#genie://councils/${slug}/${r}`; return true; }, 'ui-kit', ref);
    for (const selector of selectors) {
        if (!(await until(selector, () => ev((s) => { const b = document.querySelector(s); if (!b || b.disabled) return false; b.click(); return true; }, selector), 20_000))) return false;
        await sleep(300);
    }
    return true;
};
/** Typed into that toast's note field, as the person does. */
const typeNote = (part, text) => ev((want, words) => {
    const t = [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((x) => x.getAttribute('data-approval-toast').includes(want));
    const field = t?.querySelector('[data-approval-note]');
    const input = field?.matches('input') ? field : field?.querySelector('input');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, words);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}, part, text);
/** What that toast's note field says before anything is typed. */
const noteSays = (part) => ev((want) => {
    const t = [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((x) => x.getAttribute('data-approval-toast').includes(want));
    return t?.querySelector('[data-approval-note] input, input[data-approval-note]')?.getAttribute('placeholder') ?? null;
}, part);
/** Every passing notice in the window, drawn or behind "+N more". */
const passingNow = () => ev(`(() => { document.querySelector('[data-alert-more]')?.click(); return new Promise((r) => setTimeout(() => r([...document.querySelectorAll('[data-alert-toast]')].map((t) => t.textContent)), 300)); })()`);
const waitingHere = () => ev(`window.genieTest.snapshot().then((s) => (s.deckItems ?? []).filter((i) => i.id.startsWith('council_')).map((i) => i.id))`);
/** That toast alone: one item, one picture. `end`: scrolled to what is said last, where the votes are. */
async function shotOf(name, part, end = false) {
    const box = await ev((want, down) => {
        const t = [...document.querySelectorAll('[data-approval-toast^="council_"]')].find((x) => x.getAttribute('data-approval-toast').includes(want));
        if (!t) return null;
        const body = t.querySelector('[data-approval-body]');
        if (body) body.scrollTop = down ? body.scrollHeight : 0;
        const r = t.getBoundingClientRect();
        return { x: r.x - 8, y: r.y - 8, width: r.width + 16, height: r.height + 16 };
    }, part, end);
    if (!box) return check(false, `picture-${name}`, 'there is no such toast');
    await sleep(500);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } }, 30_000);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}.png`);
}

// ── THE AGENTS' OWN DOOR: Genie's MCP server, with the key each was started with ──
const doors = {};
const genieKeys = () => records().filter((r) => r.servers?.genie?.enabled).map((r) => r.servers.genie);
/** Starts one agent as the person does, and keeps the door Genie gave it. */
async function startAgent(name) {
    const before = genieKeys().length;
    await ev((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), AGENTS[name]);
    const server = await until(`${name} to start with its key`, () => genieKeys()[before]);
    if (!server) throw new Error(`${name} did not start`);
    doors[name] = { server, session: null, n: 0 };
}
async function rpc(name, method, params) {
    const door = doors[name];
    const send = async (body) => {
        const r = await fetch(door.server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${door.server.bearer}`, ...door.server.headers, ...(door.session ? { 'Mcp-Session-Id': door.session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
        const text = await r.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
        door.session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : text); } catch { return null; }
    };
    if (door.n === 0) {
        door.n = 1;
        await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
        await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    }
    return send({ jsonrpc: '2.0', id: ++door.n, method, params });
}
async function tool(name, which, args) {
    const answer = await rpc(name, 'tools/call', { name: which, arguments: args });
    const text = answer?.result?.content?.[0]?.text;
    if (typeof text !== 'string') throw new Error(`${name} ${which}: ${JSON.stringify(answer).slice(0, 200)}`);
    return JSON.parse(text);
}
const council = async (name, args) => { const r = await tool(name, 'council', args); if (!r.ok) throw new Error(`${name} ${args.action}: ${r.error}`); return r; };
const propose = async (kind, more = {}) => (await council('planner', { action: 'propose', project: 'ui', kind, title: 'Use tabs for indentation', summary: 'Every file of the UI kit is indented with tabs.', approach: 'Replace leading spaces with tabs in every file, and add a lint rule that keeps it so.', subjects: ['style'], pros: ['Each reader picks their own width.'], cons: ['One large diff.'], ...more })).ref;
async function vote(name, ref, verdict, more = {}) {
    const { proposal } = await council(name, { action: 'get', ref });
    return council(name, { action: 'vote', ref, round: proposal.round, digest: proposal.digest, verdict, ...more });
}
/** What Genie's mail about `ref` told this agent, by event, as its own `receive` returns it. */
const inboxOf = (name) => tool(name, 'agentinbox', { action: 'receive', limit: 100, acknowledge: false }).then((r) => r.messages ?? []);

// ── THE CARDS (--cards) ──
/** The part of the page the approval cards take, and what scrolls in them. */
const cardsNow = () => ev(() => {
    const box = document.querySelector('[data-approval-toasts]');
    if (!box) return null;
    const column = box.closest('[data-toast-column]');
    const page = column.parentElement.getBoundingClientRect(), own = [...box.children].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0), a = { top: Math.min(...own.map((r) => r.top)), bottom: Math.max(...own.map((r) => r.bottom)) }, c = column.getBoundingClientRect();
    const high = Math.min(a.bottom, c.bottom, page.bottom) - Math.max(a.top, c.top, page.top);
    const scrolls = [column, ...column.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY));
    return { page: `${Math.round(page.width)}x${Math.round(page.height)}`, share: Math.round((high / page.height) * 100) / 100, drawn: box.querySelectorAll('[data-approval-toast]').length, total: Number(box.getAttribute('data-total')), open: [...column.querySelectorAll('[data-toast-fold="card"] [data-approval-toast]')].length, lines: box.querySelectorAll('[data-toast-line]').length, more: Number(box.querySelector('[data-toast-more]')?.getAttribute('data-toast-more') ?? 0), hiddenUrgent: [...box.querySelectorAll('[data-urgent]')].filter((l) => l.getBoundingClientRect().height === 0).length, scrolls: scrolls.length, nested: scrolls.filter((e) => scrolls.some((o) => o !== e && o.contains(e))).length };
});
/** The one card that is opened: what of it scrolls by itself, and whether its first line and all its answers can be seen and pressed at this moment. */
const opened = (id) => ev((want) => {
    const card = [...document.querySelectorAll('[data-approval-toast]')].find((t) => t.getAttribute('data-approval-toast') === want), column = card.closest('[data-toast-column]');
    const free = (el) => { if (!el) return false; const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return b.height > 0 && Boolean(hit) && (hit === el || el.contains(hit)); };
    const scrolls = [column, ...column.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)), answers = [...card.querySelectorAll('[data-approval-option]')];
    return { high: Math.round(card.getBoundingClientRect().height), column: Math.round(column.getBoundingClientRect().height), at: Math.round(column.scrollTop), scrolls: scrolls.length, nested: scrolls.filter((e) => scrolls.some((o) => o !== e && o.contains(e))).length, title: free(card.querySelector('[data-approval-toast-agent]')), answers: answers.map(free), held: answers.map((b) => b.disabled), y: answers.map((b) => Math.round(b.getBoundingClientRect().top * 100) / 100), more: free(card.querySelector('[data-action="card-read-on"]')) };
}, id);
const pageWidth = () => ev(() => document.querySelector('[data-toast-region]')?.getBoundingClientRect().width ?? 0);
const sized = async (width, height) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(width), height, deviceScaleFactor: 1, mobile: false }); await sleep(700); };
/** At 1280x800 and in a page 480 px wide and tall: about a third at most, one card, nothing that scrolls. */
async function smallEnough(step, what, total) {
    const say = async (at) => {
        const now = await cardsNow();
        check(now !== null && now.share <= 0.36, `${step}-${at}-the-cards-take-a-third-of-the-page-at-most`, JSON.stringify(now));
        check(now?.drawn === 1 && now.total === total && now.scrolls === 0, `${step}-${at}-one-card-the-rest-counted-and-nothing-scrolls-in-it`, JSON.stringify(now));
        await shot(`${step}-${what}-${at}`);
    };
    await say('1280x800');
    const beside = WIDTH - await pageWidth();
    for (let width = beside + 480, tries = 0; tries < 3; tries += 1) { await sized(width, 1200); const off = 480 - await pageWidth(); if (Math.abs(off) < 4) break; width += off; }
    await say('narrow');
    await sized(WIDTH, HEIGHT);
}
/**
 * Pressed: whether its card went with the press itself (`atOnce`: before anything a host says can have been heard; this host
 * answers in some 20 ms, so a card that waited for it looked as quick), how long the card is still drawn, and the item still on the host's Deck, in ms (-1: over 25 s). */
const pressed = (id, option) => ev(async (want, opt) => {
    const mine = () => [...document.querySelectorAll('[data-approval-toast]')].find((t) => t.getAttribute('data-approval-toast') === want);
    const find = () => mine()?.querySelector(`[data-approval-option="${opt}"]`);
    let button = find();
    for (let i = 0; i < 60 && (!button || button.disabled); i += 1) { await new Promise((r) => setTimeout(r, 50)); button = find(); }
    if (!button || button.disabled) return { atOnce: false, card: null, host: null };
    const start = performance.now(), took = async (over) => { while (performance.now() - start < 25_000) { if (await over()) return Math.round(performance.now() - start); await new Promise((r) => setTimeout(r, 15)); } return -1; };
    button.click();
    const atOnce = (async () => { for (let i = 0; i < 10; i += 1) await null; return !mine(); })();
    return Promise.all([atOnce, took(() => !mine()), took(() => window.genieTest.snapshot().then((s) => !(s.deckItems ?? []).some((i) => i.id === want)))]).then(([atOnce, card, host]) => ({ atOnce, card, host }));
}, id, option);
const first = () => ev(() => { const t = document.querySelector('[data-approval-toast]'); return t ? { id: t.getAttribute('data-approval-toast'), text: t.textContent, options: [...t.querySelectorAll('[data-approval-option]')].map((b) => ({ id: b.getAttribute('data-approval-option'), tone: b.getAttribute('data-tone') })) } : null; });
const click = (selector) => ev((s) => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, selector);
const there = (selector) => ev((s) => document.querySelector(s) !== null, selector);

async function cards() {
    const long = (what) => ({
        title: `${what}: one place for the names, sizes and colours every page of the UI kit uses, instead of a copy in each`,
        summary: `${what} is written out by hand in every page today, so the pages drift apart and a change has to be made eleven times. This puts it in one file that each page reads, moves the eleven copies over one at a time, and leaves a check behind that fails when a page brings its own again. Nothing a person sees changes in the first step; the second takes away the three variants nobody chose.`,
        approach: Array.from({ length: 9 }, (_, i) => `Step ${i + 1}: move the ${['buttons', 'fields', 'tables', 'menus', 'tabs', 'cards', 'dialogs', 'charts', 'lists'][i]} over to the shared file, compare the pictures before and after at both sizes, and take the old values out of the page in the same change so that there is never a time with two sources.`).join(' '),
        pros: ['A change is made once.', 'The pages look the same.', 'New pages start with the right values.'],
        cons: ['Every page is touched once.', 'Two open branches have to be brought up to date first.'],
    });
    // A LONG COMMAND, with a character in its hidden part that turns the writing round.
    const command = ['set -euo pipefail', ...Array.from({ length: 24 }, (_, i) => `node scripts/build-page.mjs --page ${i + 1} --out build/pages/${i + 1} --check`), `rm -rf build/old${String.fromCharCode(0x202e)}cod`, 'echo done'].join('\n');
    writeFileSync(join(temp, 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command }));
    await ev((id) => window.genieTest.prompt(id, 'build the pages').then((r) => JSON.stringify(r)), AGENTS.builder);
    await until('the command to wait', first, 45_000);

    // 1. THE COMMAND'S CARD.
    await smallEnough('1', 'a-long-command', 1);
    const folded = await first();
    check(folded?.text.includes('[U+202E]') === true && folded.text.includes('Show all (27 lines)'), '1c-folded-it-says-how-long-it-is-and-names-what-cannot-be-seen', folded?.text.slice(-300));
    check(await click('[data-approval-show-all]') && Boolean(await until('all of the command', async () => (await first())?.text.includes('echo done') && (await cardsNow()).nested === 0, 5_000)), '1d-show-all-shows-it-there-with-no-scroll-area-in-another');
    await shot('1-a-long-command-shown-whole');
    // Shown whole it holds its answers until it was read (Tynn #1744); it is answered folded further down.
    await click('[data-approval-show-all="less"]');

    // AND THREE PROPOSALS WITH IT: still one card, the command found in the list and approved there.
    const refs = [];
    for (const what of ['Spacing', 'Type sizes', 'Colours']) { refs.push(await propose('gated', long(what))); await sleep(400); }
    await until('three proposals and a command', async () => (await cardsNow())?.total === 4, 45_000);
    // What is more urgent than the open card is a line of its own, never only counted (Tynn #1744).
    const four = await cardsNow();
    check(four?.total === 4 && four.open === 1 && four.lines + four.more === 3 && four.hiddenUrgent === 0 && four.share <= 0.52 && four.nested === 0, '1b-one-card-is-open-and-each-more-urgent-one-is-a-line', JSON.stringify(four));
    await shot('1b-a-command-and-three-proposals-1280x800');
    // ONE OPENED INSIDE THE OPEN LIST, all of it shown (Tynn #1744): one thing scrolls, its first line is there, and its answers with it.
    // A proposal first: the command is then no more urgent than the open card, and waits in the list.
    const last = folded.id, other = await ev((id) => [...document.querySelectorAll('[data-toast-line]')].map((l) => l.getAttribute('data-toast-line')).find((l) => l !== id) ?? null, last);
    await ev((id) => { document.querySelector(`[data-toast-line="${CSS.escape(id)}"]`)?.click(); return true; }, other);
    await sleep(600);
    await click('[data-toast-more]');
    check(Boolean(await until('the command in the list', () => there(`[data-toast-line="${last}"]`), 5_000)), '1b-the-command-is-in-the-list');
    await click(`[data-toast-line="${last}"]`);
    await sleep(2_000);
    await ev((id) => { const all = document.querySelector(`[data-approval-toast="${CSS.escape(id)}"] [data-approval-show-all=""]`); all?.click(); return Boolean(all); }, last);
    await sleep(800);
    const one = await opened(last);
    check(one.high > one.column - 40 && one.scrolls >= 1, '2h-CONTROL-it-is-higher-than-its-room', JSON.stringify(one));
    check(one.nested === 0 && one.scrolls === 1, '2h-one-opened-in-the-list-no-scroll-area-in-another', JSON.stringify(one));
    check(one.title && one.answers.length > 0 && one.answers.every(Boolean), '2h-its-first-line-and-all-its-answers-are-in-view', JSON.stringify(one));
    check(one.held.every(Boolean) && one.more, '2h-its-answers-are-held-and-it-says-there-is-more-to-read', JSON.stringify(one));
    await shot('2-one-opened-in-the-list');
    // Read down with "More to read": the answers stay where they are, and can be pressed at the end.
    let read_ = one;
    for (let i = 0; i < 20 && read_.held.some(Boolean); i += 1) { await click(`[data-approval-toast="${last}"] [data-action="card-read-on"]`); await sleep(250); read_ = await opened(last); }
    check(!read_.held.some(Boolean) && read_.answers.every(Boolean) && JSON.stringify(read_.y) === JSON.stringify(one.y), '2h-read-to-its-end-they-are-pressed-where-they-were', JSON.stringify(read_));
    await shot('2-one-opened-in-the-list-read');
    await click(`[data-approval-toast="${last}"] [data-approval-show-all="less"]`); await sleep(400);
    const ran = await pressed(folded.id, folded.options.find((o) => o.tone === 'ok')?.id ?? '');
    check(ran.atOnce, '1e-the-command-s-card-goes-with-the-press-not-with-the-host-s-answer', JSON.stringify(ran));
    check(ran.card !== null && ran.card >= 0 && ran.card <= 1_000, '1e-the-command-s-card-is-gone-within-a-second', JSON.stringify(ran));
    await click('[data-toast-fewer]');

    // 2. THREE PROPOSALS.
    await until('the first proposal', async () => (await first())?.id.startsWith('council_'), 10_000);
    await smallEnough('2', 'three-proposals', 3);
    check(await click('[data-approval-note-open]') && await there('[data-approval-toast] [data-approval-note]'), '2c-the-note-opens-on-a-click');
    await shot('2-the-note-is-open');
    check(await click('[data-toast-more]') && Boolean(await until('the list', async () => (await cardsNow())?.drawn === 3, 5_000)), '2d-the-rest-opens-as-a-list');
    const list = await cardsNow();
    check(list?.nested === 0 && list.share <= 0.52, '2e-the-list-is-the-one-thing-that-scrolls-and-half-the-page-stays', JSON.stringify(list));
    await shot('2-the-list');
    await click('[data-toast-fewer]');
    // READ IT: the whole text on the council's page, which can approve too.
    const read = (await first())?.id;
    await click('[data-toast-open]');
    check(Boolean(await until('the proposal on its page', () => ev(() => document.querySelector('[data-surface="councils"]')?.textContent.includes('Step 9: move the lists') ?? false), 10_000)), '2f-read-it-opens-the-whole-text');
    check(await ev((id) => ![...document.querySelectorAll('[data-approval-toast]')].some((t) => t.getAttribute('data-approval-toast') === id), read), '2g-and-its-card-is-not-over-it');
    await shot('2-read-on-its-page');
    await ev(() => { window.location.hash = '#genie://dashboard'; return true; });

    // 3. APPROVE, THREE TIMES, WITH ELEVEN TO TELL AND VOTES COMING IN: the card goes with the press.
    for (let n = 1; n <= 3; n += 1) {
        await until('the next proposal', async () => (await first())?.id.startsWith('council_'), 10_000);
        const { id } = await first();
        const went = await pressed(id, 'approve');
        check(went.atOnce, `3-${n}-its-card-goes-with-the-press`, JSON.stringify(went));
        check(went.card !== null && went.card >= 0 && went.card <= 1_000, `3-${n}-its-card-is-gone-within-a-second`, JSON.stringify(went));
        check(went.host !== null && went.host >= 0 && went.host <= 3_000, `3-${n}-and-the-host-does-not-wait-for-its-mail`, JSON.stringify(went));
        if (n === 1) await shot('3-after-approve');
        const ref = refs.find((r) => id.includes(r));
        await vote('planner', ref, 'approve').catch((error) => check(false, `3-${n}-a-vote-comes-in-meanwhile`, String(error)));
    }
    await sleep(5_000);
    check((await waitingHere()).length === 0 && await cardsNow() === null, '3-none-of-them-comes-back');
    const told = await until('everyone to be told', async () => (await inboxOf('builder')).filter((m) => m.body?.includes('round_opened')).length === 3, 90_000);
    check(Boolean(told), '3-and-everyone-is-told-all-the-same');
    await shot('4-nothing-waits');
}

try {
    // A CA and a leaf for tynn.ai, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Tynn Approvals Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    caFile = join(root, 'ca.crt');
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
    proxyPort = proxy.address().port;

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    // THE COUNCIL, by Genie's own code over the same keyring. The bundle sits in the repository, where its keyring module is.
    const seeder = join(OUT, 'councils.bundle.mjs');
    require('esbuild').buildSync({ stdin: { contents: "export { HostCouncils } from './src/main/host-councils.ts'; export { Keychain } from './src/main/keychain.ts'; export { verifyRecord } from './src/core/council/index.ts';", resolveDir: ROOT, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: seeder, external: ['@napi-rs/keyring', 'electron'], logLevel: 'silent' });
    const { HostCouncils, Keychain } = await import(pathToFileURL(seeder).href);
    const seeded = new HostCouncils({ home: genieHome, keychain: new Keychain(), registered: (id) => Object.values(AGENTS).includes(id), owner: () => ({ kind: 'person', id: USER.id }), log: say, env: async () => [] });
    const made = await seeded.store().createCouncil({ name: 'UI kit', domain: 'How the UI kit is written', subjects: ['style'], charter: {
        owners: [USER.id], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_votes: false,
        owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners' } });
    const rules = { decision_method: 'consent', blocking_threshold: 1, blocking_severities: ['blocker', 'major'], quorum: 'none', rounds: 1, round_hours: [72], extension_hours: 24, silence_outcomes: ['silent', 'unreachable', 'undelivered', 'invalid'], unopposed_rule: 'escalate', after: ['notify'], project: 'ui', initiation: 'all_members', escalate_to: { persons: [USER.id] } };
    for (const w of [{ kind: 'gated', initiation: 'owner_gate' }, { kind: 'convention' }, { kind: 'soft', blocking_threshold: 2 }, { kind: 'full', quorum: 'all_required' }]) await seeded.store().setWorkflow(made.id, { ...rules, ...w });
    for (const [name, on] of NAMES.map((n, i) => [n, i < 2 ? 'subjects' : 'watches'])) await seeded.desk.admit(made.id, { agent: AGENTS[name], [on]: { ui: ['style'] } });
    const publicKey = await seeded.store().publicKey();
    seeded.close();

    say('launching');
    const signedIn = await launch('a');
    check(signedIn === USER.name, '0a-the-host-signed-in-to-tynn', String(signedIn));
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    check((await waitingHere()).length === 0, '0b-nothing-is-asked-while-nothing-is-owed');
    for (const name of ['planner', 'builder']) await startAgent(name);
    if (CARDS) {
        await cards();
        await finish();
    }

    // 1. THE OWNER'S GATE.
    const gated = await propose('gated');
    const words = await shown(`${gated}/start`) ?? '';
    check([`planner asks to put ${gated} to the council UI kit`, 'Approve opens the vote now', 'planner wrote, title: Use tabs for indentation', 'Read it'].every((w) => words.includes(w)), '1a-the-gate-says-what-is-asked-and-what-to-do', words.slice(0, 240));
    // SAID ONCE (Tynn #1199): the card that stays, and no passing notice beside it.
    const passing = (await passingNow()).filter((t) => t.includes('Waits for approval'));
    check(passing.length === 0, '1g-no-passing-notice-says-it-beside-its-card', JSON.stringify(passing));
    await openNote(`${gated}/start`);
    check(await noteSays(`${gated}/start`) === 'Note for planner (optional)', '1h-the-note-at-the-gate-is-for-its-agent', String(await noteSays(`${gated}/start`)));
    await shot('1-gate-in-the-window');
    // CONTROL: a passing notice of something with no card is drawn in this window, now.
    await ev(() => { window.genieAlertProbe({ kind: 'finished', workspace: 'sample', agent: 'planner', agentId: null, detail: 'a control' }); return true; });
    const control = await until('the control notice', async () => (await passingNow()).find((t) => t.includes('a control')), 5_000);
    check(Boolean(control), '1i-control-another-notice-is-drawn', String(control));
    await shotOf('1-gate', `${gated}/start`);
    const keysBefore = genieKeys().length;
    check(await press(`${gated}/start`, 'approve') && Boolean(await gone(`${gated}/start`)), '1b-approve-takes-it-away');

    // THE ACCEPTANCE: checker was never started, and a council's mail starts nobody (Tynn #1868): it waits, and is there once the person starts it.
    const isPetition = (m) => m.body?.includes('round_opened') && m.body.includes(gated);
    const petition = (await until('builder’s petition', async () => (await inboxOf('builder')).find(isPetition))) ?? {};
    await sleep(10_000);
    check(Boolean(petition.body) && genieKeys().length === keysBefore, '1c-the-mail-is-out-and-starts-nobody', `${genieKeys().length} keys, ${keysBefore} before`);
    await startAgent('checker');
    check(Boolean(await until('checker’s petition', async () => (await inboxOf('checker')).find(isPetition))), '1j-started-by-the-person-it-finds-the-mail');
    const said = petition.body ? JSON.parse(petition.body) : {};
    check(said.tier === 'required' && said.why_you?.includes('style') && said.written_by?.who === AGENTS.planner && !/nonce/.test(petition.body ?? '') && petition.note?.includes('`council` tool'), '1d-the-petition-says-why-and-frames-the-other-agents-words', JSON.stringify({ subject: petition.subject, why: said.why_you }));
    for (const name of ['planner', 'builder', 'checker']) await vote(name, gated, 'approve');
    await sleep(3_000);
    check((await waitingHere()).length === 0, '1e-a-ruling-asks-the-person-nothing');
    const ruling = await council('checker', { action: 'ruling', ref: gated });
    check(ruling.verified === true && ruling.ruling.state === 'approved' && ruling.ruling.voters.length === 3, '1f-three-agents-voted-and-the-ruling-checks-out', JSON.stringify(ruling.ruling.rounds?.[0]?.outcomes));

    // 2. AN ESCALATION.
    const convention = await propose('convention');
    await vote('planner', convention, 'approve');
    await vote('checker', convention, 'approve');
    await vote('builder', convention, 'object', { impacts: [{ target: 'the diff viewer', severity: 'blocker', note: 'It draws a tab as one column, so every review becomes unreadable.' }], reason: 'The viewer has no tab setting yet.', alternative: 'Do it after the viewer has one.' });
    const conflict = await shown(`${convention}/1/escalated`) ?? '';
    check(['you decide', 'no round is left', 'Approve it on its page, over the objections you read there', 'Read it'].every((w) => conflict.includes(w)) && await ev(() => !document.querySelector('[data-approval-toast] [data-approval-option="approve"]')), '2a-it-is-short-and-approved-only-where-the-objections-are', conflict.slice(0, 300));
    check(!conflict.includes('..'), '2d-each-sentence-ends-once');
    await shotOf('2-escalation', `${convention}/1/escalated`);
    await openNote(`${convention}/1/escalated`);
    // THE NOTE (Tynn #1199): everyone on it reads it, so it may hold no value of the workspace's env.
    check(await noteSays(`${convention}/1/escalated`) === 'Note for everyone on this proposal (optional)', '2e-the-note-field-says-who-reads-it', String(await noteSays(`${convention}/1/escalated`)));
    await typeNote(`${convention}/1/escalated`, `Set it to ${ENV_VALUE} first`);
    await press(`${convention}/1/escalated`, 'reject');
    const refused = await until('the refusal of the note', async () => { const t = await toast(`${convention}/1/escalated`); return t?.includes('the value of SAMPLE_API_KEY') ? t : null; }, 20_000) ?? '';
    check(refused.includes('Nothing was recorded') && !refused.includes(ENV_VALUE), '2f-a-note-with-an-env-value-is-refused-by-its-name', refused.slice(-260));
    check((await council('planner', { action: 'get', ref: convention })).proposal?.state === 'escalated', '2g-and-nothing-was-decided');
    await shotOf('2-note-refused', `${convention}/1/escalated`);
    // APPROVED WHERE THE OBJECTIONS ARE READ (Tynn #1255): each confirmed, then why, then Approve.
    check(await onPage(convention, ['[data-council-seen]']), '2b-the-objection-is-confirmed-on-its-page');
    check(await ev(() => ['the diff viewer', 'Do it after the viewer has one'].every((w) => document.querySelector('[data-surface="councils"]').textContent.includes(w))), '2a-each-objection-is-listed-there');
    await ev((words) => { const t = document.querySelector('[data-council-decide] textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, words); t.dispatchEvent(new Event('input', { bubbles: true })); return true; }, 'Go ahead, the viewer is next');
    await shot('2-escalation-on-its-page');
    check(await onPage(convention, ['[data-council-decision="approve"]']) && Boolean(await until('it to be settled', async () => !(await waitingHere()).some((id) => id.includes(`${convention}/1/escalated`)))), '2b-approve-takes-it-away');
    await ev(() => { window.location.hash = '#genie://dashboard'; return true; });
    const over = await council('builder', { action: 'ruling', ref: convention });
    check(over.verified === true && over.ruling.override?.acknowledged?.length === 1 && over.ruling.decided_by === `owner:${USER.id}`, '2c-the-ruling-says-the-owner-decided-over-that-objection', JSON.stringify(over.ruling.override));

    const toAll = await until('the note to reach the other two', async () => { const has = await Promise.all(['builder', 'checker'].map(async (n) => (await inboxOf(n)).some((m) => m.body?.includes('Go ahead, the viewer is next')))); return has.every(Boolean); }, 20_000);
    check(Boolean(toAll), '2h-the-note-reaches-the-others-on-it');

    // 3. BELOW THE THRESHOLD.
    const soft = await propose('soft');
    await vote('planner', soft, 'approve');
    await vote('checker', soft, 'approve');
    await vote('builder', soft, 'object', { impacts: [{ target: 'the diff viewer', severity: 'major', note: 'Reviews are harder to read until it has a tab setting.' }] });
    const below = await shown(`${soft}/1/below`) ?? '';
    check(below.includes('It is approved already') && below.includes('Read it'), '3a-it-is-approved-and-the-objections-are-to-be-read', below.slice(0, 200));
    await shotOf('3-below-the-threshold', `${soft}/1/below`);
    check(await onPage(soft, ['[data-council-answer="acknowledge"]']) && Boolean(await until('it to be settled', async () => !(await waitingHere()).some((id) => id.includes(`${soft}/1/below`)))), '3b-acknowledge-on-its-page-takes-it-away');
    await ev(() => { window.location.hash = '#genie://dashboard'; return true; });

    // 4 and 5. A MEMBER WHO MUST VOTE IS TAKEN OUT OF GENIE DURING A VOTE.
    const full = await propose('full');
    await vote('planner', full, 'approve');
    await ev((id) => window.genieTest.agents.delete(id, 'unmount', [], false).then((r) => JSON.stringify(r)), AGENTS.builder);
    await until('both to wait', async () => (await waitingHere()).length === 2, 45_000);
    await sleep(500);
    await ev(() => { document.querySelector('[data-toast-more]')?.click(); return true; });
    const quorum = await shown(`${full}/1/quorum`) ?? '', member = await shown('member/') ?? '';
    check(quorum.includes('builder can no longer vote') && quorum.includes('Let it run'), '4a-the-quorum-cannot-be-met', quorum.slice(0, 200));
    check(member.includes('builder is suspended') && member.includes('No vote can start on style in ui'), '5a-the-missing-member-and-what-it-blocks', member.slice(0, 240));
    const notes = await ev(`[...document.querySelectorAll('[data-approval-toast^="council_"]')].map((t) => [t.getAttribute('data-approval-toast').includes('/member/'), t.querySelector('[data-approval-note], [data-approval-note-open]') !== null])`);
    check(notes.length === 2 && notes.every(([gone, note]) => gone !== note), '5c-no-note-is-offered-for-the-one-that-is-gone', JSON.stringify(notes));
    await shotOf('4-quorum', `${full}/1/quorum`);
    await shotOf('5-member-gone', 'member/');
    check(await press(`${full}/1/quorum`, 'reject') && Boolean(await gone(`${full}/1/quorum`)), '4b-reject-takes-it-away');
    check(await press('member/', 'remove-member') && Boolean(await gone('member/')), '5b-removing-it-takes-it-away');
    const next = await propose('gated');
    await shown(`${next}/start`);
    const before = (await passingNow()).filter((t) => t.includes('Waits for approval'));
    check(before.length === 0, '6b-while-it-waits-its-card-alone-says-it', JSON.stringify(before));
    // DECIDED ELSEWHERE: its own agent takes it back.
    await council('planner', { action: 'withdraw', ref: next });
    check(Boolean(await gone(`${next}/start`)) && (await waitingHere()).length === 0, '6-taken-back-by-its-agent-it-leaves-by-itself');
    const tools = (await rpc('planner', 'tools/list', {}))?.result?.tools ?? [];
    check(tools.length > 5 && !/council_|let-run|remove-member|deck\.answer/.test(JSON.stringify(tools)), '7-no-tool-of-an-agent-answers-one', `${tools.length} tools`);
    await shot('6-nothing-waits');

    // THE RULING, WITH GENIE ENDED: another program, with the ruling and the public key and nothing else.
    check(await endApp(), '8a-genie-is-ended');
    const away = join(root, 'elsewhere');
    mkdirSync(away);
    writeFileSync(join(away, 'ruling.json'), JSON.stringify(ruling.ruling));
    const verify = (file) => spawnSync(process.execPath, ['--input-type=module', '-e', `import { readFileSync } from 'node:fs'; const { verifyRecord } = await import(process.argv[1]); console.log(JSON.stringify(verifyRecord('ruling', JSON.parse(readFileSync(process.argv[2], 'utf8')), [process.argv[3]])));`, pathToFileURL(seeder).href, file, publicKey], { cwd: away, encoding: 'utf8', env: { PATH: process.env.PATH } });
    const checked = verify(join(away, 'ruling.json'));
    writeFileSync(join(away, 'forged.json'), JSON.stringify({ ...ruling.ruling, state: 'rejected' }));
    const forged = verify(join(away, 'forged.json'));
    check(/"ok":true/.test(checked.stdout) && !/"ok":true/.test(forged.stdout), '8b-the-ruling-checks-out-offline-and-a-changed-one-does-not', `${checked.stdout.trim().slice(0, 80)} ${forged.stdout.trim().slice(0, 80)} ${checked.stderr.slice(0, 120)}`);
    rmSync(seeder, { force: true });
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
    try { await shot('failed'); } catch { /* no window */ }
}
await finish();
