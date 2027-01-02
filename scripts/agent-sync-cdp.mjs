#!/usr/bin/env node
/**
 * HOW AN AGENT'S SETTINGS STAND WITH TYNN (Tynn #1005), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/agent-sync-cdp.mjs [out-dir]
 *
 * It starts the app itself, as agent-key-renew-cdp.mjs does: a signed-in Tynn pairing (throwaway keyring), one workspace linked
 * to a Tynn project, one agent on the stub Codex, and Tynn over real TLS answered by the tests' own stand-in
 * (test/support/agent-tynn-stand-in.ts). All names and keys are test words. One picture for each state.
 *
 * A. synced. B. A change while Tynn does not answer waits, over a restart of Genie, and is counted once. C. Two people chose
 *    differently: both values, one button each; a narrower access is in use at once. D. May not change; archived; refused.
 * E. The same page on a phone. F. A list Genie cannot read is put aside by the person's click.
 *
 * Prints `### agent-sync <check>=PASS|FAIL  detail`, then `### agent-sync=PASS|FAIL`. Shots and proof.json in the out-dir.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'agent-sync'));
const PORT = Number(process.env.AGENT_SYNC_CDP_PORT ?? 9383);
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
    console.log(`### agent-sync ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

const root = mkdtempSync(join(tmpdir(), 'agent-sync-'));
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

// TYNN: the tests' stand-in, with revisions; what registers an agent and makes its key is answered here.
let tynn = null;
const asked = { minted: 0, slow: 0, log: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
function tynnAnswers(req, res) {
    let sent = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const path = new URL(req.url ?? '/', 'https://tynn.ai').pathname;
        let body;
        try { body = sent ? JSON.parse(sent) : undefined; } catch { body = undefined; }
        const reply = (status, answer) => { asked.log.push(`${req.method} ${path} ${status}`); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (path === '/api/meta') return reply(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        const base = `/api/v1/projects/${PROJECT}`;
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === `${base}/agents` && req.method === 'POST') return reply(201, { created: true, agent: tynn.add(body.name, body.config, { external_id: body.external_id }) });
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const agent = tynn.agents.find((a) => a.name === body?.agent_name);
            if (!agent) return reply(404, {});
            asked.minted += 1;
            agent.tokens.push({ id: `key-${asked.minted}`, public_id: KEY(asked.minted).slice(4, 30), active: true, last_used_at: null });
            return reply(200, { token: KEY(asked.minted), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        }
        if (path.startsWith(`${base}/agents`)) {
            const answer = () => tynn.tynn.request(path, { method: req.method, body }).then(async (r) => reply(r.status, await r.json()), () => { asked.log.push(`${req.method} ${path} (no answer)`); req.socket.destroy(); });
            if (req.method === 'PATCH' && asked.slow > 0) setTimeout(() => { void answer(); }, asked.slow); else void answer();
            return undefined;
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
    proof.requests = asked.log;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        console.log(`--- Tynn was asked: ${[...new Set(asked.log)].join(' | ').slice(0, 2000)}`);
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').filter((l) => /tynn|agent/i.test(l)).slice(-40)) console.log(line.slice(0, 260)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### agent-sync=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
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
const id = () => record('atlas').id;
const LIST = join(genieHome, 'agent-sync', 'changes.json');
const page = () => ev((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, id());
/** One of the bridge's own calls about the agent, as its settings page makes it. */
const set = async (method, value) => { const r = await ev((m, a, v) => (window.genieTest ?? window.genie).agents[m](a, v), method, id(), value); if (!r?.ok) say(`NOTE ${method}: ${JSON.stringify(r)}`); return r?.ok === true; };
/** What the page shows: the mark's state and words, each line, what stays here, and the buttons. */
const shown = () => ev(() => {
    const words = (el) => el.innerText.replace(/\s+/g, ' ').trim(), mark = document.querySelector('[data-surface="agent"] [data-tynn-state], [data-tynn-sync]'), strip = document.querySelector('[data-tynn-sync-strip]');
    return { state: mark?.getAttribute('data-tynn-state') ?? mark?.getAttribute('data-tynn-sync') ?? null, mark: mark?.title ?? null, warns: mark ? mark.querySelector('[data-tynn-warns]') !== null : null, lines: [...document.querySelectorAll('[data-sync-line]')].map(words), stays: [...document.querySelectorAll('[data-sync-stays]')].map(words), buttons: strip ? [...strip.querySelectorAll('button')].map(words) : [] };
});
const stands = (state, ms = 30_000) => waitFor(`the mark to say ${state}`, async () => { const s = await shown(); return s.state === state ? s : null; }, ms);
const press = (what, key) => ev((w, k) => { const b = document.querySelector(k ? `[data-sync-line="${k}"] [data-action="${w}"]` : `[data-action="${w}"]`); if (!b || b.disabled) return false; b.click(); return true; }, what, key ?? null);
const cutOff = () => ev(() => [...document.querySelectorAll('[data-tynn-sync-strip], [data-tynn-sync-strip] *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').length);
const size = (width) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
/** The bar with the agent's name and its menu, which has the mark: is the whole name in sight, and does nothing lie over anything else? */
const bar = () => ev(() => {
    const top = document.querySelector('[data-surface="agent"] [data-top-bar]') ?? document.querySelector('[data-top-bar]');
    const strip = top.querySelector('[data-bar-tabs]').getBoundingClientRect(), tab = top.querySelector('[data-bar-tabs] [aria-selected="true"]');
    const t = tab.getBoundingClientRect(), m = top.querySelector('[data-tynn-state]').getBoundingClientRect();
    return { name: tab.innerText.trim(), nameSeen: t.left >= strip.left - 1 && t.right <= strip.right + 1, markSeen: m.left >= 0 && m.right <= innerWidth && m.width > 0, over: strip.right > m.left + 1 && strip.bottom > m.top + 1, height: Math.round(top.getBoundingClientRect().height) };
});
const barIsWell = (b) => /atlas/.test(b.name) && b.nameSeen && b.markSeen && !b.over;
/** What the agent is for stands in its workspace's project.json. */
const purpose = (said) => { const file = join(workspacePath, 'project.json'), json = JSON.parse(readFileSync(file, 'utf8')); json.agents.atlas = { ...json.agents.atlas, purpose: said }; writeFileSync(file, JSON.stringify(json, null, 2)); };
const remote = () => tynn.agents[0];
const made = () => tynn.revisionsOf(remote().id);
const quiet = async (state) => { const s = await stands(state); return s !== null && s.lines.length === 0 && s.buttons.length === 0; };
/** Both sides change a setting while neither hears of the other. */
async function differ(method, mine, theirs) { tynn.state.down = true; await set(method, mine); await stands('waiting'); tynn.elsewhere(remote(), theirs); tynn.state.down = false; }

try {
    const standIn = join(root, 'stand-in.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'test/support/agent-tynn-stand-in.ts')], bundle: true, platform: 'node', format: 'esm', outfile: standIn, logLevel: 'silent' });
    tynn = (await import(pathToFileURL(standIn).href)).agentTynn(PROJECT);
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

    // The tailnet a phone comes in by: this machine's loopback, by a `tailscale` that reports it.
    mkdirSync(bin);
    writeFileSync(join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0\nexit 1\n`);
    chmodSync(join(bin, 'tailscale'), 0o755);

    // A. SYNCED
    check((await launch('a')) === USER.name, 'A1-signed-in-to-tynn');
    await openAgents();
    await ev(`document.querySelector('[data-action="mount-agent"][data-agent="atlas"]')?.click(); true`);
    check(Boolean(await waitFor('atlas', async () => record('atlas'))), 'A2-atlas-is-mounted');
    await ev(async (agent) => { await (window.genieTest ?? window.genie).prompt(agent, 'Say hello.'); return true; }, id());
    await page();
    const synced = await stands('synced', 60_000);
    check(synced?.mark === 'Everything for this agent' && synced.warns === false && synced.lines.length === 0 && remote()?.name === 'atlas', 'A3-synced-asks-for-nothing', synced ?? await shown());
    await shot('1-synced');
    await ev(() => { document.querySelector('[data-surface="agent"] [data-action="agent-more"]').click(); return true; });
    const inMenu = await waitFor('the menu', () => ev(() => document.querySelector('[data-menu-head] [data-tynn-sync-line]')?.textContent ?? null), 10_000);
    check(inMenu === 'Tynn has this agent’s settings.', 'A3b-its-menu-says-it-whole', inMenu);
    await shot('1b-synced-the-menu');
    await ev(() => { document.querySelector('[data-surface="agent"] [data-action="agent-more"]').click(); return true; });
    await ev((agent) => (window.genieTest ?? window.genie).stopAgent(agent).then(() => true), id());
    await sleep(2000);

    // B. WAITING, over a restart of Genie
    tynn.state.down = true;
    const before = made();
    check(await set('setMode', 'automated') && Boolean(await stands('waiting')), 'B1-a-change-tynn-does-not-hear-waits', await shown());
    await shot('2-waiting');
    await endApp();
    await launch('b');
    await page();
    check(Boolean(await stands('waiting')) && made() === before, 'B2-it-still-waits-after-genie-started-again');
    tynn.state.down = false;
    check(Boolean(await stands('synced', 200_000)) && made() === before + 1 && remote().config.mode === 'automated', 'B3-it-goes-by-itself-and-counts-once', { changes: made() - before, mode: remote().config.mode });

    // C. TWO PEOPLE CHOSE DIFFERENTLY
    await differ('setModel', 'model-of-mine', { model: 'model-of-theirs' });
    check(await set('setAccessScope', 'all'), 'C1-another-change-goes-at-once');
    const clash = await stands('clash');
    check(clash?.lines.length === 1 && /model-of-mine.*model-of-theirs/.test(clash.lines[0]) && same(clash.buttons, ['Use mine', 'Use Tynn’s']), 'C2-both-values-and-a-button-for-each', clash);
    // The two differ as soon as Genie has looked; what else changed is sent after that.
    await waitFor('the other change to be in Tynn', () => remote().config.access_scope === 'all');
    check(remote().config.model === 'model-of-theirs' && record('atlas').model === 'model-of-mine' && remote().config.access_scope === 'all', 'C3-nothing-was-overwritten-and-the-rest-went', { tynn: remote().config, here: record('atlas').model });
    const wide = await bar();
    say(`the bar at ${WIDTH}: ${JSON.stringify(wide)}`);
    check(barIsWell(wide), 'C3b-the-name-and-the-mark-are-in-sight-at-1280', wide);
    await shot('3-differs');
    await size(960);
    await sleep(700);
    const narrow = await bar();
    say(`the bar at 960: ${JSON.stringify(narrow)}`);
    check(barIsWell(narrow), 'C3c-and-at-960', narrow);
    await shot('4-differs-narrow');
    check((await cutOff()) === 0, 'C4-nothing-is-cut-at-960');
    await size(WIDTH);
    check(await press('sync-tynn', 'model') && await quiet('synced') && record('atlas').model === 'model-of-theirs', 'C5-use-tynns', { here: record('atlas').model });
    await differ('setModel', 'model-of-mine', { model: 'model-of-theirs-2' });
    await set('setMode', 'manual');
    await stands('clash');
    // Only the press is on its way below.
    await waitFor('the mode to be in Tynn', () => remote().config.mode === 'manual');
    asked.slow = 4000;
    await press('sync-mine', 'model');
    await sleep(600);
    const busy = await shown();
    check(busy.state === 'waiting' && busy.lines.length === 0 && remote().config.model === 'model-of-theirs-2', 'C6-use-mine-shows-at-once-and-is-on-its-way', busy);
    await shot('5-use-mine-on-its-way');
    check(await quiet('synced') && remote().config.model === 'model-of-mine', 'C7-use-mine', { tynn: remote().config.model });
    asked.slow = 0;
    // The same press while another change is still being sent: it waits behind that one, and its button says so at once.
    await differ('setModel', 'model-of-mine-2', { model: 'model-of-theirs-2b' });
    asked.slow = 4000;
    await set('setMode', 'automated');
    await stands('clash');
    const pressed = await press('sync-mine', 'model');
    await sleep(300);
    const works = await ev(() => document.querySelector('[data-sync-line="model"] [data-action="sync-mine"]')?.getAttribute('aria-busy') ?? null);
    const first = remote().config;
    check(pressed && works === 'true' && first.mode === 'manual' && first.model === 'model-of-theirs-2b', 'C7b-use-mine-shows-at-once-behind-another-change', { pressed, works, mode: first.mode, model: first.model });
    await shot('5b-use-mine-behind-another-change');
    check(await quiet('synced') && remote().config.model === 'model-of-mine-2' && remote().config.mode === 'automated', 'C7c-and-both-are-in-tynn', { mode: remote().config.mode, model: remote().config.model });
    asked.slow = 0;
    await set('setMode', 'manual');
    await waitFor('the mode to be in Tynn again', () => remote().config.mode === 'manual');
    await differ('setAccessScope', 'self', { access_scope: 'none' });
    await set('setAutoApprove', true);
    // Once the page says Tynn's is in use, it is: looked at right then.
    const narrower = await waitFor('Tynn’s narrower one to be in use', async () => { const s = await shown(); return s.state === 'clash' && /Tynn [(]in use now[)]/.test(s.lines[0] ?? '') ? s : null; });
    check(narrower !== null && record('atlas').accessScope === 'none', 'C8-a-narrower-access-is-in-use-at-once', { here: record('atlas').accessScope, narrower });
    await shot('6-narrower-in-use');
    check(await press('sync-mine', 'access_scope') && await quiet('synced') && record('atlas').accessScope === 'self' && remote().config.access_scope === 'self', 'C9-and-the-persons-own-comes-back-with-one-click', { here: record('atlas').accessScope, tynn: remote().config.access_scope });

    // Tynn has none, and an agent here must have one: only its own can be used.
    purpose('Keeps the maps.');
    await set('setMode', 'automated');
    check(Boolean(await waitFor('what it is for in Tynn', async () => remote().purpose?.description === 'Keeps the maps.')) && await quiet('synced'), 'C10-what-it-is-for-goes-to-tynn', remote().purpose);
    tynn.state.down = true;
    purpose('Keeps the sea charts.');
    await set('setMode', 'manual');
    await stands('waiting');
    tynn.elsewhere(remote(), {}, { purpose: null });
    tynn.state.down = false;
    const none = await stands('clash');
    check(none?.lines.length === 1 && /Keeps the sea charts/.test(none.lines[0]) && none.lines[0].includes('It cannot be empty here.') && same(none.buttons, ['Use mine']), 'C11-an-empty-one-is-not-offered', none);
    await shot('6b-cannot-be-empty');
    check(await press('sync-mine', 'purpose') && await quiet('synced') && remote().purpose?.description === 'Keeps the sea charts.', 'C12-and-mine-goes', remote().purpose);

    // D. MAY NOT CHANGE, ARCHIVED, REFUSED
    tynn.state.maintainer = false;
    await set('setMode', 'automated');
    check(await quiet('not-allowed'), 'D1-may-not-change-is-said', await shown());
    await shot('7-may-not-change');
    // The dot at the menu has its words: on hover, for a screen reader, and first in the menu, with what to do.
    const said = await ev(() => { const b = document.querySelector('[data-surface="agent"] [data-action="agent-more"]'); b.click(); return { title: b.title, label: b.getAttribute('aria-label'), dot: b.querySelector('[data-tynn-warns]') !== null }; });
    const line = await waitFor('the menu', () => ev(() => { const el = document.querySelector('[data-menu-head]')?.firstElementChild; return el ? { is: el.getAttribute('data-tynn-sync-line'), words: el.textContent } : null; }), 10_000);
    check(said.dot && [said.title, said.label, line?.words ?? ''].every((words) => /Sign in to Tynn with an account that may change them/.test(words)) && line?.is === 'not-allowed', 'D1b-the-dot-has-its-words-and-what-to-do', { said, line });
    await shot('7b-may-not-change-the-menu');
    await ev(() => { document.querySelector('[data-surface="agent"] [data-action="agent-more"]').click(); return true; });
    tynn.state.maintainer = true;
    await set('setAutoApprove', false);
    check(await quiet('synced') && remote().config.mode === 'automated', 'D2-and-goes-once-it-may', remote().config);
    tynn.elsewhere(remote(), {}, { status: 'archived' });
    await set('setMode', 'manual');
    check(await quiet('archived'), 'D3-archived-in-tynn-is-said', await shown());
    await shot('8-archived');
    tynn.elsewhere(remote(), {}, { status: 'active' });
    await set('setAutoApprove', true);
    check(await quiet('synced') && remote().config.mode === 'manual', 'D4-the-kept-change-goes-once-it-is-back', remote().config);
    await set('setModel', 'REFUSE-ME');
    const refused = await stands('refused');
    check(refused?.stays.length === 1 && refused.stays[0].includes('stays on this computer') && refused.buttons.length === 0, 'D5-a-refused-setting-is-named', refused);
    await shot('9-refused');
    await set('setModel', 'model-of-mine');
    check(await quiet('synced'), 'D6-and-goes-once-it-is-changed', await shown());

    // E. ON A PHONE
    await differ('setModel', 'model-of-mine-3', { model: 'model-of-theirs-3' });
    await set('setMode', 'automated');
    await stands('clash');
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
    check(await click('[data-action="allow-pair"]'), 'E1-the-person-allows-the-phone-in-genie');
    const desktop = cdp;
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await click(`[data-mobile-agent="${id()}"]`);
    const onPhone = await stands('clash');
    check(onPhone?.lines.length === 1 && same(onPhone.buttons, ['Use mine', 'Use Tynn’s']), 'E2-the-phones-page-has-the-mark-and-the-line', onPhone);
    check((await cutOff()) === 0 && await ev(() => document.documentElement.scrollWidth <= window.innerWidth) === true, 'E3-nothing-is-wider-than-the-phone');
    check(await ev(() => [...document.querySelectorAll('[data-sync-line] button')].every((b) => b.getBoundingClientRect().height >= 44)), 'E4-the-buttons-are-large-enough-to-touch');
    await shot('10-phone');
    check(await press('sync-tynn', 'model') && await quiet('synced') && record('atlas').model === 'model-of-theirs-3', 'E5-a-press-on-the-phone', { here: record('atlas').model });
    cdp.close();
    cdp = desktop;

    // F. GENIE CANNOT READ ITS LIST
    await endApp();
    writeFileSync(LIST, '{ not a list', { mode: 0o600 });
    await launch('c');
    await page();
    const unreadable = await stands('unreadable');
    check(same(unreadable?.buttons, ['Start a new list']) && readFileSync(LIST, 'utf8') === '{ not a list', 'F1-it-is-said-and-the-file-is-left', unreadable);
    await shot('11-list-unreadable');
    check(await press('sync-anew') && await quiet('synced'), 'F2-one-click-begins-a-new-one', await shown());
    const aside = readdirSync(genieHome).filter((n) => n.startsWith('agent-sync.json.corrupt-'));
    check(aside.length === 1 && readFileSync(join(genieHome, aside[0]), 'utf8') === '{ not a list', 'F3-the-old-one-is-put-aside', aside);
    await endApp();
    await launch('d');
    await page();
    check(await quiet('synced'), 'F3b-and-the-new-list-is-read-after-another-start', await shown());
    check(!/rpk_|gpk_/.test(readFileSync(LIST, 'utf8')) && (statSync(LIST).mode & 0o077) === 0, 'F4-the-list-holds-no-key-and-is-the-persons-alone');
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
}
await finish();
