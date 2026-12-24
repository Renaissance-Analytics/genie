#!/usr/bin/env node
/**
 * MOUNTING A SHARED AGENT NAMES WHAT IT MAY DO MORE HERE (Tynn #1274), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/mount-shared-agent-cdp.mjs [out-dir]
 *
 * It starts the app itself: a signed-in Tynn pairing (throwaway keyring), one workspace with four agents on disk (atlas,
 * bolt, cleo, drew) linked to a Tynn project, and Tynn as a small fake over real TLS (as tynn-tab-cdp.mjs does). Tynn holds
 * atlas and bolt working without asking and open to every workspace, cleo with ordinary settings, and no drew. A second
 * person maintains the project too. The agents run the stub Codex. All names and keys are test words.
 *
 * A. The workspace's agents: the line is on atlas and bolt only. "Reattach with these settings" gives atlas both, at once;
 *    "Reattach" mounts bolt with this machine's own. Both start and get their Tynn key, and keep what they have.
 * B. bolt's mode is changed here: Tynn gets that change and its other settings stay as they were.
 * C. Genie starts again: both keep what they have, and nothing asks.
 * D. The person is the project's only maintainer: cleo and drew are left, Tynn now holds cleo wide, and there is no line;
 *    mounted and started, cleo has Tynn's settings.
 *
 * Prints `### mount-shared <check>=PASS|FAIL  detail`, then `### mount-shared=PASS|FAIL`. Shots and proof.json in the out-dir.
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'mount-shared'));
const PORT = Number(process.env.MOUNT_SHARED_CDP_PORT ?? 9378);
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
    console.log(`### mount-shared ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

const root = mkdtempSync(join(tmpdir(), 'mount-shared-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
const NAMES = ['atlas', 'bolt', 'cleo', 'drew'];
for (const name of NAMES) { mkdirSync(join(workspacePath, '.agents', name), { recursive: true }); writeFileSync(join(workspacePath, '.agents', name, 'AGENT.md'), `# ${name}\n`); }
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT }, agents: Object.fromEntries(NAMES.map((n) => [n, { purpose: 'Test agent.', provider: 'codex' }])) }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// THE FAKE TYNN: three shared agents another machine registered, and who maintains the project.
const WIDE = { provider: 'codex', permissions: ['all'], mode: 'manual', auto_approve: true, access_scope: 'all' };
const shared = (n, config) => ({ id: `remote-${n}`, name: n, external_id: `agent_elsewhere_${n}`, status: 'active', config, tokens: [] });
const tynn = {
    members: [{ id: USER.id, role: 'owner' }, { id: 'vm-user-2', role: 'maintainer' }],
    agents: [shared('atlas', { ...WIDE }), shared('bolt', { ...WIDE }), shared('cleo', { ...WIDE, auto_approve: false, access_scope: 'self' })],
    patches: [], minted: 0, log: [],
};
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
        if (path === `${base}/home`) return reply(200, { project_id: PROJECT, section: 'details', dashboard: null, details: { identity: { owner_type: 'User' }, members: tynn.members } });
        const one = tynn.agents.find((a) => path === `${base}/agents/${a.id}`);
        if (one && req.method === 'PATCH') { tynn.patches.push({ name: one.name, config: body?.config }); one.config = body?.config; return reply(200, { agent: one }); }
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const agent = tynn.agents.find((a) => a.name === body?.agent_name);
            if (!agent) return reply(404, {});
            tynn.minted += 1;
            const publicId = `01ARZ3NDEKTSV4RRFFQ69G5F0${tynn.minted}`;
            agent.tokens.push({ id: `key-${tynn.minted}`, public_id: publicId, active: true });
            return reply(200, { token: `rpk_${publicId}.${'cd'.repeat(32)}`, agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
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
    proof.patches = tynn.patches;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        console.log(`--- Tynn was asked: ${[...new Set(tynn.log)].join(' | ').slice(0, 2000)}`);
        try { for (const line of readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n').filter((l) => /tynn|agent/i.test(l)).slice(-40)) console.log(line.slice(0, 260)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### mount-shared=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-9-min-cap'); void finish(); }, 9 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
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

/** The agents as the host keeps them on disk. */
const records = () => { try { return JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')); } catch { return []; } };
const record = (name) => records().find((a) => a.name === name && a.workspaceId === WORKSPACE) ?? null;
const has = (name) => { const r = record(name); return r ? { autoApprove: r.autoApprove === true, accessScope: r.accessScope, kept: r.sharedKept ?? [] } : null; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The workspace's Settings page, with its list of agents on disk read. */
async function openAgents() {
    await ev((ws) => { window.location.hash = `#genie://workspace/${ws}?view=settings`; return true; }, WORKSPACE);
    const read = await waitFor('the agents on disk', `Boolean(document.querySelector('[data-ws-card="agents"] [data-imported-agent]'))`, 45_000);
    await ev(`document.querySelector('[data-roster-on-disk]')?.scrollIntoView({ block: 'center' }); true`);
    return Boolean(read);
}
/** Each row on disk: its name, its line (or null) and its buttons. */
const rows = () => ev(() => [...document.querySelectorAll('[data-roster-on-disk] [data-imported-agent]')].map((li) => ({
    name: li.getAttribute('data-imported-agent'),
    line: li.querySelector('[data-shared-settings] > span')?.textContent ?? null,
    buttons: [...li.querySelectorAll('button')].map((b) => (b.innerText ?? '').trim()),
})));
const press = (name, which) => ev((n, w) => {
    const b = [...document.querySelectorAll(w === 'with' ? '[data-with-shared]' : '[data-action="reattach-agent"]')].find((x) => x.getAttribute(w === 'with' ? 'data-with-shared' : 'data-agent') === n);
    if (!b || b.disabled) return false;
    b.click();
    return true;
}, name, which);
/** Send it one message, which starts it; it has its Tynn key once Tynn minted one more. */
async function start(name) {
    const before = tynn.minted;
    await ev(async (id) => { await (window.genieTest ?? window.genie).prompt(id, 'Say hello.'); return true; }, record(name).id);
    return Boolean(await waitFor(`${name} to get its Tynn key`, async () => tynn.minted > before && record(name)?.threadId, 60_000));
}
/** Nothing in the window asks about shared settings, outside the mount step. */
const asks = () => ev(() => [...document.querySelectorAll('[role="dialog"], [data-toast], [data-deck-item]')].filter((el) => /Shared in Tynn/.test(el.textContent ?? '')).length);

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

    // A. THE MOUNT STEP
    check((await launch('a')) === USER.name, 'A1-signed-in-to-tynn');
    check(await openAgents(), 'A2-the-agents-on-disk-are-listed');
    const line = 'Shared in Tynn: works without asking you first and takes messages from agents in every workspace.';
    const listed = await waitFor('the line', async () => { const r = await rows(); return r.some((x) => x.line) ? r : null; }) ?? await rows();
    check(same(listed.map((r) => [r.name, r.line]), [['atlas', line], ['bolt', line], ['cleo', null], ['drew', null]]), 'A3-the-line-is-on-the-two-agents-it-is-true-of', listed);
    check(same(listed[0]?.buttons, ['Reattach with these settings', 'Reattach']) && same(listed[2]?.buttons, ['Reattach']), 'A4-one-click-with-them-or-one-without', listed.map((r) => r.buttons));
    await shot('1-mount-step');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await ev(`document.querySelector('[data-roster-on-disk]')?.scrollIntoView({ block: 'center' }); true`);
    await shot('2-mount-step-narrow');
    const cut = await ev(() => [...document.querySelectorAll('[data-shared-settings], [data-shared-settings] *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').length);
    check(cut === 0, 'A5-nothing-of-the-line-is-cut-at-960', String(cut));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

    check(await press('atlas', 'with'), 'A6-press-reattach-with-these-settings');
    const taken = { autoApprove: true, accessScope: 'all', kept: [] };
    check(Boolean(await waitFor('atlas', async () => same(has('atlas'), taken))), 'A7-atlas-has-both-before-it-ever-starts', has('atlas'));
    await waitFor('bolt to be free', `Boolean([...document.querySelectorAll('[data-action="reattach-agent"]')].find((b) => b.getAttribute('data-agent') === 'bolt' && !b.disabled))`);
    check(await press('bolt', 'without'), 'A8-press-reattach');
    check(Boolean(await waitFor('bolt', async () => record('bolt'))) && same(has('bolt'), { autoApprove: false, accessScope: 'self', kept: [] }), 'A9-bolt-is-mounted-with-this-machines-own', has('bolt'));
    await waitFor('the list to be read again', async () => (await rows()).length === 2);
    await ev(`document.querySelector('[data-ws-card="agents"]')?.scrollIntoView({ block: 'center' }); true`);
    await shot('3-both-mounted');
    check(await start('atlas') && await start('bolt'), 'A10-both-start-and-get-their-tynn-key', `minted ${tynn.minted}`);
    const own = { autoApprove: false, accessScope: 'self', kept: ['autoApprove', 'accessScope'] };
    check(Boolean(await waitFor('bolt to have kept its own', async () => same(has('bolt'), own))) && same(has('atlas'), taken), 'A11-each-keeps-what-it-was-mounted-with', { atlas: has('atlas'), bolt: has('bolt') });
    check((await asks()) === 0, 'A12-nothing-asks-afterwards');

    // B. A CHANGE HERE LEAVES THE REST AS TYNN HAS IT
    tynn.patches.length = 0;
    await ev(async (id) => { await (window.genieTest ?? window.genie).agents.setMode(id, 'automated'); return true; }, record('bolt').id);
    const patch = await waitFor('the change in Tynn', async () => tynn.patches.find((p) => p.name === 'bolt' && p.config?.mode === 'automated'));
    check(patch?.config?.auto_approve === true && patch?.config?.access_scope === 'all', 'B1-tynn-gets-the-mode-and-keeps-its-other-settings', patch ?? 'no change arrived');

    // C. AFTER A RESTART
    await endApp();
    await launch('c');
    check(await openAgents(), 'C1-genie-started-again');
    check(same(has('atlas'), taken) && same(has('bolt'), own) && (await asks()) === 0, 'C2-both-keep-what-they-have-and-nothing-asks', { atlas: has('atlas'), bolt: has('bolt') });

    // D. THE PROJECT'S ONLY MAINTAINER
    tynn.members = [{ id: USER.id, role: 'owner' }, { id: 'vm-user-2', role: 'viewer' }];
    tynn.agents.find((a) => a.name === 'cleo').config = { ...WIDE };
    await ev(`window.location.hash = '#genie://settings'; true`);
    await sleep(1000);
    const asked = tynn.log.length;
    await openAgents();
    await waitFor('Tynn to be asked who maintains the project', async () => tynn.log.slice(asked).some((l) => l.includes('/home?section=details')));
    await sleep(1500);
    const alone = await rows();
    check(tynn.log.slice(asked).some((l) => l.includes('/home?section=details')) && same(alone.map((r) => [r.name, r.line]), [['cleo', null], ['drew', null]]), 'D1-no-line-for-the-only-maintainer', alone);
    await shot('4-only-maintainer');
    check(await press('cleo', 'without'), 'D2-press-reattach');
    await waitFor('cleo', async () => record('cleo'));
    check(await start('cleo') && Boolean(await waitFor('cleo’s settings', async () => same(has('cleo'), taken))), 'D3-cleo-has-tynns-settings-at-its-first-start', has('cleo'));
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
}
await finish();
