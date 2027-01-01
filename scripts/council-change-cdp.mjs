#!/usr/bin/env node
/**
 * A MEMBER ASKS TO CHANGE ITS COUNCIL (Tynn #1394), as the person sees it: the real app and genie-host, its real MCP server and
 * keychain, stub-codex agents (this script calls the `council` tool with the key Genie gave each), and a stand-in Tynn over real
 * TLS that only knows who is signed in.
 *
 *   1. A vote is open. A member asks for one agent more and more say for itself: one card, on the Dashboard and on the council's
 *      page; an outsider who asks is refused.
 *   2. Approved with one press: the agent is a member and is told, and the open vote keeps the three it was opened with.
 *   3. A member asks to remove one who has not voted: the card says what that silence does. The council changes meanwhile: the
 *      card says it no longer fits, and can only be put away.
 *   4. Eight changes at once: Approve waits until all of them were on screen. Not approved, with a word for the agent.
 *   5. Five changes: all of them are on screen at once, and Approve can be pressed.
 *   6. An ordinary command that waits for an answer, on the same card: folded and open, as before.
 *   7. An agent asks for a new council with a heavy vote for itself; the person types other vote weights on the card and approves:
 *      the council has exactly those (Tynn #1288). The same on a change, on the council's own page. One is slow, one is refused
 *      because it was changed in another window.
 *   8. More than five members, on both kinds of card: how many are not shown, and what holds Approve up is never folded away.
 *   9. Both on a phone (Linux): a second browser of a phone's size, paired over a stand-in tailnet.
 *
 * On a TEST MACHINE only (on Linux under scripts/with-test-keyring.sh). Tynn is reached as in scripts/take-over-tynn-cdp.mjs.
 *
 *   node scripts/council-change-cdp.mjs <out-dir>
 *
 * Out: the pictures at 1440 and 1024 (some in light too), proof.json. Exit 0 every check passed; 1 one failed; 2 cannot run.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; a test machine only'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'council-change'));
const PORT = Number(process.env.COUNCIL_CHANGE_CDP_PORT ?? 9594);
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:inbox'];
/** The first three are the council; the others are agents beside it. */
const NAMES = ['planner', 'builder', 'checker', 'writer', 'tester', 'icons', 'search', 'charts', 'forms', 'tables'];
const AGENTS = Object.fromEntries(NAMES.map((name, i) => [name, `agent_${(i + 1).toString(16).repeat(32)}`]));
const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'council-change-'));
const home = join(root, 'home'), genieHome = join(home, '.genie'), runtime = join(genieHome, 'runtime'), data = join(root, 'user-data'), temp = join(root, 'tmp'), workspace = join(root, 'sample-project');
for (const folder of [runtime, data, temp, workspace, join(root, 'program-data'), join(genieHome, 'credentials')]) mkdirSync(folder, { recursive: true });
writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2));
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'sample', path: workspace }]));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(NAMES.map((name) => ({ id: AGENTS[name], workspaceId: 'sample', provider: 'codex', name, instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' }))));
seedSettings(genieHome, { theme: 'dark', default_agent: 'codex' });
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
// The stub writes here which MCP servers each start was really given (its record mode).
const RECORD = join(temp, 'genie-stub-codex-record-servers');
writeFileSync(RECORD, '');
const genieKeys = () => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.servers?.genie?.enabled).map((r) => r.servers.genie);

const proof = { checks: [] };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };
async function until(ms, read) {
    const end = Date.now() + ms;
    for (;;) {
        let value = null;
        try { value = await read(); } catch { /* not there yet */ }
        if (value) return value;
        if (Date.now() > end) return null;
        await sleep(200);
    }
}

function answer(req, res) {
    req.resume();
    req.on('end', () => {
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        const path = (req.url ?? '').split('?')[0];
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
    send(method, params = {}, ms = 30_000) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { this.#socket.close(); }
}

const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const servers = [];
let app = null, phone = null, cdp = null;
async function finish(code) {
    let host = null;
    try { host = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    for (const [from, name] of [[join(runtime, 'lifecycle.log'), 'lifecycle.log'], [join(genieHome, 'logs', 'genie-host.log'), 'genie-host.log']]) { try { writeFileSync(join(OUT, name), readFileSync(from)); } catch { /* none */ } }
    if (WIN && app) { const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN, log: say }); if (!ended.ok) say(`left running: ${ended.words}`); }
    if (phone?.pid) { try { process.kill(-phone.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (!WIN && app) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (!WIN) for (const line of (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n')) {
        const pid = Number(line.trim().split(' ')[0]);
        if (pid !== process.pid && (pid === host || line.includes(root))) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    }
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the machine is deleted anyway */ }
    say(code === 0 ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ')}`);
    process.exit(code);
}
setTimeout(() => { check('the run ends within 14 minutes', false); void finish(1); }, 840_000).unref();

const ev = (expression, ...args) => cdp.evaluate(expression, ...args);
const textOf = (selector) => ev((sel) => document.querySelector(sel)?.textContent ?? null, selector);
const seen = (selector, ms = 30_000) => until(ms, () => ev((sel) => document.querySelector(sel) !== null, selector));
/** As a person does: a card is read down before it is answered; until then its answers are held (Tynn #1744). */
async function readDown(card) {
    const on = `${card} [data-action="card-read-on"]`;
    await sleep(400);
    for (let i = 0; i < 30 && await ev((sel) => document.querySelector(sel) !== null, on); i += 1) { await press(on); await sleep(150); }
    return true;
}
const says = (selector, want, ms = 30_000) => until(ms, async () => (await textOf(selector))?.includes(want));
const goTo = (route) => ev((to) => { window.location.hash = `#${to}`; return true; }, route);
const size = async (width, height) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(600); };
/** A real mouse press, once nothing lies on top of it, where it stands in the picture that is drawn: a card is put in its place as that is made, and a person presses what they see. */
async function press(selector) {
    const at = await until(20_000, () => ev(async (sel) => {
        document.querySelector(sel)?.scrollIntoView({ block: 'center' });
        for (let i = 0; i < 2; i += 1) await new Promise((drawn) => { requestAnimationFrame(drawn); setTimeout(drawn, 250); });
        const b = document.querySelector(sel);
        if (!b || b.disabled) return null;
        const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    }, selector));
    if (!at) { say(`NOTE nothing to press: ${selector}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
/** Nothing in it is wider than it, and it is in the window from left to right. */
const whole = (selector) => ev((sel) => {
    const box = document.querySelector(sel);
    if (!box) return 'not there';
    const a = box.getBoundingClientRect(), out = [...box.querySelectorAll('*')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < a.left - 1 || r.right > a.right + 1); });
    return a.left < 0 || a.right > innerWidth || document.documentElement.scrollWidth > innerWidth ? 'over the window' : out ? `sticks out: ${out.textContent.slice(0, 60)}` : 'whole';
}, selector);
/** One picture at each width, and whether that thing is whole in it. */
async function shots(name, selector) {
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
        await size(width, height);
        if (selector) {
            await ev((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'nearest' }); return true; }, selector);
            const is = await whole(selector);
            check(`${name}: whole at ${width}`, is === 'whole', is);
        }
        await sleep(700);
        const taken = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (!taken.result?.data) throw new Error(`${name}: no image came back`);
        writeFileSync(join(OUT, `${name}-${width}.png`), Buffer.from(taken.result.data, 'base64'));
        say(`SCREENSHOT ${name}-${width}.png`);
    }
    await size(1440, 900);
}

const theme = (to) => ev((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
/** The same in dark and in light. */
async function bothThemes(name, selector) {
    await shots(name, selector);
    await theme('light');
    await shots(`${name}-light`, selector);
    await theme('dark');
}

// ── THE AGENTS' OWN DOOR: Genie's MCP server, with the key each was started with ──
const doors = {};
async function startAgent(name) {
    const before = genieKeys().length;
    await ev((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), AGENTS[name]);
    const server = await until(60_000, () => genieKeys()[before]);
    if (!server) throw new Error(`${name} did not start`);
    doors[name] = { server, session: null, n: 0 };
}
async function tool(name, which, args) {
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
    const said = (await send({ jsonrpc: '2.0', id: ++door.n, method: 'tools/call', params: { name: which, arguments: args } }))?.result?.content?.[0]?.text;
    if (typeof said !== 'string') throw new Error(`${name} ${which}: no answer`);
    return JSON.parse(said);
}
const council = async (name, args) => { const r = await tool(name, 'council', args); if (!r.ok) throw new Error(`${name} ${args.action}: ${r.error}`); return r; };
/** The mail of that kind an agent has, as text. */
const told = (name, event) => until(30_000, async () => ((await tool(name, 'agentinbox', { action: 'receive', cursor: 0, limit: 100, acknowledge: false })).messages ?? []).map((m) => JSON.stringify(m)).find((m) => m.includes(event)));

try {
    const x509 = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: x509, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(x509).href);
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Council Change Test CA', organization: 'Genie Test', notBefore: from, notAfter: to });
    const leaf = issueLeaf(ca, ['tynn.ai'], from, to);
    writeFileSync(join(root, 'ca.crt'), ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, answer);
    const proxy = createHttpServer();
    servers.push(fake, proxy);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(fake.address().port, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('close', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);
    writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

    const env = {
        ...process.env, HOME: home, USERPROFILE: home, GENIE_HOME: genieHome, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        TMPDIR: temp, GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: join(root, 'ca.crt'),
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    };
    if (WIN) {
        // Genie reads the machine's own roots there: the test's is added to what it reads.
        const roots = join(root, 'roots.cjs');
        writeFileSync(roots, `const tls = require('node:tls'), real = tls.getCACertificates, own = require('node:fs').readFileSync(${JSON.stringify(join(root, 'ca.crt'))}, 'utf8');
if (typeof real === 'function') { tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), own] : real(kind)); require('node:module').syncBuiltinESMExports(); }
`);
        for (const name of Object.keys(env)) if (['programdata', 'temp', 'tmp'].includes(name.toLowerCase())) delete env[name];
        Object.assign(env, { ProgramData: join(root, 'program-data'), TEMP: temp, TMP: temp, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), NODE_OPTIONS: `--require "${roots.split(sep).join('/')}"` });
    }
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy']) delete env[name];
    if (!WIN) {
        // The tailnet a phone comes in by: this machine's loopback, by a `tailscale` that reports it.
        const bin = join(root, 'bin');
        mkdirSync(bin);
        writeFileSync(join(bin, 'tailscale'), `#!/bin/sh
[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0
exit 1
`);
        chmodSync(join(bin, 'tailscale'), 0o755);
        env.PATH = `${bin}${delimiter}${env.PATH}`;
    }
    const log = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(require('electron'), ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', log, log], detached: !WIN });

    const page = await until(90_000, async () => mainWindow(await targets()));
    if (!page) throw new Error('the window never appeared on its debugger port');
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await waitForPageProbe(cdp);
    await size(1440, 900);
    if (!await seen('[data-surface="dashboard"]', 60_000)) throw new Error('the Dashboard never came');
    await closeWhatsNew((expression) => ev(...[].concat(expression)), { log: say });
    check('0. Genie is signed in to the stand-in Tynn', await until(60_000, () => ev((name) => window.genieTest.features.snapshot().then((d) => d?.integrations?.tynn?.user?.name === name), USER.name)));

    const overview = () => ev(() => window.genieTest.councils.overview());
    const act = (action) => ev((a) => window.genieTest.councils.act(a), action);
    const project = await until(30_000, async () => (await overview()).projects[0]);
    const make = async (name, kind, members, preset) => {
        const r = await act({ kind: 'create', council: { name, domain: `What ${name} looks after`, subjects: ['style'], project, kind, members: members.map((m) => AGENTS[m]), preset, start: 'owner_gate' } });
        if (!r?.ok) throw new Error(`${name} was not made: ${JSON.stringify(r)}`);
        return (await overview()).councils.find((c) => c.name === name);
    };
    const kit = await make('UI kit', 'convention', ['planner', 'builder', 'checker'], 'unanimous');
    const members = async () => (await overview()).councils.find((c) => c.id === kit.id).members;
    for (const name of ['planner', 'builder', 'checker', 'writer']) await startAgent(name);
    const { ref } = await council('planner', { action: 'propose', project, kind: 'convention', title: 'Use tabs for indentation', summary: 'Every file of the UI kit is indented with tabs.', approach: 'Replace leading spaces with tabs, and add a lint rule that keeps it so.', subjects: ['style'] });
    const vote = async (name) => { const { proposal } = await council(name, { action: 'get', ref }); return council(name, { action: 'vote', ref, round: proposal.round, digest: proposal.digest, verdict: 'approve' }); };
    await goTo(`genie://councils/${kit.slug}/${ref}`);
    if (!await press('[data-council-decision="start"]') || !await seen('[data-council-state="round_open"]')) throw new Error('the vote did not open');
    await vote('planner');

    const CARD = '[data-approval-toast^="council_change:"]', HERE = '[data-council-change^="council_change:"]';
    const onDashboard = async () => { await goTo('genie://dashboard'); if (!await seen(CARD, 20_000) && await seen('[data-toast-more]', 2_000)) await press('[data-toast-more]'); return seen(CARD, 10_000); };

    say('1. a member asks');
    const outside = await tool('writer', 'council', { action: 'request_change', council: kit.id, add: [{ agent: 'writer' }] });
    check('1a. one that is no member is refused', outside.ok === false && /not a member/.test(outside.error), outside.error);
    const asked = await council('planner', { action: 'request_change', council: kit.id, add: [{ agent: 'writer' }], change: [{ member: 'planner', weight: 3 }], why: 'The writer changes these files every day and never hears of a vote.' });
    check('1b. asking changes nothing', (await members()).length === 3 && (await members()).every((m) => m.weight === 1), asked);
    check('1c. its card is on the Dashboard', await onDashboard());
    const card = await textOf(CARD);
    check('1d. it says what the asker wants for itself, each change before and after, and the open vote', ['planner asks to change the members of UI kit (2 changes)', 'planner’s own vote weight: 1 → 3', 'writer (', 'not a member → member', 'vote weight 1 → 3', 'keeps the voters'].every((w) => card?.includes(w)), card?.slice(0, 900));
    await shots('1-the-card', CARD);
    await goTo(`genie://councils/${kit.slug}`);
    check('1e. and on the council’s own page, where no card lies over it', await seen(HERE) && !await ev((sel) => document.querySelector(sel) !== null, CARD));
    await bothThemes('2-on-the-councils-page', HERE);

    say('2. the person approves');
    check('2a. one press', await press(`${HERE} [data-approval-option="approve"]`));
    const now = await until(30_000, async () => { const m = await members(); return m.some((x) => x.id === AGENTS.writer) ? m : null; });
    check('2b. all of it was done, and nothing else', now?.length === 4 && now.find((m) => m.id === AGENTS.planner)?.weight === 3 && now.filter((m) => m.id !== AGENTS.planner).every((m) => m.weight === 1), now?.map((m) => [m.name, m.weight]));
    check('2c. the card is gone', await until(20_000, () => ev((sel) => document.querySelector(sel) === null, HERE)));
    check('2d. the asker and the new member are told', await told('planner', 'council_changed') && await told('writer', 'council_joined'));
    await seen(`[data-council-member="${AGENTS.writer}"]`);
    await shots('3-the-members-after', `[data-council-member="${AGENTS.writer}"]`);
    await goTo(`genie://councils/${kit.slug}/${ref}`);
    await seen('[data-council-state="round_open"]');
    const voters = await ev(() => [...document.querySelectorAll('[data-council-vote]')].map((v) => v.getAttribute('data-council-vote')));
    check('2e. the open vote keeps the three it was opened with', voters.length === 3 && !voters.includes(AGENTS.writer), voters);
    const early = await council('writer', { action: 'get', ref }).then(({ proposal }) => tool('writer', 'council', { action: 'vote', ref, round: proposal.round, digest: proposal.digest, verdict: 'approve' }), (error) => ({ ok: false, error: error.message }));
    check('2f. the new member has no vote in it', early.ok === false, early.error);
    await shots('4-the-open-vote-keeps-its-voters');

    say('3. a member that has not voted is to go, and the council changes meanwhile');
    await council('builder', { action: 'request_change', council: kit.id, remove: ['checker'], why: 'It has been idle for weeks.' });
    check('3a. its card comes', await onDashboard());
    const leaving = await textOf(CARD);
    check('3b. it says what that silence decides', /checker has not voted and no longer can\. It can no longer be approved by the vote/.test(leaving ?? ''), leaving?.slice(0, 700));
    await shots('5-a-silence-that-decides', CARD);
    const first = await ev((sel) => document.querySelector(sel).getAttribute('data-approval-toast'), CARD);
    check('3c. meanwhile the person changes that member', (await act({ kind: 'set-weight', council: kit.id, member: AGENTS.checker, was: 1, weight: 2 }))?.ok);
    check('3d. the card says that it no longer fits', await says(CARD, 'UI kit has changed since this was asked: checker has another vote weight', 45_000), (await textOf(CARD))?.slice(0, 500));
    check('3e. it can only be put away', JSON.stringify(await ev((sel) => [...document.querySelectorAll(`${sel} [data-approval-option]`)].map((b) => b.getAttribute('data-approval-option')), CARD)) === '["close"]' && await ev((sel) => document.querySelector(sel).getAttribute('data-approval-toast'), CARD) !== first);
    await shots('6-it-no-longer-fits', CARD);
    check('3f. put away, and the asker is told why', await press(`${CARD} [data-approval-option="close"]`) && await told('builder', 'council_change_outgrown') && (await members()).length === 4);

    await vote('builder');
    await vote('checker');
    const ruling = await until(30_000, async () => { const r = await council('builder', { action: 'ruling', ref }); return r.ruling ? r : null; });
    check('3g. the vote ends with its three, and its ruling checks out', ruling?.verified === true && ruling.ruling.state === 'approved', { verified: ruling?.verified, state: ruling?.ruling?.state });

    say('4. eight changes at once');
    const more = NAMES.slice(4).map((agent) => ({ agent }));
    await council('planner', { action: 'request_change', council: kit.id, add: more, change: [{ member: 'planner', weight: 9 }, { member: 'builder', weight: 2 }], why: 'Everyone who draws something should be heard.' });
    check('4a. its card comes', await onDashboard());
    const hidden = Number(await ev((sel) => document.querySelector(`${sel} [data-approval-unseen]`)?.getAttribute('data-approval-unseen') ?? 0, CARD)), off = () => ev((sel) => document.querySelector(`${sel} [data-approval-option="approve"]`)?.disabled ?? null, CARD);
    // Eight changes and the weights of ten members: five of each are shown.
    check('4b. it says how many are not shown, and Approve waits', hidden === 8 && (await textOf(`${CARD} [data-approval-unseen]`))?.includes('3 changes and 5 vote weights are not shown yet') && await off() === true, { hidden, words: await textOf(`${CARD} [data-approval-unseen]`) });
    await bothThemes('7-more-than-five-folded', CARD);
    check('4c. all of them at one press, and Approve can be pressed once they were read', await press(`${CARD} [data-approval-show-all]`) && await readDown(CARD) && await until(10_000, async () => await off() === false) && (await textOf(CARD))?.includes('tables ('));
    await shots('8-more-than-five-shown', CARD);
    if (await seen(`${CARD} [data-approval-note-open]`, 3_000)) await press(`${CARD} [data-approval-note-open]`);
    await press(`${CARD} textarea`);
    await cdp.send('Input.insertText', { text: 'One at a time, please.' });
    await readDown(CARD);
    check('4d. not changed, and the agent reads the person’s words', await press(`${CARD} [data-approval-option="decline"]`) && (await told('planner', 'council_not_changed'))?.includes('One at a time, please.') && (await members()).length === 4);

    say('5. five changes');
    await council('planner', { action: 'request_change', council: kit.id, add: more.slice(0, 5), why: 'They draw the most.' });
    check('5a. its card comes', await onDashboard());
    const five = await textOf(CARD);
    check('5b. all five are on it; only vote weights are not shown yet, and Approve waits for those', NAMES.slice(4, 9).every((name) => five?.includes(`${name} (`)) && five.includes('4 vote weights are not shown yet') && await off() === true, five?.slice(0, 900));
    await bothThemes('9-five-changes', CARD);
    check('5b2. one press shows them, and Approve can be pressed once they were read', await press(`${CARD} [data-approval-show-all]`) && await readDown(CARD) && await until(10_000, async () => await off() === false));
    check('5c. put away', await press(`${CARD} [data-approval-option="decline"]`) && await until(20_000, () => ev((sel) => document.querySelector(sel) === null, CARD)));

    say('6. an ordinary command');
    const long = ['set -e', ...Array.from({ length: 24 }, (_, i) => `node scripts/build-page.mjs --page ${i + 1} --out build/pages/${i + 1} --check`), 'echo done'].join(String.fromCharCode(10));
    writeFileSync(join(temp, 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command: long }));
    await ev((id) => window.genieTest.prompt(id, 'build the pages').then((r) => JSON.stringify(r)), AGENTS.builder);
    await goTo('genie://dashboard');
    const COMMAND = '[data-approval-toast]:not([data-approval-toast^="council_"])';
    check('6a. its card comes, folded', await seen(`${COMMAND} [data-approval-show-all=""]`, 45_000));
    const command = await textOf(COMMAND);
    check('6b. it says how long it is, nothing about changes, and can be answered without opening it', command?.includes('Show all (26 lines)') && !command.includes('not shown') && await until(5_000, () => ev((sel) => [...document.querySelectorAll(`${sel} [data-approval-option]`)].every((b) => !b.disabled), COMMAND)), command?.slice(0, 600));
    await bothThemes('10-a-command-folded', COMMAND);
    check('6c. all of it at one press', await press(`${COMMAND} [data-approval-show-all=""]`) && await seen(`${COMMAND} [data-approval-show-all="less"]`, 5_000) && (await textOf(`${COMMAND} [data-approval-question]`))?.includes('echo done'));
    await bothThemes('11-a-command-open', COMMAND);
    check('6d. read down, it is answered with one press', await readDown(COMMAND) && await press(`${COMMAND} [data-approval-option][data-tone="ok"]`) && await until(20_000, () => ev((sel) => document.querySelector(sel) === null, COMMAND)));

    say('7. the person changes the vote weights, then approves');
    /** Into the field, as a person types: pressed there, what is in it marked, and the keys. */
    const weigh = async (card, name, text) => {
        const field = `${card} [data-request-weight="${AGENTS[name]}"] input`;
        if (!await press(field)) return false;
        await ev((sel) => { document.querySelector(sel).select(); return true; }, field);
        await cdp.send('Input.insertText', { text });
        return until(10_000, () => ev((sel, want) => document.querySelector(sel)?.value === want, field, text));
    };
    const state = (card, name) => ev((sel) => document.querySelector(sel)?.getAttribute('data-weight-state') ?? null, `${card} [data-request-weight="${AGENTS[name]}"]`);
    const fields = (card) => ev((sel) => [...document.querySelectorAll(`${sel} [data-request-weight] input`)].map((i) => [i.getAttribute('aria-label'), i.value]), card);
    const mayApprove = (card) => ev((sel) => document.querySelector(`${sel} [data-approval-option="approve"]`)?.disabled === false, card);
    const NEW = '[data-approval-toast^="council_ask:"]';
    await council('writer', { action: 'request', name: 'Error codes', decides: 'Which error codes the API returns', subjects: ['errors'], kind: 'error-code', members: ['writer', 'builder', 'checker'], preset: 'majority', start: 'owner_gate', weights: { writer: 3 }, why: 'We each added codes the others did not know.' });
    await goTo('genie://dashboard');
    check('7a. each member has its vote weight in a field, also when it is 1', await seen(NEW) && JSON.stringify(await fields(NEW)) === JSON.stringify([['Vote weight of writer', '3'], ['Vote weight of builder', '1'], ['Vote weight of checker', '1']]) && (await textOf(NEW)).includes('writer alone could approve'), await fields(NEW));
    await bothThemes('12-a-new-council-with-its-weights', NEW);
    check('7b. what is no whole number is said there, and nothing can be approved', await weigh(NEW, 'writer', '1.5') && await says(NEW, 'A whole number from 0', 5_000) && !await mayApprove(NEW));
    await bothThemes('13-not-a-vote-weight', NEW);
    /** What this window sends for one goes through this first; null: as it is. */
    const between = (how) => ev((kind) => {
        const door = window.genieTest.councils;
        window.realAct ??= door.act;
        const real = window.realAct;
        door.act = kind === null ? real : async (a) => {
            if (a.kind !== 'weigh-request') return real(a);
            if (kind === 'slow') await new Promise((r) => setTimeout(r, 20_000));
            // Another window was first: the real host, with another number.
            else await real({ ...a, weight: 4 });
            return real(a);
        };
        return true;
    }, how);
    await between('slow');
    check('7c. another number goes by itself; meanwhile it says Saving, and Approve waits for it', await weigh(NEW, 'writer', '1') && await until(5_000, async () => await state(NEW, 'writer') === 'saving') && !await mayApprove(NEW));
    await bothThemes('13b-saving', NEW);
    await between(null);
    check('7c2. then it is saved, and can be approved', await until(40_000, async () => await state(NEW, 'writer') === 'saved') && await mayApprove(NEW));
    check('7d. and a second one, in the same card', await weigh(NEW, 'builder', '2') && await until(15_000, async () => await state(NEW, 'builder') === 'saved'));
    const card2 = await textOf(NEW);
    check('7e. the card says what the person changed, and the warning is gone', card2.includes('writer’s vote weight: 1, asked for 3; builder’s vote weight: 2, asked for 1') && !card2.includes('writer alone could approve'), card2.slice(0, 500));
    await bothThemes('14-other-weights-saved', NEW);
    await between('first');
    check('7e2. one that another window changed first is refused, with why, and the number there is', await weigh(NEW, 'checker', '5') && await says(NEW, 'Not saved: checker’s vote weight has changed since you read it: it is 4 now', 10_000) && JSON.stringify((await fields(NEW)).at(-1)) === JSON.stringify(['Vote weight of checker', '4']), await fields(NEW));
    await bothThemes('14b-refused', NEW);
    await between(null);
    check('7e3. it is typed again, and taken', await weigh(NEW, 'checker', '1') && await until(15_000, async () => await state(NEW, 'checker') === 'saved') && !(await textOf(NEW)).includes('Not saved'));
    const onScreen = (await fields(NEW)).map(([, v]) => Number(v));
    check('7f. approved: the council starts with exactly those', await press(`${NEW} [data-approval-option="approve"]`) && JSON.stringify((await until(30_000, async () => (await overview()).councils.find((c) => c.name === 'Error codes' && c.members.length === 3)))?.members.map((m) => m.weight)) === JSON.stringify(onScreen), onScreen);
    check('7g. the agent is told which ones changed', (await told('writer', 'council_made'))?.includes('weights_changed'));
    await council('builder', { action: 'request_change', council: kit.id, change: [{ member: 'builder', weight: 5 }], why: 'It owns most of these files.' });
    await goTo(`genie://councils/${kit.slug}`);
    check('7h. on a change, on the council’s page, each member has one too', await seen(HERE) && (await fields(HERE)).length === 4, await fields(HERE));
    check('7i. changed there', await weigh(HERE, 'builder', '2') && await until(15_000, async () => await state(HERE, 'builder') === 'saved') && await says(HERE, 'builder’s own vote weight: 1 → 2', 10_000));
    await bothThemes('15-a-change-with-another-weight', HERE);
    check('7j. approved: that is its weight', await press(`${HERE} [data-approval-option="approve"]`) && await until(30_000, async () => (await members()).find((m) => m.id === AGENTS.builder)?.weight === 2) && (await told('builder', 'council_changed'))?.includes('weights_changed'));

    say('8. more than five members');
    const seven = ['writer', 'builder', 'checker', 'planner', 'tester', 'icons', 'search'];
    await council('writer', { action: 'request', name: 'Plain words', decides: 'Which words the pages use', subjects: ['words'], kind: 'wording', members: seven, preset: 'majority', start: 'owner_gate', why: 'We each call the same thing something else.' });
    await goTo('genie://dashboard');
    const unseen = (card) => textOf(`${card} [data-approval-show-all] + span`);
    check('8a. five of seven, how many are not shown yet, and Approve waits', await seen(NEW) && (await fields(NEW)).length === 5 && (await unseen(NEW))?.includes('2 vote weights') && (await unseen(NEW)).includes('not shown yet') && !await mayApprove(NEW), await textOf(NEW));
    await bothThemes('16-seven-members-folded', NEW);
    check('8b. all seven at one press, and Approve can be pressed once they were read', await press(`${NEW} [data-approval-show-all=""]`) && await readDown(NEW) && await until(5_000, async () => (await fields(NEW)).length === 7) && await until(5_000, () => mayApprove(NEW)));
    await bothThemes('17-seven-members-open', NEW);
    check('8c. a wrong number in the last one stays when the others are folded, with why', await weigh(NEW, 'search', '1.5') && await press(`${NEW} [data-approval-show-all="less"]`) && await until(5_000, async () => (await fields(NEW)).length === 6) && (await textOf(`${NEW} [data-request-weight="${AGENTS.search}"]`)).includes('A whole number from 0') && (await unseen(NEW)).includes('1 vote weight') && !await mayApprove(NEW), await textOf(NEW));
    await bothThemes('18-folded-but-the-wrong-one', NEW);
    check('8d. mended there', await weigh(NEW, 'search', '2') && await until(15_000, async () => await state(NEW, 'search') === 'saved'));

    await council('builder', { action: 'request_change', council: kit.id, add: ['tester', 'icons', 'search'].map((agent) => ({ agent })), why: 'They draw the most.' });
    await goTo(`genie://councils/${kit.slug}`);
    check('8e. the same on a change, on the council’s page', await seen(HERE) && (await fields(HERE)).length === 5 && !await mayApprove(HERE), await textOf(HERE));
    await bothThemes('19-a-change-with-seven-folded', HERE);
    check('8f. open', await press(`${HERE} [data-approval-show-all=""]`) && await until(5_000, async () => (await fields(HERE)).length === 7) && await until(5_000, () => mayApprove(HERE)));
    await bothThemes('20-a-change-with-seven-open', HERE);

    if (!WIN) {
        say('9. on a phone');
        const remote = (action) => ev((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
        await remote({ kind: 'settings.set', key: 'remote_access', value: true });
        const listening = await until(30_000, () => ev(() => window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)));
        const pin = (await remote({ kind: 'remote.issuePin' })).pin?.code;
        if (!listening || !pin) throw new Error('Genie does not listen for a phone');
        const main = join(root, 'phone.cjs'), log2 = openSync(join(OUT, 'phone.log'), 'a');
        writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
        phone = spawn(require('electron'), [main, '--no-sandbox', `--remote-debugging-port=${PORT + 1}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${String(listening).replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', log2, log2], detached: true });
        const target = await until(60_000, async () => (await (await fetch(`http://127.0.0.1:${PORT + 1}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')));
        if (!target) throw new Error('the phone never opened its page');
        check('9a. the person lets the phone in', await until(30_000, () => ev(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; })));
        cdp.close();
        cdp = await Cdp.connect(target.webSocketDebuggerUrl);
        await cdp.send('Runtime.enable');
        // As wide as a phone, and tall enough for a whole card in one picture.
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 1300, deviceScaleFactor: 2, mobile: true });
        const onPhone = async (name, selector) => {
            for (const to of ['dark', 'light']) {
                await theme(to);
                await ev((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'start' }); return true; }, selector);
                await sleep(700);
                const taken = await cdp.send('Page.captureScreenshot', { format: 'png' });
                writeFileSync(join(OUT, `${name}-phone-${to}.png`), Buffer.from(taken.result.data, 'base64'));
                say(`SCREENSHOT ${name}-phone-${to}.png`);
            }
            const is = await whole(selector);
            check(`${name}: whole on the phone`, is === 'whole', is);
        };
        const NEW2 = '[data-mobile-item^="council_ask:"]', CHANGE2 = '[data-mobile-item^="council_change:"]';
        check('9b. a new council, with a field for each and what the person changed already', await seen(NEW2, 60_000) && (await fields(NEW2)).length === 5 && !await mayApprove(NEW2), await textOf(NEW2));
        await onPhone('21-a-new-council-folded', NEW2);
        check('9c. all of them', await press(`${NEW2} [data-approval-show-all=""]`) && await until(5_000, async () => (await fields(NEW2)).length === 7));
        check('9d. another number from the phone is saved', await weigh(NEW2, 'writer', '3') && await until(20_000, async () => await state(NEW2, 'writer') === 'saved') && await says(NEW2, 'writer’s vote weight: 3, asked for 1', 10_000), await textOf(NEW2));
        check('9e. a wrong one is said', await weigh(NEW2, 'icons', '1.5') && await says(NEW2, 'A whole number from 0', 5_000));
        await onPhone('22-a-new-council-open', NEW2);
        check('9f. the change too', await seen(CHANGE2) && (await fields(CHANGE2)).length === 5, await textOf(CHANGE2));
        await onPhone('23-a-change', CHANGE2);
    }
    cdp.close();
    await finish(proof.checks.every((c) => c.ok) ? 0 : 1);
} catch (error) {
    check('the run went to its end', false, error instanceof Error ? error.stack ?? error.message : String(error));
    try { const taken = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'failed.png'), Buffer.from(taken.result.data, 'base64')); } catch { /* no window */ }
    await finish(1);
}
