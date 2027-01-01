#!/usr/bin/env node
/**
 * AFTER EVERY WAY OF STOPPING GENIE THE AGENTS THAT RAN COME BACK (Tynn #1602), in the real app with the real launcher and
 * genie-host of this tree's packages (the package-tracks row's). A test machine only.
 *
 *   GENIE_TEST_MACHINE=1 node scripts/stop-remembers-cdp.mjs [out-dir]
 *
 * Two agents are in the middle of a turn, and a third was stopped by the person. Genie is stopped and started again, once each:
 *   quit       Quit in Genie's window, "Shut down everything"
 *   tray       "Shut down everything" in the launcher's tray, its question answered with the keyboard. On Windows with real clicks on the
 *              icon and on the entry, from another program's window: Windows lets only what the person clicked come to the front.
 *   shut-down  `genie shut-down`
 *   stop-host  the tray's "Stop host" and "Start host" (`genie stop-host`, `genie ensure-host`), with no window open
 * Each time both agents run again, from a new provider, and go on with their turn; the third stays stopped.
 *
 * The stand-in provider streams `tick <n> pid <pid>` only once it was given a message, so a new provider that streams is an agent
 * that was told to go on. Exit 0 all proven, 1 not, 2 cannot run here.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { WIN, alive, attach, check, cleanQuit, failures, gone, hostPid, killHard, launch, makeHome, readOr, running, since, sleep, step, tickerOff, tickerOn, ticksOf, twoStreamingAgents, until, whyOf } from './crash-cdp-lib.mjs';
import { pressInQuestion, questionInFront, run, shot, trayHand, windowInFront } from './launcher-row-lib.mjs';

const refuse = (why) => { console.error(`stop-remembers: CANNOT RUN: ${why}`); process.exit(2); };
if (process.env.GENIE_TEST_MACHINE !== '1') refuse('it starts and stops Genie: a test machine only (GENIE_TEST_MACHINE=1)');
const LAUNCHER = resolve('release', 'tracks', 'trees', 'launcher', WIN ? 'Genie.exe' : 'genie'), PACKAGES = resolve('release', 'tracks', 'packages');
if (!existsSync(LAUNCHER) || !existsSync(PACKAGES)) refuse(`no launcher or packages of the package-tracks row (${LAUNCHER})`);
if (!WIN) chmodSync('scripts/stub-codex.mjs', 0o755);
const OUT = resolve(process.argv[2] ?? 'ci-out/stop-remembers'), PORT = 9561, INSPECT = 9562;
mkdirSync(OUT, { recursive: true });
run.out = OUT;
const WAYS = ['quit', 'tray', 'shut-down', 'stop-host'];

const h = makeHome('stop-remembers'), CODE = join(h.root, 'code'), RUNTIME = join(h.genie, 'runtime'), LAUNCHER_LOG = join(OUT, 'launcher.log');
Object.assign(h.env, { GENIE_HOME: h.genie, GENIE_CODE_ROOT: CODE, GENIE_LAUNCHER_EXE: LAUNCHER, GENIE_TEST_MACHINE: '1' });
const cli = (args, ms) => { const r = spawnSync(LAUNCHER, args, { encoding: 'utf8', timeout: ms, env: h.env, windowsHide: true }); return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }; };
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };
const launcherPid = () => json(readOr(join(RUNTIME, 'launcher.json')))?.pid ?? null;
const listed = () => ['running-at-quit.json', 'interrupted-at-quit.json'].map((name) => json(readOr(join(RUNTIME, name))) ?? []);

/** A function in the page, its values passed as arguments; what it answers. */
async function inPage(cdp, fn, ...args) {
    const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
    if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${f.error?.message ?? f.result.exceptionDetails.exception?.description ?? f.result.exceptionDetails.text}`);
    return f.result.result.value;
}

/** The live provider an agent's own rows name, or null. Each provider counts its ticks from 1, so the highest number may still be the one before's. */
async function streams(id) {
    const { running: up, pids } = await ticksOf(session.cdp, id);
    return up ? pids.findLast((pid) => alive(pid)) ?? null : null;
}

/** Genie started: its launcher, and the host through it. */
async function start() {
    if (!alive(launcherPid())) {
        const log = openSync(LAUNCHER_LOG, 'a');
        spawn(LAUNCHER, ['serve'], { detached: true, stdio: ['ignore', log, log], windowsHide: false, env: { ...h.env, GENIE_LAUNCHER_TRAY_PROBE: '1' } }).unref();
        if (!await until(() => alive(launcherPid()), 30_000)) throw new Error(`the launcher did not start: ${readOr(LAUNCHER_LOG).slice(-400)}`);
    }
    const ensured = cli(['ensure-host'], 90_000);
    const build = json(ensured.out.split(/\r?\n/).filter((l) => l.startsWith('{')).pop() ?? '')?.build;
    if (ensured.code !== 0 || !build) throw new Error(`the host did not start: ${ensured.out.slice(0, 400)}`);
    h.env.GENIE_LAUNCHER_HOST_BUILD = build;
}
let app = null, session = null;
async function open(label) {
    app = launch(h, { port: PORT, inspect: INSPECT, label });
    session = await attach({ port: PORT, inspect: INSPECT, label });
    await closeWhatsNew((expression) => session.cdp.evaluate(expression));
}
/** Every window closed, as the tray's Close Genie does it: the launcher and the host go on. */
async function closeWindows() {
    await session.inspector.closed(); await session.cdp.closed();
    const closed = cli(['tray-act', 'closeUi'], 30_000);
    if (closed.code !== 0 || !await until(() => app.exited, 30_000)) throw new Error(`Genie's window did not close: ${closed.out.slice(0, 200)}`);
}

/** Another program's window, clicked by the person: what is in front as they go to the tray. */
async function otherProgram() {
    const TITLE = 'Another program';
    const form = `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = '${TITLE}'; $f.Width = 700; $f.Height = 500; $f.StartPosition = 'CenterScreen'; $f.Show(); $f.Hide(); $f.Show(); [System.Windows.Forms.Application]::Run($f)`;
    const child = spawn('powershell', ['-NoProfile', '-Command', form], { stdio: 'ignore', windowsHide: true });
    const there = await until(() => { const c = trayHand('click', { Name: TITLE }); return c.ok ? c : null; }, 30_000);
    check(there !== null && there.front?.title === TITLE, 'tray: CONTROL: another program is in front first', JSON.stringify(there ?? windowInFront()));
    return child;
}

/**
 * WINDOWS: A QUICK CLICK REACHES THE ENTRY (Tynn #1758). The tip of the icon is drawn over the panel's last entries, and took the clicks
 * there. The pointer rests on the icon as long as Windows takes to show the tip, then clicks the entry at once; the question is answered
 * with Escape. Three times: the first time a launcher's icon is rested on, Windows may show no tip.
 */
async function quickClicks() {
    for (const n of [1, 2, 3]) {
        const from = readOr(LAUNCHER_LOG).length, said = () => readOr(LAUNCHER_LOG).slice(from), pid = launcherPid();
        const panel = trayHand('panel'); await sleep(2_000);
        const entry = trayHand('entry', { Name: 'Shut down everything', Quick: true });
        const asked = await until(() => /asking: Shut down everything[?]/.test(said()), 6_000) === true;
        if (!check(panel.ok && asked, `tray: quick click ${n} on "Shut down everything" was taken`, `${panel.said}; ${entry.said}`)) { shot(`tray-quick-${n}.png`); throw new Error('a quick click in the tray panel was lost'); }
        await until(() => questionInFront(windowInFront(), pid), 10_000);
        pressInQuestion('{ESC}', pid);
        if (await until(() => /cancelled/.test(said()), 10_000) !== true) throw new Error('the question was not cancelled by Escape');
        await sleep(500);
    }
}

const STOP = {
    quit: async () => { await cleanQuit(session.inspector); await session.cdp.closed(); },
    tray: async () => {
        await closeWindows();
        if (WIN) await quickClicks();
        const from = readOr(LAUNCHER_LOG).length, said = () => readOr(LAUNCHER_LOG).slice(from);
        const pid = launcherPid(), other = WIN ? await otherProgram() : null;
        const clicked = WIN ? [trayHand('panel'), trayHand('entry', { Name: 'Shut down everything' })] : [];
        for (const c of clicked) check(c.ok, 'tray: CONTROL: the icon and the entry took a click', JSON.stringify(c));
        const chosen = WIN || cli(['tray-act', 'shutDown'], 30_000).code === 0;
        check(chosen && await until(() => /asking: Shut down everything[?]/.test(said()), 20_000) === true, 'tray: CONTROL: it asks first', said().slice(-200));
        await until(() => questionInFront(windowInFront(), pid), 10_000);
        shot('tray-question.png');
        const front = windowInFront();
        check(questionInFront(front, pid), 'tray: the question is in front, so the keys reach it', JSON.stringify(front));
        // Cancel has the focus: the next button is "Shut down everything". Never pressed while something else is in front.
        const tab = pressInQuestion(WIN ? '{TAB}' : 'Tab', pid); await sleep(500);
        const enter = tab.ok ? pressInQuestion(WIN ? '{ENTER}' : 'Return', pid) : { ok: false, front: tab.front };
        other?.kill();
        if (!check(tab.ok && enter.ok, 'tray: Tab and Enter were pressed in the question', JSON.stringify(tab.ok ? enter.front : tab.front))) throw new Error('the question of the tray did not have the keyboard');
        await until(() => /shut down everything: |cancelled/.test(said()), 60_000);
        check(/shut down everything: the host stopped/.test(said()), 'tray: CONTROL: the question was answered "Shut down everything"', said().slice(-300));
    },
    'shut-down': async () => { await closeWindows(); const r = cli(['shut-down'], 240_000); check(r.code === 0, 'shut-down: CONTROL: it was taken', r.out.slice(0, 200)); },
    'stop-host': async () => { await closeWindows(); const r = cli(['stop-host'], 240_000); check(r.code === 0, 'stop-host: CONTROL: it was taken', r.out.slice(0, 200)); },
};

async function round(way, two, third) {
    step(way, 'both agents in the middle of a turn, the third stopped');
    const before = [];
    for (const a of two) before.push(await streams(a.id));
    check(before.every((pid) => alive(pid)) && new Set(before).size === 2, `${way}: CONTROL: each has its own live provider`, before.join(' '));
    check(await running(session.cdp, third.id) === false, `${way}: CONTROL: the third is stopped`);
    const host = hostPid(h), launcher = launcherPid(), from = readOr(h.lifecycle).length;
    step(way, 'Genie is stopped');
    await STOP[way]();
    check(await gone(host, 240_000) && (way === 'stop-host' || await gone(launcher, 60_000)), `${way}: CONTROL: the host${way === 'stop-host' ? '' : ' and the launcher'} ended`, `${host} ${launcher}`);
    check(before.every((pid) => !alive(pid)), `${way}: CONTROL: their providers ended`, before.join(' '));
    await until(() => app.exited, 30_000);
    const [ran, cut] = listed(), ids = two.map((a) => a.id).sort();
    check(JSON.stringify([...ran].sort()) === JSON.stringify(ids), `${way}: the two that ran are kept for the next start, and only they`, JSON.stringify(ran));
    check(JSON.stringify([...cut].sort()) === JSON.stringify(ids), `${way}: as cut off in a turn, both`, JSON.stringify(cut));
    step(way, 'Genie is started again');
    await start(); await open(`after-${way}`);
    const back = new Set();
    await until(async () => {
        for (const [i, a] of two.entries()) { const pid = await streams(a.id); if (pid !== null && pid !== before[i]) back.add(a.id); }
        return back.size === 2;
    }, 90_000, 1_000);
    for (const a of two) check(back.has(a.id), `${way}: ${a.name} came back by itself and goes on with its turn`, back.has(a.id) ? '' : await whyOf(session.cdp, a.id));
    check(await running(session.cdp, third.id) === false, `${way}: the one the person had stopped stays stopped`);
    await session.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(1_500);
    writeFileSync(join(OUT, `after-${way}.png`), Buffer.from((await session.cdp.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
    console.log(`  the life of this round:\n    ${readOr(h.lifecycle).slice(from).split(/\r?\n/).filter((l) => /shutdown|restore|agents|serving/.test(l)).slice(-20).map((l) => l.slice(0, 220)).join('\n    ')}`);
    // Whoever did not come back is started by hand, so that the next way begins as this one did.
    for (const a of two) if (!back.has(a.id)) {
        await inPage(session.cdp, (id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, a.id);
        await until(() => running(session.cdp, a.id), 30_000, 1_000);
        await inPage(session.cdp, (id) => (window.genieTest ?? window.genie).prompt(id, 'Stream ticks until stopped.'), a.id);
    }
    const old = new Set(before);
    if (!await until(async () => { for (const a of two) { const pid = await streams(a.id); if (pid === null || old.has(pid)) return false; } return true; }, 60_000, 1_000)) throw new Error(`${way}: the agents do not stream again`);
}

async function main() {
    if (WIN) {
        // The launcher refuses a code root that other accounts can write to, and the temp folder's drive gives them that.
        mkdirSync(CODE, { recursive: true });
        const me = (spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: 15_000 }).stdout ?? '').trim().split(',').pop()?.replace(/"/g, '') ?? '';
        if (!/^S-1-5-/.test(me) || spawnSync('icacls', [CODE, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`, '/grant:r', '*S-1-5-18:(OI)(CI)F'], { timeout: 15_000 }).status !== 0) throw new Error('the code root could not be made private');
    }
    step('0', 'the signed packages installed, Genie started');
    const installed = cli(['install', '--profile', 'both', '--from', PACKAGES, '--yes'], 300_000);
    if (installed.code !== 0) throw new Error(`the launcher did not install the packages: ${installed.out.slice(0, 400)}`);
    tickerOn();
    await start(); await open('first');
    const { workspaceId, agents: two } = await twoStreamingAgents(session.cdp, 'worker');
    const added = await inPage(session.cdp, (id) => (window.genieTest ?? window.genie).addAgent(id, { name: 'resting', purpose: 'Stopped by the person.', provider: 'codex' }), workspaceId);
    if (added?.ok !== true) throw new Error(`the third agent was not added: ${added?.reason}`);
    const third = { id: added.id, name: 'resting' };
    await inPage(session.cdp, (id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, third.id);
    check(await until(() => running(session.cdp, third.id), 30_000, 1_000) === true, 'CONTROL: the third agent ran');
    await inPage(session.cdp, (id) => { (window.genieTest ?? window.genie).stopAgent(id); return true; }, third.id);
    await until(async () => await running(session.cdp, third.id) === false, 30_000, 1_000);
    if (failures.length > 0) throw new Error('its setup failed');
    for (const way of WAYS) await round(way, two, third);
}

const watchdog = setTimeout(() => { console.log('  FAIL  WATCHDOG: 20 minutes'); process.exit(1); }, 20 * 60_000);
let code = 1;
try { await main(); code = failures.length > 0 ? 1 : 0; } catch (error) { check(false, 'the run stopped', String(error?.stack ?? error)); }
clearTimeout(watchdog);
tickerOff();
cli(['shut-down'], 120_000);
for (const pid of [hostPid(h), launcherPid(), app?.exited ? null : app?.child.pid]) killHard(pid);
for (const [from, to] of [[h.hostLog, 'genie-host.log'], [h.lifecycle, 'lifecycle.log']]) if (existsSync(from)) copyFileSync(from, join(OUT, to));
for (const name of readdirSync(h.root)) if (name.endsWith('.log')) copyFileSync(join(h.root, name), join(OUT, name));
console.log(`\n[${since()}] stop-remembers ${code === 0 ? 'PASS' : `FAILED: ${failures.join('; ')}`}`);
process.exit(code);
