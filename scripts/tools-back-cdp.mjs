#!/usr/bin/env node
/**
 * AN AGENT WHOSE TOOL SERVER SAID "TOO MANY REQUESTS" (Tynn #1483), in the real app with a stand-in Claude Code
 * (scripts/usage-on-switch-stub-claude.mjs) and Tynn as a small fake over real TLS, as scripts/agent-key-renew-cdp.mjs has it. Test
 * machines only, never a desktop:
 *
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tools-back-cdp.mjs [out-dir]
 *
 * T1  atlas begins a long piece of work and reports that tynn failed; the fake answers its MCP address with 429 and a time. The chat says until
 *     when, and that the turn is not cut (shot 01). Genie asked once, with the key atlas was given.
 * T2  the time is over and the server answers: asked again, not before; atlas is still at its call, in the same process.
 * T3  the turn ends: one new process on the same conversation, and nothing was sent to it.
 * T4  the next message is answered there, once, and the chat says that the tools are there again, in the place of the line before (shot 02).
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
if (process.platform === 'win32') { console.error('refused: Linux test VMs only (the keychain is a throwaway Secret Service)'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'tools-back'));
const PORT = Number(process.env.TOOLS_BACK_CDP_PORT ?? 9387);
const WIDTH = 1280;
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
const proof = { checks: [], shots: [] };
const check = (ok, name, detail = '') => {
    const words = typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log(`### tools-back ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

const root = mkdtempSync(join(tmpdir(), 'tools-back-'));
const home = join(root, 'home'), data = join(root, 'user-data'), genieHome = join(home, '.genie'), runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project'), stubDir = join(root, 'stub'), stub = join(stubDir, 'claude.mjs'), chats = join(home, '.claude', 'projects', '-sample-project');
for (const d of [runtime, data, join(workspacePath, '.agents', 'atlas'), stubDir, chats, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
writeFileSync(join(workspacePath, '.agents', 'atlas', 'AGENT.md'), '# atlas\n');
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Test agent.', provider: 'claude' } } }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
copyFileSync(join(ROOT, 'scripts', 'usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

const HOLD_MS = 75_000, RETRY_S = 30, THREAD = '5b0c6a1e-84d2-4c3f-9e7a-1084aaaa0001';
/** What the stand-in reports of its servers from now on. */
const reports = (tynnStatus) => writeFileSync(join(stubDir, 'status.json'), JSON.stringify({ '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { seven_day: 0.12 }, delayMs: 300, holdMs: HOLD_MS, servers: [{ name: 'genie', status: 'connected' }, { name: 'tynn', status: tynnStatus }] } }));
reports('failed');
writeFileSync(join(chats, `${THREAD}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: THREAD })}\n`);
const lines = (name) => { try { return readFileSync(join(stubDir, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const runs = () => lines('calls.jsonl').filter((c) => !c.probe && c.args.includes('--print'));

// THE FAKE TYNN: it registers the agent and makes its key; its MCP address says "too many requests" while `full`.
const tynn = { agents: [], minted: 0, full: true, asked: [], log: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
function tynnAnswers(req, res) {
    let sent = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const url = new URL(req.url ?? '/', 'https://tynn.ai');
        const path = url.pathname;
        let body = null;
        try { body = sent ? JSON.parse(sent) : null; } catch { body = null; }
        const reply = (status, answer) => { tynn.log.push(`${req.method} ${path}${url.search} ${status}`); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (path === '/api/meta') return reply(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (path === '/mcp/tynn') {
            tynn.asked.push({ at: Date.now(), full: tynn.full, mine: req.headers.authorization === `Bearer ${KEY(1)}`, method: body?.method });
            if (tynn.full) res.setHeader('Retry-After', String(RETRY_S));
            return tynn.full ? reply(429, { error: 'rate_limit_exceeded', retry_after: RETRY_S }) : reply(200, { jsonrpc: '2.0', id: body?.id, result: {} });
        }
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        const base = `/api/v1/projects/${PROJECT}`;
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === `${base}/agents` && req.method === 'GET') return reply(200, { project_id: PROJECT, agents: tynn.agents });
        if (path === `${base}/agents` && req.method === 'POST') {
            const row = { id: `remote-${body?.name}`, name: body?.name, external_id: body?.external_id, status: 'active', config: body?.config ?? null, tokens: [] };
            tynn.agents.push(row);
            return reply(201, { created: true, agent: row });
        }
        const one = tynn.agents.find((a) => path === `${base}/agents/${a.id}`);
        if (one && req.method === 'PATCH') { one.config = body?.config; return reply(200, { agent: one }); }
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const agent = tynn.agents.find((a) => a.name === body?.agent_name);
            if (!agent) return reply(404, {});
            tynn.minted += 1;
            const n = tynn.minted;
            agent.tokens.push({ id: `key-${n}`, public_id: KEY(n).slice(4, 30), active: true, last_used_at: null });
            const answer = { token: KEY(n), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' };
            return reply(200, answer);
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
        try { const v = typeof read === 'string' ? await ev(read) : await read(); if (v) return v; } catch { /* no document yet */ }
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
    const gone = await endApp();
    if (!gone) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    proof.requests = tynn.log;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        console.log(`--- Tynn was asked: ${[...new Set(tynn.log)].join(' | ').slice(0, 2000)}`);
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').filter((l) => /tynn|agent/i.test(l)).slice(-40)) console.log(line.slice(0, 260)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### tools-back=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-14-min-cap'); void finish(); }, 14 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        USERPROFILE: home, GENIE2_CLAUDE_BINARY: stub, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, SSL_CERT_FILE: caFile,
    };
    for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[name];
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

const record = () => { try { return JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')).find((a) => a.name === 'atlas' && a.workspaceId === WORKSPACE) ?? null; } catch { return null; } };
const say1 = (words) => ev(async (agent, text) => { await (window.genieTest ?? window.genie).prompt(agent, text); return true; }, record().id, words);
/** Whether its chat shows a turn. Its answer there is what was streamed ("working"), never the whole message at the end. */
const busy = () => ev(() => document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-busy') ?? null);
const chat = () => ev(() => document.querySelector('[data-chat="pinned"]')?.innerText ?? '');
const saidTo = (words) => lines('said.jsonl').filter((s) => s.text.includes(words));

try {
    // A CA and a leaf for tynn.ai, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Tools Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const tunnels = [];
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        tunnels.push(req.url ?? '');
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    proxyPort = proxy.address().port;

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    check((await launch('a')) === USER.name, 'T0a-signed-in-to-tynn');
    await ev((ws) => { window.location.hash = `#genie://workspace/${ws}?view=settings`; return true; }, WORKSPACE);
    await waitFor('the agents on disk', `Boolean(document.querySelector('[data-ws-card="agents"] [data-imported-agent]'))`, 45_000);
    await ev(`document.querySelector('[data-action="mount-agent"][data-agent="atlas"]')?.click(); true`);
    check(Boolean(await waitFor('atlas', async () => record())), 'T0b-atlas-is-mounted');
    await ev((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, record().id);

    // T1
    await say1('T1483 a long piece of work');
    const line = await waitFor('the line', async () => /The tools of tynn are not there yet: too many requests\. Genie connects again at \d{1,2}:\d\d\s[AP]M, after this turn, or in 5 minutes between two steps\./.exec(await chat())?.[0], 60_000);
    check(Boolean(line), 'T1a-the-chat-says-until-when-and-that-the-turn-is-not-cut', line ?? (await chat()).slice(-600));
    const [first] = tynn.asked;
    check(tynn.asked.length === 1 && first.mine && first.method === 'initialize', 'T1b-asked-once-with-the-key-of-atlas', tynn.asked);
    await shot('01-not-there-yet');

    // T2
    await sleep(8_000);
    check(tynn.asked.length === 1, 'T2a-not-asked-while-the-wait-runs', tynn.asked.length);
    tynn.full = false;
    reports('connected');
    check(Boolean(await waitFor('the second request', async () => tynn.asked.length === 2, 45_000)) && tynn.asked[1].at - first.at >= RETRY_S * 1_000, 'T2b-asked-again-after-that-time', tynn.asked.map((a) => a.at - first.at));
    await sleep(6_000);
    check(runs().length === 1 && (await busy()) === 'true', 'T2c-its-turn-goes-on-in-the-same-process', runs().length);

    // T3
    check(Boolean(await waitFor('the turn to end', async () => (await busy()) === 'false', 90_000)), 'T3a-the-turn-ended-by-itself');
    const again = await waitFor('the new process', async () => runs().length === 2, 60_000);
    await sleep(5_000);
    check(Boolean(again) && runs().length === 2 && runs()[1].args.includes(THREAD) && lines('said.jsonl').length === 1, 'T3b-one-new-process-on-the-same-conversation-and-nothing-was-sent-to-it', { runs: runs().map((r) => r.args.filter((x) => x === '--resume' || x === THREAD)), said: lines('said.jsonl').length });

    // T4
    await say1('T1483 the next thing');
    await waitFor('the answer', async () => saidTo('T1483 the next thing').length > 0 && (await busy()) === 'false' && (await chat()).split('working').length >= 3, 60_000);
    await sleep(3_000);
    const all = await chat();
    check(saidTo('T1483 the next thing').length === 1 && all.split('The tools of tynn are there again.').length === 2 && !all.includes('are not there yet') && !all.includes('came up without') && runs().length === 2 && tynn.asked.length === 2, 'T4-the-next-message-once-and-no-more-of-it', { said: lines('said.jsonl').length, runs: runs().length, asked: tynn.asked.length });
    await shot('02-back');
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
    try { await shot('failure'); } catch { /* gone */ }
}
await finish();
