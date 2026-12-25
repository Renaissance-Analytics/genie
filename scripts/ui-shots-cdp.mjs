#!/usr/bin/env node
/**
 * UI SHOTS FROM A SPEC: the built app on a seeded home of its own, driven by a REAL pointer (CDP Input) through the steps a
 * spec names, photographed and measured. In a TEST MACHINE only (an Azure queue job), never a desktop.
 *
 *   node scripts/ui-shots-cdp.mjs <spec.json> [out-dir]
 *
 * The spec (JSON):
 *   { "width": 1600, "height": 900,
 *     "seed": { "workspaces": [{ "id", "name", "project": { more project.json keys } }], "agents": [{ "id", "workspaceId", "name" }], "settings": { ... } },
 *     "steps": [ { "route": "genie://..." }            set the window's address
 *                { "waitfor": "<selector>", "ms": n }  wait until it is in the page (a FAIL when it never is)
 *                { "hover": "<selector>" }             the pointer moves onto its middle
 *                { "click": "<selector>" }             a real click on its middle (a FAIL when it is not there)
 *                { "wheel": "<selector>", "by": -900, "until": "<js>", "times": 80 }   the wheel turned over its middle, that
 *                                                      far at a time, until the expression is true (a FAIL when it never is)
 *                { "eval": "<js>" }                    run in the page (setup only; its value is logged)
 *                { "check": "<name>", "expr": "<js>" } a check: the expression must be truthy; its value is kept
 *                { "untilFile": "<in out-dir>", "ms": n }   wait until the job puts that file in the output folder
 *                { "wait": ms }
 *                { "size": [width, height] }           the page is made this size (a narrow window)
 *                { "checkFile": "<name>", "file": "<in out-dir>", "contains": [..], "lacks": [..] }   what a stub wrote
 *                { "shot": "<name>", "settle": ms } ] } <out>/<name>.png, after `settle` (600 unless said)
 * `seed.copy` ({ "<path in the home>": "<file>" }) puts a file too large for the spec in the home.
 * Agents are seeded as stub-codex agents (scripts/stub-codex.mjs), or Claude ones (`"provider": "claude"`) run by the stub the
 * spec names in `"claudeStub"` (a script under scripts/), copied into the output folder so what it writes beside itself
 * comes home with the shots. What's New is recorded as seen for the running version
 * unless the spec's settings say otherwise, so it never opens over a step by itself.
 *
 * Out: the shots, proof.json (each check and its value), electron.log. Exit 0 every check passed; 1 one failed; 2 cannot run.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { appVersion, closeWhatsNew, WHATS_NEW_SEEN } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const [specPath, outArg] = process.argv.slice(2);
if (!specPath) { console.error('usage: ui-shots-cdp.mjs <spec.json> [out-dir]'); process.exit(2); }
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(outArg ?? join(ROOT, 'ci-out', 'ui-shots'));
const PORT = Number(process.env.UI_SHOTS_CDP_PORT ?? 9371);
const WIDTH = spec.width ?? 1600;
const HEIGHT = spec.height ?? 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'ui-shots-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
for (const d of [runtime, data, join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });

// THE SEED. Fixture names only (no person).
const seed = spec.seed ?? {};
const workspaces = (seed.workspaces ?? []).map((w) => {
    const path = join(homedir(), 'projects', w.name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'project.json'), `${JSON.stringify({ name: w.name, ...(w.project ?? {}) }, null, 2)}\n`);
    return { id: w.id, path };
});
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(workspaces, null, 2));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify((seed.agents ?? []).map((a) => ({
    id: a.id, workspaceId: a.workspaceId, provider: a.provider ?? 'codex', name: a.name, instructions: null, threadId: null,
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none', ...(a.extra ?? {}),
})), null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark', [WHATS_NEW_SEEN]: appVersion(ROOT), ...(seed.settings ?? {}) }, null, 2));
for (const [rel, text] of Object.entries(seed.files ?? {})) {
    const file = join(home, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
}
for (const [rel, from] of Object.entries(seed.copy ?? {})) {
    const file = join(home, rel);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(resolve(from), file);
}
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
try { chmodSync(stub, 0o755); } catch { /* Windows */ }
const claudeStub = spec.claudeStub ? join(OUT, basename(spec.claudeStub)) : null;
if (claudeStub) {
    copyFileSync(join(ROOT, spec.claudeStub), claudeStub);
    try { chmodSync(claudeStub, 0o755); } catch { /* Windows */ }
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
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p, 30_000), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { this.#socket.close(); }
}

const env = {
    ...process.env,
    HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
    APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE2_CODEX_BINARY: stub, ...(claudeStub ? { GENIE2_CLAUDE_BINARY: claudeStub } : {}), GENIE_PAGE_PROBE: '1',
    PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
};
const electron = createRequire(import.meta.url)('electron');
const logFd = openSync(join(OUT, 'electron.log'), 'a');
const app = spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });

const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
async function endEverything() {
    let left = false;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (WIN) {
        const ended = await endOwnRun({ app, hostPid, since: RUN_BEGAN, log: say });
        if (!ended.ok) { left = true; say(`FAIL LEFT RUNNING by this run's own cleanup: ${ended.words}`); }
    } else {
        try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    return left;
}
const finish = async (code) => { const left = await endEverything(); process.exit(left ? 1 : code); };
setTimeout(() => { say('FAIL the run\'s own deadline, 12 minutes'); void finish(1); }, 12 * 60_000).unref?.();

const proof = { spec: specPath, checks: [], notes: [], log: [] };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };

let cdp;
// Code text, or [fn, ...args]: a function run in the page with its arguments.
const ev = (expression) => cdp.evaluate(...[].concat(expression));
async function waitFor(selector, ms = 30_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { if (await ev([(sel) => Boolean(document.querySelector(sel)), selector])) return true; } catch { /* no document yet */ }
        await sleep(250);
    }
    return false;
}
async function shot(name, settle = 600) {
    await sleep(settle);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`SCREENSHOT ${join(OUT, `${name}.png`)}`);
}
async function sizeWindow() {
    const page = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
    const browser = await Cdp.connect((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    const w = await browser.send('Browser.getWindowForTarget', { targetId: page.id });
    if (w.result?.windowId) await browser.send('Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: 'normal', left: 0, top: 0, width: WIDTH, height: HEIGHT } });
    browser.close();
    const hypr = (...args) => (WIN ? { status: 1, stdout: '' } : spawnSync('hyprctl', args, { encoding: 'utf8', env: process.env }));
    const active = hypr('activewindow', '-j');
    if (active.status === 0) {
        try { if (JSON.parse(active.stdout).floating === false) hypr('dispatch', 'togglefloating'); } catch { /* not json */ }
        hypr('dispatch', 'resizeactive', 'exact', String(WIDTH), String(HEIGHT));
        hypr('dispatch', 'moveactive', 'exact', '0', '0');
    }
    await sleep(2000);
    const inner = JSON.parse(await ev('JSON.stringify({ w: window.innerWidth, h: window.innerHeight })'));
    if (inner.w !== WIDTH || inner.h !== HEIGHT) await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
}
const centre = (selector) => ev([(sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, selector]);
async function mouse(type, at) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
}

let failed = false;
try {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    check('0. the app is up, on a seeded home of its own', await waitFor('[data-surface="dashboard"]', 60_000));
    await sizeWindow();
    // The home is seeded as seen; a What's new window there anyway is closed with the shared helper before any click
    // (test/cdp-whats-new.test.ts), so no click lands on its backdrop.
    if ((await closeWhatsNew(ev, { log: say })).closed) proof.notes.push("a What's new window was open at start and was closed");
    for (const step of spec.steps ?? []) {
        if (step.route) { await ev([(hash) => { window.location.hash = hash; return true; }, `#${step.route}`]); await sleep(800); }
        else if (step.waitfor) { if (!check(`wait for ${step.waitfor}`, await waitFor(step.waitfor, step.ms ?? 30_000))) throw new Error(`never came: ${step.waitfor}`); }
        else if (step.hover) { const at = await centre(step.hover); if (!at) throw new Error(`nothing to hover: ${step.hover}`); await mouse('mouseMoved', at); await sleep(step.ms ?? 900); }
        else if (step.click) {
            const at = await centre(step.click);
            if (!check(`click ${step.click}`, at !== null)) throw new Error(`nothing to click: ${step.click}`);
            for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, at);
            await sleep(step.ms ?? 600);
        } else if (step.wheel) {
            const at = await centre(step.wheel);
            if (!at) throw new Error(`nothing to scroll: ${step.wheel}`);
            await mouse('mouseMoved', at);
            let there = false, turns = 0;
            for (; turns < (step.times ?? 80) && !(there = Boolean(await ev(step.until))); turns += 1) {
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: step.by ?? -900 });
                await sleep(step.ms ?? 60);
            }
            there ||= Boolean(await ev(step.until));
            if (!check(`the wheel over ${step.wheel} until ${step.until}`, there, { turns })) throw new Error(`the wheel never got there: ${step.until}`);
        } else if (step.eval) { const v = await ev(step.eval); proof.log.push({ eval: step.eval.slice(0, 120), value: v }); say(`eval → ${JSON.stringify(v)}`); }
        else if (step.check) { let v; try { v = await ev(step.expr); } catch (error) { v = `threw: ${error?.message ?? error}`; } check(step.check, v && !(typeof v === 'string' && v.startsWith('threw:')), v); }
        else if (step.checkFile) {
            // A check on what a stub wrote in the output folder: every `contains` is in it, no `lacks` is.
            let text = '';
            try { text = readFileSync(join(OUT, step.file), 'utf8'); } catch { /* none: every contains fails */ }
            const has = [step.contains ?? []].flat(), not = [step.lacks ?? []].flat();
            const missing = has.filter((t) => !text.includes(t)), present = not.filter((t) => text.includes(t));
            check(step.checkFile, missing.length === 0 && present.length === 0, { file: step.file, lines: text.split('\n').filter(Boolean).length, missing, present, tail: text.trim().split('\n').slice(-2) });
        }
        else if (step.size) { await cdp.send('Emulation.setDeviceMetricsOverride', { width: step.size[0], height: step.size[1], deviceScaleFactor: 1, mobile: false }); await sleep(700); }
        else if (step.untilFile) {
            const end = Date.now() + (step.ms ?? 30_000);
            while (!existsSync(join(OUT, step.untilFile)) && Date.now() < end) await sleep(100);
            if (!check(`the job wrote ${step.untilFile}`, existsSync(join(OUT, step.untilFile)))) throw new Error(`never written: ${step.untilFile}`);
        }
        else if (step.wait) await sleep(step.wait);
        else if (step.shot) await shot(step.shot, step.settle);
    }
} catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
    proof.error = String(error?.message ?? error);
    try { await shot('99-failed'); } catch { /* no window */ }
}
proof.ok = !failed && proof.checks.every((c) => c.ok);
writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
say(proof.ok ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ') || proof.error}`);
await finish(proof.ok ? 0 : 1);
