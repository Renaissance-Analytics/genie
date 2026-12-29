#!/usr/bin/env node
/**
 * AN AGENT'S REQUEST FOR A NEW AGENT, DECIDED IN GENIE (Tynn #1184), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tynn-approvals-cdp.mjs [out-dir]
 *
 * The app, its genie-host and the OS keyring are real, on a home of their own. Tynn is a small fake over real TLS that
 * answers as Tynn's `/api/v1/me/approvals` does (tynn-tab-cdp.mjs has the same proxy and CA). All names and keys are test
 * words. One picture a state:
 *   1 the request waits: its toast, and the attention count      2 Approve: decided in Tynn, the agent runs with its key
 *   3 Decline: declined in Tynn with its reason, nothing made    4 decided on tynn.ai: it left the Deck by itself
 *   5 Tynn did not take the answer: it stays and says why        6 the request in a narrow window
 * The sidebar's hand on the workspace (Tynn #1188) is there while a request waits and gone once it is answered from the toast
 * with the Dashboard open: 7 while it waits, 8 after; with two waiting, the hand stays for the second.
 * An Approve whose answer is lost (Tynn #1196): 9 Genie says it cannot confirm it yet, with Try again; Genie is then ended and
 * started again, and 10 the agent runs by itself, once. 11 the card when an agent of that name is already here.
 * An approved agent that could not start (Tynn #1203), refused by the workspace's own agent cap: 12 the notice, with Try again
 * and no box for a note; started by hand, 13 the notice is gone; then stopped, and 14 the next Genie does not start it again.
 * And the agent's own door to Genie (its MCP server, with its real key) lists no tool that answers one.
 *
 * Prints a PASS/FAIL line per check, then `### tynn-approvals=PASS|FAIL`; exits non-zero on FAIL.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'tynn-approvals'));
const PORT = Number(process.env.TYNN_APPROVALS_CDP_PORT ?? 9467);
const WIDTH = 1440;
const HEIGHT = 900;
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
const check = (ok, name, detail = '') => { console.log(`### tynn-approvals ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${detail}` : ''}`); if (!ok) failures.push(name); };

// ── A HOME OF ITS OWN, one workspace with the agent that asks ──
const root = mkdtempSync(join(tmpdir(), 'tynn-approvals-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{ id: `agent_${'c1d2e3f4'.repeat(4)}`, workspaceId: WORKSPACE, provider: 'codex', name: 'planner', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark', default_agent: 'codex' }, null, 2));
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// The stub provider writes here which MCP servers each start was really given (stub-codex.mjs, record mode).
const temp = join(root, 'tmp');
mkdirSync(temp);
const RECORD = join(temp, 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '');
const records = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// ── THE FAKE TYNN ──
const iso = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
const request = (id, name, role, reason) => ({ id, kind: 'agent', project_id: PROJECT, project_name: 'Sample Project', digest: `digest-${id}`, requested_at: iso(-1), expires_at: iso(7 * 24 * 60),
    agent_request: { name, agent: 'planner', role, reason, description: 'Reviews finished Slices and records what it found.', note: 'It never reviews its own work.',
        can: ['reading the project', 'commenting', 'recording a review'], cannot: ['building Slices', 'accepting work', 'managing releases'] } });
const tynn = { waiting: [request('ask-1', 'reviewer', 'Reviewer', 'Two Slices are waiting for an independent review.')], agents: [], minted: [], posts: [], lists: 0, decided: new Map(), down: false };
/** What Tynn does with an answer: the first one decides, and it says how the request stands. */
function decideInTynn(row, status) {
    tynn.waiting = tynn.waiting.filter((r) => r !== row);
    const agent = status === 'executed' ? { id: `remote-${row.id}`, name: row.agent_request.name, role: 'reviewer', purpose: row.agent_request.description } : null;
    if (agent && !tynn.agents.some((a) => a.name === agent.name)) tynn.agents.push({ id: agent.id, name: agent.name, external_id: `tynn-request:${row.id}`, status: 'active', tokens: [] });
    tynn.decided.set(row.id, { digest: row.digest, approval: { id: row.id, status, error: null, agent } });
    return tynn.decided.get(row.id);
}
function tynnAnswers(req, res) {
    let sent = '';
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const path = (req.url ?? '/').split('?')[0];
        const body = sent ? JSON.parse(sent) : null;
        const reply = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (path === '/api/meta') return reply(200, { current: '2026-12-01', versions: [{ date: '2026-12-01', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (req.headers['tynn-version'] !== '2026-12-01') return reply(426, { code: 'update_genie' });
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === '/api/v1/me/approvals') { tynn.lists += 1; return reply(200, { approvals: tynn.waiting }); }
        const decide = req.method === 'POST' ? /^\/api\/v1\/me\/approvals\/([^/]+)\/(approve|reject)$/.exec(path) : null;
        if (decide) {
            tynn.posts.push({ id: decide[1], verb: decide[2], body });
            if (tynn.down) return reply(503, { message: 'Service Unavailable' });
            // A repeat is answered as it stands (Tynn's ApprovalService), under the digest that was read.
            const row = tynn.waiting.find((r) => r.id === decide[1]) ?? tynn.decided.get(decide[1]);
            if (!row) return reply(404, { message: 'Not Found' });
            if (body?.digest !== row.digest) return reply(409, { message: 'It changed.' });
            return reply(200, { approval: (row.approval ? row : decideInTynn(row, decide[2] === 'approve' ? 'executed' : 'rejected')).approval });
        }
        if (path === `/api/v1/projects/${PROJECT}/agents` && req.method === 'GET') return reply(200, { project_id: PROJECT, agents: tynn.agents });
        if (path === `/api/v1/projects/${PROJECT}/agents` && req.method === 'POST') {
            let row = tynn.agents.find((r) => r.name === body.name);
            const created = !row;
            if (!row) { row = { id: `remote-${tynn.agents.length + 1}`, name: body.name, status: 'active', tokens: [] }; tynn.agents.push(row); }
            row.external_id = body.external_id;
            return reply(created ? 201 : 200, { created, agent: row });
        }
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const row = tynn.agents.find((r) => r.name === body.agent_name);
            if (!row) return reply(404, { message: 'Not Found' });
            const publicId = String(tynn.minted.length + 1).padStart(26, '0');
            const token = `rpk_${publicId}.${'cd'.repeat(32)}`;
            row.tokens.push({ public_id: publicId, active: true });
            tynn.minted.push({ agent: row.name, token });
            return reply(200, { token, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        }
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
    console.log(`### tynn-approvals=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-10-min-cap'); void finish(); }, 10 * 60_000).unref();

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
    await recordAlerts();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 5_000)) await closeWhatsNew(ev);
    return await waitFor('the account to be signed in', '(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)', 60_000);
}

/** All it says: a card behind "+N more" and what is folded away in it are opened to be read, and folded again (Tynn #1255). */
const toast = (id) => ev(async (want) => {
    const card = () => document.querySelector(`[data-approval-toast^="tynnreq_${want}"]`), flip = async (how) => { const b = card()?.querySelector(`[data-approval-show-all="${how}"]`); if (b) { b.click(); await new Promise((r) => setTimeout(r, 100)); } };
    const list = async (how) => { const b = document.querySelector(`[data-toast-${how}]`); if (b) { b.click(); await new Promise((r) => setTimeout(r, 100)); } return b !== null; };
    const opened = !card() && await list('more');
    await flip('');
    const text = card()?.textContent ?? null;
    await flip('less');
    if (opened) await list('fewer');
    return text;
}, id);
/** Whether that toast has a box for a note; null when it is not there. */
const noteBox = (id) => ev((want) => { const t = document.querySelector(`[data-approval-toast^="tynnreq_${want}"]`); return t ? t.querySelector('[data-approval-note], [data-approval-note-open]') !== null : null; }, id);
/**
 * What became of each alert, from the launch on, with its time: a passing toast that came or went, or the system's own notification,
 * which Genie makes instead while its window is not in front (core/alerts.ts alertDelivery). A check that misses one says this.
 */
const recordAlerts = () => ev(() => {
    const seen = window.rowAlerts = [], add = (what, said) => { seen.push(`${new Date().toISOString().slice(11, 23)} ${what}, in front ${document.hasFocus()}: ${String(said).slice(0, 80)}`); };
    const each = (nodes, what) => { for (const n of nodes) if (n instanceof Element) for (const t of [...(n.matches('[data-alert-toast]') ? [n] : []), ...n.querySelectorAll('[data-alert-toast]')]) add(what, t.textContent); };
    new MutationObserver((all) => { for (const m of all) { each(m.addedNodes, 'toast came'); each(m.removedNodes, 'toast went'); } }).observe(document, { childList: true, subtree: true });
    window.Notification = new Proxy(window.Notification, { construct: (real, args) => { add('system notification', args[0]); return new real(...args); } });
    for (const type of ['focus', 'blur']) window.addEventListener(type, () => add(`window ${type}`, ''));
    add('recording', '');
    return true;
});
const alertsSeen = () => ev(() => window.rowAlerts.slice(-12));
/** The passing toasts, the ones behind "+N more" too. */
const passing = () => ev(() => { document.querySelector('[data-alert-more]')?.click(); return new Promise((r) => setTimeout(() => r([...document.querySelectorAll('[data-alert-toast]')].map((t) => t.textContent)), 300)); });
/** A notice asks for no approval (Tynn #1210): for a while after it came, no passing toast says it again; it is on the Deck once. */
const saidOnce = async (title) => {
    const second = new Set();
    for (let i = 0; i < 4; i++) { for (const t of await passing()) if (t.includes(title) || t.includes('Waits for approval')) second.add(t); await sleep(300); }
    const onDeck = await ev((want) => window.genieTest.snapshot().then((s) => (s.deckItems ?? []).filter((i) => i.title.includes(want)).length), title);
    return { ok: second.size === 0 && onDeck === 1, second: [...second], onDeck };
};
const agentRuns = (id) => ev((want) => window.genieTest.agentDetail(want).then((d) => d?.session?.running === true), id);
const shown = (id) => until(`the toast of ${id}`, () => toast(id));
const gone = (id) => until(`the toast of ${id} to leave`, async () => (await toast(id)) === null);
/** A press on the toast's own button, once it takes one: a request's answers are off for its first half second (Tynn #1332). */
const press = (id, option) => ev(async (want, opt) => { const find = () => document.querySelector(`[data-approval-toast^="tynnreq_${want}"] [data-approval-option="${opt}"]`); let b = find(); for (let i = 0; i < 60 && (!b || b.disabled); i += 1) { await new Promise((r) => setTimeout(r, 50)); b = find(); } if (!b || b.disabled) return false; b.click(); return true; }, id, option);
const agents = () => ev('window.genieTest.snapshot().then((s) => s.agents.map((a) => ({ id: a.id, name: a.name, workspaceId: a.workspaceId })))');
/** What the workspace's row in the sidebar shows for its newest unseen event ('approval' = the hand; '' = nothing). */
const cueHere = () => ev((ws) => document.querySelector(`[data-workspace="${ws}"] [data-cue-slot]`)?.getAttribute('data-cue-slot') ?? null, WORKSPACE);
const handGone = () => until('the hand to go', async () => { const c = await cueHere(); return c !== null && c !== 'approval'; }, 10_000);
const waitingHere = () => ev(`window.genieTest.snapshot().then((s) => (s.deckItems ?? []).filter((i) => i.id.startsWith('tynnreq_')).length)`);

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

    say('launching');
    const signedIn = await launch('a');
    check(signedIn === USER.name, '0-the-host-signed-in-to-tynn', String(signedIn));
    await ev(`window.location.hash = '#genie://dashboard'; true`);

    // 1. IT WAITS IN GENIE.
    const words = await shown('ask-1') ?? '';
    check(['planner asks for a new agent: reviewer (Reviewer)', 'May not: building Slices', 'Two Slices are waiting', 'Approve', 'Decline'].every((w) => words.includes(w)), '1a-the-request-is-a-toast-in-the-website-words', words.slice(0, 160));
    const badge = await ev(`document.querySelector('[data-rail="dashboard"], [data-nav="dashboard"]')?.textContent ?? document.querySelector('nav')?.textContent ?? ''`);
    check((await waitingHere()) === 1, '1b-it-is-one-item-of-the-deck', `rail says: ${String(badge).slice(0, 80)}`);
    check(tynn.posts.length === 0, '1c-nothing-is-decided-by-showing-it');
    check((await until('the hand', async () => (await cueHere()) === 'approval', 10_000)) === true, '1d-the-workspace-shows-the-hand', String(await cueHere()));
    await shot('1-request-waits');
    await shot('7-hand-while-it-waits');

    // 2. APPROVE: one press; the agent runs with its key.
    check(await press('ask-1', 'approve'), '2a-approve-was-pressed');
    await gone('ask-1');
    check(await handGone(), '2e-answered-from-the-toast-the-hand-is-gone', `route ${await ev('window.location.hash')}; the row shows "${await cueHere()}"`);
    await shot('8-hand-after-the-answer');
    check(JSON.stringify(tynn.posts) === JSON.stringify([{ id: 'ask-1', verb: 'approve', body: { digest: 'digest-ask-1' } }]), '2b-tynn-was-told-once', JSON.stringify(tynn.posts));
    const started = await until('the new agent to start with its key', () => records().find((r) => r.servers?.tynn?.enabled && r.servers.tynn.bearer === tynn.minted.find((m) => m.agent === 'reviewer')?.token));
    check(Boolean(started), '2c-the-agent-runs-holding-its-own-key', `mints: ${tynn.minted.map((m) => m.agent).join(',')}; starts: ${records().length}`);
    const made = (await agents()).filter((a) => a.name === 'reviewer');
    check(made.length === 1 && made[0].workspaceId === WORKSPACE && (await waitingHere()) === 0, '2d-one-agent-of-that-name-and-nothing-more-to-answer', JSON.stringify(made));
    await shot('2-approved-agent-runs');

    // THE AGENT'S OWN DOOR, with its real key, while the next request waits.
    tynn.waiting = [request('ask-2', 'auditor', 'Reviewer', 'A second pair of eyes.')];
    await shown('ask-2');
    const genie = records().find((r) => r.servers?.genie?.enabled)?.servers.genie;
    const call = async (body, session) => {
        const r = await fetch(genie.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${genie.bearer}`, ...genie.headers, ...(session ? { 'Mcp-Session-Id': session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
        const text = await r.text();
        const line = text.split('\n').find((l) => l.startsWith('data:'));
        let parsed = null;
        try { parsed = JSON.parse(line ? line.slice(5) : text); } catch { /* a notification has no answer */ }
        return { session: r.headers.get('mcp-session-id'), parsed };
    };
    if (genie) {
        const opened = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'approvals-check', version: '1' } } });
        await call({ jsonrpc: '2.0', method: 'notifications/initialized' }, opened.session);
        const tools = ((await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, opened.session)).parsed?.result?.tools ?? []);
        check(tools.length > 5 && !/tynnreq_|me\/approvals|deck\.answer/.test(JSON.stringify(tools)), '3a-the-agents-tools-have-none-that-answers-one', `${tools.length} tools: ${tools.map((t) => t.name).join(',')}`);
        const tried = await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'deck.answer', arguments: { item: { id: 'tynnreq_ask-2' }, optionId: 'approve' } } }, opened.session);
        check(Boolean(tried.parsed?.error || tried.parsed?.result?.isError) && tynn.posts.length === 1 && (await toast('ask-2')) !== null, '3b-an-agent-that-tries-is-refused-and-it-still-waits', JSON.stringify(tried.parsed ?? null).slice(0, 160));
    } else check(false, '3a-the-agents-tools-have-none-that-answers-one', 'no genie server was given');

    // 3. DECLINE.
    check(await press('ask-2', 'decline'), '4a-decline-was-pressed');
    await gone('ask-2');
    await sleep(2_000);
    check(tynn.posts.length === 2 && tynn.posts[1].verb === 'reject' && !(await agents()).some((a) => a.name === 'auditor') && !tynn.minted.some((m) => m.agent === 'auditor'), '4b-declined-in-tynn-and-nothing-made', JSON.stringify(tynn.posts[1] ?? null));
    await shot('3-declined');

    // TWO WAIT, ONE IS ANSWERED: the hand stays for the other.
    tynn.waiting = [request('ask-6', 'tester', 'Reviewer', 'One of two.'), request('ask-3', 'auditor', 'Reviewer', 'Asked again.')];
    await shown('ask-6');
    check(Boolean(await shown('ask-3')), '5a-CONTROL-it-was-here');
    await press('ask-6', 'decline');
    await gone('ask-6');
    await sleep(2_000);
    check((await cueHere()) === 'approval', '5c-one-of-two-answered-the-hand-stays', String(await cueHere()));

    // 4. DECIDED ON TYNN.AI.
    tynn.waiting = [];
    check(Boolean(await gone('ask-3')) && (await waitingHere()) === 0 && tynn.posts.length === 3, '5b-decided-elsewhere-it-leaves-and-genie-sent-nothing');
    check(await handGone(), '5d-decided-elsewhere-the-hand-is-gone', String(await cueHere()));
    await shot('4-decided-on-tynn-it-left');

    // 5. TYNN DOES NOT TAKE THE ANSWER.
    tynn.waiting = [request('ask-4', 'auditor', 'Reviewer', 'Before the release.')];
    await shown('ask-4');
    tynn.down = true;
    await press('ask-4', 'approve');
    const refused = await until('the toast to say why', async () => { const t = await toast('ask-4'); return t?.includes('did not take your answer') ? t : null; }, 20_000);
    const live = await until('its Approve to take a press again', () => ev(`(() => { const b = document.querySelector('[data-approval-toast^="tynnreq_ask-4"] [data-approval-option="approve"]'); return Boolean(b) && !b.disabled; })()`), 5_000);
    check(Boolean(refused) && live === true && !(await agents()).some((a) => a.name === 'auditor'), '6-it-stays-says-why-and-can-be-answered-again', String(refused).slice(0, 220));
    await shot('5-tynn-did-not-take-the-answer');

    // 9. THE ANSWER WAS LOST (Tynn #1196): Tynn did approve it, no answer reaches Genie. It is said, with Try again.
    const keptFile = join(genieHome, 'tynn-approves.json');
    decideInTynn(tynn.waiting[0], 'executed');
    const sentBefore = tynn.posts.length;
    const lost = await until('the notice', async () => { const t = await toast('left_'); return t?.includes('cannot confirm yet that auditor was approved') ? t : null; });
    check(Boolean(lost) && lost.includes('Try again') && lost.includes('Dismiss') && (await toast('ask-4')) === null && (await noteBox('left_')) === false, '8a-what-cannot-be-confirmed-is-said-with-try-again', String(lost).slice(0, 260));
    const once9 = await saidOnce('cannot confirm yet that auditor was approved');
    check(once9.ok, '8e-it-is-said-and-counted-once', JSON.stringify(once9));
    await shot('9-cannot-confirm-yet');
    const autoSent = tynn.posts.length;
    check(await press('left_', 'retry') && Boolean(await until('Try again to ask Tynn', () => tynn.posts.length > autoSent, 10_000)), '8b-try-again-asks-tynn-at-once', `${sentBefore} -> ${autoSent} -> ${tynn.posts.length}`);
    check(Boolean(await shown('left_')) && !(await agents()).some((a) => a.name === 'auditor'), '8c-still-no-answer-it-is-said-again-and-nothing-was-made');
    const onDisk = readFileSync(keptFile, 'utf8');
    const rows = JSON.parse(onDisk);
    check(rows.length === 1 && Object.keys(rows[0]).sort().join() === 'at,digest,id,name,person,projectId' && !/rpk_|gpk_|Bearer/.test(onDisk) && !onDisk.includes('ab'.repeat(32)) && (statSync(keptFile).mode & 0o777) === 0o600,
        '8d-the-kept-file-has-the-request-and-no-key', onDisk.slice(0, 300));

    // 10. GENIE QUITS AND STARTS AGAIN, and Tynn answers: the agent runs, with nothing pressed.
    check(await endApp(), '9a-genie-is-ended');
    tynn.down = false;
    check((await launch('b')) === USER.name, '9b-genie-is-back');
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    const runs = await until('the approved agent to start with its key', () => records().find((r) => r.servers?.tynn?.enabled && r.servers.tynn.bearer === tynn.minted.find((m) => m.agent === 'auditor')?.token));
    await until('the kept file to be empty', () => JSON.parse(readFileSync(keptFile, 'utf8')).length === 0, 15_000);
    const auditors = (await agents()).filter((a) => a.name === 'auditor');
    check(Boolean(runs) && auditors.length === 1 && tynn.minted.filter((m) => m.agent === 'auditor').length === 1, '9c-after-the-restart-the-agent-runs-once-with-one-key', `${JSON.stringify(auditors)}; mints: ${tynn.minted.map((m) => m.agent).join(',')}`);
    check((await waitingHere()) === 0 && readFileSync(keptFile, 'utf8').trim() === '[]', '9d-it-is-over-nothing-is-left-to-answer', readFileSync(keptFile, 'utf8').slice(0, 200));
    await shot('10-started-after-the-restart');

    // 11. AN AGENT OF THAT NAME IS ALREADY HERE: the card says so before Approve.
    tynn.waiting = [request('ask-7', 'auditor', 'Reviewer', 'Before the release.')];
    const here = await shown('ask-7') ?? '';
    check(here.includes('An agent named auditor is already here') && !here.includes('Approving creates it') && here.includes('Approve'), '10a-the-card-says-one-is-already-here', here.slice(0, 260));
    await shot('11-an-agent-of-that-name-is-here');
    await press('ask-7', 'approve');
    await gone('ask-7');
    await sleep(2_000);
    check((await agents()).filter((a) => a.name === 'auditor').length === 1 && (await waitingHere()) === 0, '10b-approving-it-makes-no-second-one');

    // 12. APPROVED, BUT IT CANNOT START (Tynn #1203): the workspace is at its own cap. The notice takes no note.
    const cap = (n) => ev((ws, value) => window.genieTest.workspaces.setSetting(ws, 'agent_cap', value).then((r) => r?.ok === true), WORKSPACE, n);
    check(await cap('1'), '11a-the-workspace-may-run-one-agent');
    tynn.waiting = [request('ask-8', 'writer', 'Reviewer', 'The guide needs a second reader.')];
    await shown('ask-8');
    check((await noteBox('ask-8')) === true, '11b-CONTROL-the-request-itself-takes-a-note');
    // One request, one notice (Tynn #1316): its card is there, and no passing toast says it too, now or in the seconds after it came.
    const beside = new Set();
    for (let i = 0; i < 10; i++) { for (const t of await passing()) if (t.includes('Waits for approval')) beside.add(t); await sleep(300); }
    check((await toast('ask-8')) !== null && beside.size === 0, '11f-a-request-has-its-card-and-no-passing-toast-beside-it', JSON.stringify([...beside]));
    // CONTROL: a passing toast of something with no card is drawn in this window, now, and seen by the same look.
    await ev(() => { window.genieAlertProbe({ kind: 'finished', workspace: 'sample', agent: 'planner', agentId: null, detail: 'a control' }); return true; });
    const another = await until('the control toast', async () => (await passing()).find((t) => t.includes('a control')) ?? null, 6_000);
    check(another !== null, '11f-CONTROL-another-passing-toast-is-seen', another ?? JSON.stringify(await alertsSeen()));
    await press('ask-8', 'approve');
    const stuck = await until('the notice', async () => { const t = await toast('left_'); return t?.includes('writer is approved in Tynn, but it is not running here') ? t : null; });
    const writer = (await agents()).find((a) => a.name === 'writer');
    check(Boolean(stuck) && stuck.includes('Try again') && Boolean(writer) && !(await agentRuns(writer.id)), '11c-approved-and-not-running-is-said', String(stuck).slice(0, 260));
    const once12 = await saidOnce('writer is approved in Tynn');
    check(once12.ok && (await until('its hand', async () => (await cueHere()) === 'genieneeds', 10_000)) === true, '11g-it-is-said-and-counted-once-and-the-workspace-shows-it', JSON.stringify({ ...once12, hand: await cueHere() }));
    check(stuck?.includes('“Running agents cap”') === true && !stuck.includes('agent_cap'), '11h-the-cap-is-named-as-in-settings', String(stuck).slice(0, 260));
    check((await noteBox('left_')) === false, '11d-the-notice-has-no-box-for-a-note', String(await noteBox('left_')));
    const keptNow = () => JSON.parse(readFileSync(keptFile, 'utf8'));
    check(Boolean(await until('its Approve to be kept as approved', () => keptNow().length === 1 && keptNow()[0].name === 'writer' && keptNow()[0].approved === true, 10_000)), '11e-its-approve-is-kept', readFileSync(keptFile, 'utf8').slice(0, 300));
    await shot('12-approved-but-not-running');

    // 13. THE PERSON STARTS IT THEMSELVES: the notice and the kept Approve go.
    await cap('8');
    const byHand = await ev((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), writer.id);
    check(Boolean(await until('writer to run', () => agentRuns(writer.id))) && Boolean(await gone('left_')), '12a-started-by-hand-the-notice-is-gone', String(byHand));
    check(Boolean(await until('the kept file to be empty', () => keptNow().length === 0, 15_000)), '12b-and-its-approve-is-over', readFileSync(keptFile, 'utf8').slice(0, 200));
    await shot('13-started-by-hand-notice-gone');

    // 14. THE PERSON STOPS IT, and Genie starts again: it stays stopped.
    await ev((id) => { window.genieTest.stopAgent(id); return true; }, writer.id);
    check(Boolean(await until('writer to stop', async () => !(await agentRuns(writer.id)))), '13a-the-person-stopped-it');
    check(await endApp(), '13b-genie-is-ended');
    const listsBefore = tynn.lists;
    const startsBefore = records().length;
    check((await launch('c')) === USER.name, '13c-genie-is-back');
    await ev(`window.location.hash = '#genie://dashboard'; true`);
    check(Boolean(await until('the list of Tynn to be read', () => tynn.lists > listsBefore)), '13d-CONTROL-it-read-the-list');
    await sleep(8_000);
    const keys = tynn.minted.filter((m) => m.agent === 'writer').map((m) => m.token);
    check(!(await agentRuns(writer.id)) && !records().slice(startsBefore).some((r) => keys.includes(r.servers?.tynn?.bearer)) && (await waitingHere()) === 0, '13e-it-was-not-started-again', `starts since: ${records().length - startsBefore}`);
    await shot('14-stopped-stays-stopped');

    // 6. A NARROW WINDOW.
    tynn.waiting = [request('ask-5', 'checker', 'Reviewer', 'Two Slices are waiting for an independent review.')];
    await shown('ask-5');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    const box = await ev(`(() => { const r = document.querySelector('[data-approval-toast^="tynnreq_ask-5"]')?.getBoundingClientRect(); return r ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null; })()`);
    check(box !== null && box.left >= 0 && box.right <= 760 && box.top >= 0 && box.bottom <= 900, '7-the-whole-request-fits-a-narrow-window', JSON.stringify(box));
    await shot('6-narrow-window');
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
