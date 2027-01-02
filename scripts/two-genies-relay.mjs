/**
 * TWO REAL GENIES AND THE RELAY BETWEEN THEM (Tynn #1260, #1261), for a row on a TEST MACHINE, never a desktop. Not a row
 * itself: a row imports `twoGenies` (scripts/remote-long-chat-cdp.mjs).
 *
 * Both apps are real: their genie-host, their keychain, the relay link, its sealing and its frame cap are the product's own.
 * Stand-ins, both here: TYNN (accounts, registration, tickets, grants, over real TLS through a CONNECT proxy, as
 * tynn-approvals-cdp.mjs does) and THE RELAY (genie-cloud's rules, as test/support/relay-e2e/relay-process.ts). Each side has
 * its own home, user data, temp folder, session bus and keyring, and may run from its own app folder, so the host can be an
 * older release. Names and keys are test words.
 *
 *   const g = await twoGenies({ out, host: { app, seed }, viewer: { seed }, grant: { cap: 'control', scope: ['workspace:sample'] } });
 *   await g.host.start(); await g.viewer.start();     a CDP page each: g.host.page, g.viewer.page
 *   const remote = await g.connect();                 the viewer's window of the host, let in at the host's own screen; or
 *   const remote = await g.dial(); await g.allow();   the same in two steps: nothing answers for the person at the host
 *   g.state.grant = {...}; g.state.seconds = 5;       what the next grant says, and how long it lasts
 *   g.host.signInCode()                              a code for a new sign-in to the stand-in Tynn, good once
 *   await g.host.restart();                          its app and genie-host end and start again, on what they kept; `restart(between)`: what is run in between
 *   await g.host.restart(between, { quit: true });   the same, ended as a person ends it: Quit, "Shut down everything". Without it
 *                                                    Genie is ended from outside, which on Windows is a sudden end: it starts in
 *                                                    safe mode and says so. Only a side given `inspect: true` can be asked to quit
 *   g.relay.hold('answers');                         the host hears the viewer, its answers wait; 'both': neither hears the other
 *   g.relay.release();                                what waited is carried, in order; g.relay.drop() loses it, and the link with it
 *   g.relay.away();  g.relay.back();                the same, and no window is let in again until it is back
 *   g.revoke();                                       the grant is no longer active, and none is given
 *   tynn: (method, path, body, side) => [status, answer], 'drop' (no answer) or null, or a promise of one   what else the stand-in Tynn answers
 *   outside: async (host) => true                     that host of the real network is reached, when it answers so (a download, held until a row lets it)
 *   await g.end();                                    true when everything it started is gone
 *
 * ON WINDOWS it runs in the signed-in person's session. One Windows user has one Credential Manager, so each side's entries carry
 * its own home's name there (`ownNamesInCredentialManager`, written into THIS machine's node_modules), and the stand-in Tynn's
 * certificate is given to the processes of this run by a file they load first. Neither touches what a site's certificate is judged by.
 * STAND_IN_TAILSCALE, when a row sets it, is the program those processes run where Genie looks for tailscale.exe.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { appVersion, closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { alive, Cdp, cleanQuit } from './crash-cdp-lib.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32';
const BEGAN = Date.now();

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), '..');
const require = createRequire(import.meta.url);
export const HOST_WORKSTATION = 'ws_sample_host';
export const HOST_NAME = 'studio';
/** The id a managed host (`host.managed`) was given: a cloud workstation's own form. */
export const MANAGED_WORKSTATION = '01sample0cloud0workstation';
export const WORKSPACE = 'sample';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** Which Codex is chosen for a Genie of a pair. `null`: none, also when this script was itself started with one chosen (an earlier row of the same run left it). */
export function withCodex(env, codex, stub) {
    const { GENIE2_CODEX_BINARY: _left, ...rest } = env;
    return codex === null ? rest : { ...rest, GENIE2_CODEX_BINARY: codex ?? stub };
}

export async function until(read, ms = 60_000, every = 300) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await read(); if (v) return v; } catch { /* not there yet */ }
        await sleep(every);
    }
    return null;
}

// ── ONE SIDE, on a session bus and keyring of its own: this script again, which keeps the pairing there and runs the app ──
if (process.argv[2] === '--side') {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
    const side = JSON.parse(readFileSync(process.argv[3], 'utf8'));
    const { AsyncEntry } = require('@napi-rs/keyring');
    writeFileSync(`${process.argv[3]}.bus`, process.env.DBUS_SESSION_BUS_ADDRESS ?? '');
    // A cloud workstation is given none: it signs in by itself.
    if (side.pairing !== null) await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(side.pairing);
    // Started again (`restart()`) on the same session bus and keyring: when everything it ran is gone, which removes the file.
    const again = `${process.argv[3]}.again`;
    for (;;) {
        const app = spawn(createRequire(join(side.app, 'package.json'))('electron'), [...(side.inspect ? [`--inspect=${side.inspect}`] : []), '.', ...(WIN ? [] : ['--no-sandbox', '--password-store=gnome-libsecret']), `--genie-browser-debug-port=${side.port + 100}`, `--remote-debugging-port=${side.port}`, `--user-data-dir=${side.data}`], { cwd: side.app, stdio: 'inherit' });
        const code = await new Promise((r) => { app.on('exit', (c) => r(c ?? 1)); });
        if (!existsSync(again)) process.exit(code);
        writeFileSync(`${again}.ended`, ''); // Seen by whoever waits for it: only now can the file go without ending this too.
        while (existsSync(again)) await sleep(200);
        rmSync(`${again}.ended`, { force: true });
    }
}

export class Page {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const page = new Page();
        page.#socket = new WebSocket(url);
        page.#socket.addEventListener('message', (event) => {
            const frame = JSON.parse(event.data);
            const done = page.#pending.get(frame.id);
            if (typeof done === 'function') { page.#pending.delete(frame.id); done(frame); }
        });
        await new Promise((ok, no) => { page.#socket.addEventListener('open', ok, { once: true }); page.#socket.addEventListener('error', () => no(new Error('CDP socket error')), { once: true }); });
        await page.send('Runtime.enable');
        await page.send('Page.enable');
        return page;
    }
    send(method, params = {}, ms = 30_000) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a function run in the page with its values as CDP arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    size(width, height) { return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); }
    async shot(file) {
        await sleep(700);
        const r = await this.send('Page.captureScreenshot', { format: 'png' });
        if (!r.result?.data) throw new Error(`${file}: no image came back`);
        writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

/** The name a grant says. */
const nameIn = (grant) => { try { return JSON.parse(Buffer.from(String(grant).split('.')[1], 'base64url').toString('utf8')).name ?? null; } catch { return null; } };

/** The relay, on real WebSockets: it carries sealed frames and stamps the session on a member's. */
async function startRelay() {
    const { WebSocketServer } = require('ws');
    const hosts = new Map(), sessions = new Map();
    let nextSid = 0;
    // A slow line and one that breaks (Tynn #1285): what is held is carried later, or lost.
    const held = { way: null, frames: [], away: false }, asked = { frames: 0 };
    const carry = (answer, send) => { if (held.way === 'both' || (held.way === 'answers' && answer)) held.frames.push(send); else send(); };
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    const largest = { bytes: 0 };
    // Who ended which connection, and why, for a row that fails (Tynn #1736).
    const ended = [], over = (sid, by) => { ended.push(`${new Date().toISOString()} ${sid} ended by ${by}`); };
    server.on('connection', (socket, request) => {
        const path = new URL(request.url ?? '/', 'ws://relay').pathname;
        let hostOf = null, sid = null;
        socket.on('error', () => {});
        socket.on('message', (raw) => {
            largest.bytes = Math.max(largest.bytes, raw.length);
            const text = String(raw);
            let msg;
            try { msg = JSON.parse(text); } catch { return; }
            if (path === '/ws/host') {
                if (hostOf === null) {
                    if (msg.type !== 'host-hello' || typeof msg.workstationId !== 'string') { socket.close(); return; }
                    hostOf = msg.workstationId;
                    hosts.set(hostOf, socket);
                    socket.send(JSON.stringify({ type: 'host-welcome', workstationId: hostOf }));
                    return;
                }
                const s = sessions.get(String(msg.sid));
                if (!s) return;
                carry(true, () => s.member.send(text));
                if (msg.channel === 'control' && (msg.kind === 'close' || msg.kind === 'error')) { over(msg.sid, `the machine: ${msg.kind} ${msg.reason ?? ''}`); sessions.delete(String(msg.sid)); s.member.close(); }
                return;
            }
            if (path !== '/ws/member') { socket.close(); return; }
            if (sid === null) {
                if (msg.type !== 'member-hello') { socket.close(); return; }
                if (held.away) { socket.terminate(); return; }
                const host = hosts.get(String(msg.workstationId));
                if (!host) { socket.send(JSON.stringify({ type: 'error', code: 'no-host', reason: 'workstation not connected' })); socket.close(); return; }
                sid = `sid_${++nextSid}`;
                sessions.set(sid, { workstationId: String(msg.workstationId), member: socket, who: nameIn(msg.grant) });
                socket.send(JSON.stringify({ type: 'member-welcome', sid }));
                host.send(JSON.stringify({ kind: 'open', channel: 'control', sid, payload: { grant: msg.grant } }));
                return;
            }
            const s = sessions.get(sid);
            asked.frames += 1;
            if (s) carry(false, () => hosts.get(s.workstationId)?.send(JSON.stringify({ ...msg, sid })));
        });
        socket.on('close', () => {
            if (hostOf !== null && hosts.get(hostOf) === socket) {
                hosts.delete(hostOf);
                for (const [id, s] of [...sessions]) if (s.workstationId === hostOf) { over(id, 'the machine, which left the relay'); sessions.delete(id); s.member.close(); }
            }
            const s = sid === null ? undefined : sessions.get(sid);
            if (s?.member === socket) {
                over(sid, s.cut ? 'this row itself: it cut the line' : 'the window\'s side: it closed its connection');
                sessions.delete(sid);
                hosts.get(s.workstationId)?.send(JSON.stringify({ kind: 'close', channel: 'control', sid, reason: 'member left' }));
            }
        });
    });
    // As genie-cloud does: a host that hears no ping takes its link for lost.
    const beat = setInterval(() => { for (const h of hosts.values()) h.ping(); }, 30_000);
    await new Promise((r) => server.on('listening', r));
    return { url: `ws://127.0.0.1:${server.address().port}`, hosts, sessions, largest, asked, ended,
        hold: (way) => { held.way = way; },
        release: () => { held.way = null; for (const send of held.frames.splice(0)) send(); },
        /** `who`: only the one of that name. */
        drop: (who = null) => { held.way = null; held.frames.length = 0; for (const s of [...sessions.values()]) if (who === null || s.who === who) { s.cut = true; s.member.terminate(); } },
        away: () => { held.away = true; held.way = null; held.frames.length = 0; for (const s of [...sessions.values()]) { s.cut = true; s.member.terminate(); } },
        back: () => { held.away = false; },
        close: () => { clearInterval(beat); for (const c of server.clients) c.terminate(); server.close(); } };
}

const KEYRING_MARK = '// two-genies-relay: each home its own names';
/** Windows only, and only on a test machine: the keyring package of `app` puts the home's own word before every service name. */
function ownNamesInCredentialManager(app) {
    const file = join(app, 'node_modules', '@napi-rs', 'keyring', 'index.js'), was = readFileSync(file, 'utf8');
    if (was.includes(KEYRING_MARK)) return;
    writeFileSync(file, `${was}
${KEYRING_MARK}
;(() => {
    const home = process.env.GENIE_HOME;
    if (!home) return;
    const own = require('node:crypto').createHash('sha256').update(home.toLowerCase().split(String.fromCharCode(92)).join('/')).digest('hex').slice(0, 8);
    for (const name of ['AsyncEntry', 'Entry']) {
        const Real = module.exports[name];
        if (Real) module.exports[name] = new Proxy(Real, { construct: (T, [service, ...rest]) => new T(own + '-' + service, ...rest) });
    }
})();
`);
}
/** Loaded first by this run's processes on Windows: Genie reads the machine's roots there, and the stand-in Tynn's is added. */
const STAND_IN_ROOT = `const tls = require('node:tls'), { readFileSync } = require('node:fs'), { syncBuiltinESMExports } = require('node:module');
if (process.env.STAND_IN_CA && typeof tls.getCACertificates === 'function') {
    const real = tls.getCACertificates;
    tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), readFileSync(process.env.STAND_IN_CA, 'utf8')] : real(kind));
    syncBuiltinESMExports();
}
// A row's stand-in for the tailscale program, in the one place Genie looks for it (tailscale-cli.ts), where only an administrator writes.
if (process.env.STAND_IN_TAILSCALE) {
    const fs = require('node:fs'), child = require('node:child_process'), { promisify } = require('node:util');
    const place = (p) => String(p).split(String.fromCharCode(92)).join('/').toLowerCase() === 'c:/program files/tailscale/tailscale.exe';
    const instead = (p) => (place(p) ? process.env.STAND_IN_TAILSCALE : p);
    const { existsSync } = fs, { execFile, spawn } = child;
    fs.existsSync = (p) => existsSync(instead(p));
    child.spawn = (file, ...rest) => spawn(instead(file), ...rest);
    child.execFile = Object.assign((file, ...rest) => execFile(instead(file), ...rest), { [promisify.custom]: (file, ...rest) => execFile[promisify.custom](instead(file), ...rest) });
    syncBuiltinESMExports();
}
`;

/**
 * `host.app` / `viewer.app`: the folder of a built Genie (this one when not given). `seed(dirs)` writes into that side's home
 * before it starts: `{ home, genieHome, runtime, temp, workspace }`. `codex`: another stand-in Codex than stub-codex.mjs; `null`: none is chosen, so PATH is searched. `agents`: rows for its agents.json (id, name, and more).
 * `second`: one more visitor, somebody else (`g.second`), with a `grant` of their own beside `seed` (Tynn #1293); `third` (`g.third`): another.
 * `state.removed`: it was taken off Tynn, until it registers again. `state.local`: false = Tynn says it is a cloud machine; unset = it does not say (Tynn #1323).
 * `state.link = true` afterwards: the machine is a share link's, as Tynn lists it since its links last (#1319), and not at all once that
 * is over: `session_only` false, the link told by `share_origin`, and `state.until`, a day, or no end when it is not given.
 * `host.managed`: a cloud workstation, which was given its id and key, is signed in by itself and is never registered (Tynn #1567);
 * Linux only, as those are. `host.env`: more of its environment, read after its `seed`. `side.leave()`: its window and app are ended and its host goes on.
 * `state.over`: the code of a link that is over. `state.locked`: its owner locked it. `state.others`: more rows on the viewer's list.
 */
export async function twoGenies({ out, host = {}, viewer = {}, second = null, third = null, grant = { cap: 'control', scope: [`workspace:${WORKSPACE}`] }, tynn: more = null, open = null, outside = null, say = console.log }) {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') throw new Error('refused: this launches Electron and writes keychain entries; it runs only on CI or a test machine');
    if (!WIN && process.platform !== 'linux') throw new Error('refused: Linux and Windows test machines only');
    process.env.GENIE_PAGE_PROBE ??= '1';
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), 'two-genies-'));
    const relay = await startRelay();
    const key = generateKeyPairSync('ed25519');
    const jwk = { ...key.publicKey.export({ format: 'jwk' }), kid: 'tynn-1', alg: 'EdDSA' };
    const state = { grant, seconds: 900, active: true, minted: 0, enrolled: new Map(), unknown: new Set() };
    const hostId = host.managed ? MANAGED_WORKSTATION : HOST_WORKSTATION;
    if (host.managed && WIN) throw new Error('refused: a cloud workstation runs Linux');

    // ── TYNN ──
    const people = new Map(), codes = new Map();
    const thumbprint = (k) => createHash('sha256').update(`{"crv":"${k.crv}","kty":"${k.kty}","x":"${k.x}"}`, 'utf8').digest('base64url');
    const mint = (person, pop) => {
        state.minted += 1;
        const text = `${b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 'tynn-1' })}.${b64({
            aud: hostId, exp: Math.floor(Date.now() / 1000) + state.seconds, jti: `grant-${state.minted}`, sub: person.id, name: person.name,
            src: 'share', share_origin: 'link', cnf: { jkt: thumbprint(pop) }, ...(person.side === 'second' ? second.grant : person.side === 'third' ? third.grant : state.grant),
        })}`;
        return `${text}.${sign(null, Buffer.from(text), key.privateKey).toString('base64url')}`;
    };
    const tynnAnswers = (req, res) => {
        let sent = '';
        req.on('data', (chunk) => { sent += chunk; });
        req.on('end', async () => {
            const path = (req.url ?? '/').split('?')[0];
            const body = sent ? JSON.parse(sent) : null;
            const reply = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
            if (path === '/api/meta') return reply(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' });
            if (path === '/api/v1/workstations/grants/public-keys') return reply(200, { keys: [jwk] });
            if (path === '/api/v1/workstations/grants/introspect') return reply(200, { active: state.active });
            // What Tynn answers anybody: its Marketplace asks for no sign-in.
            const anyone = await open?.(req.method, path);
            if (anyone) return reply(anyone[0], anyone[1]);
            const auth = String(req.headers.authorization ?? '');
            // A sign-in code (`side.signInCode()`), good once: who it is for, and the sign-in this computer keeps from now on.
            const code = /(?:^|;)[ ]*genie_token=([A-Za-z0-9]{64})/.exec(String(req.headers.cookie ?? ''))?.[1];
            if (path === '/api/v1/me' && auth === '' && codes.has(code)) {
                const { person: who, pairing } = codes.get(code);
                codes.delete(code); people.set(pairing, { ...who, since: Date.now() });
                return reply(200, { id: who.id, name: who.name, email: who.email, pairing_token: pairing, pairing_scopes: SCOPES });
            }
            if (path === '/api/v1/pairing-token' && req.method === 'DELETE' && people.delete(auth.replace(/^Bearer /, ''))) return reply(200, { revoked: true });
            // The host's own proof, not a sign-in; the stand-in does not check it (its key is what the member checks).
            // What a cloud workstation asks with the key it was given (Tynn #1567).
            if (host.managed && auth.startsWith('Workstation ') && path.startsWith(`/api/v1/workstations/${hostId}/`)) {
                const what = path.split('/').at(-1);
                if (what === 'tynn-sign-in') return reply(200, { token: hostPairing, scopes: ['genie:cloud-machine'], workstation_id: hostId, user: { id: 'user-host' } });
                if (req.method === 'PUT' && ['remote-access', 'sudden-ends'].includes(what)) return reply(200, { ok: true });
            }
            if (auth.startsWith('Workstation ') && path === `/api/v1/workstations/${hostId}/relay-ticket`) return state.removed ? reply(410, { error: 'workstation_removed', message: 'This machine was removed from Tynn.' }) : reply(200, { ticket: 'ticket-1', relay_endpoint: relay.url });
            // What the machine asks for itself about its contacts (Tynn #1555), by the same proof.
            const its = auth.startsWith('Workstation ') && /^[/]api[/]v1[/]workstations[/][^/]+[/]relationships/.test(path) ? await more?.(req.method, path, body, 'machine', req.headers) : null;
            if (its === 'drop') return req.socket.destroy();
            if (its) return reply(its[0], its[1]);
            const person = people.get(auth.replace(/^Bearer /, ''));
            if (!person) return reply(404, { message: 'Not Found' });
            if (path === '/api/v1/me') return reply(200, { id: person.id, name: person.name, email: person.email });
            if (path === '/api/v1/projects') return reply(200, { data: [] });
            // `state.removedAt`: as Tynn does it, a sign-in from before the removal adds nothing back (Tynn #1790).
            if (path === '/api/v1/workstations/self-register' && person.side === 'host' && state.removed && state.removedAt !== undefined && (person.since ?? 0) <= state.removedAt) { state.refusedOld = (state.refusedOld ?? 0) + 1; return reply(410, { error: 'workstation_removed', message: 'This machine was removed from Tynn.' }); }
            if (path === '/api/v1/workstations/self-register' && person.side === 'host') { state.registered = (state.registered ?? 0) + 1; state.removed = false; }
            if (path === '/api/v1/workstations/self-register') return reply(201, { workstation: { id: person.workstation }, enrollment: { workstation_id: person.workstation, secret: 'enroll-once' } });
            if (path === `/api/v1/workstations/${person.workstation}/enroll`) { state.enrolled.set(person.workstation, body.host_public_key); return reply(200, { ok: true }); }
            if (path === '/api/v1/workstations/me') return reply(200, { workstation: { id: person.workstation, ...(person.side === 'host' && state.local !== undefined ? { is_local: state.local } : {}) }, ...(person.side === 'host' && state.removed ? { removed: true } : {}) });
            if (path === '/api/v1/workstations/connectable') {
                if (person.side === 'viewer' && state.link && !state.active) return reply(200, { workstations: state.others ?? [] });
                return reply(200, { workstations: person.side !== 'host' ? [{ id: hostId, name: HOST_NAME, status: state.locked ? 'locked' : 'active', connectable: state.active && !state.locked, is_local: true, source: 'share', registered_by_you: false, online: relay.hosts.has(hostId), ...(state.link && person.side === 'viewer' ? { share_origin: 'link', session_only: false, access_until: state.until ?? null } : {}) }, ...(person.side === 'viewer' ? state.others ?? [] : [])] : [] });
            }
            if (person.side !== 'host' && path === `/api/v1/workstations/${hostId}/connect-grant` && state.active) {
                return reply(201, { token: mint(person, body.pop_jwk), relay_endpoint: relay.url, host_public_key: state.enrolled.get(hostId) ?? null });
            }
            if (person.side !== 'host' && state.over && path === `/api/v1/workstations/${hostId}/connect-grant`) return reply(410, { error: state.over, message: 'This share link is over.' });
            const given = await more?.(req.method, path, body, person.side, req.headers);
            if (given === 'drop') return req.socket.destroy();
            if (given) return reply(given[0], given[1]);
            state.unknown.add(`${req.method} ${path}`);
            return reply(404, { message: 'Not Found' });
        });
    };
    const x509 = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: x509, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(x509).href);
    const notBefore = new Date(Date.now() - 86_400_000), notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Two Genies Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    const caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const standInRoot = join(root, 'stand-in-root.cjs');
    writeFileSync(standInRoot, STAND_IN_ROOT);
    const tynn = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    await new Promise((r) => tynn.listen(0, '127.0.0.1', r));
    const proxy = createHttpServer();
    proxy.on('connect', async (req, client, head) => {
        client.on('error', () => client.destroy());
        const [name, port] = String(req.url ?? '').split(':'), ours = name === 'tynn.ai';
        if (!ours && !(port === '443' && outside !== null && await outside(name))) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(ours ? tynn.address().port : 443, ours ? '127.0.0.1' : name, () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

    // ── THE TWO SIDES ──
    const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
    let hostPairing = null;
    function side(name, given, person, port) {
        const dir = join(root, name), home = join(dir, 'home'), genieHome = join(home, '.genie'), runtime = join(genieHome, 'runtime');
        const data = join(dir, 'user-data'), temp = join(dir, 'tmp'), workspace = join(dir, 'sample-project'), app = resolve(given.app ?? ROOT);
        for (const d of [runtime, data, temp, workspace, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
        const pairing = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FA${{ host: 'H', viewer: 'V', second: 'S', third: 'T' }[name]}.${{ host: 'ab', viewer: 'cd', second: 'ef', third: '12' }[name].repeat(32)}`;
        people.set(pairing, { ...person, side: name });
        if (name === 'host') hostPairing = pairing;
        writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'sample-project' }, null, 2)}\n`);
        writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(name === 'host' ? [{ id: WORKSPACE, path: workspace }] : []));
        writeFileSync(join(runtime, 'agents.json'), JSON.stringify((given.agents ?? []).map((a) => ({ workspaceId: WORKSPACE, provider: 'codex', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none', ...a }))));
        seedSettings(genieHome, { theme: 'dark', default_agent: 'codex', remote_access: name === 'host' }, appVersion(app));
        if (!given.managed) writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: person.id, scopes: SCOPES }), { mode: 0o600 });
        const dirs = { home, genieHome, runtime, temp, workspace };
        given.seed?.(dirs);
        const stub = given.codex ?? join(ROOT, 'scripts', 'stub-codex.mjs');
        if (given.codex !== null) chmodSync(stub, 0o755);
        const env = {
            ...withCodex(process.env, given.codex, stub), HOME: home, GENIE_HOME: genieHome, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
            TMPDIR: temp, GENIE_PAGE_PROBE: '1', HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: caFile,
            PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
        };
        if (WIN) {
            ownNamesInCredentialManager(app);
            Object.assign(env, { USERPROFILE: home, TEMP: temp, TMP: temp, STAND_IN_CA: caFile, NODE_OPTIONS: `--require "${standInRoot.replaceAll('\\', '/')}"` });
        }
        if (given.managed) {
            const own = generateKeyPairSync('ed25519'), file = join(dir, 'machine.pem');
            writeFileSync(file, own.privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
            state.enrolled.set(hostId, own.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));
            Object.assign(env, { GENIE_MACHINE_ID: hostId, GENIE_MACHINE_KEY_FILE: file });
        }
        Object.assign(env, given.env ?? {});
        for (const n of ['https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[n];
        const spec = join(dir, 'side.json');
        writeFileSync(spec, JSON.stringify({ app, port, data, pairing: given.managed ? null : pairing, inspect: given.inspect === true ? port + 200 : null }));
        const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const me = {
            name, ...dirs, port, app, version: appVersion(app), page: null,
            async start() {
                const log = openSync(join(out, `electron-${name}.log`), 'a');
                me.child = WIN
                    ? spawn(process.execPath, [SELF, '--side', spec], { cwd: ROOT, env, stdio: ['ignore', log, log], windowsHide: true })
                    : spawn('dbus-run-session', ['--', 'bash', join(ROOT, 'scripts', 'with-test-keyring.sh'), process.execPath, SELF, '--side', spec], { cwd: ROOT, env, stdio: ['ignore', log, log], detached: true });
                return me.attach();
            },
            async attach() {
                const target = await until(async () => mainWindow(await targets()), 120_000, 500);
                if (!target) throw new Error(`${name}: the window never appeared on its debugger port`);
                me.page = await Page.connect(target.webSocketDebuggerUrl);
                await waitForPageProbe(me.page);
                await me.page.size(1440, 900);
                if (await until(() => me.page.evaluate(`Boolean(document.querySelector('[data-action="whats-new-close"]'))`), 4_000)) await closeWhatsNew((e) => me.page.evaluate(e));
                const signedIn = await until(() => me.page.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)'));
                if (signedIn !== person.name) throw new Error(`${name}: not signed in to the stand-in Tynn (${String(signedIn)})`);
                say(`${name}: Genie ${me.version} is up, signed in as ${signedIn}`);
                return me.page;
            },
            targets,
            /** Its main process, to be asked for what a window's frame does; given `inspect: true`. `remote`: an expression for its window of another machine. */
            async main() {
                const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port + 200}/json/list`, { signal: AbortSignal.timeout(3_000) })).json())[0] ?? null, 30_000);
                if (!target) throw new Error(`${name}: its main process cannot be asked; was it given inspect: true?`);
                const inspector = await Cdp.connect(target.webSocketDebuggerUrl, `${name} inspector`);
                /** In its main process: one thing done with that window, or read of it. */
                const does = (what) => {
                    const { BrowserWindow } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'), win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('remote='));
                    const can = { minimize: () => win.minimize(), isMinimized: () => win.isMinimized(), isUp: () => !win.isMinimized() && win.isVisible() && win.isFocused(), reload: () => win.webContents.reload(), close: () => win.close(), destroy: () => win.destroy() };
                    return can[what]() ?? true;
                };
                return async (what) => {
                    // The memory is cleaned up now, as it is at some moment in every Genie that runs for a while.
                    if (what === 'collect') { const r = await inspector.send('HeapProfiler.collectGarbage'); if (r.error) throw new Error(JSON.stringify(r.error).slice(0, 400)); return true; }
                    const frame = await callFunction((method, params) => inspector.send(method, params), does, [what]);
                    if (frame.error || frame.result?.exceptionDetails) throw new Error(JSON.stringify(frame.error ?? frame.result.exceptionDetails).slice(0, 400));
                    return frame.result?.result?.value;
                };
            },
            /** Linux: the session bus its app is on, where its notices go. */
            bus: () => readFileSync(`${spec}.bus`, 'utf8'),
            /** What Tynn's page shows after a sign-in: the code this side's person types, for a new sign-in of this computer. */
            signInCode() {
                const code = randomBytes(32).toString('hex'), n = String(codes.size + people.size).padStart(2, '0');
                codes.set(code, { person: { ...person, side: name }, pairing: `gpk_01ARZ3NDEKTSV4RRFFQ69G5F${n}.${randomBytes(32).toString('hex')}` });
                return code;
            },
            log: () => { try { return readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8'); } catch { return ''; } },
            /** On Windows the keychain is the machine's, so an end and a start keep it; here it lives as long as the session. */
            /** `between`: run while nothing of it is there. */
            async restart(between = () => {}, { quit = false } = {}) {
                if (quit) {
                    const there = async () => (await fetch(`http://127.0.0.1:${port + 200}/json/list`, { signal: AbortSignal.timeout(3_000) })).json();
                    const target = await until(async () => (await there())[0] ?? null, 30_000);
                    if (!target) throw new Error(`${name}: cannot be asked to quit; was it given inspect: true?`);
                    const pid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid, inspector = await Cdp.connect(target.webSocketDebuggerUrl, `${name} inspector`);
                    writeFileSync(`${spec}.again`, '');
                    const said = await cleanQuit(inspector);
                    if (said !== 'ok') throw new Error(`${name}: did not take the quit: ${said}`);
                    if (!(await until(async () => existsSync(`${spec}.again.ended`) && !alive(pid) && !(await there().then(() => true, () => false)), 120_000))) throw new Error(`${name}: did not end after its quit`);
                    me.page?.close();
                    say(`${name}: it quit, "Shut down everything"`);
                    between();
                    rmSync(`${spec}.again`);
                    return me.attach();
                }
                if (WIN) { if (!(await me.end())) throw new Error(`${name}: something of it did not end`); between(); return me.start(); }
                me.page?.close();
                let hostPid = null;
                try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
                writeFileSync(`${spec}.again`, '');
                const ours = () => processes().filter((p) => p.pid !== process.pid && !p.args.includes('--side') && (p.args.includes(dir) || p.pid === hostPid)).map((p) => p.pid);
                for (const signal of ['SIGTERM', 'SIGKILL', 'SIGKILL']) {
                    for (const pid of ours()) { try { process.kill(pid, signal); } catch { /* gone */ } }
                    await until(() => ours().length === 0, 5_000);
                }
                if (ours().length > 0) throw new Error(`${name}: something of it did not end`);
                between();
                rmSync(`${spec}.again`);
                return me.attach();
            },
            /** Linux: the app and its windows end, and its genie-host goes on, as where nobody sits. True when it does. */
            async leave() {
                const hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid;
                me.page?.close();
                writeFileSync(`${spec}.again`, '');
                const app = () => processes().filter((p) => p.pid !== hostPid && !p.args.includes('--side') && p.args.includes(`--user-data-dir=${data}`)).map((p) => p.pid);
                if (app().length === 0) throw new Error(`${name}: its app was not found`);
                for (const pid of app()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
                if (!(await until(() => app().length === 0, 15_000))) return false;
                await sleep(3_000);
                return alive(hostPid);
            },
            /** After `leave`: the app starts again, on the host that went on. */
            async returns() { rmSync(`${spec}.again`); return me.attach(); },
            async end() {
                me.page?.close();
                let hostPid = null;
                try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
                if (WIN) return (await endOwnRun({ app: me.child?.pid ?? null, hostPid, since: BEGAN, log: say })).ok;
                const ours = () => processes().filter((p) => p.pid !== process.pid && (p.args.includes(dir) || p.pid === hostPid)).map((p) => p.pid);
                for (const signal of ['SIGTERM', 'SIGKILL']) {
                    for (const pid of ours()) { try { process.kill(pid, signal); } catch { /* gone */ } }
                    await sleep(2_000);
                }
                if (me.child?.pid) { try { process.kill(-me.child.pid, 'SIGKILL'); } catch { /* gone */ } }
                await sleep(500);
                return ours().length === 0;
            },
        };
        return me;
    }
    const sides = {
        host: side('host', host, { id: 'user-host', name: 'Studio Person', email: 'studio@example.invalid', workstation: hostId }, host.port ?? 9481),
        viewer: side('viewer', viewer, { id: 'user-viewer', name: 'Visiting Person', email: 'visitor@example.invalid', workstation: 'ws_sample_viewer' }, viewer.port ?? 9482),
        ...(second ? { second: side('second', second, { id: 'user-second', name: 'Second Person', email: 'second@example.invalid', workstation: 'ws_sample_second' }, second.port ?? 9483) } : {}),
        ...(third ? { third: side('third', third, { id: 'user-third', name: 'Third Person', email: 'third@example.invalid', workstation: 'ws_sample_third' }, third.port ?? 9484) } : {}),
    };
    return {
        ...sides, relay, state,
        /** The viewer opens the host's window the way a share link does. */
        async dial(from = sides.viewer) {
            if (!(await until(() => relay.hosts.has(hostId), 90_000))) throw new Error('the host never reached the relay');
            await from.page.evaluate((id, name) => window.genie.remoteWindows.open(`relay:${id}`, name), hostId, HOST_NAME);
            const target = await until(async () => (await from.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${hostId}`)), 60_000);
            if (!target) throw new Error('the window of the host never opened');
            const remote = await Page.connect(target.webSocketDebuggerUrl);
            await waitForPageProbe(remote);
            await remote.size(1440, 900);
            return remote;
        },
        /** The person at the host lets them in. `false` = nobody was asked. */
        async allow() {
            const asked = await until(() => sides.host.page.evaluate(`(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; })()`), 60_000);
            say(`the host was asked and let them in: ${asked === true}`);
            return asked === true;
        },
        async connect() {
            const remote = await this.dial();
            await this.allow();
            return remote;
        },
        revoke() { state.active = false; },
        async end() {
            const gone = [...(sides.third ? [await sides.third.end()] : []), ...(sides.second ? [await sides.second.end()] : []), await sides.viewer.end(), await sides.host.end()].every(Boolean);
            relay.close();
            for (const s of [tynn, proxy]) { s.closeAllConnections?.(); s.close(); }
            try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { say(`the run's own folder stays: ${error.code}`); }
            return gone;
        },
    };
}
