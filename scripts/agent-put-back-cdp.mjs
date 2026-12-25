#!/usr/bin/env node
/**
 * AN AGENT TAKEN OFF A COMPUTER AND PUT BACK THERE STILL HAS ITS TYNN TOOLS (Tynn #1315), clicked through in the real app on a
 * TEST MACHINE, never a desktop. Linux and Windows.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   Linux:   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/agent-put-back-cdp.mjs [out-dir]
 *   Windows: node scripts/agent-put-back-cdp.mjs [out-dir]     (in the person's session)
 *
 * It starts the app itself: a signed-in Tynn pairing, one workspace linked to a Tynn project with one agent file, the stub
 * Codex (which writes down the MCP servers each start is really given), and Tynn as a small fake over real TLS. All names and
 * keys are test words.
 *
 * A. Reattach and a first start: Tynn's tools are there.
 * B. Unmount, Reattach, start: they are there, with a new key; and at the next start with the same one.
 * C. The workspace removed from Genie, its folder opened again, the agent adopted, started: they are there.
 * D. Delete, then Add agent with the same name, started: they are there.
 * E. A second checkout with its own `atlas` while the first is here: refused, and the chat says what to do in Genie. Done as it
 *    says, the second has them.
 * F. Tynn has one agent all the while; no old key was thrown away here, and none is in a file.
 *
 * Prints `### put-back <check>=PASS|FAIL  detail`, then `### put-back=PASS|FAIL`. Shots and proof.json in the out-dir.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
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

const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** A CA and a leaf for tynn.ai, by Genie's own builder. */
async function makeTls(dir) {
    mkdirSync(dir, { recursive: true });
    const out = join(dir, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 2 * 86_400_000);
    const ca = issueCa({ commonName: 'Put Back Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    writeFileSync(join(dir, 'ca.crt'), ca.certPem);
    writeFileSync(join(dir, 'leaf.crt'), leaf.certPem);
    writeFileSync(join(dir, 'leaf.key'), leaf.keyPem);
}

const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'put-back'));
const PORT = Number(process.env.PUT_BACK_CDP_PORT ?? 9384);
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const FIRST = 'sample-project';
const SECOND = 'second-checkout';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });
const failures = [];
const proof = { checks: [], shots: [] };
const check = (ok, name, detail = '') => {
    const words = typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log(`### put-back ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

const root = mkdtempSync(join(tmpdir(), 'put-back-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const vaultFile = join(genieHome, 'agent-credentials', 'agents.json');
for (const d of [runtime, data, join(genieHome, 'credentials'), join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
/** A checkout of the one project, with its agent's file. */
const folderOf = (id) => join(root, id);
for (const id of [FIRST, SECOND]) {
    mkdirSync(join(folderOf(id), '.agents', 'atlas'), { recursive: true });
    writeFileSync(join(folderOf(id), '.agents', 'atlas', 'AGENT.md'), 'Keeps the maps.\n');
    writeFileSync(join(folderOf(id), 'project.json'), `${JSON.stringify({ name: id, repos: [{ name: id, slug: 'host', path: '.' }], tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Keeps the maps.', provider: 'codex' } } }, null, 2)}\n`);
}
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: FIRST, path: folderOf(FIRST) }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
if (!WIN) chmodSync(stub, 0o755);
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// THE FAKE TYNN: it registers agents and makes keys.
const tynn = { agents: [], minted: 0, log: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
/** What each start of the stub was really given. */
const RECORD = join(tmpdir(), 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '', { mode: 0o600 });
function tynnAnswers(req, res) {
    let sent = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const path = new URL(req.url ?? '/', 'https://tynn.ai').pathname;
        let body = null;
        try { body = sent ? JSON.parse(sent) : null; } catch { body = null; }
        const reply = (status, answer) => { tynn.log.push(`${req.method} ${path} ${status}`); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (path === '/api/meta') return reply(200, { current: '2026-12-01', versions: [{ date: '2026-12-01', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        const base = `/api/v1/projects/${PROJECT}`;
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === `${base}/home`) return reply(200, { project_id: PROJECT, section: 'details', dashboard: null, details: { identity: { owner_type: 'User' }, members: [{ id: USER.id, role: 'owner' }] } });
        if (path === `${base}/agents` && req.method === 'GET') return reply(200, { project_id: PROJECT, agents: tynn.agents });
        if (path === `${base}/agents` && req.method === 'POST') {
            const row = { id: `remote-${tynn.agents.length + 1}`, name: body?.name, external_id: body?.external_id, status: 'active', config: body?.config ?? null, tokens: [] };
            tynn.agents.push(row);
            return reply(201, { created: true, agent: row });
        }
        const one = tynn.agents.find((a) => path === `${base}/agents/${a.id}`);
        if (one && req.method === 'PATCH') { one.config = body?.config; return reply(200, { agent: one }); }
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const agent = tynn.agents.find((a) => a.name === body?.agent_name);
            if (!agent) return reply(404, {});
            tynn.minted += 1;
            agent.tokens.push({ id: `key-${tynn.minted}`, public_id: KEY(tynn.minted).slice(4, 30), active: true, last_used_at: null });
            return reply(200, { token: KEY(tynn.minted), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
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
async function waitFor(label, read, ms = 30_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await read(); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    say(`NOTE timed out waiting for ${label}`);
    return null;
}
async function shot(name) {
    await sleep(700);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    proof.shots.push(`${name}.png`);
    say(`shot ${name}.png`);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host: ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    if (WIN) return !app || (await endOwnRun({ app, hostPid, since: RUN_BEGAN })).ok;
    const ours = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
        .map((l) => ({ pid: Number(l.slice(0, l.indexOf(' '))), args: l.slice(l.indexOf(' ') + 1) }))
        .filter((p) => p.pid !== process.pid && (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid)).map((p) => p.pid);
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        for (const pid of ours()) { try { process.kill(pid, signal); } catch { /* gone */ } }
        if (app?.pid) { try { process.kill(-app.pid, signal); } catch { /* gone */ } }
        await sleep(1500);
    }
    return ours().length === 0 && !(hostPid && alive(hostPid));
}
async function finish() {
    if (!(await endApp())) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    proof.requests = tynn.log;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        console.log(`--- Tynn was asked: ${[...new Set(tynn.log)].join(' | ').slice(0, 2000)}`);
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').filter((l) => /tynn|agent/i.test(l)).slice(-40)) console.log(line.slice(0, 260)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(RECORD, { force: true }); } catch { /* gone */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### put-back=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-14-min-cap'); void finish(); }, 14 * 60_000).unref();

async function launch(proxyPort, caFile) {
    const env = {
        ...process.env,
        HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
        ...(WIN ? { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : { XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), SSL_CERT_FILE: caFile }),
        GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
    };
    const drop = new Set(['no_proxy', 'http_proxy', ...(WIN ? [] : ['https_proxy'])]);
    for (const name of Object.keys(env)) if (drop.has(name) || ['NO_PROXY', 'HTTP_PROXY'].includes(name)) delete env[name];
    const path = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
    env[path] = `${dirname(process.execPath)}${delimiter}${env[path] ?? ''}`;
    if (WIN) {
        // Genie reads the machine's own roots there: the test's is added to what it reads (as scripts/take-over-tynn-cdp.mjs does).
        const roots = join(root, 'roots.cjs');
        writeFileSync(roots, `const tls = require('node:tls'), real = tls.getCACertificates, own = require('node:fs').readFileSync(${JSON.stringify(caFile)}, 'utf8');
if (typeof real === 'function') { tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), own] : real(kind)); require('node:module').syncBuiltinESMExports(); }
`);
        env.NODE_OPTIONS = `--require "${roots.replaceAll('\\', '/')}"`;
    }
    const logFd = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(require('electron'), ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', logFd, logFd], detached: !WIN });
    const page = await waitFor('the window on its debugger port', async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 180_000);
    if (!page) throw new Error('the window never appeared on its debugger port');
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    if (await waitFor("the What's new window (if it shows)", () => ev(`Boolean(document.querySelector('[data-action="whats-new-close"]'))`), 5_000)) await closeWhatsNew(ev);
    return waitFor('the account to be signed in', () => ev('(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)'), 90_000);
}

/** The agent as the host keeps it on disk. */
const record = (workspace = FIRST) => { try { return JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')).find((a) => a.name === 'atlas' && a.workspaceId === workspace) ?? null; } catch { return null; } };
const vault = () => Object.values(JSON.parse(readFileSync(vaultFile, 'utf8')).records);
/** The Tynn key each start of the provider was given, oldest first; null = it started without its Tynn tools. */
const starts = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => { const t = JSON.parse(l).servers.tynn; return t && t.enabled ? t.bearer ?? t.headers?.Authorization?.replace('Bearer ', '') ?? 'no bearer' : null; });
const nth = (key) => (key === null ? 'none' : [1, 2, 3, 4, 5, 6, 7].find((n) => KEY(n) === key) ?? 'another');

const go = async (route) => { await ev((r) => { window.location.hash = `#${r}`; return true; }, route); await sleep(800); };
const there = (sel) => ev((s) => { const el = document.querySelector(s); return Boolean(el) && !el.disabled; }, sel);
/** A click on the element itself, once it is there and can be pressed. */
async function click(sel, label, ms = 30_000) {
    const ready = await waitFor(label, () => there(sel), ms);
    if (!ready) throw new Error(`${label}: nothing to press`);
    await ev((s) => { const el = document.querySelector(s); el.scrollIntoView({ block: 'center' }); el.click(); return true; }, sel);
    await sleep(400);
}
async function type(sel, text) {
    await ev((s) => { document.querySelector(s).focus(); return true; }, sel);
    await cdp.send('Input.insertText', { text });
}
const agentPage = (workspace = FIRST, tab = 'stream') => go(`genie://agent/${record(workspace).id}?tab=${tab}`);
const onDisk = async (workspace) => {
    await go(`genie://workspace/${workspace}?view=settings`);
    const listed = await waitFor('the agent among those on disk', () => there('[data-roster-on-disk] [data-action="reattach-agent"][data-agent="atlas"]'), 45_000);
    await ev(() => { document.querySelector('[data-roster-on-disk]')?.scrollIntoView({ block: 'center' }); return true; });
    return Boolean(listed);
};
async function reattach(workspace = FIRST) {
    if (!(await onDisk(workspace))) return false;
    await click('[data-roster-on-disk] [data-action="reattach-agent"][data-agent="atlas"]', 'Reattach');
    return Boolean(await waitFor('the agent to be registered', async () => record(workspace)));
}
/** Unmount or Delete, from the foot of the agent's Settings, and its confirm; no handoff is asked of the stub. */
async function takeOff(how, workspace = FIRST, picture) {
    await agentPage(workspace, 'settings');
    await click(`[data-remove-action="delete-${how}"]`, how);
    await waitFor('its confirm', () => there(`[data-delete-confirm="${how}"] [data-action="confirm-delete"]`));
    await ev(() => { const box = document.querySelector('[data-delete-confirm] input[name="handoff"]'); if (box?.checked) box.click(); return true; });
    if (picture) await shot(picture);
    await click('[data-delete-confirm] [data-action="confirm-delete"]', 'the confirm');
    return Boolean(await waitFor('the agent to be gone', async () => !record(workspace), 60_000));
}
/** A message starts it, or `restart` starts it anew: which of Tynn's keys that start was given, and what its page says of Tynn. */
async function start(workspace = FIRST, restart = false) {
    const before = starts().length;
    await agentPage(workspace);
    // Its page keeps what an earlier start said: only what this one says counts.
    const saidBefore = await ev(() => document.body.innerText.split('Tynn unavailable').length);
    if (restart) await ev((id) => (window.genieTest ?? window.genie).agents.restart(id, 'fresh').then(() => true), record(workspace).id);
    // A restart starts it by itself; where it does not, the message does.
    if (!restart || !(await waitFor('the restart to start it', async () => starts().length > before, 15_000))) await ev(async (id) => { await (window.genieTest ?? window.genie).prompt(id, 'Say hello.'); return true; }, record(workspace).id);
    const came = await waitFor('its start', async () => starts().length > before, 90_000);
    await sleep(2500);
    return { given: came ? nth(starts().at(-1)) : 'no start', said: await ev((had) => (document.body.innerText.split('Tynn unavailable').length > had ? /Tynn unavailable[^\n]*/.exec(document.body.innerText)[0] : null), saidBefore) };
}
const works = (r, n) => r.given === n && r.said === null;
/** The rail's +, Open existing folder, Choose, Add workspace. The folder dialog opens in the primary workspace. */
async function openFolder(id) {
    await ev((path) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'primary_workspace', value: path }).then(() => true), folderOf(id));
    await go('genie://dashboard');
    await click('[data-rail-tool="add-workspace"]', 'Add workspace');
    await click('[data-add-source="existing"]', 'Open existing folder');
    await waitFor('the folder dialog', () => ev((leaf) => (document.querySelector('[data-host-path-picker] [data-picked]')?.textContent ?? '').endsWith(leaf), id));
    await click('[data-host-path-picker] [data-action="pick-path"]', 'Choose');
    await click('[data-action="add-existing"]', 'Add workspace');
    return Boolean(await waitFor('its agents to be offered', () => there('[data-imported-agents] [data-action="adopt-agent"][data-agent="atlas"]'), 60_000));
}
async function adopt(id) {
    await click('[data-imported-agents] [data-action="adopt-agent"][data-agent="atlas"]', 'Adopt');
    const here = await waitFor('the agent to be registered', async () => record(id));
    await click('[data-imported-agents] [data-action="open-workspace"]', 'Open workspace');
    if (await waitFor('the trust step (if it shows)', () => there('[data-action="trust-workspace"]'), 4_000)) { await click('[data-action="trust-workspace"]', 'Trust this workspace'); await sleep(2500); }
    return Boolean(here);
}

try {
    const tls = join(root, 'tls');
    await makeTls(tls);
    const fake = createHttpsServer({ key: readFileSync(join(tls, 'leaf.key')), cert: readFileSync(join(tls, 'leaf.crt')) }, tynnAnswers);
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
    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    // A. THE FIRST TIME
    check((await launch(proxy.address().port, join(tls, 'ca.crt'))) === USER.name, 'A1-signed-in-to-tynn');
    check(await reattach(), 'A2-reattached');
    const first = await start();
    check(works(first, 1) && tynn.agents.length === 1, 'A3-control-its-first-start-has-tynns-tools', first);

    // B. UNMOUNT, REATTACH
    check(await takeOff('unmount', FIRST, '1-unmount'), 'B1-unmounted');
    check(await onDisk(FIRST), 'B2-it-is-on-disk-only');
    await shot('2-on-disk-only');
    check(await reattach(), 'B3-reattached');
    const back = await start();
    check(works(back, 2), 'B4-its-start-has-tynns-tools', back);
    await shot('3-reattached-with-its-tools');
    const next = await start(FIRST, true);
    check(works(next, 2) && tynn.minted === 2, 'B5-its-next-start-has-the-same-key', { ...next, minted: tynn.minted });

    // C. THE WORKSPACE REMOVED AND ADDED
    await go(`genie://workspace/${FIRST}`);
    await click('[data-action="remove-workspace"]', 'Remove from Genie');
    await waitFor('its confirm', () => there('[data-action="confirm-remove"]'));
    await shot('4-remove-workspace');
    await click('[data-action="confirm-remove"]', 'the confirm');
    check(Boolean(await waitFor('the workspace to be gone', async () => !record() && !readFileSync(join(runtime, 'workspaces.json'), 'utf8').includes(`"${FIRST}"`), 60_000)), 'C1-the-workspace-is-removed');
    check(await openFolder(FIRST), 'C2-its-folder-opened-again-offers-the-agent');
    await shot('5-added-again');
    check(await adopt(FIRST), 'C3-adopted');
    const added = await start();
    check(works(added, 3), 'C4-its-start-has-tynns-tools', added);
    await shot('6-added-again-with-its-tools');

    // D. DELETED, AND MADE AGAIN
    check(await takeOff('delete', FIRST, '7-delete'), 'D1-deleted');
    await go(`genie://workspace/${FIRST}?view=settings`);
    await click('[data-ws-card="agents"] [data-action="add-agent"]', 'Add agent');
    await waitFor('the form', () => there('[data-new-agent] [data-new-agent-field="name"]'));
    await type('[data-new-agent-field="name"]', 'atlas');
    await type('[data-new-agent-field="purpose"]', 'Keeps the maps.');
    await ev(() => { const s = document.querySelector('[data-new-agent-field="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'codex'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; });
    await shot('8-made-again');
    await click('[data-new-agent] [data-action="create-agent"]', 'Create agent');
    check(Boolean(await waitFor('the agent to be registered', async () => record())), 'D2-created-with-the-same-name');
    await sleep(1500);
    const made = await start();
    check(works(made, 4), 'D3-its-start-has-tynns-tools', made);
    await shot('9-made-again-with-its-tools');

    // E. TWO THAT ARE BOTH HERE
    check(await openFolder(SECOND) && await adopt(SECOND), 'E1-a-second-checkout-with-its-own-atlas');
    const twin = await start(SECOND);
    check(twin.given === 'none' && tynn.minted === 4 && /Another agent on this computer already uses this agent’s place in Tynn/.test(twin.said ?? '') && !/Resolve it in Tynn/.test(twin.said ?? ''), 'E2-it-is-refused-and-told-what-to-do-in-genie', twin);
    await shot('10-both-here');
    // The line is cut in the stream: a click on it opens the whole of it.
    const opened = await ev(() => { const row = [...document.querySelectorAll('[data-stream-row]')].find((r) => r.innerText.includes('Tynn unavailable')); row?.click(); return Boolean(row); });
    await sleep(800);
    const whole = await ev(() => document.querySelector('[data-stream-row][aria-expanded="true"]')?.innerText ?? null);
    check(opened && /Unmount the one you do not need/.test(whole ?? ''), 'E2b-a-click-shows-the-whole-of-it', whole);
    await shot('10b-the-whole-notice');
    check(await takeOff('unmount', FIRST), 'E3-done-as-it-says-the-first-is-unmounted');
    await agentPage(SECOND);
    const freed = await start(SECOND, true);
    check(works(freed, 5), 'E4-the-second-has-tynns-tools', freed);
    await shot('11-the-second-has-its-tools');

    // F. WHAT IS KEPT
    check(tynn.agents.length === 1 && tynn.agents[0].tokens.length === 5, 'F1-one-agent-in-tynn', { agents: tynn.agents.length, keys: tynn.agents[0].tokens.length });
    const kept = vault();
    check(kept.filter((r) => r.state === 'owed').length === 4 && kept.filter((r) => r.state === 'ready').length === 1 && kept.every((r) => r.publicId && r.userId === USER.id && r.projectId === PROJECT), 'F2-each-old-key-is-on-record-as-owed', kept.map((r) => r.state));
    const files = [vaultFile, ...[FIRST, SECOND].map((id) => join(folderOf(id), 'project.json')), join(genieHome, 'logs', 'genie-host.log')];
    check(files.every((f) => !/rpk_/.test(readFileSync(f, 'utf8'))), 'F3-no-key-in-a-file');
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
    try { await shot('failure'); } catch { /* no window */ }
}
await finish();
