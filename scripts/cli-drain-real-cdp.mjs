#!/usr/bin/env node
/**
 * CLI UPDATES IN THE REAL APP (Tynn #1067), on a test VM only (GENIE_TEST_MACHINE=1, which both gates set), never a desktop:
 *   node scripts/cli-drain-real-cdp.mjs                 (linux.sh / windows.ps1 row `cli-drain`)
 *
 * PART 1, AT START, THE REAL CLAUDE CODE. An older Claude Code is installed by Anthropic's own installer into a home of this
 * run's own, and an agent on it is recorded as cut off mid-turn by the last quit (so the window resumes it at once). Then
 * Genie is launched on that home:
 *   - the host says which update it is making (runtime/startup-updates.json, with its own pid);
 *   - afterwards `claude --version` in that home is the version it ANNOUNCED (Tynn #795: never a newest read separately,
 *     which a release landing mid-run moves);
 *   - THE HOST DOES NOT WAIT FOR IT, AND THE AGENT DOES (Tynn #1153): in genie-host's lifecycle log hosting is composed
 *     before the update ended, and `provider claude: may start` and the agent's start come after it.
 *
 * PART 2, THE SAME WITH AN UPDATE OF A KNOWN LENGTH, THEN A MANUAL UPDATE WITH AN AGENT RUNNING. Genie on a second home,
 * pointed at a stub Claude Code that REFUSES its update while any session of it runs (scripts/stub-claude-cli-1067.mjs; an
 * .exe on Windows, stub-cli-exe-1067.cs). Its update at the start takes a minute: the host serves and the window works
 * during it, an agent started meanwhile is held with the reason, and starts by itself once the update ended. With that
 * agent running, Update on Claude Code's Toolchain row:
 *   - the stub's own event log: the session ended, the update ran with no session alive, a NEW session started after;
 *   - the agent runs again, the lifecycle log has the drain's lines in order, the row's result names who was started again;
 *   - A USAGE READING OF GENIE'S OWN IS MID-TURN AT THE CLICK (Tynn #1163): it is a run of the same program, so the update
 *     waits until it has given its answer and left (never cut off, Tynn #1378), with no failure ever shown for it;
 *   - a failing update (the stub told to fail) still starts the agent again, and the row says why.
 * The Toolchain row is photographed during the drain and after each result, at 1280x800.
 *
 * Exit 0 every check passed; 1 a check failed; 2 not a test machine.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf, WIN } from './crash-cdp-lib.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('cli-drain-real-cdp installs Claude Code and launches Genie: a test machine only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
process.env.GENIE_PAGE_PROBE ??= '1';

const PORT = Number(process.env.CLI_DRAIN_CDP_PORT ?? 9471);
const INSPECT = Number(process.env.CLI_DRAIN_INSPECT ?? 9472);
const OUT = resolve('ci-out');
const OS = WIN ? 'windows' : 'linux';
mkdirSync(OUT, { recursive: true });
const AGENT = `agent_${'c1d2e3f4'.repeat(4)}`;
const cleanups = [];

const npm = (args) => execFileSync(WIN ? 'npm.cmd' : 'npm', args, { encoding: 'utf8', timeout: 120_000, shell: WIN, windowsHide: true }).trim();
const lines = (text) => text.split(/\r?\n/);
const at = (text, pattern) => lines(text).findIndex((l) => pattern.test(l));

/** A function run in the page with its arguments (cdp-call.mjs); this library's evaluate takes code text only. */
async function inPage(cdp, fn, ...args) {
    const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
    if (f.error) throw new Error(`the page: ${JSON.stringify(f.error)}`);
    if (f.result.exceptionDetails) throw new Error(`the page threw: ${f.result.exceptionDetails.exception?.description ?? f.result.exceptionDetails.text ?? '?'}`);
    return f.result.result.value;
}

/** Claude Code's card in view, so the picture shows its card and its progress. Never clicked: a card's first button can be Update. */
const focusClaude = (cdp) => cdp.evaluate(`(() => { const li = document.querySelector('li[data-tool="claude-code"]'); if (!li) return false; li.scrollIntoView({ block: 'center' }); return true; })()`).catch(() => false);

async function shoot(cdp, name, size = { width: 1280, height: 800 }) {
    try {
        if (size && /toolchain|manual/.test(name)) await focusClaude(cdp);
        if (size) await cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (size) await cdp.send('Emulation.clearDeviceMetricsOverride');
        if (!shot.result?.data) throw new Error('no data');
        const file = join(OUT, `${name}-${OS}.png`);
        writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
        console.log(`  screenshot: ${file}`);
        return file;
    } catch (error) {
        console.log(`  screenshot ${name}: none (${error instanceof Error ? error.message : String(error)})`);
        return null;
    }
}

function seedAgent(h, { interrupted }) {
    const now = new Date().toISOString();
    writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify([{ id: AGENT, workspaceId: 'crash', provider: 'claude', name: 'atlas', instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
    if (interrupted) writeFileSync(join(h.genie, 'runtime', 'interrupted-at-quit.json'), JSON.stringify([AGENT]));
}

/** What a reader needs after the VM is gone: the host's logs, the window's, the stub's events (copied into ci-out). */
function keepLogs(h, part) {
    const dir = join(OUT, `cli-drain-${part}-${OS}`);
    mkdirSync(dir, { recursive: true });
    for (const [from, to] of [[h.lifecycle, 'lifecycle.log'], [h.hostLog, 'genie-host.log'], [join(h.root, `electron-${part}.log`), 'electron.log'], [join(stubDir(h), 'state', 'events.log'), 'stub-events.log']]) {
        try { if (existsSync(from)) copyFileSync(from, join(dir, to)); } catch { /* a held file */ }
    }
}

/**
 * The start's update of Claude Code, as the host says it while it runs (startup-updates-file.ts): which versions, and the pid
 * of the host that says it. Polled quickly: a real one takes seconds.
 */
const saidUpdate = (h, ms) => until(() => {
    const said = JSON.parse(readOr(join(h.genie, 'runtime', 'startup-updates.json')) || 'null');
    const m = /Updating Claude Code (\S+) → (\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)/.exec(said?.step ?? '');
    return m ? { step: said.step, from: m[1], to: m[2], pid: said.pid ?? null } : null;
}, ms, 100);

async function stopGenie(h, app) {
    const pid = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (pid) killHard(pid);
    await sleep(1500);
}

// ------------------------------------------------------------------------------------------------- part 1: at start
async function partStart() {
    step('1', 'an older Claude Code, installed by its own installer into this run’s home');
    const h = makeHome('cli-drain-start');
    const bin = join(h.home, '.local', 'bin');
    h.env = { ...h.env, PATH: `${bin}${delimiter}${h.env.PATH ?? h.env.Path ?? ''}` };
    delete h.env.GENIE2_CODEX_BINARY;
    const versions = JSON.parse(npm(['view', '@anthropic-ai/claude-code', 'versions', '--json']));
    const latest = npm(['view', '@anthropic-ai/claude-code', 'version']);
    const older = versions.filter((v) => /^\d+\.\d+\.\d+$/.test(v)).at(-6);
    console.log(`  newest ${latest}; installing ${older}`);
    const installEnv = { ...h.env };
    const installed = WIN
        ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& ([scriptblock]::Create((Invoke-RestMethod https://claude.ai/install.ps1))) ${older}`], { env: installEnv, encoding: 'utf8', timeout: 900_000, windowsHide: true })
        : spawnSync('bash', ['-c', `curl -fsSL https://claude.ai/install.sh | bash -s ${older}`], { env: installEnv, encoding: 'utf8', timeout: 900_000 });
    const claude = join(bin, WIN ? 'claude.exe' : 'claude');
    const before = existsSync(claude) ? spawnSync(claude, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000, windowsHide: true }).stdout.trim() : '';
    if (!check(before.startsWith(older), `1a. CONTROL: Claude Code ${older} is installed in the run’s home, older than ${latest}`, before || `${installed.status}: ${(installed.stderr || installed.stdout || '').slice(-300)}`)) return;
    seedAgent(h, { interrupted: true });

    step('2', 'Genie launched: the host updates Claude Code beside its start, and holds its agent');
    const app = launch(h, { port: PORT, inspect: INSPECT, label: 'start' });
    cleanups.push(() => { keepLogs(h, 'start'); return stopGenie(h, app); });
    const said = await saidUpdate(h, 120_000);
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'start' });
    check(said !== null && said.from === older && said.pid !== null && said.pid === hostPid(h), '2a. the host that serves says it is updating Claude Code, from the installed version', said ? `${said.step} (pid ${said.pid}; serving host ${hostPid(h)})` : 'never said');
    await until(() => at(readOr(h.lifecycle), /startup updates: (done|time limit)/) >= 0, 300_000);
    const after = spawnSync(claude, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000, windowsHide: true }).stdout.trim();
    // Tynn #795: what was announced is what is installed. A newest read here, apart from Genie's own read, is moved by a
    // release that lands mid-run (1215-194050-22dea1: announced 2.1.347, `claude update` installed 2.1.348).
    const announced = said?.to ?? null;
    check(announced !== null && after.startsWith(`${announced} `), `2b. Claude Code in that home is now the version announced (${announced ?? 'none announced'})`, `${after}; newest read before the launch ${latest}`);

    const agentStarted = await until(() => at(readOr(h.lifecycle), /spawn kind=agent|agent start owner=/) >= 0, 120_000);
    const log = readOr(h.lifecycle);
    const done = at(log, /startup updates: done/);
    const updated = at(log, /startup update: Updating Claude Code/);
    const hosting = at(log, /boot step=hosting/);
    const letGo = at(log, /provider claude: may start/);
    const firstAgent = at(log, /spawn kind=agent|agent start owner=/);
    check(updated >= 0 && done > updated, '2c. the lifecycle log says the update ran and the start’s updates were done', lines(log)[updated] ?? 'no update line');
    check(hosting >= 0 && hosting < updated && letGo > updated, '2d. the host’s start went on during the update, and Claude Code’s agents were held until it had ended', `hosting@${hosting} updated@${updated} may start@${letGo}`);
    check(Boolean(agentStarted) && letGo >= 0 && firstAgent > letGo, '2e. the resumed agent started once its CLI was let go (and did start: the positive control)', `may start@${letGo} first agent line@${firstAgent}: ${lines(log)[firstAgent] ?? 'none'}`);

    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.evaluate(`window.location.hash = '#genie://toolchain'; true`);
    await until(() => cdp.evaluate(`Boolean(document.querySelector('li[data-tool="claude-code"]'))`), 120_000);
    await shoot(cdp, 'cli-drain-startup-toolchain');
    await cdp.closed(2_000);
    await stopGenie(h, app);
}

// --------------------------------------------------------------------------- part 2: a manual update, an agent running
// In the place Claude Code's own installer writes, `~/.local/bin`: the copy Genie runs and updates (Tynn #1155). A `claude`
// anywhere else on PATH is somebody else's, and its update would fetch the real one.
const stubDir = (h) => join(h.home, '.local', 'bin');
function stubCli(dir) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(resolve('scripts', 'stub-claude-cli-1067.mjs'), join(dir, 'stub-claude-cli-1067.mjs'));
    mkdirSync(join(dir, 'state'), { recursive: true });
    writeFileSync(join(dir, 'node-path.txt'), process.execPath);
    if (!WIN) {
        // As the installer lays it out on Linux: a link in ~/.local/bin to a file in its versions folder.
        const versions = join(dir, '..', 'share', 'claude', 'versions');
        mkdirSync(versions, { recursive: true });
        const file = join(versions, 'stub');
        writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'stub-claude-cli-1067.mjs')}" "$@"\n`);
        chmodSync(file, 0o755);
        symlinkSync(file, join(dir, 'claude'));
        return join(dir, 'claude');
    }
    const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const file = join(dir, 'claude.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${file}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) throw new Error(`csc could not build the stub .exe: ${(built.stdout + built.stderr).slice(-400)}`);
    return file;
}

/** The agent's own sessions and turns; Genie's usage readings are `reading …` lines of their own (stub-claude-cli-1067.mjs). */
const pidOf = (line) => / pid=(\d+) /.exec(line ?? '')?.[1] ?? null;
const events = (state) => lines(readOr(join(state, 'events.log'))).filter(Boolean);
const card = (cdp) => cdp.evaluate(`(() => { const li = document.querySelector('li[data-tool="claude-code"]'); return li ? { text: li.innerText.replace(/\\s+/g, ' ').slice(0, 300), updating: li.querySelector('[data-tool-updating]')?.textContent.trim() ?? null, refusal: li.querySelector('[data-tool-refusal]')?.textContent.trim() ?? null } : null; })()`);

async function partDrain() {
    step('3', 'Genie on a stub Claude Code that refuses its update while a session of it runs');
    const h = makeHome('cli-drain-manual');
    const program = stubCli(stubDir(h));
    const state = join(stubDir(h), 'state');
    // The start's own update: longer than the app takes to come up on either OS, so "during it" is no race.
    writeFileSync(join(state, 'update-ms'), '60000');
    // FOUND ON PATH as `claude`, as a person's install is, never configured (GENIE2_CLAUDE_BINARY): the health check does not
    // run a configured program's --version (provider-health.ts), so neither the start nor the Toolchain row would know it.
    void program;
    h.env = { ...h.env, PATH: `${stubDir(h)}${delimiter}${h.env.PATH ?? h.env.Path ?? ''}` };
    delete h.env.GENIE2_CLAUDE_BINARY;
    seedAgent(h, { interrupted: false });
    const app = launch(h, { port: PORT, inspect: INSPECT, label: 'manual' });
    cleanups.push(() => { keepLogs(h, 'manual'); return stopGenie(h, app); });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'manual' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    // THE HOST SERVES FIRST (Tynn #1153): its record is written and this window is on it, with the update still to end.
    const making = await saidUpdate(h, 60_000);
    const early = readOr(h.lifecycle);
    check(making !== null && making.pid === hostPid(h) && at(early, /host serving pid=/) >= 0 && at(early, /startup update(?: failed)?: |startup updates: (?:done|time limit)/) === -1, '3b. the host serves, and the window works, while the update still runs', `${making?.step ?? 'no update said'}; serving@${at(early, /host serving pid=/)}`);
    // AND HOLDS THE AGENT: a start asked for now is refused with the update's own words, and nothing is launched.
    await inPage(cdp, (id) => { void window.genieTest.agents.restart(id, 'graceful'); return true; }, AGENT);
    const held = await until(() => inPage(cdp, (id) => window.genieTest.agentDetail(id).then((d) => (d?.refusal ? { refusal: d.refusal, running: d.session?.running === true } : null)), AGENT), 20_000, 250);
    const heldLog = readOr(h.lifecycle);
    const heldWords = `Genie is updating Claude Code ${making?.from} → ${making?.to}; this agent starts by itself when that is done.`;
    check(held?.refusal === heldWords && held.running === false && at(heldLog, /spawn kind=agent|agent start owner=/) === -1 && at(heldLog, /provider claude: may start/) === -1, '3c. an agent asked for meanwhile is held, with why, and nothing is launched', JSON.stringify(held));
    await inPage(cdp, (id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, AGENT);
    await sleep(1500);
    const lines3c = () => inPage(cdp, () => ({ held: document.querySelector('[data-start-held]')?.textContent ?? null, refused: document.querySelector('[data-start-refusal]')?.textContent ?? null }));
    const drawn = await lines3c();
    check(drawn.held === heldWords && drawn.refused === null, '3c. its page says so as progress, not as a refusal (Tynn #1159)', JSON.stringify(drawn));
    await shoot(cdp, 'cli-drain-start-held');
    // THEN IT STARTS BY ITSELF: nothing is asked again.
    const itself = await until(() => inPage(cdp, (id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true && d.session.starting === false), AGENT), 180_000);
    const freed = readOr(h.lifecycle);
    const [updatedAtStart, may, began] = [/startup update: Updating Claude Code/, /provider claude: may start/, /spawn kind=agent|agent start owner=/].map((pattern) => at(freed, pattern));
    check(itself === true && updatedAtStart >= 0 && may > updatedAtStart && began > may, '3d. the update ended, its agents were let go, and that agent started by itself', `updated@${updatedAtStart} may start@${may} agent@${began}`);
    check(await until(async () => { const l = await lines3c(); return l.held === null && l.refused === null; }, 15_000) === true, '3d. and those words left its page');
    writeFileSync(join(state, 'update-ms'), '8000');
    for (const line of lines(readOr(h.lifecycle)).filter((l) => /startup update/.test(l))) console.log(`  lifecycle: ${line.slice(0, 220)}`);
    const atStart = events(state);
    const firstSession = atStart.findIndex((l) => / (?:session|reading) start/.test(l));
    const startUpdate = atStart.findIndex((l) => / update ok/.test(l));
    check(startUpdate >= 0 && (firstSession === -1 || firstSession > startUpdate), '3a. at start the stub was updated before any session of it began', atStart.slice(0, 4).join(' | '));

    step('4', 'the agent given a turn (its Claude Code session is spawned for it); then Update on Claude Code’s row');
    const running = await until(() => cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(AGENT)}).then((d) => d?.session?.running === true && d.session.starting === false)`), 60_000);
    // GENIE'S OWN USAGE READING, ON PURPOSE (Tynn #1163): asked for as the panel's "Check usage now" asks, and still in its turn
    // when Update is clicked and when the agent has been stopped: longer than the agent's 12 s and the update's wait together.
    const usage = () => inPage(cdp, () => window.genieTest.accounts().then((a) => (a?.providers ?? []).filter((p) => p.provider === 'claude').flatMap((p) => p.accounts.map((x) => ({ id: x.id, read: x.read, state: x.usage?.state ?? null })))));
    await until(async () => (await usage()).some((a) => (a.read && a.state === null) || a.state === 'failed'), 30_000);
    const readBefore = events(state).length;
    writeFileSync(join(state, 'reading-ms'), '45000');
    const account = (await usage())[0]?.id ?? null;
    await inPage(cdp, (id) => window.genieTest.accountsAct({ kind: 'read-usage', provider: 'claude', id, manual: true }), account);
    const readingTurn = await until(() => events(state).slice(readBefore).find((l) => / reading turn 1$/.test(l)) ?? null, 30_000, 200);
    const readingPid = pidOf(readingTurn);
    // The CLI is spawned for a turn: the first one the stub holds open for 12 s, so the drain has a turn to wait for.
    const prompted = await cdp.evaluate(`(window.genieTest ?? window.genie).prompt(${JSON.stringify(AGENT)}, 'Work on it for a while.').then((r) => JSON.stringify(r))`, 30_000);
    const agentLine = await until(() => events(state).find((l) => / session start/.test(l)) ?? null, 60_000);
    const live = agentLine !== null;
    const agentPid = pidOf(agentLine);
    if (!check(running === true && Boolean(live), '4a. CONTROL: the agent runs, and a session of the stub runs for its turn', `running ${running}; prompt ${prompted}; ${events(state).filter((l) => / session start/.test(l)).length} session(s)`)) {
        console.log(`  agent: ${await whyOf(cdp, AGENT)}`);
        console.log(`  stub: ${events(state).join(' | ').slice(0, 1200)}`);
    }
    await cdp.evaluate(`window.location.hash = '#genie://toolchain'; true`);
    await until(() => cdp.evaluate(`Boolean(document.querySelector('li[data-tool="claude-code"]'))`), 120_000);
    const mark = events(state).length;
    const stillReading = readingPid !== null && !events(state).some((l) => pidOf(l) === readingPid && / reading (?:turn 1 ended|end)$/.test(l));
    check(stillReading, '4j. CONTROL: a usage reading of Genie’s own is in its turn when Update is clicked', readingTurn ?? `no reading; accounts ${JSON.stringify(await usage())}`);
    const readingStates = [];
    let watching = true;
    const watch = (async () => { while (watching) { try { readingStates.push((await usage()).find((a) => a.id === account)?.state ?? 'none'); } catch { /* the page is busy */ } await sleep(400); } })();
    await cdp.evaluate(`(window.genieTest ?? window.genie).features.act({ kind: 'toolchain.update', tool: 'claude-code' }).then((r) => { window.__cliDrain = r?.toolchain ?? r; }, (e) => { window.__cliDrain = { error: String(e) }; }); true`);
    const waiting = await until(async () => { const c = await card(cdp); return c?.updating && /finish its turn|Stopping atlas/.test(c.updating) ? c : null; }, 60_000, 200);
    check(Boolean(waiting), '4b. the row says it asks atlas to finish its turn (the drain waits for the safe point)', waiting?.updating ?? 'not shown');
    await shoot(cdp, 'cli-drain-manual-waiting');
    const during = await until(async () => { const c = await card(cdp); return c?.updating && /Updating Claude Code/.test(c.updating) ? c : null; }, 120_000, 250);
    check(Boolean(during), '4c. then it says it is updating Claude Code', during?.updating ?? 'no step shown');
    await shoot(cdp, 'cli-drain-manual-updating');
    const result = await until(() => cdp.evaluate(`window.__cliDrain ?? null`), 300_000, 500);
    const ev = events(state).slice(mark);
    const ended = ev.findIndex((l) => pidOf(l) === agentPid && / session end/.test(l));
    const ok = ev.findIndex((l) => / update ok/.test(l));
    const turnEnded = ev.findIndex((l) => pidOf(l) === agentPid && / turn 1 ended/.test(l));
    check(!ev.some((l) => / update refused/.test(l)) && ok >= 0, '4d. the update ran, and the stub never found a session alive at it', ev.join(' | '));
    check(ended >= 0 && ok > ended && (turnEnded === -1 || turnEnded < ended), '4e. the stub’s order: its turn ended at the safe point, the session ended, THEN the update', ev.join(' | '));
    const runningAgain = await until(() => cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(AGENT)}).then((d) => d?.session?.running === true)`), 60_000);
    check(runningAgain === true, '4f. the agent runs again', String(runningAgain));
    // THE READING (Tynn #1163, #1378): asked to leave for the update and never cut off, so it gave its answer and left before it, and
    // the person was never told it failed.
    const [saidAt, leftAt] = [/ reading turn 1 ended$/, / reading end$/].map((what) => ev.findIndex((l) => pidOf(l) === readingPid && what.test(l)));
    const readOk = await until(async () => { const a = (await usage()).find((x) => x.id === account); return a?.read === true && a.state === null ? a : null; }, 30_000);
    watching = false;
    await watch;
    check(readingPid !== null && saidAt >= 0 && leftAt > saidAt && ok > leftAt, '4k. that reading gave its answer and left before the update, never cut off', ev.filter((l) => / reading |update/.test(l)).map((l) => l.slice(0, 90)).join(' | '));
    check(readOk !== null && readingStates.length > 0 && !readingStates.includes('failed'), '4l. it was never shown as failed, and the account’s usage is read', `${[...new Set(readingStates)].join(', ')}; now ${JSON.stringify(await usage())}`);
    check(/Stopped and started again: atlas/.test(String(result?.result ?? '')), '4g. the result names who was started again', String(result?.result ?? JSON.stringify(result)).slice(0, 300));
    const log = readOr(h.lifecycle);
    const order = [/cli drain provider=claude agents=atlas/, /cli drain provider=claude stopped=atlas/, /cli readings provider=claude: 1 running/, /cli readings provider=claude: ended/, /cli drain provider=claude update=ok/, /cli drain provider=claude restarted=atlas/].map((p) => at(log, p));
    check(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), '4h. the lifecycle log has the drain’s lines in order', order.join(' < '));
    // ON ITS CONVERSATION: the session started again after the update is the UPDATED CLI, resuming the stub's session id
    // (`--resume`; the restart starts it at once), and a turn asked of it now is answered by that same session.
    const after = events(state).slice(mark);
    const updatedAt = after.findIndex((l) => / update ok/.test(l));
    const resumed = after.slice(updatedAt + 1).find((l) => / session start/.test(l)) ?? null;
    const updatedTo = / to=(\S+)/.exec(after[updatedAt] ?? '')?.[1] ?? '?';
    const turnsBefore = events(state).filter((l) => / \d+ pid=\d+ turn \d+$/.test(` ${l}`)).length;
    await cdp.evaluate(`(window.genieTest ?? window.genie).prompt(${JSON.stringify(AGENT)}, 'Carry on.').then((r) => JSON.stringify(r))`, 30_000);
    const answered = await until(() => events(state).filter((l) => / \d+ pid=\d+ turn \d+$/.test(` ${l}`)).length > turnsBefore, 60_000);
    check(Boolean(resumed) && String(resumed).includes(`version=${updatedTo}`) && /--resume 5c1e7a2d/.test(String(resumed)) && Boolean(answered), '4i. the agent came back on the updated CLI, resuming its conversation, and answers the next turn', `${String(resumed).slice(0, 300)}; next turn answered ${Boolean(answered)}`);
    // THE CARD (Tynn #984): its row was still being looked for when Update was clicked. What came during the update's own look was dropped.
    const knows = async (version) => { const c = await until(async () => { const now = await card(cdp); return now && now.text.includes(version) && !/Still checking|not known yet/.test(now.text) ? now : null; }, 60_000); return c ?? { stuck: (await card(cdp))?.text ?? 'no card' }; };
    const cardAfter = await knows(updatedTo);
    check(cardAfter.stuck === undefined, '4m. the card has the version it was updated to, and does not stay at "Still checking"', cardAfter.stuck ?? cardAfter.text.slice(0, 200));
    await shoot(cdp, 'cli-drain-manual-done');

    step('5', 'a failing update: the agent is started again all the same, and the row says why');
    writeFileSync(join(state, 'fail-update'), '1');
    await cdp.evaluate(`window.__cliDrain = null; (window.genieTest ?? window.genie).features.act({ kind: 'toolchain.update', tool: 'claude-code' }).then((r) => { window.__cliDrain = r?.toolchain ?? r; }, (e) => { window.__cliDrain = { error: String(e) }; }); true`);
    const failed = await until(() => cdp.evaluate(`window.__cliDrain ?? null`), 300_000, 500);
    const refusal = (failed?.refusals ?? []).find((r) => r.tool === 'claude-code')?.reason ?? '';
    check(/fail this update|exited 1/.test(refusal), '5a. the row says the update failed, and why', refusal || JSON.stringify(failed).slice(0, 300));
    const back = await until(() => cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(AGENT)}).then((d) => d?.session?.running === true)`), 60_000);
    check(back === true && /cli drain provider=claude update=failed/.test(readOr(h.lifecycle)), '5b. the agent runs again after the failed update, and the log says it failed', String(back));
    const last = lines(readOr(h.lifecycle)).filter((l) => /cli drain provider=claude restarted=/.test(l)).at(-1) ?? 'no such line';
    check(/ restarted=atlas$/.test(last), '5c. and it is counted as started again', last.slice(0, 260));
    const cardFailed = await knows(updatedTo);
    check(cardFailed.stuck === undefined, '5d. the card has the version that is there after the failed update too', cardFailed.stuck ?? cardFailed.text.slice(0, 200));
    await shoot(cdp, 'cli-drain-manual-failed');
    await cdp.closed(2_000);
    await stopGenie(h, app);
}

let code = 0;
try {
    await partStart();
    await partDrain();
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
    for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* bounded */ } }
    code = failures.length > 0 ? 1 : 0;
    console.log(code === 0 ? '\ncli-drain OK' : `\ncli-drain FAILED — ${failures.length} check(s):\n  - ${failures.join('\n  - ')}`);
}
process.exit(code);
