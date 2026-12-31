#!/usr/bin/env node
/**
 * GENIE MAIL SETS ITSELF UP (Tynn #1242), in the real app with a real Docker and a real Mailpit. CI/test VM only: it stops and
 * starts the machine's Docker.
 *
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/genie-mail-cdp.mjs [out-dir]      (the `genie-mail` row)
 *
 * The machine is the owner's of 2026-12-23: the only shared Mailpit is Genie 1's, running, with a workspace on it and one mail
 * in it. The person opens Inbox and does nothing else. Then the same with Docker stopped: one button, and by itself once
 * Docker is up.
 *
 * STAND-IN: the DOWNLOAD. Genie asks for `axllent/mailpit:v1.30` from Docker Hub, whose quota a test machine must not depend
 * on; a `docker` in front of the real one answers that one pull after 8 s with the same manifest from GHCR, already here.
 * Every other docker call, the containers, the app, its host and Mailpit are real. Docker's start is Linux's own (a system
 * service, so it asks for the password; the VM's sudo takes any).
 *
 * Last, a set-up cut off between making the container and recording it: Genie ended, its record taken out of services.json,
 * the container left; the next Genie takes that very one up, with its mail.
 *
 * One picture of each state. Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

// Ports of this row's own (test/ci-debug-ports-unique.test.ts: no other row's).
const PORT = 9427, INSPECT = 9428, started = Date.now(), sessions = [], checks = [];
const OUT = resolve(process.argv[2] ?? 'ci-out/genie-mail');
const SAME_IMAGE = 'ghcr.io/axllent/mailpit@sha256:d5ecbb067db3705fa953d79e1b7f81ef84038df67aba6c52825d8c02a1ea748a'; // test/mailpit-measure/mailpit-image.ts
const IMAGE = 'axllent/mailpit:v1.30', GENIE1 = 'genie-svc-mailpit-1.30', OWN = 'genie-shared-mailpit-1.30';
const GENIE1_SMTP = 31025, GENIE1_UI = 31026;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
/** The value once there is one, or null when the time is up. */
async function wait(read, ms = 30_000, every = 150) { const end = Date.now() + ms; while (Date.now() < end) { const v = await Promise.resolve().then(read).catch(() => null); if (v) return v; await sleep(every); } return null; }
async function until(label, read, ms) { const v = await wait(read, ms); demand(v, `${label} was not ready`); return v; }
function docker(...args) { const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 180_000 }); return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; }
function sudo(...args) { const r = spawnSync('sudo', ['-n', ...args], { encoding: 'utf8', timeout: 120_000 }); demand(r.status === 0, `sudo ${args.join(' ')}: ${(r.stderr ?? '').trim()}`); }
const dockerOff = async () => { sudo('systemctl', 'stop', 'docker.socket', 'docker.service'); demand(await wait(() => !docker('version').ok, 30_000), 'Docker still answers after it was stopped'); };
const dockerOn = () => { sudo('systemctl', 'start', 'docker.socket', 'docker.service'); };
const held = async (port) => (await (await fetch(`http://127.0.0.1:${port}/api/v1/messages`, { signal: AbortSignal.timeout(3000) })).json()).messages_count;
/** One mail over SMTP, as an app sends it. */
function sendMail(port, subject) {
    const lines = ['EHLO app.example.test', 'MAIL FROM:<app@example.test>', 'RCPT TO:<buyer@example.test>', 'DATA', `From: app@example.test\r\nTo: buyer@example.test\r\nSubject: ${subject}\r\n\r\nYour receipt is ready.\r\n.`, 'QUIT'];
    return new Promise((ok, no) => {
        const s = connect(port, '127.0.0.1');
        s.setTimeout(10_000, () => { s.destroy(); no(new Error('SMTP did not answer')); });
        s.on('error', no);
        s.on('data', (d) => {
            const last = d.toString().trimEnd().split('\r\n').at(-1) ?? '';
            if (!/^\d{3} /.test(last)) return;
            if (/^[45]/.test(last)) { s.destroy(); no(new Error(`SMTP refused: ${last}`)); return; }
            const next = lines.shift();
            if (next === undefined) { s.end(); ok(); } else s.write(`${next}\r\n`);
        });
    });
}

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', () => { clearTimeout(t); no(new Error('CDP socket error')); }, { once: true }); });
        sessions.push(c); return c;
    }
    send(method, params = {}) {
        const id = ++this.next;
        return new Promise((ok, no) => {
            const t = setTimeout(() => { this.pending.delete(id); no(new Error(`CDP ${method} timed out`)); }, 60_000);
            this.pending.set(id, (frame) => { clearTimeout(t); if (frame.error) no(new Error(frame.error.message)); else ok(frame.result); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const called = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p).then((result) => ({ result }), (e) => ({ error: { message: e.message } })), expression, args) : null;
        if (called?.error) throw new Error(called.error.message);
        const r = called ? called.result : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
}

let app, page, main, root, hostRecord, failure = null, code = 1, dockerMine = false;
const proof = { checks };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The app and the host this row started, and no other. */
async function endGenie() {
    // Ended, not quit (Tynn #916): a quit asks first when anything runs.
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch { /* gone */ }
    for (const s of sessions.splice(0)) try { s.socket.close(); } catch { /* gone */ }
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch { /* gone */ } }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch { /* gone */ } }
}
try {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and stops Docker, and runs only on CI or a test machine'); process.exit(2); }
    if (process.platform !== 'linux') { console.error('refused: Linux test VMs only (it stops Docker as a system service)'); process.exit(2); }
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) demand(!(await targets(port).then(() => true, (e) => e.name === 'TimeoutError')), `debugger port ${port} occupied; no app touched`);
    demand(docker('version').ok, 'Docker does not answer');
    for (const name of [GENIE1, OWN]) demand(!docker('container', 'inspect', name).ok, `a container named ${name} is already here; nothing was touched`);
    dockerMine = true;
    const pulled = docker('pull', SAME_IMAGE); demand(pulled.ok, `the Mailpit image did not come from GHCR: ${pulled.out.slice(-300)}`);
    docker('rmi', IMAGE);
    demand(!docker('image', 'inspect', IMAGE).ok, `${IMAGE} is still here, so nothing would be downloaded`);

    root = mkdtempSync(join(tmpdir(), 'genie-mail-1242-'));
    const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'), bin = join(root, 'bin'), SERVICES = join(runtime, 'services.json');
    mkdirSync(workspace); mkdirSync(bin); mkdirSync(OUT, { recursive: true });
    const real = execFileSync('sh', ['-c', 'command -v docker'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\nif [ "$1" = pull ] && [ "$2" = '${IMAGE}' ]; then sleep 8; exec '${real}' tag '${SAME_IMAGE}' '${IMAGE}'; fi\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, 'docker'), 0o755);
    const env = { ...process.env, HOME: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000 });
    const ws = json(join(runtime, 'workspaces.json'))?.[0]?.id; demand(ws, 'the seeded workspace');

    // GENIE 1's: running, one workspace on it, one mail in it.
    const made = docker('run', '-d', '--name', GENIE1, '--restart', 'unless-stopped', '-p', `127.0.0.1:${GENIE1_SMTP}:1025`, '-p', `127.0.0.1:${GENIE1_UI}:8025`, '-v', '/data', '-e', 'MP_DATABASE=/data/mailpit.db', SAME_IMAGE);
    demand(made.ok, `Genie 1's Mailpit: ${made.out.slice(-300)}`);
    if (!(await wait(async () => (await held(GENIE1_UI)) === 0, 30_000))) throw new Error(`Genie 1's Mailpit did not answer: ${docker('logs', '--tail', '5', GENIE1).out.slice(-400)}`);
    await sendMail(GENIE1_SMTP, 'Caught by Genie 1');
    const genie1 = {
        id: 'svc_v1_mailpit-1.30', engine: 'mailpit', version: '1.30', scope: { kind: 'shared' }, publishedPort: GENIE1_SMTP, credentials: {}, active: true, adopted: 'v1', containerName: GENIE1,
        slices: { [ws]: { identifier: 'ws_sample', password: 'invented-000001', active: true } }, publishedPorts: { mailpit: GENIE1_SMTP, ui: GENIE1_UI },
    };
    writeFileSync(SERVICES, JSON.stringify({ instances: [genie1] }, null, 2), { mode: 0o600 });
    const idOf = (name) => docker('container', 'inspect', '--format', '{{.Id}}', name).out;
    const genie1Id = idOf(GENIE1);
    const own = () => (json(SERVICES)?.instances ?? []).find((i) => i.engine === 'mailpit' && i.scope.kind === 'shared' && i.adopted !== 'v1') ?? null;

    const electron = resolve('node_modules/electron/dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`, '--no-sandbox'];
    if (['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const launch = async () => {
        const began = Date.now(), fd = openSync(join(OUT, 'electron.log'), 'a');
        app = spawn(electron, args, { env, detached: true, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(`the app did not start: ${e.message}`));
        page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
        main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0], 30_000)).webSocketDebuggerUrl);
        await waitForPageProbe(page);
        await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
        hostRecord = await until("this start's host", () => { const r = json(join(runtime, 'host.json')); return r?.startedAt >= began ? r : null; }, 30_000);
        await page.send('Page.enable');
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
        await closeWhatsNew((expression) => page.evaluate(expression));
    };
    await launch();

    const shot = async (name) => {
        const s = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`);
    };
    /** The Inbox as the person sees it now; null on another page. */
    const drawer = () => page.evaluate(() => {
        const d = document.querySelector('[data-person-inbox]');
        if (!d) return null;
        const s = d.querySelector('[data-mail-setup]');
        return {
            setup: s?.getAttribute('data-mail-setup') ?? null, step: s?.getAttribute('data-mail-step') ?? null, progress: Boolean(s?.querySelector('[data-mail-elapsed]')),
            buttons: s ? [...s.querySelectorAll('button')].map((b) => b.textContent.trim()) : [], empty: Boolean(d.querySelector('[data-mail-empty]')),
            subjects: [...d.querySelectorAll('[data-mail-item]')].map((i) => i.textContent), text: d.textContent.replace(/\s+/g, ' ').trim(),
        };
    });
    const go = (route) => page.evaluate((r) => { window.location.hash = `#${r}`; return true; }, route);
    // By the address it had while it was a panel over the Dashboard: it leads to the page (Tynn #1258).
    const openInbox = async () => { await go('genie://dashboard'); await sleep(500); await go('genie://dashboard?inbox=you'); await until('the Inbox', drawer, 20_000); };
    /** The Inbox, once it is so; else what it was at the end. */
    const drawn = async (so, ms) => (await wait(async () => { const d = await drawer(); return d && so(d) ? d : null; }, ms, 100)) ?? { never: await drawer() };
    /** Everything it says from here on, so words that pass quickly are caught too. */
    await page.evaluate(() => { window.__mailSaid = []; setInterval(() => { const t = document.querySelector('[data-person-inbox]')?.textContent; if (t && window.__mailSaid.at(-1) !== t) window.__mailSaid.push(t); }, 50); return true; });

    check('0', (await held(GENIE1_UI)) === 1 && own() === null, "CONTROL: only Genie 1's shared Mailpit is here, with one mail in it", { shared: json(SERVICES).instances.length });

    // 1. THE PERSON OPENS THE INBOX, and does nothing else.
    await openInbox();
    const setting = await drawn((d) => d.setup === 'working' && d.step === 'download', 30_000);
    await shot('1-setting-up');
    check('1', setting.setup === 'working' && setting.progress && setting.buttons.length === 0 && /Setting up Genie Mail/.test(setting.text), 'it says it is setting up, with its step and how long, and nothing to press', setting);
    const ready = await drawn((d) => d.empty, 90_000);
    await sleep(500); await shot('2-ready-and-empty');
    check('2', ready.empty === true && ready.setup === null, 'it ends in a working, empty Inbox', ready);
    const mine = own();
    const ports = mine ? [mine.publishedPort, mine.publishedPorts.ui] : [];
    check('3', idOf(GENIE1) === genie1Id && (await held(GENIE1_UI)) === 1 && JSON.stringify(json(SERVICES).instances.find((i) => i.adopted === 'v1')) === JSON.stringify(genie1), "Genie 1's Mailpit, its mail and its workspace are as they were");
    check('4', mine !== null && Object.keys(mine.slices ?? { none: 1 }).length === 0 && !ports.includes(GENIE1_SMTP) && !ports.includes(GENIE1_UI), "Genie's own has ports of its own, and no workspace was put on it", { ports, slices: mine?.slices });
    demand(mine, "Genie's own Mailpit was not made");
    await sendMail(mine.publishedPort, 'Your receipt');
    const caught = await drawn((d) => d.subjects.some((s) => s.includes('Your receipt')), 20_000);
    await sleep(500); await shot('3-a-mail-arrives');
    check('5', caught.subjects?.length === 1, "mail sent to it shows in the open Inbox by itself, and Genie 1's does not", caught.subjects ?? caught);

    // OPEN INBOX on Genie's own row in Services: this same page, and never Genie 1's web inbox at mail.gen.
    await go('genie://hosting?tab=services');
    const opener = (id) => page.evaluate((s) => document.querySelector(`[data-service="${s}"] [data-open-inbox]`)?.getAttribute('data-open-inbox') ?? null, id);
    await until("Genie's own row in Services", () => opener(mine.id), 20_000);
    const leads = { own: await opener(mine.id), genie1: await opener(genie1.id) };
    await sleep(500); await shot('4-services-open-inbox');
    await page.evaluate((s) => { document.querySelector(`[data-service="${s}"] [data-open-inbox]`).click(); return true; }, mine.id);
    const fromRow = await drawn((d) => d.subjects.some((s) => s.includes('Your receipt')), 20_000);
    check('5b', fromRow.subjects?.length === 1 && leads.genie1 === 'https://mail.gen/' && /\/mail$/.test(await page.evaluate(() => window.location.hash)), "Open inbox on Genie's own opens the Inbox with its mail; Genie 1's still opens its web inbox", { leads, ...fromRow.never });

    // STOP AND START IN SERVICES (Tynn #1629), with a Docker that answers late. In every drawn frame: the service goes from what it
    // was to what it is, never back, and nothing below it moves, so the next service's Stop is still under the pointer.
    await go('genie://hosting?tab=services');
    const stateOf = (id) => page.evaluate((s) => document.querySelector(`[data-service="${s}"]`)?.dataset.serviceStatus ?? null, id);
    await until('both services running in Services', async () => (await stateOf(genie1.id)) === 'running' && (await stateOf(mine.id)) === 'running', 30_000);
    const quick = readFileSync(join(bin, 'docker'), 'utf8');
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\nif [ "$1" = container ]; then out=$('${real}' "$@" 2>/tmp/genie-mail-$$); x=$?; sleep 2; printf '%s' "$out"; cat /tmp/genie-mail-$$ >&2; rm -f /tmp/genie-mail-$$; exit $x; fi\nif [ "$1" = stop ]; then sleep 1; fi\nexec '${real}' "$@"\n`);
    await page.evaluate((pressed, next) => {
        const tops = () => [...document.querySelectorAll(`[data-service="${next}"] button`)].map((b) => Math.round(b.getBoundingClientRect().top * 10) / 10).join(' ');
        const watch = window.__still = { frames: 0, states: [], tops: [], begin() { this.frames = 0; this.states = []; this.tops = []; } };
        const add = (list, v) => { if (list.at(-1) !== v) list.push(v); };
        const tick = () => {
            const row = document.querySelector(`[data-service="${pressed}"]`), b = row?.querySelector('button[aria-label="Stop"],button[aria-label="Start"]');
            watch.frames += 1; add(watch.tops, tops());
            add(watch.states, `${row?.dataset.serviceStatus ?? 'no row'}, ${b?.getAttribute('aria-label') ?? 'no button'}${b?.disabled || b?.getAttribute('aria-busy') === 'true' ? ' working' : ''}`);
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick); return true;
    }, genie1.id, mine.id);
    // Beside the open chat, and in two narrower windows.
    for (const [width, at] of [[1280, ''], [1000, '-1000'], [480, '-480']]) for (const [n, label, was, end] of [[`5c${at}`, 'Stop', 'running', 'exited'], [`5d${at}`, 'Start', 'exited', 'running']]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 860, deviceScaleFactor: 1, mobile: false }); await sleep(800);
        // A look is under way when it is pressed: Docker says that the other one changed.
        docker('restart', '-t', '1', OWN);
        const pressed = await page.evaluate((s, l) => { window.__still.begin(); const b = document.querySelector(`[data-service="${s}"] button[aria-label="${l}"]`); b?.click(); return Boolean(b); }, genie1.id, label);
        await sleep(1_800); await shot(`4-services-${label.toLowerCase()}-pressed${at}`);
        await wait(async () => (await stateOf(genie1.id)) === end, 30_000, 50);
        await sleep(5_000); await shot(`4-services-${label.toLowerCase()}-through${at}`);
        const seen = await page.evaluate(() => { const { frames, states, tops } = window.__still; return { frames, states, tops }; });
        const names = seen.states.map((s) => s.split(',')[0]), left = names.findIndex((s) => s !== was);
        check(n, pressed && left > 0 && names.at(-1) === end && !names.slice(left).includes(was) && docker('container', 'inspect', '--format', '{{.State.Status}}', GENIE1).out === end,
            `${label}: the row ends as Docker has it, and never goes back`, seen.states);
        check(`${n}b`, seen.frames > 30 && seen.tops.length === 1 && seen.tops[0] !== '', `${label}: the next service's buttons stay where they are in every frame`, { frames: seen.frames, tops: seen.tops });
        // At 480 this list is wider than the page, as it was before: scrolled sideways.
        const over = await page.evaluate(() => [...document.querySelectorAll('[data-service]')].map((row) => Math.round(Math.max(...[...row.querySelectorAll('button')].map((b) => b.getBoundingClientRect().right)) - (row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight)))));
        if (width > 480) check(`${n}c`, over.length === 2 && over.every((px) => px <= 1), `${label}: at ${width} every row ends inside its list`, over);
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    writeFileSync(join(bin, 'docker'), quick);

    // 2. DOCKER STOPPED: one button, which starts it.
    await go('genie://dashboard');
    await dockerOff();
    await openInbox();
    const off = await drawn((d) => d.setup === 'docker', 60_000);
    await sleep(500); await shot('5-docker-off');
    check('6', off.setup === 'docker' && off.buttons.length === 1 && off.buttons[0] === 'Start Docker' && /Docker is not running/.test(off.text), 'with Docker stopped it says so, with one button', off);
    check('6b', !docker('version').ok, 'looking at the Inbox did not start Docker');
    await page.evaluate(() => { document.querySelector('[data-action="mail-setup"]').click(); return true; });
    const asked = await wait(() => page.evaluate(() => Boolean(document.querySelector('[data-elevation-password]'))), 60_000);
    await sleep(500); await shot('6-start-docker-asks-for-the-password');
    check('7', asked === true, 'the button asks for the password Linux needs to start Docker');
    if (asked) {
        await page.evaluate(() => { document.querySelector('[data-elevation-password]').focus(); return true; });
        await page.send('Input.insertText', { text: 'any-word-this-vm-takes' });
        await page.evaluate(() => { document.querySelector('[data-action="elevation-allow"]').click(); return true; });
    }
    const back = await drawn((d) => d.setup === null && d.subjects.some((s) => s.includes('Your receipt')), 120_000);
    await sleep(500); await shot('7-back-with-its-mail');
    check('8', Array.isArray(back.subjects) && docker('version').ok, 'Docker is up, and the Inbox is back with the mail it had, with nothing more pressed', back);

    // 3. DOCKER STARTED BY SOMEBODY ELSE: the Inbox goes on by itself.
    await go('genie://dashboard');
    await dockerOff();
    await openInbox();
    const again = await drawn((d) => d.setup === 'docker', 60_000);
    const from = Date.now(); dockerOn();
    const itself = await drawn((d) => d.setup === null && d.subjects.length === 1, 90_000);
    check('9', again.setup === 'docker' && Array.isArray(itself.subjects), 'Docker started elsewhere: the Inbox goes on by itself', { seconds: Math.round((Date.now() - from) / 1000), ...(itself.never ? { never: itself.never } : {}) });
    const said = await page.evaluate(() => window.__mailSaid);
    check('10', said.length >= 4 && !said.some((t) => /not there to read|shared Mailpit/i.test(t)), 'no words of it, at any moment, say Mailpit is not there to read', { said: said.length });

    // 4. CUT OFF between making the container and recording it: the container is there, and no record of it.
    const ownId = idOf(OWN);
    await endGenie();
    const gone = await wait(async () => !(await targets(PORT).then(() => true, () => false)) && (app.exitCode !== null || app.signalCode !== null) && !alive(hostRecord.pid), 30_000);
    demand(gone, 'Genie did not end');
    const book = json(SERVICES); writeFileSync(SERVICES, JSON.stringify({ ...book, instances: book.instances.filter((i) => i.id !== mine.id) }, null, 2), { mode: 0o600 });
    await launch();
    check('11', own() === null && idOf(OWN) === ownId, "CONTROL: Genie's container is there, and Genie has no record of it");
    await openInbox();
    const taken = await drawn((d) => d.setup === null && d.subjects.some((s) => s.includes('Your receipt')), 90_000);
    await sleep(500); await shot('8-a-cut-off-set-up-goes-on');
    const again2 = own();
    check('12', taken.subjects?.length === 1 && idOf(OWN) === ownId && again2?.publishedPort === mine.publishedPort && again2.publishedPorts.ui === mine.publishedPorts.ui, 'opening the Inbox takes that container up, with its ports and its mail', { same: idOf(OWN) === ownId, ...taken.never });
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) { failure = e.stack ?? String(e); console.error(failure); try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, '99-failed.png'), Buffer.from(s.data, 'base64')); } } catch { /* no window */ } }
finally {
    await endGenie();
    if (root && code !== 0) { try { for (const line of readFileSync(join(root, '.genie', 'logs', 'genie-host.log'), 'utf8').split('\n').slice(-60)) console.log(line.slice(0, 240)); } catch { /* no host log */ } }
    // Docker as it was found: up, and without what this row made.
    if (dockerMine) { try { dockerOn(); await wait(() => docker('version').ok, 60_000); docker('rm', '-f', '-v', GENIE1, OWN); docker('volume', 'rm', `${OWN}-data`); } catch (e) { console.error(`cleaning up Docker: ${e.message}`); } }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'proof.json'), JSON.stringify({ code, head, platform: process.platform, failure, ...proof }, null, 2));
    console.log(`GENIE_MAIL_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
