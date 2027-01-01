#!/usr/bin/env node
/**
 * A GENIE WHOSE DISK IS FULL (Tynn #1852), in the installed programs, on a small disk that is really full.
 *
 *   SMALL_DISK=<folder on that disk> node scripts/full-disk-start-row.mjs      (after package-tracks; Linux: in a display session)
 *
 * The launcher installs the package-tracks row's build; Genie's data is on the small disk, its programs are not. Two agents stream.
 *   1. Genie is stopped, the disk is filled to the last byte, and Genie is started from its own hosts window, twice: it does not start,
 *      and the window says which disk is full and what helps, with Start beside it.
 *   2. There is room again: Start, and it is an ordinary start. No safe mode, and both agents stream again with nothing pressed.
 *   3. CONTROL: genie-host is killed, the disk is full for one start, and there is room again: safe mode, for that one crash and no loop,
 *      and no agent runs.
 *
 * Exit: 0 every check passed; 1 a check failed; 2 cannot run here.
 */
import { OwnPids, WIN, OS, Cdp, alive, check, freePort, openClient, ownHome, refuse, run, since, sleep, step, testMachineOrRefuse, ticksOf, until, wireCall, readOr, readJson } from './launcher-row-lib.mjs';
import { callFunction } from './cdp-call.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, rmSync, statfsSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

run.name = 'full-disk-start';
step('0.1', 'is this a test machine, a built tree after package-tracks, and is there a small disk?');
testMachineOrRefuse('LAUNCHER_ROW_ALLOW');
const DISK = process.env.SMALL_DISK ?? '';
if (!DISK || !existsSync(DISK)) refuse(`SMALL_DISK names no folder (${JSON.stringify(DISK)})`);
const size = (() => { const s = statfsSync(DISK); return s.bsize * s.blocks; })();
if (size > 1_200_000_000) refuse(`${DISK} holds ${Math.round(size / 1e6)} MB: this fills the disk, so only a small one is taken`);
const PACKAGES = resolve('release', 'tracks', 'packages'), LAUNCHER_TREE = resolve('release', 'tracks', 'trees', 'launcher', WIN ? 'Genie.exe' : 'genie');
if (!existsSync(PACKAGES) || !existsSync(LAUNCHER_TREE)) refuse('no packages from the package-tracks row');
const BUILD = readOr(resolve('release', 'tracks', 'build.txt')).trim();
/** As the launcher names it: `S:`, or the folder it is mounted at. */
const NAMED = WIN ? DISK.slice(0, 2).toUpperCase() : DISK.replace(/[/]+$/, '');
const OUT = run.out = resolve(process.env.LAUNCHER_ROW_OUT ?? join('ci-out', 'full-disk-start'));
mkdirSync(OUT, { recursive: true });

const HOME = ownHome('genie-full-disk-');
const GENIE_HOME = join(DISK, 'genie-data'), RUNTIME = join(GENIE_HOME, 'runtime'), CODE_ROOT = join(HOME, 'genie-code'), FILL = join(DISK, 'fill');
cpSync(join(homedir(), '.genie'), GENIE_HOME, { recursive: true });
const STUB = resolve('scripts', 'stub-codex.mjs'), TICKER = join(tmpdir(), 'genie-stub-codex-ticker'), LAUNCHER_LOG = join(OUT, 'launcher.log');
if (!WIN) chmodSync(STUB, 0o755);
Object.assign(process.env, { GENIE_HOME, GENIE_CODE_ROOT: CODE_ROOT, GENIE2_CODEX_BINARY: STUB, GENIE_TEST_MACHINE: '1', GENIE_LAUNCHER_AUTO_CHECK: '0', GENIE_PAGE_PROBE: '1' });
const HOST_LOG = join(GENIE_HOME, 'logs', 'genie-host.log'), LIFECYCLE = () => `${readOr(HOST_LOG)}`;
const UNCLEAN = 'safe mode: the last run did not end cleanly';

const pids = new OwnPids(), clients = [];
let launcher = null;
const endTree = (pid) => { try { if (WIN) execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', timeout: 15_000 }); else process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };
const endOne = (pid) => { try { if (WIN) execFileSync('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore', timeout: 15_000 }); else process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
let over = false;
async function finish() {
    if (over) return;
    over = true;
    rmSync(TICKER, { force: true });
    try { rmSync(FILL, { recursive: true, force: true }); } catch { /* said below */ }
    for (const c of clients) c.app.kill();
    if (launcher !== null) await wireCall(RUNTIME, 'launcher.stopHost', [], 60_000).catch(() => null);
    for (const pid of pids) if (alive(pid)) endOne(pid);
    try { copyFileSync(HOST_LOG, join(OUT, 'genie-host.log')); } catch { /* none */ }
    console.log(run.failures.length ? `\nFULL DISK START FAILED: ${run.failures.length} check(s)\n${run.failures.map((f) => `  - ${f}`).join('\n')}` : `\n[${since()}] FULL DISK START passed`);
    if (run.failures.length) for (const log of [LAUNCHER_LOG, HOST_LOG]) console.log(`\n--- ${log} (last 40 lines)\n${readOr(log).split('\n').slice(-40).join('\n')}`);
    console.log(`FULL_DISK_START_RESULT code=${run.failures.length ? 1 : 0}`);
    process.exit(run.failures.length ? 1 : 0);
}
setTimeout(() => { check(false, 'the run finished within its deadline (900 s)', `stuck in step ${run.current}`); void finish(); }, 900_000).unref();

/** Until nothing more goes onto it: one big file, then smaller and smaller pieces, then files of one byte, which some disks keep beside their names. */
function fillDisk() {
    mkdirSync(FILL, { recursive: true });
    const why = new Set();
    const file = openSync(join(FILL, 'big'), 'w');
    for (const piece of [1 << 20, 1 << 16, 1 << 12, 512, 1]) {
        const bytes = Buffer.alloc(piece, 7);
        for (;;) { try { if (writeSync(file, bytes) === 0) break; } catch (error) { why.add(error.code); break; } }
    }
    try { closeSync(file); } catch (error) { why.add(error.code); }
    let small = 0;
    for (; small < 200_000; small += 1) { try { writeFileSync(join(FILL, `s${small}`), 'x'); } catch (error) { why.add(error.code); break; } }
    console.log(`  filled: ${statfsSync(DISK).bavail * statfsSync(DISK).bsize} bytes free, ${small} small files; ${[...why].join(', ')}`);
    let refused = null;
    try { writeFileSync(join(RUNTIME, 'control-of-the-row'), 'x'.repeat(8_192)); rmSync(join(RUNTIME, 'control-of-the-row')); } catch (error) { refused = error.code; rmSync(join(RUNTIME, 'control-of-the-row'), { force: true }); }
    return refused;
}
const makeRoom = () => { rmSync(FILL, { recursive: true, force: true }); };
const hostPid = () => { const p = readJson(join(RUNTIME, 'host.json'))?.pid; return Number.isInteger(p) && alive(p) ? p : null; };

const PORT = await freePort(Number(process.env.CDP_PORT ?? 9450), 'debugger', '0.2');
/** Genie's own window while no host runs: the hosts window. */
async function hostsWindow(label) {
    const log = openSync(join(OUT, `hosts-${label}.log`), 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox', ...(['x11', 'wayland'].includes(process.env.XDG_SESSION_TYPE) ? [`--ozone-platform=${process.env.XDG_SESSION_TYPE}`] : [])])];
    const child = spawn(createRequire(import.meta.url)('electron'), args, { detached: !WIN, stdio: ['ignore', log, log], env: { ...process.env, GENIE_LAUNCHER_EXE: LAUNCHER_TREE, GENIE_LAUNCHER_HOST_BUILD: BUILD } });
    const app = { pid: child.pid, kill: () => endTree(child.pid) };
    clients.push({ app });
    const target = await until(async () => { try { return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(3_000) })).json()).find((t) => t.type === 'page' && (t.url ?? '').includes('host-directory.html')) ?? null; } catch { return null; } }, 90_000);
    if (!target) throw new Error(`no hosts window (${label})`);
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl, `hosts ${label}`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    return { app, cdp };
}
/** A fixed function run in the page, its values as arguments. */
const inPage = async (cdp, fn, ...args) => {
    const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
    const wrong = f.error?.message ?? f.result?.exceptionDetails?.exception?.description ?? f.result?.exceptionDetails?.text;
    if (wrong) throw new Error(`the page: ${wrong}`);
    return f.result.result.value;
};
const row = (cdp) => cdp.evaluate(`(() => { const r = document.querySelector('[data-host-row="local"]'), n = document.querySelector('[data-host-directory-notice]');
    return r && { state: r.getAttribute('data-host-state'), text: r.innerText, action: r.querySelector('button[data-action]')?.getAttribute('data-action') ?? null, notice: n?.textContent?.trim() ?? null, kind: n?.getAttribute('data-host-directory-notice') ?? null, wide: document.documentElement.scrollWidth - innerWidth }; })()`);
const pressStart = async (cdp) => {
    const there = await until(async () => (await row(cdp))?.action === 'start', 20_000, 200);
    if (there) await cdp.evaluate(`document.querySelector('[data-host-row="local"] button[data-action="start"]').click()`);
    return there === true;
};
async function picture(cdp, name) {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (shot.result?.data) { writeFileSync(join(OUT, `${name}-${OS}.png`), Buffer.from(shot.result.data, 'base64')); console.log(`SCREENSHOT ${name}-${OS}.png`); }
}
/** Its log is on the full disk, so what genie-host says there is lost: started once more by hand, as the launcher does, with its words kept here. */
function saidByHand() {
    const at = join(CODE_ROOT, 'host', BUILD), r = spawnSync(join(at, WIN ? 'genie-host.exe' : 'genie-host'), [join(at, 'app', 'dist', 'main', 'host.js')], { cwd: at, encoding: 'utf8', timeout: 60_000, windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', GENIE_HOST_BUILD: BUILD, GENIE_LAUNCHER_EXE: LAUNCHER_TREE, GENIE_RESOURCES: join(at, 'resources') } });
    console.log(`  genie-host by hand ended with ${r.status ?? r.signal ?? r.error}:\n${`${r.stdout}${r.stderr}`.trim().split('\n').slice(-25).map((l) => `    | ${l.slice(0, 300)}`).join('\n')}`);
}
/** Start pressed in the hosts window with the disk full: what it says. */
async function refusedStart(id, cdp, name) {
    check(await pressStart(cdp), `${id}a. the hosts window offers Start`);
    await sleep(500);
    const said = await until(async () => { const r = await row(cdp); return r?.kind === 'failed' && !r.text.includes('Starting') ? r : null; }, 120_000) ?? await row(cdp);
    if (!check(said?.text.includes(`The disk ${NAMED} is full.`) === true, `${id}b. its row says which disk is full`, JSON.stringify(said))) saidByHand();
    check(said?.notice?.includes(`The disk ${NAMED} is full, so Genie could not start.`) === true && said.notice.endsWith('Make some room on it, then start Genie again.') && !/E[A-Z]{4,}|exit|log/.test(said.notice), `${id}c. in full: the disk and what helps, and no more: after a crash Genie comes up in safe mode; no code`, said?.notice ?? 'nothing');
    check(said?.action === 'start' && said.wide <= 0, `${id}d. Start is still there, and nothing runs out of the window`, JSON.stringify(said));
    check(hostPid() === null, `${id}e. no host runs`);
    await picture(cdp, name);
}
async function mainWindow(label) { const s = await openClient({ label, id: label, port: PORT, launcherExe: LAUNCHER_TREE, hostBuild: BUILD }); clients.push(s); return s; }
const closeWindow = async (s) => { s.cdp?.close(); s.app.kill(); await until(async () => { try { await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1_000) }); return false; } catch { return true; } }, 20_000); };
const streams = async (s, agent, after) => until(async () => { const t = await ticksOf(s.cdp, agent.id); return t.running === true && t.pids.some((p) => !after.has(p)) ? t : null; }, 90_000);
const logFrom = (at) => LIFECYCLE().slice(at);

try {
    step('0.3', `the launcher installs ${BUILD}, and runs; Genie's data is on ${DISK} (${Math.round(size / 1e6)} MB)`);
    if (WIN) {
        mkdirSync(CODE_ROOT, { recursive: true });
        const me = (spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: 15_000 }).stdout ?? '').trim().split(',').pop()?.replace(/"/g, '') ?? '';
        for (const dir of [CODE_ROOT, GENIE_HOME]) spawnSync('icacls', [dir, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`, '/grant:r', '*S-1-5-18:(OI)(CI)F'], { timeout: 15_000 });
    }
    const put = spawnSync(LAUNCHER_TREE, ['install', '--from', PACKAGES, '--profile', 'both', '--channel', 'stable', '--yes'], { encoding: 'utf8', timeout: 300_000, windowsHide: true });
    if (put.status !== 0) throw new Error(`the install ended with ${put.status}: ${put.stdout}${put.stderr}`);
    const log = openSync(LAUNCHER_LOG, 'a');
    launcher = spawn(LAUNCHER_TREE, ['serve'], { detached: !WIN, stdio: ['ignore', log, log], windowsHide: false });
    pids.add(launcher.pid);
    await until(() => alive(readJson(join(RUNTIME, 'launcher.json'))?.pid), 30_000);
    writeFileSync(TICKER, String(process.pid));
    const first = await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    if (!first.ok) throw new Error(`the first start: ${first.reason}`);
    pids.add(first.value.pid);

    step('1', 'two agents, streaming');
    let s = await mainWindow('1');
    await waitForPageProbe(s.cdp);
    const workspaceId = (await s.cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id, agents = [], seen = new Set();
    for (const name of ['storefront-checkout', 'release-notes']) {
        const added = await inPage(s.cdp, (workspace, called) => (window.genieTest ?? window.genie).addAgent(workspace, { name: called, purpose: 'Works on the shop.', provider: 'codex' }), workspaceId, name);
        if (!added?.ok) throw new Error(`${name}: ${added?.reason}`);
        agents.push({ id: added.id, name });
        await inPage(s.cdp, (id) => { void window.genieTest.agents.restart(id, 'graceful').catch(() => {}); return true; }, added.id);
        await until(() => inPage(s.cdp, (id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), added.id), 40_000);
        await inPage(s.cdp, (id) => (window.genieTest ?? window.genie).prompt(id, 'Stream ticks until stopped.'), added.id);
    }
    const note = (t) => { for (const p of t?.pids ?? []) { seen.add(p); pids.add(p); } return t !== null; };
    for (const a of agents) check(note(await streams(s, a, seen.size ? new Set(seen) : new Set())), `1. ${a.name} streams`);
    await closeWindow(s);

    step('2', 'Genie is stopped, and its disk is full');
    const stopped = await wireCall(RUNTIME, 'launcher.stopHost', [], 120_000);
    check(stopped.ok && hostPid() === null, '2a. Genie is stopped', stopped.reason ?? '');
    let refused = fillDisk();
    check(refused !== null, '2b. CONTROL: nothing more can be written there', String(refused));
    let w = await hostsWindow('full');
    await refusedStart('2.1', w.cdp, 'disk-full');
    await refusedStart('2.2', w.cdp, 'disk-full-again');

    step('3', 'there is room again: an ordinary start');
    makeRoom();
    let from = LIFECYCLE().length;
    if (!check(await pressStart(w.cdp), '3a. Start is there')) await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    check(await until(() => hostPid(), 120_000) !== null, '3b. the host runs');
    if (hostPid()) pids.add(hostPid());
    await sleep(3_000);
    check(hostPid() !== null && !logFrom(from).includes(UNCLEAN), '3c. it is no safe mode', logFrom(from).split('\n').filter((l) => l.includes('safe mode')).join(' | '));
    await closeWindow(w);
    s = await mainWindow('3');
    for (const a of agents) { const back = await streams(s, a, new Set(seen)); check(note(back), `3d. ${a.name} streams again, with nothing pressed`); }
    check(await s.cdp.evaluate(`!document.querySelector('[data-safe-mode]')`), '3e. no safe mode banner');
    await picture(s.cdp, 'after-room');
    await closeWindow(s);

    step('4', 'CONTROL: genie-host is killed, then the disk is full for one start');
    const killed = hostPid();
    await sleep(6_000);
    endOne(killed);
    await until(() => !alive(killed), 20_000);
    for (const p of seen) if (alive(p)) endOne(p);
    // SQLite's shared files, which it makes anew when they are not there: with the ones a killed host leaves, a start may need no room at all.
    for (const f of readdirSync(RUNTIME, { recursive: true })) if (f.endsWith('-shm')) rmSync(join(RUNTIME, f), { force: true });
    refused = fillDisk();
    check(refused !== null, '4a. CONTROL: nothing more can be written there', String(refused));
    w = await hostsWindow('killed');
    await refusedStart('4.1', w.cdp, 'disk-full-after-crash');
    makeRoom();
    from = LIFECYCLE().length;
    if (!check(await pressStart(w.cdp), '4b. Start is there')) await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    check(await until(() => hostPid(), 120_000) !== null, '4c. the host runs');
    if (hostPid()) pids.add(hostPid());
    await sleep(3_000);
    check(logFrom(from).includes(UNCLEAN) && !logFrom(from).includes('a crash loop'), '4d. it is safe mode, for one crash', logFrom(from).split('\n').filter((l) => l.includes('safe mode')).join(' | '));
    await closeWindow(w);
    s = await mainWindow('4');
    check(await until(() => s.cdp.evaluate(`Boolean(document.querySelector('[data-safe-mode]'))`), 30_000) === true, '4e. Genie says so');
    await sleep(8_000);
    for (const a of agents) check((await ticksOf(s.cdp, a.id)).running !== true, `4f. ${a.name} does not run by itself`);
} catch (error) { check(false, 'the row ran to its end', String(error?.stack ?? error)); }
await finish();
