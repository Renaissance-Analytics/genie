#!/usr/bin/env node
/**
 * MOUNTED BY ONE CLICK, TAKEN OFF BY ONE (Tynn #1016), and put back with its Tynn tools (Tynn #1315), clicked through in the real
 * app on a TEST MACHINE, never a desktop. Linux and Windows.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   Linux:   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/agent-put-back-cdp.mjs [out-dir]
 *   Windows: node scripts/agent-put-back-cdp.mjs [out-dir]     (in the person's session)
 *
 * It starts the app itself: a signed-in Tynn pairing, one workspace linked to a Tynn project with one agent file, the stub
 * Codex (which writes down the MCP servers each start is really given), and Tynn as a small fake over real TLS. All names and
 * keys are test words.
 *
 * A. The list, Mount: the key is there with the click and nothing has started; its first start is given that key.
 * B. Unmount of the running agent asks, then its key is gone here and in Tynn; Mount and start: a new key, one alive.
 * C. The workspace removed from Genie: its agent's key is taken back. Its folder opened again, the agent mounted, started.
 * D. Delete, then Add agent with the same name, started: they are there.
 * E. A second checkout with its own `atlas` while the first is here: refused, and the chat says what to do in Genie. Done as it
 *    says, the second has them.
 * F. Tynn away while one is unmounted: its key is owed, by its id alone, and taken back when Tynn answers again. Mounted
 *    meanwhile, its row says so, and the key comes by itself.
 * G. A person who may not change the project's agents: it is mounted, and its row and its page say why it has no key.
 * I. Delete archives it in Tynn for everyone (Tynn #1275), under PUT_BACK_ONLY=archive alone: with a Tynn that cannot restore it
 *    waits and can be cancelled; with one that can it is archived, is under Archived, and Restore brings it and its files back.
 * H. Tynn has one agent all the while, no key alive that nothing here holds, and no key is in a file.
 *
 * AGAINST A REAL TYNN, in the same test machine: REAL_TYNN=<people.json> REAL_TYNN_CA=<its CA>. tynn.ai is then that server on
 * 127.0.0.1:443 and nothing else. Two people with a Genie each, and a third who may not change the project's agents.
 *
 * Prints `### put-back <check>=PASS|FAIL  detail`, then `### put-back=PASS|FAIL`. Shots (one state each, 1440 and 1024 wide)
 * and proof.json in the out-dir.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const REAL = process.env.REAL_TYNN ? JSON.parse(readFileSync(process.env.REAL_TYNN, 'utf8')) : null;
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
let USER = REAL ? { id: REAL.me.id, name: REAL.me.name } : { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = REAL?.project ?? 'proj-sample-1';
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
let home, data, genieHome, runtime, vaultFile;
/** A checkout of the one project, with its agent's file. */
const folderOf = (id) => join(root, id);
for (const id of [FIRST, SECOND]) {
    mkdirSync(join(folderOf(id), '.agents', 'atlas'), { recursive: true });
    writeFileSync(join(folderOf(id), '.agents', 'atlas', 'AGENT.md'), 'Keeps the maps.\n');
    writeFileSync(join(folderOf(id), 'project.json'), `${JSON.stringify({ name: id, repos: [{ name: id, slug: 'host', path: '.' }], tynn: { projectId: PROJECT }, agents: { atlas: { purpose: 'Keeps the maps.', provider: 'codex' } } }, null, 2)}\n`);
}
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
if (!WIN) chmodSync(stub, 0o755);
/** A person's own Genie: made the first time, and opened again after that. */
function personsHome(who, user) {
    USER = user;
    home = join(root, who, 'home'); data = join(root, who, 'user-data'); genieHome = join(home, '.genie'); runtime = join(genieHome, 'runtime'); vaultFile = join(genieHome, 'agent-credentials', 'agents.json');
    if (existsSync(runtime)) return;
    for (const d of [runtime, data, join(genieHome, 'credentials'), join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: FIRST, path: folderOf(FIRST) }], null, 2));
    seedWhatsNewSeen(genieHome);
    writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });
}
personsHome('first', USER);

// THE FAKE TYNN: it registers agents and makes keys.
const tynn = {
    agents: [{ id: 'remote-cobalt', name: 'cobalt', external_id: 'another-computer', status: 'active', config: { provider: 'claude' }, tokens: [] }], minted: 0, log: [],
    /** Its agents carry a revision, and an archived one can be restored (Tynn #1004). */ restores: false, /** What it was asked to archive. */ archives: [],
    /** Not there at all. */ away: false, /** A key takes this long. */ slowMs: 0, /** The person may change the project's agents. */ may: true,
};
const atlasInTynn = () => tynn.agents.filter((a) => a.name === 'atlas');
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F${String(n).padStart(2, '0')}.${String(n).repeat(64).slice(0, 64)}`;
/** The numbers of the keys that work in Tynn. */
const liveKeys = () => atlasInTynn().flatMap((a) => a.tokens.filter((k) => k.active).map((k) => Number(k.id.slice(4))));
/** What each start of the stub was really given. */
const RECORD = join(tmpdir(), 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '', { mode: 0o600 });
/** An agent as this Tynn says it. */
const shown = ({ revision, ...a }) => (tynn.restores ? { ...a, revision: revision ?? 1 } : a);
function tynnAnswers(req, res) {
    let sent = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const path = new URL(req.url ?? '/', 'https://tynn.ai').pathname;
        let body = null;
        try { body = sent ? JSON.parse(sent) : null; } catch { body = null; }
        const reply = (status, answer) => { tynn.log.push(`${req.method} ${path} ${status}`); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (tynn.away) { tynn.log.push(`${req.method} ${path} away`); req.socket.destroy(); return; }
        if (path === '/api/meta') return reply(200, { current: '2026-12-01', versions: [{ date: '2026-12-01', sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        const base = `/api/v1/projects/${PROJECT}`;
        if (path === '/api/v1/me') return reply(200, USER);
        if (path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        if (path === `${base}/home`) return reply(200, { project_id: PROJECT, section: 'details', dashboard: null, details: { identity: { owner_type: 'User' }, members: [{ id: USER.id, role: 'owner' }] } });
        if (!tynn.may && (path.startsWith(`${base}/agents`) || path === '/api/v1/projects/agent-token')) return reply(404, { message: 'Not Found' });
        if (path === `${base}/agents` && req.method === 'GET') return reply(200, { project_id: PROJECT, agents: tynn.agents.map(shown) });
        if (path === `${base}/agents` && req.method === 'POST') {
            const row = { id: `remote-${tynn.agents.length + 1}`, name: body?.name, external_id: body?.external_id, status: 'active', config: body?.config ?? null, tokens: [] };
            tynn.agents.push(row);
            return reply(201, { created: true, agent: shown(row) });
        }
        const taken = tynn.agents.flatMap((a) => a.tokens.map((k) => ({ k, at: `${base}/agents/${a.id}/tokens/${k.id}` }))).find((x) => x.at === path);
        if (taken && req.method === 'DELETE') { taken.k.active = false; return reply(200, { token: taken.k }); }
        const one = tynn.agents.find((a) => path === `${base}/agents/${a.id}`);
        if (one && req.method === 'PATCH' && body?.status === 'archived') {
            tynn.archives.push({ name: one.name, expected: body.expected_revision ?? null, change: typeof body.change_id });
            setTimeout(() => { Object.assign(one, { status: 'archived', revision: (one.revision ?? 1) + 1 }); for (const k of one.tokens) k.active = false; reply(200, { agent: shown(one) }); }, tynn.slowMs);
            return undefined;
        }
        if (one && req.method === 'PATCH') { one.config = body?.config; one.revision = (one.revision ?? 1) + 1; return reply(200, { agent: shown(one) }); }
        const back = tynn.restores ? tynn.agents.find((a) => path === `${base}/agents/${a.id}/restore`) : undefined;
        if (back && req.method === 'POST') {
            setTimeout(() => { Object.assign(back, { status: 'active', revision: (back.revision ?? 1) + 1 }); reply(200, { agent: shown(back) }); }, tynn.slowMs);
            return undefined;
        }
        if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
            const agent = tynn.agents.find((a) => a.name === body?.agent_name);
            if (!agent) return reply(404, {});
            tynn.minted += 1;
            agent.tokens.push({ id: `key-${tynn.minted}`, public_id: KEY(tynn.minted).slice(4, 30), active: true, last_used_at: null });
            const answer = { token: KEY(tynn.minted), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' };
            setTimeout(() => reply(200, answer), tynn.slowMs);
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
const WIDE = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };
/** One state, at both widths. `see`: brought to the middle first. */
async function shot(name, see) {
    for (const size of [WIDE, { ...WIDE, width: 1024, height: 768 }]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', size);
        await sleep(500);
        if (see) await ev((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, see);
        await sleep(300);
        const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
        if (!r.result?.data) throw new Error(`${name}: no image came back`);
        const file = `${name}-${size.width}.png`;
        writeFileSync(join(OUT, file), Buffer.from(r.result.data, 'base64'));
        proof.shots.push(file);
        say(`shot ${file}`);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', WIDE);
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
setTimeout(() => { check(false, 'the-34-min-cap'); void finish(); }, 34 * 60_000).unref();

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
    await cdp.send('Emulation.setDeviceMetricsOverride', WIDE);
    if (await waitFor("the What's new window (if it shows)", () => ev(`Boolean(document.querySelector('[data-action="whats-new-close"]'))`), 5_000)) await closeWhatsNew(ev);
    return waitFor('the account to be signed in', () => ev('(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)'), 90_000);
}

/** The agent as the host keeps it on disk. */
const record = (workspace = FIRST) => { try { return JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')).find((a) => a.name === 'atlas' && a.workspaceId === workspace) ?? null; } catch { return null; } };
const vault = () => { try { return Object.values(JSON.parse(readFileSync(vaultFile, 'utf8')).records); } catch { return []; } };
/** The Tynn key each start of the provider was given, oldest first; null = it started without its Tynn tools. */
const starts = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => { const t = JSON.parse(l).servers.tynn; return t && t.enabled ? t.bearer ?? t.headers?.Authorization?.replace('Bearer ', '') ?? 'no bearer' : null; });
const nth = (key) => (key === null ? 'none' : Array.from({ length: 40 }, (_, i) => i + 1).find((n) => KEY(n) === key) ?? 'another');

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
const LIST = '[data-agent-roster]', ROW = `${LIST} [data-agent-row="atlas"]`, MOUNT = `${ROW} [data-action="mount-agent"]`, UNMOUNT = `${ROW} [data-action="unmount-agent"]`;
const settings = (workspace = FIRST) => go(`genie://workspace/${workspace}?view=settings`);
const rowSays = () => ev((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ').trim() ?? null, ROW);
const onDisk = async (workspace) => {
    await settings(workspace);
    return Boolean(await waitFor('the agent with its Mount button', () => there(MOUNT), 45_000));
};
/** One click, and its row is done when the button says Unmount. */
async function mount(workspace = FIRST) {
    if (!(await onDisk(workspace))) return false;
    await click(MOUNT, 'Mount');
    return Boolean(await waitFor('the agent to be mounted', async () => record(workspace) && (await there(UNMOUNT)), 60_000));
}
/** Unmount or Delete, from the foot of the agent's Settings, and its confirm; no handoff is asked of the stub. */
async function takeOff(how, workspace = FIRST, picture) {
    await agentPage(workspace, 'settings');
    await click(`[data-remove-action="delete-${how}"]`, how);
    await confirmOff(how, picture);
    return Boolean(await waitFor('the agent to be gone', async () => !record(workspace), 60_000));
}
async function confirmOff(how, picture) {
    await waitFor('its confirm', () => there(`[data-delete-confirm="${how}"] [data-action="confirm-delete"]`));
    if (picture) await shot(picture, '[data-delete-confirm]');
    if (picture) check((await ev(() => document.querySelector('[data-delete-confirm]')?.textContent ?? '')).includes('its Tynn key on this computer'), `the-question-names-the-key-${how}`);
    await ev(() => { const box = document.querySelector('[data-delete-confirm] input[name="handoff"]'); if (box?.checked) box.click(); return true; });
    await click('[data-delete-confirm] [data-action="confirm-delete"]', 'the confirm');
}
/** From the workspace's list: a stopped one goes at once, a running one is asked about in its row. */
async function unmountInList(workspace = FIRST, picture) {
    await settings(workspace);
    await click(UNMOUNT, 'Unmount');
    if (await waitFor('the question (if it runs)', () => there(`${ROW} [data-action="confirm-delete"]`), 4_000)) await confirmOff('unmount', picture);
    return Boolean(await waitFor('the agent to be off the list, with Mount', async () => !record(workspace) && (await there(MOUNT)), 60_000));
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
    return Boolean(await waitFor('its agents to be offered', () => there('[data-imported-agents] [data-action="mount-agent"][data-agent="atlas"]'), 60_000));
}
async function mountOffered(id, picture) {
    await click('[data-imported-agents] [data-action="mount-agent"][data-agent="atlas"]', 'Mount');
    const here = await waitFor('the agent to be mounted', async () => record(id) && (await there('[data-imported-agents] [data-mounted]')), 60_000);
    if (picture) await shot(picture);
    await click('[data-imported-agents] [data-action="open-workspace"]', 'Open workspace');
    if (await waitFor('the trust step (if it shows)', () => there('[data-action="trust-workspace"]'), 4_000)) { await click('[data-action="trust-workspace"]', 'Trust this workspace'); await sleep(2500); }
    return Boolean(here);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noKeyInAFile = () => [vaultFile, ...[FIRST, SECOND].map((id) => join(folderOf(id), 'project.json')), join(genieHome, 'logs', 'genie-host.log')].every((f) => !/rpk_/.test(readFileSync(f, 'utf8')));

/** I. DELETED FOR EVERYONE, AND RESTORED (Tynn #1275), in the first checkout. */
async function archiving() {
    const file = join(folderOf(FIRST), '.agents', 'atlas', 'AGENT.md'), inTynn = () => atlasInTynn().at(-1)?.status;
    const LEAVING = `${LIST} [data-leaving-agent="atlas"]`, ARCHIVED = `${LIST} [data-archived-agent="atlas"]`, RESTORE = '[data-action="restore-agent"][data-agent="atlas"]', FOLD = `${LIST} [data-archived-agents]`;
    const leaving = (state) => waitFor(`its row to say ${state}`, () => ev((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ').trim() ?? null, `${LEAVING}[data-leaving-state="${state}"]`));
    const deleted = async (picture, words) => {
        await agentPage(FIRST, 'settings');
        await click('[data-remove-action="delete-delete"]', 'Delete');
        await waitFor('the question', () => there('[data-delete-confirm="delete"] [data-action="confirm-delete"]'));
        const says = await ev(() => document.querySelector('[data-delete-confirm]').innerText.replace(/\s+/g, ' '));
        await shot(picture, '[data-delete-confirm]');
        await ev(() => { const box = document.querySelector('[data-delete-confirm] input[name="handoff"]'); if (box?.checked) box.click(); return true; });
        await click('[data-delete-confirm] [data-action="confirm-delete"]', 'the confirm');
        const gone = await waitFor('the agent to be gone', async () => !record(), 60_000);
        await settings();
        return { ok: words.test(says) && Boolean(gone) && !existsSync(file), says };
    };
    const openArchived = async () => {
        await waitFor('Archived', () => ev((s) => Boolean(document.querySelector(s)), FOLD));
        await ev((s) => { const fold = document.querySelector(s); if (fold && !fold.open) fold.querySelector('summary').click(); return true; }, FOLD);
        return Boolean(await waitFor('it under Archived', () => there(`${ARCHIVED} ${RESTORE}`)));
    };

    check(await mount(), 'I1-mounted');
    await agentPage(FIRST, 'settings');
    await waitFor('the Delete line', () => there('[data-remove-action="delete-delete"]'));
    await shot('10-the-delete-line', '[data-settings-remove]');
    const waits = await deleted('11-delete-with-a-tynn-that-cannot-restore', /Delete atlas for everyone.*Tynn cannot restore an agent yet/);
    check(waits.ok, 'I2-the-question-says-that-it-waits-and-it-is-gone-here', waits.says);
    const row = await leaving('cannot-restore');
    check(/once Tynn can restore agents/.test(row ?? '') && /Cancel/.test(row ?? ''), 'I3-its-row-waits-with-cancel', row);
    await shot('12-deleted-and-waiting', LIST);
    check(tynn.archives.length === 0 && inTynn() === 'active', 'I4-nothing-is-archived-in-that-tynn', tynn.archives);
    await go('genie://dashboard'); await settings(); await sleep(3000);
    check(!record() && !existsSync(file) && Boolean(await leaving('cannot-restore')), 'I5-it-does-not-come-back-while-it-waits');
    await click(`${LEAVING} [data-action="leaving-keep"]`, 'Cancel');
    check(Boolean(await waitFor('Mount again', () => there(MOUNT))) && existsSync(file) && tynn.archives.length === 0, 'I6-cancel-brings-its-files-back-and-archives-nothing');

    check(await mount(), 'I7-mounted-again');
    tynn.restores = true;
    tynn.slowMs = 9000;
    const all = await deleted('13-delete-for-everyone', /Delete atlas for everyone.*the agent in Tynn, archived for everyone.*You can restore it under Archived/);
    check(all.ok, 'I8-the-question-says-for-everyone', all.says);
    const busy = await leaving('sending');
    check(/Archiving/.test(busy ?? ''), 'I9-its-row-says-that-it-works', busy);
    await shot('14-archiving', LIST);
    check(Boolean(await waitFor('Tynn to have archived it', async () => inTynn() === 'archived')) && tynn.archives.length === 1 && Number.isInteger(tynn.archives[0].expected) && tynn.archives[0].change === 'string', 'I10-archived-once-with-its-revision', tynn.archives);
    tynn.slowMs = 0;
    check(await openArchived(), 'I11-it-is-under-archived');
    await shot('15-archived-opened', FOLD);

    tynn.away = true;
    await click(`${ARCHIVED} ${RESTORE}`, 'Restore');
    const failed = await waitFor('why not', () => ev(() => document.querySelector('[data-action-refused="agent.restore"]')?.innerText ?? null), 60_000);
    check(/Tynn did not answer. Try again/.test(failed ?? ''), 'I12-restore-says-why-not', failed);
    await shot('16-restore-failed', FOLD);
    tynn.away = false;
    await sleep(2000);
    await openArchived();
    tynn.slowMs = 9000;
    await ev((s) => { document.querySelector(s).click(); return true; }, `${ARCHIVED} ${RESTORE}`);
    check(Boolean(await waitFor('the button to work', () => ev((s) => Boolean(document.querySelector(`${s} .animate-spin`)), `${ARCHIVED} ${RESTORE}`), 4000)), 'I13-restore-shows-that-it-works');
    await shot('17-restoring', FOLD);
    check(Boolean(await waitFor('Mount again', () => there(MOUNT), 30_000)) && inTynn() === 'active' && existsSync(file), 'I14-it-is-back-in-tynn-and-its-files-are-back');
    tynn.slowMs = 0;
    await shot('18-restored', LIST);

    check(await mount(), 'I15-one-click-mounts-it');
    const again = await start();
    check(again.given === tynn.minted && again.said === null && atlasInTynn().length === 1, 'I16-its-start-has-tynns-tools-and-tynn-has-one', { ...again, minted: tynn.minted });
    check(await takeOff('delete', FIRST) && Boolean(await waitFor('it archived', async () => inTynn() === 'archived')), 'I17-deleted-again');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'Somebody else wrote this.\n');
    await go('genie://dashboard'); await settings();
    check(Boolean(await waitFor('Restore on its row', () => there(`${ROW} [data-archived-here] ${RESTORE}`))), 'I18-a-folder-of-that-name-has-restore-on-its-row');
    await shot('19-archived-with-a-folder-here', LIST);
    await click(`${ROW} ${RESTORE}`, 'Restore');
    check(Boolean(await waitFor('it active', async () => inTynn() === 'active')) && Boolean(await waitFor('the row without it', async () => !(await ev((s) => Boolean(document.querySelector(s)), `${ROW} ${RESTORE}`)))) && readFileSync(file, 'utf8') === 'Somebody else wrote this.\n', 'I19-restore-writes-over-nothing', await rowSays());

    check(await mount(), 'I20-mounted');
    tynn.away = true;
    const later = await deleted('20-delete-while-tynn-does-not-answer', /Tynn does not answer now/);
    check(later.ok && Boolean(await leaving('no-answer')), 'I21-tynn-away-it-is-gone-here-and-waits', later.says);
    tynn.away = false;
    check(Boolean(await waitFor('it archived by itself', async () => inTynn() === 'archived', 200_000)) && (await openArchived()), 'I22-archived-by-itself-once-tynn-answers');
    check(noKeyInAFile(), 'I23-no-key-in-a-file');
}

/** What a real Tynn says, asked as a person's own Genie would. */
const asTynnSays = async (who, path, init = {}) => {
    const { request } = await import('node:https');
    return new Promise((ok, no) => {
        const body = init.body === undefined ? null : JSON.stringify(init.body);
        const req = request({ host: '127.0.0.1', port: 443, servername: 'tynn.ai', path, method: init.method ?? 'GET', ca: readFileSync(process.env.REAL_TYNN_CA, 'utf8'), headers: { Host: 'tynn.ai', Accept: 'application/json, text/event-stream', 'Tynn-Version': '2026-12-01', Authorization: `Bearer ${who}`, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
            let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* not json */ } ok({ status: res.statusCode, json }); });
        });
        req.on('error', no); if (body) req.write(body); req.end();
    });
};
const realAtlas = async () => (await asTynnSays(REAL.me.token, `/api/v1/projects/${PROJECT}/agents`)).json?.agents?.filter((a) => a.name === 'atlas') ?? [];
const keysInTynn = async () => (await realAtlas()).flatMap((a) => a.tokens.map((k) => ({ id: k.public_id.toLowerCase(), active: k.active })));
/** Does the MCP server itself take this key? A tool is called: its list of tools is answered to anybody, key or not. */
const takesKey = async (key) => { const a = await asTynnSays(key, '/mcp/tynn', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find', arguments: { a: 'slice' } } } }); say(`a tool called with the key ending in ${idOf(key).slice(-4)}: ${a.status}${a.json?.result?.isError ? ` ${JSON.stringify(a.json.result).slice(0, 200)}` : ''}`); return a.status === 200 && Boolean(a.json?.result) && a.json.result.isError !== true; };
const idOf = (key) => key?.slice(4, 30).toLowerCase();

async function againstRealTynn(open) {
    check((await open('first', REAL.me)) === REAL.me.name, 'R1-the-first-person-is-signed-in');
    check(await mount(), 'R2-mounted-with-one-click');
    const one = await keysInTynn();
    check((await realAtlas()).length === 1 && one.length === 1 && one[0].active && starts().length === 0, 'R3-registered-in-tynn-with-one-key-and-nothing-started', { keys: one.length, starts: starts().length });
    await start();
    const mine = starts().at(-1);
    check(idOf(mine) === one[0].id && (await takesKey(mine)), 'R4-its-start-has-that-key-and-tynns-mcp-takes-it');
    check(!(await takesKey(`${mine.slice(0, 31)}${'0'.repeat(mine.length - 31)}`)), 'R4b-control-the-same-id-with-another-secret-is-refused');
    await settings(); await shot('r1-first-person', ROW);
    if (!(await endApp())) check(false, 'R-ended');

    check((await open('second', REAL.other)) === REAL.other.name, 'R5-a-second-person-is-signed-in-on-their-own-genie');
    check(await mount(), 'R6-mounted-with-one-click');
    const two = await keysInTynn();
    check((await realAtlas()).length === 1 && two.length === 2 && two.every((k) => k.active), 'R7-the-same-agent-with-a-key-each', two.map((k) => k.active));
    await start();
    const theirs = starts().at(-1);
    check(idOf(theirs) !== idOf(mine) && two.some((k) => k.id === idOf(theirs)) && (await takesKey(theirs)), 'R8-their-start-has-their-own');
    check(await unmountInList(), 'R9-the-second-unmounts');
    const gone = await waitFor('their key to be taken back', async () => (await keysInTynn()).find((k) => k.id === idOf(theirs))?.active === false, 60_000);
    check(gone && !(await takesKey(theirs)), 'R10-their-key-no-longer-works-in-tynn');
    check((await keysInTynn()).find((k) => k.id === idOf(mine))?.active === true && (await takesKey(mine)), 'R11-the-first-persons-key-still-does');
    check(vault().length === 0, 'R12-nothing-is-owed-and-nothing-kept-here', vault().map((r) => r.state));
    if (!(await endApp())) check(false, 'R-ended-again');

    await open('first', REAL.me);
    await start();
    check(starts().at(-1) === mine, 'R13-the-first-person-has-the-same-key-as-before');
    check(await unmountInList() && Boolean(await waitFor('it to be taken back', async () => (await keysInTynn()).every((k) => !k.active), 60_000)), 'R14-the-first-unmounts-and-no-key-is-left');
    check(await mount(), 'R15-mounted-again');
    const again = await keysInTynn();
    check((await realAtlas()).length === 1 && again.length === 3 && again.filter((k) => k.active).length === 1, 'R16-one-agent-one-live-key', again.map((k) => k.active));
    check(noKeyInAFile(), 'R17-no-key-in-a-file');
    if (!(await endApp())) check(false, 'R-ended-a-third-time');

    await open('third', REAL.member);
    check(await mount(), 'R18-a-member-who-may-not-change-agents-mounts-it');
    const said = await waitFor('why it has no key', async () => { const s = await rowSays(); return /no such project for your account, or your account may not change its agents/.test(s ?? '') ? s : null; }, 20_000);
    check(Boolean(said) && (await keysInTynn()).length === 3, 'R19-its-row-says-why-and-no-key-was-made', said ?? await rowSays());
    await shot('r2-may-not', ROW);
    check(await unmountInList(), 'R20-unmounted');
    if (!(await endApp())) check(false, 'R-ended-a-fourth-time');

    // Delete, for everyone where that Tynn can restore (Tynn #1275); where it cannot, nothing is archived.
    await open('first', REAL.me);
    const was = (await realAtlas())[0], file = join(folderOf(FIRST), '.agents', 'atlas', 'AGENT.md');
    const restores = typeof was.revision === 'number', FOLD = `${LIST} [data-archived-agents]`;
    say(`this Tynn ${restores ? 'can' : 'cannot'} restore an agent`);
    check(Boolean(record()) || await mount(), 'R21-the-first-person-has-it');
    check(await takeOff('delete', FIRST, 'r3-delete') && !existsSync(file), 'R22-deleted-here');
    await settings();
    if (!restores) {
        check(Boolean(await waitFor('its row to wait', () => ev((s) => Boolean(document.querySelector(s)), `${LIST} [data-leaving-agent="atlas"][data-leaving-state="cannot-restore"]`))), 'R23-its-row-waits');
        await sleep(5000);
        const now = await realAtlas();
        check(now.length === 1 && now[0].status === 'active' && now[0].id === was.id, 'R24-nothing-is-archived-in-that-tynn', now.map((a) => a.status));
        await shot('r4-waits', LIST);
        await click(`${LIST} [data-leaving-agent="atlas"] [data-action="leaving-keep"]`, 'Cancel');
        check(Boolean(await waitFor('Mount again', () => there(MOUNT))) && existsSync(file), 'R25-cancel-brings-its-files-back');
        return;
    }
    const archived = await waitFor('it archived', async () => { const a = (await realAtlas())[0]; return a?.status === 'archived' ? a : null; }, 60_000);
    check(archived?.id === was.id && archived.revision > was.revision && archived.tokens.every((k) => !k.active), 'R23-archived-in-tynn-with-no-key-alive', archived && { revision: [was.revision, archived.revision] });
    if (!(await endApp())) check(false, 'R-ended-a-fifth-time');
    await open('second', REAL.other);
    await settings();
    await waitFor('Archived', () => ev((s) => Boolean(document.querySelector(s)), FOLD));
    await ev((s) => { const fold = document.querySelector(s); if (fold && !fold.open) fold.querySelector('summary').click(); return true; }, FOLD);
    check(Boolean(await waitFor('it under Archived', () => there(`${FOLD} [data-action="restore-agent"][data-agent="atlas"]`))), 'R24-the-second-person-sees-it-under-archived');
    await shot('r4-archived-second-person', FOLD);
    await click(`${FOLD} [data-action="restore-agent"][data-agent="atlas"]`, 'Restore');
    check(Boolean(await waitFor('it active', async () => { const a = await realAtlas(); return a.length === 1 && a[0].id === was.id && a[0].status === 'active'; }, 60_000)), 'R25-the-second-person-restores-the-same-agent');
    check(Boolean(await waitFor('Mount', () => there(MOUNT))) && await mount(), 'R26-and-mounts-it');
    await start();
    check((await keysInTynn()).some((k) => k.active && k.id === idOf(starts().at(-1))) && (await takesKey(starts().at(-1))), 'R27-its-start-has-a-key-that-works');
    check(noKeyInAFile(), 'R28-no-key-in-a-file');
}

try {
    const tls = join(root, 'tls');
    await makeTls(tls);
    const caFile = REAL ? process.env.REAL_TYNN_CA : join(tls, 'ca.crt');
    const fake = createHttpsServer({ key: readFileSync(join(tls, 'leaf.key')), cert: readFileSync(join(tls, 'leaf.crt')) }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(REAL ? 443 : fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const { AsyncEntry } = require('@napi-rs/keyring');
    const signIn = (token) => new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(token);
    const open = async (who, person) => { personsHome(who, { id: person.id, name: person.name, ...(person.email ? { email: person.email } : {}) }); await signIn(person.token); return launch(proxy.address().port, caFile); };
    if (REAL) { await againstRealTynn(open); await finish(); }
    if (process.env.PUT_BACK_ONLY === 'archive') { check((await open('first', { ...USER, token: PAIRING })) === USER.name, 'A1-signed-in-to-tynn'); await archiving(); await finish(); }

    // A. THE FIRST TIME
    check((await open('first', { ...USER, token: PAIRING })) === USER.name, 'A1-signed-in-to-tynn');
    check(await onDisk(FIRST), 'A2-the-list-has-it-with-mount');
    const cobalt = await waitFor('the one only Tynn has', () => ev(() => { const row = document.querySelector('[data-in-tynn-only="cobalt"]'); return row ? { says: row.innerText, buttons: row.querySelectorAll('button').length } : null; }));
    check(/Its files are not in this workspace yet/.test(cobalt?.says ?? '') && cobalt?.buttons === 0, 'A3-one-only-tynn-has-is-said-with-no-button', cobalt);
    await shot('01-the-list', LIST);
    tynn.slowMs = 5000;
    await ev((s) => { document.querySelector(s).click(); return true; }, MOUNT);
    const busy = await waitFor('it to say so', async () => { const s = await rowSays(); return /Mounting…/.test(s ?? '') ? s : null; }, 4_000);
    check(Boolean(busy), 'A4-the-click-shows-at-once', busy);
    await shot('02-mounting', ROW);
    check(Boolean(await waitFor('Unmount', () => there(UNMOUNT), 30_000)), 'A5-mounted');
    tynn.slowMs = 0;
    check(same(liveKeys(), [1]) && starts().length === 0, 'A6-its-key-is-there-and-nothing-has-started', { live: liveKeys(), starts: starts().length });
    await shot('03-mounted', LIST);
    const first = await start();
    check(works(first, 1) && atlasInTynn().length === 1, 'A7-its-first-start-has-that-key', first);

    // B. UNMOUNT, MOUNT
    check(await unmountInList(FIRST, '04-unmount-a-running-one'), 'B1-unmounted-from-the-list');
    check(Boolean(await waitFor('its key to be taken back', async () => liveKeys().length === 0, 30_000)), 'B2-its-key-no-longer-works-in-tynn', liveKeys());
    check(Boolean(await waitFor('nothing owed', async () => vault().length === 0, 15_000)), 'B3-nothing-is-owed', vault().map((r) => r.state));
    check(await mount(), 'B4-mounted-again');
    const back = await start();
    check(works(back, 2) && same(liveKeys(), [2]), 'B5-its-start-has-a-new-key-the-only-one-alive', { ...back, live: liveKeys() });
    const next = await start(FIRST, true);
    check(works(next, 2) && tynn.minted === 2, 'B6-its-next-start-has-the-same-key', { ...next, minted: tynn.minted });

    // C. THE WORKSPACE REMOVED AND ADDED
    await go(`genie://workspace/${FIRST}`);
    await click('[data-action="remove-workspace"]', 'Remove from Genie');
    await click('[data-action="confirm-remove"]', 'the confirm');
    check(Boolean(await waitFor('the workspace to be gone', async () => !record() && !readFileSync(join(runtime, 'workspaces.json'), 'utf8').includes(`"${FIRST}"`), 60_000)), 'C1-the-workspace-is-removed');
    check(Boolean(await waitFor('its key to be taken back', async () => liveKeys().length === 0, 30_000)), 'C2-its-agents-key-no-longer-works', liveKeys());
    check(await openFolder(FIRST), 'C3-its-folder-opened-again-offers-the-agent');
    await shot('05-it-came-with-agents');
    check(await mountOffered(FIRST, '06-mounted-there'), 'C4-mounted');
    const added = await start();
    check(works(added, 3), 'C5-its-start-has-tynns-tools', added);

    // D. DELETED, AND MADE AGAIN
    check(await takeOff('delete', FIRST), 'D1-deleted');
    await settings();
    await click('[data-ws-card="agents"] [data-action="add-agent"]', 'Add agent');
    await waitFor('the form', () => there('[data-new-agent] [data-new-agent-field="name"]'));
    await type('[data-new-agent-field="name"]', 'atlas');
    await type('[data-new-agent-field="purpose"]', 'Keeps the maps.');
    await ev(() => { const s = document.querySelector('[data-new-agent-field="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'codex'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; });
    await click('[data-new-agent] [data-action="create-agent"]', 'Create agent');
    check(Boolean(await waitFor('the agent to be registered', async () => record())), 'D2-created-with-the-same-name');
    await sleep(1500);
    const made = await start();
    check(works(made, 4) && same(liveKeys(), [4]), 'D3-its-start-has-tynns-tools', { ...made, live: liveKeys() });

    // E. TWO THAT ARE BOTH HERE
    check(await openFolder(SECOND) && await mountOffered(SECOND, '07-its-place-is-taken'), 'E1-a-second-checkout-with-its-own-atlas');
    const twin = await start(SECOND);
    check(twin.given === 'none' && tynn.minted === 4 && /Another agent on this computer already uses this agent’s place in Tynn/.test(twin.said ?? '') && !/Resolve it in Tynn/.test(twin.said ?? ''), 'E2-it-is-refused-and-told-what-to-do-in-genie', twin);
    // The line is cut in the stream: a click on it opens the whole of it.
    const opened = await ev(() => { const row = [...document.querySelectorAll('[data-stream-row]')].find((r) => r.innerText.includes('Tynn unavailable')); row?.click(); return Boolean(row); });
    await sleep(800);
    const whole = await ev(() => document.querySelector('[data-stream-row][aria-expanded="true"]')?.innerText ?? null);
    check(opened && /Unmount the one you do not need/.test(whole ?? ''), 'E2b-a-click-shows-the-whole-of-it', whole);
    check(await takeOff('unmount', FIRST), 'E3-done-as-it-says-the-first-is-unmounted');
    const freed = await start(SECOND, true);
    check(works(freed, 5) && same(liveKeys(), [5]), 'E4-the-second-has-tynns-tools', { ...freed, live: liveKeys() });

    // F. TYNN AWAY
    tynn.away = true;
    check(await unmountInList(SECOND), 'F1-unmounted-while-tynn-is-away');
    const owed = await waitFor('it to be written down', async () => { const v = vault(); return v.length === 1 && v[0].state === 'owed' ? v[0] : null; });
    check(owed?.publicId === KEY(5).slice(4, 30) && owed.userId === USER.id && same(liveKeys(), [5]), 'F2-its-key-is-owed-by-its-id', owed);
    check(await mount(SECOND), 'F3-mounted-while-tynn-is-away');
    const waits = await waitFor('its row to say so', async () => { const s = await rowSays(); return /gets its Tynn key/.test(s ?? '') ? s : null; });
    check(Boolean(waits), 'F4-its-row-says-the-key-is-still-to-come', waits ?? await rowSays());
    await shot('08-tynn-did-not-answer', ROW);
    tynn.away = false;
    check(Boolean(await waitFor('the old key taken back and the new one made', async () => same(liveKeys(), [6]), 240_000)), 'F5-both-come-right-by-themselves', liveKeys());
    check(Boolean(await waitFor('its row to be plain again', async () => { const s = await rowSays(); return s && !/Tynn key/.test(s); }, 30_000)), 'F6-its-row-says-nothing-more', await rowSays());
    const later = await start(SECOND);
    check(works(later, 6), 'F7-its-start-has-tynns-tools', later);

    // G. A PERSON WHO MAY NOT
    check(await unmountInList(SECOND) && Boolean(await waitFor('no key alive', async () => liveKeys().length === 0, 30_000)), 'G1-unmounted');
    tynn.may = false;
    check(await mount(SECOND), 'G2-mounted-all-the-same');
    const why = await waitFor('its row to say why', async () => { const s = await rowSays(); return /no such project for your account, or your account may not change its agents/.test(s ?? '') ? s : null; });
    check(Boolean(why), 'G3-its-row-says-why', why ?? await rowSays());
    await shot('09-may-not', ROW);
    await agentPage(SECOND);
    check(Boolean(await waitFor('its page to say why', () => ev(() => document.querySelector('[data-tynn-key="not-allowed"]')?.innerText ?? null))), 'G4-its-page-says-why');
    await shot('10-may-not-on-its-page');
    const without = await start(SECOND);
    check(without.given === 'none' && /no such project for your account, or your account may not change its agents/.test(without.said ?? ''), 'G5-it-runs-without-its-tools-and-says-so', without);

    // H. WHAT IS LEFT, before I
    check(atlasInTynn().length === 1 && atlasInTynn()[0].tokens.length === 6 && liveKeys().length === 0, 'H1-one-agent-in-tynn-and-no-key-alive-that-nobody-holds', { agents: atlasInTynn().length, keys: atlasInTynn()[0]?.tokens.length, live: liveKeys() });
    check(vault().length === 0, 'H2-nothing-is-owed', vault().map((r) => r.state));
    check(noKeyInAFile(), 'H3-no-key-in-a-file');
    tynn.may = true;
    check(await unmountInList(SECOND), 'H4-unmounted');
    await archiving();
} catch (error) {
    check(false, 'the-run', error instanceof Error ? error.stack?.slice(0, 600) ?? error.message : String(error));
    try { await shot('failure'); } catch { /* no window */ }
}
await finish();
