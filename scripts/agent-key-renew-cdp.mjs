#!/usr/bin/env node
/**
 * AN AGENT'S TYNN KEY THAT NO LONGER WORKS (Tynn #1289), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/agent-key-renew-cdp.mjs [out-dir]
 *
 * It starts the app itself: a signed-in Tynn pairing (throwaway keyring), one workspace linked to a Tynn project, one agent on
 * the stub Codex, and Tynn as a small fake over real TLS (as mount-shared-agent-cdp.mjs does). The stub records the MCP servers
 * and the key it was really given at each start. All names and keys are test words.
 *
 * A. atlas starts and gets its key; Tynn then lists that key as revoked. Started again, and after Genie itself started again,
 *    it has no Tynn tools, its page says so with one button, its chat points at that button, and no key was made.
 * B. The button: it shows it is working, one key is made, and the agent's next session is given that key. The old one stays revoked.
 * C. Suspended, then archived in Tynn: the page says which, with no button, and no key is made.
 * D. The answer to a request is lost: the page says so. A click finds the key nobody used and does nothing with it; the button
 *    then says it revokes that one and makes a new one. A revoke Tynn refuses or does not answer: no key is asked for.
 * E. Two unused keys: a start only says so. F. The same page on a phone (a second browser of a phone's size and touch, paired
 *    with the PIN over this machine's loopback), whose button revokes both and makes one.
 *
 * Prints `### key-renew <check>=PASS|FAIL  detail`, then `### key-renew=PASS|FAIL`. Shots and proof.json in the out-dir.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'key-renew'));
const PORT = Number(process.env.KEY_RENEW_CDP_PORT ?? 9379);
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
    console.log(`### key-renew ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

const root = mkdtempSync(join(tmpdir(), 'key-renew-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
const NAMES = ['atlas'];
for (const name of NAMES) { mkdirSync(join(workspacePath, '.agents', name), { recursive: true }); writeFileSync(join(workspacePath, '.agents', name, 'AGENT.md'), `# ${name}\n`); }
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT }, agents: Object.fromEntries(NAMES.map((n) => [n, { purpose: 'Test agent.', provider: 'codex' }])) }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// THE FAKE TYNN: it registers the agent, makes keys, and can keep an answer to itself (`mint`: ok, slow, lost; `revoke`: ok, refused, lost before it was done).
const tynn = { agents: [], minted: 0, mint: 'ok', revoke: 'ok', revoked: [], log: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
const REVOKE_ONE = 'Revoke the unused key and make a new one';
const REVOKE_ALL = 'Revoke the unused keys and make a new one';
/** What each start of the stub was really given. */
const RECORD = join(tmpdir(), 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '', { mode: 0o600 });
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
        if (path === '/api/meta') return reply(200, { current: '2026-12-01', versions: [{ date: '2026-12-01', sunset: null }], min_genie: '2.0.0-beta.66' });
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
            if (tynn.mint === 'lost') { tynn.log.push(`POST ${path} (answer lost)`); req.socket.destroy(); return undefined; }
            if (tynn.mint === 'slow') { setTimeout(() => reply(200, answer), 4000); return undefined; }
            return reply(200, answer);
        }
        const token = req.method === 'DELETE' ? tynn.agents.flatMap((a) => a.tokens.map((t) => ({ t, at: `${base}/agents/${a.id}/tokens/${t.id}` }))).find((x) => x.at === path)?.t : undefined;
        if (token && tynn.revoke === 'lost') { tynn.log.push(`DELETE ${path} (answer lost)`); req.socket.destroy(); return undefined; }
        if (token && tynn.revoke === 'ok') { token.active = false; tynn.revoked.push(token.id); return reply(200, { token }); }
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
let phone = null;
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
    if (phone?.pid) { try { process.kill(-phone.pid, 'SIGKILL'); } catch { /* gone */ } }
    const gone = await endApp();
    if (!gone) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    proof.requests = tynn.log;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        console.log(`--- Tynn was asked: ${[...new Set(tynn.log)].join(' | ').slice(0, 2000)}`);
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').filter((l) => /tynn|agent/i.test(l)).slice(-40)) console.log(line.slice(0, 260)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(RECORD, { force: true }); } catch { /* gone */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### key-renew=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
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
        GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, SSL_CERT_FILE: caFile,
        PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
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

/** The agents as the host keeps them on disk. */
const records = () => { try { return JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')); } catch { return []; } };
const record = (name) => records().find((a) => a.name === name && a.workspaceId === WORKSPACE) ?? null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The workspace's Settings page, with its list of agents on disk read. */
async function openAgents() {
    await ev((ws) => { window.location.hash = `#genie://workspace/${ws}?view=settings`; return true; }, WORKSPACE);
    const read = await waitFor('the agents on disk', `Boolean(document.querySelector('[data-ws-card="agents"] [data-imported-agent]'))`, 45_000);
    await ev(`document.querySelector('[data-roster-on-disk]')?.scrollIntoView({ block: 'center' }); true`);
    return Boolean(read);
}
/** The Tynn key each start of the provider was given, oldest first; null = it started without its Tynn tools. */
const starts = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => { const t = JSON.parse(l).servers.tynn; return t && t.enabled ? t.bearer ?? t.headers?.Authorization?.replace('Bearer ', '') ?? 'no bearer' : null; });
const nth = (key) => (key === null ? 'none' : [1, 2, 3, 4, 5, 6].find((n) => KEY(n) === key) ?? 'another');
/** One more start of the provider, made by `act`: which of Tynn's keys it was given. */
async function nextStart(label, act) {
    const before = starts().length;
    await act();
    const came = await waitFor(label, async () => starts().length > before, 60_000);
    await sleep(1500);
    return came ? nth(starts().at(-1)) : 'no start';
}
const id = () => record('atlas').id;
const hello = () => ev(async (agent) => { await (window.genieTest ?? window.genie).prompt(agent, 'Say hello.'); return true; }, id());
/** A new session of the agent: it is ended, and a message starts it. */
const again = async () => { const answer = await ev((agent) => (window.genieTest ?? window.genie).agents.restart(agent, 'fresh'), id()); if (!answer?.ok) say(`NOTE restart: ${JSON.stringify(answer)}`); const n = starts().length; await sleep(6000); if (starts().length === n) await hello(); };
const page = () => ev((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, id());
/** The line on the agent's page: its state, words and buttons. */
const strip = () => ev(() => { const el = document.querySelector('[data-tynn-key]'); return el ? { state: el.getAttribute('data-tynn-key'), text: el.innerText.replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('button')].map((b) => ({ text: b.innerText.trim(), off: b.disabled })) } : null; });
const stripIs = (state) => waitFor(`the line to say ${state}`, async () => { const s = await strip(); return s?.state === state ? s : null; });
const press = () => ev(() => { const b = document.querySelector('[data-action="renew-tynn-key"]'); if (!b || b.disabled) return false; b.click(); return true; });
const cutOff = () => ev(() => [...document.querySelectorAll('[data-tynn-key], [data-tynn-key] *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').length);
const chat = () => ev(() => document.body.innerText);
const size = (width) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

try {
    // A CA and a leaf for tynn.ai, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Mount Test CA', organization: 'Genie Test', notBefore, notAfter });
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

    // The tailnet a phone comes in by: this machine's loopback, by a `tailscale` that reports it.
    mkdirSync(bin);
    writeFileSync(join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0\nexit 1\n`);
    chmodSync(join(bin, 'tailscale'), 0o755);

    // A. REVOKED
    check((await launch('a')) === USER.name, 'A1-signed-in-to-tynn');
    await openAgents();
    await ev(`document.querySelector('[data-action="reattach-agent"][data-agent="atlas"]')?.click(); true`);
    check(Boolean(await waitFor('atlas', async () => record('atlas'))), 'A2-atlas-is-mounted');
    const first = await nextStart('its first start', hello);
    check(first === 1 && tynn.minted === 1, 'A3-its-first-start-has-key-1', { given: first, minted: tynn.minted });
    await page();
    await sleep(1500);
    check((await strip()) === null, 'A4-nothing-is-said-while-the-key-works');
    const atlas = tynn.agents[0];
    atlas.tokens[0].active = false;
    atlas.tokens[0].last_used_at = '2026-12-01T00:00:00Z';
    const second = await nextStart('a start with the key revoked', again);
    const revoked = await stripIs('revoked');
    check(second === 'none' && revoked?.text.startsWith('This agent’s Tynn key on this computer no longer works') && same(revoked.buttons, [{ text: 'Make a new key', off: false }]), 'A5-the-page-says-so-with-one-button', { given: second, line: revoked });
    const words = await waitFor('the chat to say it', async () => (await chat()).includes('Press “Make a new key” on this agent’s page'), 15_000);
    check(Boolean(words) && !(await chat()).includes('Renew its key in Tynn'), 'A6-the-chat-points-at-that-button');
    await shot('1-revoked');
    await size(960);
    await shot('2-revoked-narrow');
    check((await cutOff()) === 0, 'A7-nothing-is-cut-at-960');
    await size(WIDTH);
    for (let i = 0; i < 2; i += 1) await nextStart('another start', again);
    await endApp();
    await launch('b');
    const after = await nextStart('a start after Genie started again', again);
    await page();
    check(after === 'none' && Boolean(await stripIs('revoked')) && tynn.minted === 1, 'A8-no-key-is-made-over-starts-and-a-restart-of-genie', { given: after, minted: tynn.minted, starts: starts().map(nth) });

    // B. THE CLICK
    tynn.mint = 'slow';
    const before = starts().length;
    check(await press(), 'B1-press');
    await sleep(800);
    const busy = await strip();
    check(busy?.buttons[0]?.off === true && busy.buttons[0].text.includes('Making a new key'), 'B2-it-shows-it-is-working', busy);
    await shot('3-making');
    const renewed = await stripIs('renewed');
    check(renewed?.text === 'New key made. This agent has its Tynn tools from its next session.' && tynn.minted === 2, 'B3-one-new-key', { line: renewed, minted: tynn.minted });
    await shot('4-made');
    tynn.mint = 'ok';
    const came = await waitFor('its next session', async () => starts().length > before, 45_000);
    const next = came ? nth(starts().at(-1)) : await nextStart('its next session', again);
    check(next === 2 && atlas.tokens[0].active === false && atlas.tokens[1].active === true && tynn.minted === 2, 'B4-its-next-session-has-the-new-key', { given: next, byItself: Boolean(came) });

    // C. PUT AWAY IN TYNN
    for (const [n, status] of [[5, 'suspended'], [6, 'archived']]) {
        atlas.status = status;
        const given = await nextStart(`a start while ${status}`, again);
        const line = await stripIs(status);
        check(given === 'none' && line?.text === `This agent is ${status} in Tynn, so it has no Tynn tools.` && line.buttons.length === 0 && tynn.minted === 2, `C-${status}-is-said-and-no-key-is-offered`, { given, line });
        await shot(`${n}-${status}`);
    }
    atlas.status = 'active';

    // D. THE ANSWER IS LOST
    atlas.tokens[1].active = false;
    atlas.tokens[1].last_used_at = '2026-12-02T00:00:00Z';
    await nextStart('a start with key 2 revoked', again);
    await stripIs('revoked');
    tynn.mint = 'lost';
    check(await press(), 'D1-press');
    const lost = await stripIs('unconfirmed');
    check(Boolean(lost?.text.includes('got no answer')) && tynn.minted === 3, 'D2-the-page-says-there-was-no-answer', { line: lost, minted: tynn.minted });
    await shot('7-no-answer');
    tynn.mint = 'ok';
    await waitFor('the button', async () => (await strip())?.buttons[0]?.off === false);
    await press();
    const found = await stripIs('unused-key');
    check(same(found?.buttons, [{ text: REVOKE_ONE, off: false }]) && tynn.minted === 3 && tynn.revoked.length === 0, 'D3-a-click-finds-the-unused-key-and-does-nothing-with-it', { line: found, minted: tynn.minted });
    await shot('8-unused-key');
    await size(960);
    await shot('9-unused-key-narrow');
    check((await cutOff()) === 0, 'D3b-nothing-is-cut-at-960');
    await size(WIDTH);
    tynn.revoke = 'refused';
    check(await press(), 'D4-press-its-button');
    const refused = await waitFor('the reason', async () => { const s = await strip(); return s?.text.includes('did not revoke') ? s : null; });
    check(refused?.buttons[0]?.text === REVOKE_ONE && tynn.minted === 3, 'D5-the-revoke-is-refused-no-key-is-asked-for', { line: refused, minted: tynn.minted });
    await shot('10-revoke-refused');
    tynn.revoke = 'lost';
    await press();
    const unanswered = await waitFor('the other reason', async () => { const s = await strip(); return s?.text.includes('gave no answer') ? s : null; }, 60_000);
    check(unanswered?.buttons[0]?.text === REVOKE_ONE && tynn.minted === 3, 'D6-the-revoke-gets-no-answer-no-key-is-asked-for', { line: unanswered, minted: tynn.minted });
    await shot('11-revoke-no-answer');
    tynn.revoke = 'ok';
    await press();
    check(Boolean((await stripIs('renewed'))?.text.startsWith('New key made.')) && tynn.minted === 4 && same(tynn.revoked, ['key-3']), 'D7-its-button-revokes-that-key-and-makes-one', { minted: tynn.minted, revoked: tynn.revoked });
    await shot('12-revoked-and-made');
    check(Boolean(await waitFor('its session with key 4', async () => nth(starts().at(-1)) === 4, 45_000)), 'D8-its-next-session-has-that-key', starts().map(nth).slice(-3));

    // E. SEVERAL, AND THE PHONE: the answer is lost at a start's own request, and another computer gets a key meanwhile.
    atlas.tokens[3].active = false;
    atlas.tokens[3].last_used_at = '2026-12-03T00:00:00Z';
    await nextStart('a start with key 4 revoked', again);
    await stripIs('revoked');
    tynn.mint = 'lost';
    await press();
    await stripIs('unconfirmed');
    tynn.mint = 'ok';
    atlas.tokens.push({ id: 'key-other', public_id: '01ARZ3NDEKTSV4RRFFQ69G5F0X', active: true, last_used_at: null });
    const given = await nextStart('a start with two unused keys', again);
    const several = await stripIs('unused-keys');
    check(given === 'none' && same(several?.buttons, [{ text: REVOKE_ALL, off: false }]) && !several.text.includes('could not be reached') && tynn.minted === 5 && tynn.revoked.length === 1, 'E1-a-start-says-there-are-several-and-does-nothing', { given, line: several, minted: tynn.minted, revoked: tynn.revoked });
    check(Boolean(await waitFor('the chat to name that button', async () => (await chat()).includes(`Press “${REVOKE_ALL}”`), 15_000)), 'E2-the-chat-names-that-button');
    await shot('13-unused-keys');

    const act = (action) => ev((a) => (window.genieTest ?? window.genie).features.act(a).then((d) => d.remote), action);
    await act({ kind: 'settings.set', key: 'remote_access', value: true });
    const listening = await waitFor('the host to listen', () => ev(`(window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote?.url ?? null)`));
    const pin = (await act({ kind: 'remote.issuePin' })).pin?.code;
    const address = `${String(listening).replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}`;
    const main = join(root, 'phone.cjs');
    writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
    const phoneLog = openSync(join(OUT, 'phone.log'), 'a');
    phone = spawn(require('electron'), [main, '--no-sandbox', `--remote-debugging-port=${PORT + 1}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: address }, stdio: ['ignore', phoneLog, phoneLog], detached: true });
    const target = await waitFor('the phone’s page', async () => (await (await fetch(`http://127.0.0.1:${PORT + 1}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')));
    if (!target) throw new Error('the phone never opened its page');
    const click = (selector) => waitFor(selector, () => ev((sel) => { const e = document.querySelector(sel); if (!e || e.disabled) return false; e.click(); return true; }, selector));
    check(await click('[data-action="allow-pair"]'), 'F1-the-person-allows-the-phone-in-genie');
    const desktop = cdp;
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await click(`[data-mobile-agent="${id()}"]`);
    const onPhone = await stripIs('unused-keys');
    check(same(onPhone?.buttons, [{ text: REVOKE_ALL, off: false }]), 'F2-the-phones-page-of-the-agent-has-the-line-and-the-button', onPhone);
    check((await cutOff()) === 0 && await ev(() => document.documentElement.scrollWidth <= window.innerWidth) === true, 'F3-nothing-is-wider-than-the-phone');
    check(await ev(() => (document.querySelector('[data-action="renew-tynn-key"]')?.getBoundingClientRect().height ?? 0) >= 44), 'F4-the-button-is-large-enough-to-touch');
    await shot('14-phone');
    check(await press(), 'F5-press-on-the-phone');
    check(Boolean((await stripIs('renewed'))?.text.startsWith('New key made.')) && tynn.minted === 6 && same(tynn.revoked, ['key-3', 'key-5', 'key-other']), 'F6-both-revoked-and-one-new-key', { minted: tynn.minted, revoked: tynn.revoked });
    await shot('15-phone-made');
    cdp.close();
    cdp = desktop;
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
}
await finish();
