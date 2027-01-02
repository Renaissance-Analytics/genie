#!/usr/bin/env node
/**
 * TAKE OVER AND THE AGENT'S OWN TYNN, AS THE PERSON SEES IT (Tynn #1230): the real app and genie-host, a real pointer, the real
 * keychain, a stand-in `claude` that writes down what it was started with, and a stand-in Tynn over real TLS that can be slow.
 *
 *   1. Tynn is slow: the click shows at once that it works (the button and the strip), the second click opens nothing twice, and
 *      after the wait the window opens without the agent's Tynn and says so in one line. Pressed once more while that window is
 *      open, no second window opens.
 *   2. Tynn answers: the window opens with the agent's own key, nothing is said, the key is in no command line and not in the
 *      workspace, and closing the window leaves none of its files. Then Tynn is slow again: it opens within five seconds, with
 *      that same key (Tynn #1356).
 *   3. No private folder can be written: it does not open, says which folder and why, and stays until read. Once the folder can
 *      be written again, the strip's own Try again opens it.
 *
 * With TAKE_OVER_TYNN_SERVES=<date>, this Tynn serves only that API date, and one thing is shown instead (Tynn #1313): Genie asks
 * it nothing, so the window opens at once and says which of the two is too old, with Genie's update beside it when it is Genie.
 * With a status there (403), a page comes instead of Tynn's version, as from a proxy, and neither is called too old.
 *
 * On a TEST MACHINE only (on Linux under scripts/with-test-keyring.sh). Tynn is reached as scripts/agent-never-minted-cdp.mjs does:
 * HTTPS_PROXY to a local CONNECT proxy, and SSL_CERT_FILE; on Windows, where Genie reads the machine's own roots, the test's is
 * added to what it reads. The second private place is a folder of this run's there, for ProgramData. Every key here is a test word.
 *
 *   node scripts/take-over-tynn-cdp.mjs <out-dir>
 *
 * Out: the pictures, proof.json. Exit 0 every check passed; 1 one failed; 2 cannot run.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; a test machine only'); process.exit(2); }
if (!WIN && !process.env.XDG_RUNTIME_DIR) { console.error('cannot run: no XDG_RUNTIME_DIR'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'take-over-tynn'));
const PORT = Number(process.env.TAKE_OVER_TYNN_CDP_PORT ?? 9593);
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'VM Person', email: 'vm@example.invalid' };
const PROJECT = 'vm-project-1';
const SPOKEN = '2026-12-31', SERVES = process.env.TAKE_OVER_TYNN_SERVES ?? SPOKEN, PAGE = SERVES.length === 3 ? Number(SERVES) : null, APART = PAGE !== null ? `unchecked-${PAGE}` : SERVES === SPOKEN ? null : SERVES > SPOKEN ? 'update-genie' : 'update-tynn';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:inbox'];
const ATLAS = `agent_${'12301230'.repeat(4)}`;
const BEACON = `agent_${'12301231'.repeat(4)}`;
const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'take-over-tynn-'));
const home = join(root, 'home');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const data = join(root, 'user-data');
const workspace = join(homedir(), 'projects', 'orbit-api');
const RECORD = join(root, 'claude-started.jsonl');
/** Where Genie may put a Take Over's private files: its own folder, then one outside the profile. */
const PLACES = [join(runtime, 'claude-launch'), WIN ? join(root, 'program-data') : process.env.XDG_RUNTIME_DIR];
for (const folder of [runtime, data, workspace, join(genieHome, 'credentials'), PLACES[1]]) mkdirSync(folder, { recursive: true });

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

writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'orbit-api', tynn: { projectId: PROJECT } }, null, 2));
// The person's own old entry, which a Take Over must not fall back to.
const OWN = JSON.stringify({ mcpServers: { tynn: { type: 'http', url: 'https://old.example.invalid/mcp' } } });
writeFileSync(join(workspace, '.mcp.json'), OWN);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'orbitapi', path: workspace }]));
const agent = (id, name) => ({ id, workspaceId: 'orbitapi', provider: 'claude', name, instructions: APART ? `.agents/${name}/AGENT.md` : null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' });
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([agent(ATLAS, 'atlas'), agent(BEACON, 'beacon')]));
seedSettings(genieHome, { theme: 'dark' });

// The stand-in CLI: as a terminal program it writes down what it was started with and stays; anything else is the usual stub's.
const stub = join(root, 'claude.mjs');
writeFileSync(stub, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const after = (flag) => { const at = args.indexOf(flag); return at < 0 ? null : args[at + 1]; };
if (args.includes('--settings') && !args.includes('stream-json')) {
    const settings = JSON.parse(readFileSync(after('--settings'), 'utf8'));
    const config = after('--mcp-config');
    appendFileSync(${JSON.stringify(RECORD)}, JSON.stringify({ pid: process.pid, args, cwd: process.cwd(), denied: (settings.deniedMcpServers ?? []).map((s) => s.serverName), servers: config ? JSON.parse(readFileSync(config, 'utf8')).mcpServers : null, env: Object.values(process.env).join(' ') }) + '\\n');
    process.stdout.write('claude is open here\\r\\n');
    process.stdin.resume();
    setInterval(() => {}, 1000);
} else await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts', 'stub-claude.mjs')).href)});
`);
chmodSync(stub, 0o755);
const started = () => { try { return readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } };

const tynn = { slow: APART === null, asked: 0, remote: [], minted: [], waiting: [] };
function answer(req, res) {
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    req.on('end', () => {
        const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        const path = (req.url ?? '').split('?')[0];
        // Which API dates it serves, asked with no key (PM GC-1). Unanswered, Genie takes this for an older Tynn and asks it nothing.
        if (path === '/api/meta' && PAGE !== null) { res.writeHead(PAGE, { 'Content-Type': 'text/html' }); res.end('<html><body>Blocked by the proxy</body></html>'); return; }
        if (path === '/api/meta') return reply(200, { current: SERVES, versions: [{ date: SERVES, sunset: null }], min_genie: '2.0.0-beta.66' });
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (path === '/api/v1/me') return reply(200, USER);
        const agents = path === `/api/v1/projects/${PROJECT}/agents`;
        if (!agents && path !== '/api/v1/projects/agent-token') return reply(404, { message: 'Not Found' });
        if (APART) tynn.asked += 1;
        const go = () => {
            if (agents && req.method === 'GET') return reply(200, { project_id: PROJECT, agents: tynn.remote });
            const body = JSON.parse(text);
            if (agents) {
                const row = { id: `remote-${tynn.remote.length + 1}`, name: body.name, external_id: body.external_id, status: 'active', tokens: [] };
                tynn.remote.push(row);
                return reply(201, { created: true, agent: row });
            }
            const row = tynn.remote.find((r) => r.name === body.agent_name);
            if (!row) return reply(404, { message: 'Not Found' });
            const publicId = String(tynn.minted.length + 1).padStart(26, '0');
            const token = `rpk_${publicId}.${'cd'.repeat(32)}`;
            row.tokens.push({ public_id: publicId, active: true });
            tynn.minted.push({ agent: row.external_id, token });
            return reply(200, { token, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        };
        // SLOW: the agent's own endpoints are asked and say nothing until told to.
        if (tynn.slow) { tynn.asked += 1; tynn.waiting.push(go); } else go();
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
    async shot(name) {
        const taken = await this.send('Page.captureScreenshot', { format: 'png' });
        if (!taken.result?.data) throw new Error(`${name}: no image came back`);
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(taken.result.data, 'base64'));
        say(`SCREENSHOT ${name}.png`);
    }
    async click(selector) {
        const at = await until(15_000, () => this.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; }, selector));
        if (!at) throw new Error(`nothing to click: ${selector}`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    close() { this.#socket.close(); }
}

const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const takeOverTargets = async () => (await targets()).filter((t) => t.type === 'page' && String(t.url).includes('takeover/'));
/** Nothing can be made in a folder, or it can again. */
function writable(place, yes) {
    if (!WIN) { chmodSync(place, yes ? 0o700 : 0o500); return; }
    const user = userInfo().username, said = spawnSync('icacls', yes ? [place, '/remove:d', user] : [place, '/deny', `${user}:(WD,AD)`], { encoding: 'utf8', windowsHide: true });
    if (said.status !== 0) throw new Error(`icacls ${place}: ${said.stdout}${said.stderr}`);
}
/** Every command line running now. */
const commandLines = () => (WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true })
    : spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })).stdout ?? '';
const leftovers = () => PLACES.flatMap((place) => { try { return readdirSync(place).filter((name) => name.startsWith('take-over-')).map((name) => join(place, name)); } catch { return []; } });

const servers = [];
let app = null;
async function finish(code) {
    if (!WIN) writable(PLACES[1], true);
    let host = null;
    try { host = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    try { writeFileSync(join(OUT, 'lifecycle.log'), readFileSync(join(runtime, 'lifecycle.log'))); } catch { /* none */ }
    if (WIN && app) { const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN, log: say }); if (!ended.ok) say(`left running: ${ended.words}`); }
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
setTimeout(() => { check('the run ends within 8 minutes', false); void finish(1); }, 480_000).unref();

try {
    const x509 = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: x509, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(x509).href);
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Take Over Test CA', organization: 'Genie Test', notBefore: from, notAfter: to });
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
        GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: join(root, 'ca.crt'),
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    };
    if (WIN) {
        const roots = join(root, 'roots.cjs');
        writeFileSync(roots, `const tls = require('node:tls'), real = tls.getCACertificates, own = require('node:fs').readFileSync(${JSON.stringify(join(root, 'ca.crt'))}, 'utf8');
if (typeof real === 'function') { tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), own] : real(kind)); require('node:module').syncBuiltinESMExports(); }
`);
        for (const name of Object.keys(env)) if (name !== 'ProgramData' && name.toLowerCase() === 'programdata') delete env[name];
        Object.assign(env, { ProgramData: PLACES[1], APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), NODE_OPTIONS: `--require "${roots.split(sep).join('/')}"` });
    }
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy']) delete env[name];
    const log = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(require('electron'), ['.', ...(WIN ? [] : ['--no-sandbox']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', log, log], detached: !WIN });

    const page = await until(90_000, async () => mainWindow(await targets()));
    if (!page) throw new Error('the window never appeared on its debugger port');
    const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await waitForPageProbe(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    if (!await until(60_000, () => cdp.evaluate('document.querySelector(\'[data-surface="dashboard"]\') !== null'))) throw new Error('the Dashboard never came');
    await closeWhatsNew((expression) => cdp.evaluate(...[].concat(expression)), { log: say });
    if (!APART) check('0. Genie is signed in to the stand-in Tynn', await until(45_000, () => cdp.evaluate((name) => window.genieTest.features.snapshot().then((d) => d?.integrations?.tynn?.user?.name === name), USER.name)));
    await cdp.evaluate((id, path) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: id, workspacePath: path }).then(() => true), 'orbitapi', workspace);
    const open = async (id) => {
        await cdp.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${id}`);
        if (!await until(20_000, () => cdp.evaluate('document.querySelector(\'[data-surface="agent"] [data-action="agent-more"]\') !== null'))) throw new Error('no menu on the agent’s page');
        await sleep(800);
    };
    /** Take over stands in the agent's menu (Tynn #1664). */
    const takeOver = async () => {
        // A press on it while it works does nothing, and leaves the menu open.
        if (!await cdp.evaluate('document.querySelector("[data-menu-item=take-over]") !== null')) await cdp.click('[data-surface="agent"] [data-action="agent-more"]');
        if (!await until(5_000, () => cdp.evaluate('document.querySelector(\'[data-menu-item="take-over"]\') !== null'))) throw new Error('no Take over in the menu');
        await sleep(300);
        await cdp.click('[role="menuitem"]:has([data-menu-item="take-over"])');
    };
    const now = () => cdp.evaluate(() => ({ notice: document.querySelector('[data-take-over-notice]')?.getAttribute('data-take-over-notice') ?? null, words: document.querySelector('[data-take-over-notice]')?.textContent ?? null, busy: document.querySelector('[data-surface="agent"] [data-action="agent-more"]')?.getAttribute('aria-busy') === 'true' }));

    if (APART) {
        const side = PAGE !== null ? `Genie could not check Tynn’s version (status ${PAGE})` : APART === 'update-genie' ? 'this Genie is too old for Tynn' : 'Tynn is too old for this Genie';
        say(`4. this Tynn answers ${SERVES}, and Genie speaks ${SPOKEN}: ${APART}`);
        await sleep(3000);
        // An agent made now: that is when Genie asks Tynn for its key, and its page says what is the matter until it has one.
        const made = await cdp.evaluate(() => window.genieTest.addAgent('orbitapi', { name: 'harbour', purpose: 'Keeps the harbour.', provider: 'claude' }).then((r) => ({ id: r.id ?? null, note: r.note ?? null, reason: r.reason ?? null })));
        if (!made.id) throw new Error(`no agent was made: ${made.reason}`);
        await open(made.id);
        const strip = await until(20_000, () => cdp.evaluate(() => { const el = document.querySelector('[data-tynn-key]'); return el && { state: el.getAttribute('data-tynn-key'), words: el.textContent, update: el.querySelector('[data-tynn-update]') !== null }; }));
        check('4a. the agent’s page says which side is too old; an update button only when it is Genie', strip?.state === APART && strip.words.toLowerCase().includes(side.toLowerCase()) && strip.update === (APART === 'update-genie') && (PAGE === null || !strip.words.includes('too old')) && made.note?.toLowerCase().includes(side.toLowerCase()), { ...strip, note: made.note });
        const row = await cdp.evaluate(() => { const edit = document.querySelector('[data-action="edit-persona"]'), box = edit?.closest('[data-stream="empty"]'); if (!edit || !box) return null; const a = edit.getBoundingClientRect(), b = box.getBoundingClientRect(); return { right: Math.round(a.right), of: Math.round(b.right), whole: a.right <= b.right && document.elementFromPoint(a.right - 3, a.y + a.height / 2)?.closest('[data-action="edit-persona"]') === edit }; });
        check('4b. at 1280 wide the empty page’s Edit button is whole', row?.whole, row);
        await cdp.shot('1-the-agents-page');
        const pressed = Date.now();
        await takeOver();
        const opened = await until(45_000, async () => (await takeOverTargets())[0] ?? null), ms = Date.now() - pressed;
        check('4c. the window opens without waiting for an answer nobody was asked for', opened !== null && ms < 10_000, { ms });
        const said = await Cdp.connect(opened.webSocketDebuggerUrl);
        const words = await until(15_000, () => said.evaluate(() => { const el = document.querySelector('[data-take-over-no-tynn]'); return el && { why: el.getAttribute('data-take-over-no-tynn'), words: el.textContent, update: el.querySelector('[data-tynn-update]') !== null }; }));
        check('4d. it says which side is too old, not that Tynn did not answer; an update button only when it is Genie', words?.why === APART && words.words.includes(side) && !words.words.includes('did not answer') && words.update === (APART === 'update-genie') && (PAGE === null || !words.words.includes('too old')), words);
        check('4e. Tynn was asked nothing about its agents', tynn.asked === 0, tynn.asked);
        await sleep(1500);
        await said.shot('2-the-window');
        if (APART === 'update-genie') {
            const update = () => said.evaluate(() => { const el = document.querySelector('[data-tynn-update]'); return { phase: el?.getAttribute('data-update-phase'), words: el?.closest('span:has([data-tynn-update-note])')?.textContent ?? el?.textContent }; });
            const before = await update();
            // A check may answer within one look: every phase the button goes through is written down as it happens.
            await said.evaluate(() => { const seen = window.phasesSeen = []; new MutationObserver(() => { const now = document.querySelector('[data-tynn-update]')?.getAttribute('data-update-phase'); if (now && now !== seen.at(-1)) seen.push(now); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-update-phase'] }); return true; });
            await said.click('[data-tynn-update]');
            const after = await until(20_000, async () => { const u = await update(), seen = await said.evaluate(() => window.phasesSeen); return seen.includes('checking') && u.phase !== 'checking' ? { ...u, seen } : null; });
            check('4f. pressed, the button shows what became of it', after !== null, { before, after });
            await said.shot('3-the-update-asked-for');
        }
        said.close();
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 621, height: 700, deviceScaleFactor: 1, mobile: false });
        await cdp.evaluate(() => { window.location.hash = '#genie://files/orbitapi'; return true; });
        const dock = await until(20_000, () => cdp.evaluate(() => { const el = document.querySelector('[data-action="bring-back-files"]'); if (!el) return null; const text = document.createRange(); text.selectNodeContents(el); return { lines: new Set([...text.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size, right: Math.round(el.getBoundingClientRect().right) }; }));
        check('4g. at 621 wide the files window’s Dock it back is on one line, inside the window', dock?.lines === 1 && dock.right <= 621, dock);
        await cdp.shot('4-the-files-window');
        await finish(proof.checks.every((c) => c.ok) ? 0 : 1);
    }

    say('1. Tynn is slow');
    await open(ATLAS);
    await cdp.evaluate(() => {
        window.takeOverSeen = { clicked: null, said: null };
        document.addEventListener('click', (e) => { if (e.target.closest('[role="menuitem"]')) window.takeOverSeen.clicked ??= performance.now(); }, { capture: true });
        new MutationObserver(() => { if (document.querySelector('[data-take-over-notice="opening"]')) window.takeOverSeen.said ??= performance.now(); }).observe(document.body, { childList: true, subtree: true });
        return true;
    });
    const began = Date.now();
    await takeOver();
    await sleep(700);
    const first = await now();
    check('1a. the click shows at once that it works: the button and the strip', first.notice === 'opening' && first.busy, first);
    const seen = await cdp.evaluate('window.takeOverSeen');
    check('1b. within 200 ms of the click', seen.said !== null && seen.said - seen.clicked < 200, { ms: seen.said === null ? null : Math.round(seen.said - seen.clicked) });
    check('1c. Tynn was asked and has not answered', await until(5_000, () => tynn.asked > 0), { asked: tynn.asked });
    await cdp.shot('1-the-wait');
    await takeOver();
    await sleep(700);
    const second = await now();
    check('1d. the second click still shows it working', second.notice === 'opening' && second.busy, second);
    await cdp.shot('2-after-a-second-click');
    const without = await until(45_000, async () => (await takeOverTargets())[0] ?? null);
    const waited = Date.now() - began;
    check('1e. the window opens within five seconds, and not before the wait', without !== null && waited > 3_000 && waited < 5_000, { ms: waited });
    const ran = await until(15_000, () => started()[0] ?? null);
    check('1f. Claude Code runs once, with the name tynn denied and only Genie’s own server given', started().length === 1 && ran.denied.includes('tynn') && Object.keys(ran.servers ?? {}).join() === 'genie', { runs: started().length, denied: ran?.denied, given: Object.keys(ran?.servers ?? {}) });
    const tui = await Cdp.connect(without.webSocketDebuggerUrl);
    const line = await until(15_000, () => tui.evaluate('document.querySelector("[data-take-over-no-tynn]")?.textContent ?? null'));
    check('1g. the window says it has no Tynn, and why, in one line', line?.includes('no Tynn in this window') && line.includes('Tynn did not answer'), line);
    await sleep(1500);
    await tui.shot('3-the-window-without-tynn');
    check('1h. one window, for both clicks', (await takeOverTargets()).length === 1);
    check('1i. the strip is gone once it is open', (await now()).notice === null);
    await takeOver();
    await sleep(3000);
    check('1k. pressed again while its window is open: still that one window, and one Claude Code', (await takeOverTargets()).length === 1 && started().length === 1, { windows: (await takeOverTargets()).length, runs: started().length });
    tui.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${without.id}`);
    check('1j. closed, none of its files is left', await until(15_000, () => leftovers().length === 0), leftovers());

    say('2. Tynn answers');
    tynn.slow = false;
    for (const go of tynn.waiting.splice(0)) { try { go(); } catch { /* the asker has gone */ } }
    await open(BEACON);
    await takeOver();
    const withKey = await until(30_000, () => started()[1] ?? null);
    const minted = tynn.minted.find((m) => m.agent === BEACON)?.token;
    const given = withKey?.servers?.tynn;
    check('2a. Claude Code gets the agent’s own Tynn, and not the old entry', Boolean(minted) && given?.url === 'https://tynn.ai/mcp/tynn' && JSON.stringify(given.headers).includes(minted), { url: given?.url, keyed: Boolean(minted) });
    const key = minted ?? 'no key';
    const processes = commandLines();
    // The control: this start's own settings file is in a command line that was read, so a key in one would be seen.
    const itself = withKey?.args[withKey.args.indexOf('--settings') + 1] ?? 'no start';
    check('2b. the key is in no command line and not in the program’s environment', processes.includes(itself) && !processes.includes(key) && withKey !== null && !withKey.args.join(' ').includes(key) && !withKey.env.includes(key));
    // The workspace is trusted, so Genie's own `genie` entry stands beside the person's; theirs is theirs, and nothing else is there.
    const file = readFileSync(join(workspace, '.mcp.json'), 'utf8');
    const { mcpServers, ...rest } = JSON.parse(file);
    check('2c. the person’s own entry is as it was, with only Genie’s own beside it, and no key', JSON.stringify(mcpServers.tynn) === JSON.stringify(JSON.parse(OWN).mcpServers.tynn) && Object.keys(mcpServers).every((name) => ['tynn', 'genie'].includes(name)) && Object.keys(rest).length === 0 && !file.includes(key), { servers: Object.keys(mcpServers), besides: Object.keys(rest) });
    const keyed = await until(15_000, async () => (await takeOverTargets())[0] ?? null);
    if (!keyed) throw new Error('no Take Over window with the key');
    const tui2 = await Cdp.connect(keyed.webSocketDebuggerUrl);
    await sleep(2000);
    check('2d. nothing is said about Tynn', await tui2.evaluate('document.querySelector("[data-surface=takeover]") !== null && document.querySelector("[data-take-over-no-tynn]") === null'));
    await tui2.shot('4-the-window-with-tynn');
    check('2e. its private files are there while it runs', leftovers().length === 1, leftovers().length);
    tui2.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${keyed.id}`);
    check('2f. closed, none of its files is left', await until(15_000, () => leftovers().length === 0), leftovers());
    const logged = ['lifecycle.log', 'genie-host.log'].flatMap((name) => [join(runtime, name), join(genieHome, 'logs', name)]).filter(existsSync);
    check('2g. the key is in no log', logged.length > 0 && logged.every((file) => !readFileSync(file, 'utf8').includes(key)), logged.length);

    say('2b. Tynn is slow again');
    tynn.slow = true;
    const again = Date.now();
    await takeOver();
    const quick = await until(45_000, async () => (await takeOverTargets())[0] ?? null), after = Date.now() - again;
    check('2h. the window opens within five seconds', quick !== null && after < 5_000, { ms: after });
    const kept = await until(15_000, () => started()[2] ?? null);
    check('2i. with the key the agent has', Boolean(minted) && JSON.stringify(kept?.servers?.tynn?.headers ?? {}).includes(minted) && tynn.minted.filter((m) => m.agent === BEACON).length === 1, { keyed: JSON.stringify(kept?.servers?.tynn?.headers ?? {}).includes(key) });
    if (!quick) throw new Error('no Take Over window while Tynn is slow');
    const tui3 = await Cdp.connect(quick.webSocketDebuggerUrl);
    await sleep(2000);
    check('2j. nothing is said about Tynn', await tui3.evaluate('document.querySelector("[data-surface=takeover]") !== null && document.querySelector("[data-take-over-no-tynn]") === null'));
    await tui3.shot('4b-tynn-is-slow-and-it-has-its-key');
    tui3.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${quick.id}`);
    await until(15_000, () => leftovers().length === 0);
    tynn.slow = false;
    for (const go of tynn.waiting.splice(0)) { try { go(); } catch { /* the asker has gone */ } }

    say('3. no private folder can be written');
    for (const place of PLACES) writable(place, false);
    await takeOver();
    const refused = await until(20_000, async () => { const n = await now(); return n.notice === 'refused' ? n : null; });
    check('3a. it does not open, and says which folder and why', refused !== null && PLACES.every((place) => refused.words.includes(place)) && /EACCES|EPERM|permission denied|not permitted/i.test(refused.words), refused);
    check('3b. nothing was started and no window is open', started().length === 3 && (await takeOverTargets()).length === 0);
    await cdp.shot('5-it-does-not-open');
    await sleep(65_000);
    await cdp.evaluate(() => { window.location.hash = '#genie://settings/mcp'; return true; });
    await sleep(1200);
    const later = await now();
    check('3c. a minute later, on another page, it still says so', later.notice === 'refused', later);
    await cdp.shot('6-still-there-on-another-page');
    for (const place of PLACES) writable(place, true);
    await cdp.click('[data-action="take-over-again"]');
    check('3d. once the folder can be written, Try again opens it', await until(30_000, () => started().length === 4) && await until(15_000, async () => (await takeOverTargets()).length === 1));
    check('3e. and the strip is gone', await until(5_000, async () => (await now()).notice === null));
} catch (error) {
    check('the run got to its end', false, String(error?.stack ?? error).slice(0, 600));
}
await finish(proof.checks.every((c) => c.ok) ? 0 : 1);
