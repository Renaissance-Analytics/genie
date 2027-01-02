#!/usr/bin/env node
/**
 * UPDATES FROM THE LAUNCHER, MEASURED ON THE REAL PROGRAMS (Tynn #1058 L6; the spec's "The update flow, per component" and
 * "What the CI rows become"). One script, four rows, both OSes:
 *
 *   node scripts/launcher-updates-row.mjs --row client-only-update | host-update | host-update-rollback | launcher-self-update
 *                                              | host-update-slow-tools | host-update-rollback-hung | version-skew | links
 *
 * EVERY ROW starts the same way. A home of its own (HOME, USERPROFILE, APPDATA, LOCALAPPDATA, XDG_CONFIG_HOME,
 * XDG_DATA_HOME), seeded with smoke-seed.mjs. The package-tracks row's signed packages (release/tracks/packages, the build
 * in release/tracks/build.txt: OLD) are installed into a code root of that home by the launcher that row built
 * (`genie install --from ... --profile both --channel stable --yes`). NEW packages are made by repacking that row's trees
 * (release/tracks/trees/<track>) with scripts/pack-track.mjs at the next build of the same day (2026.11.27-1 becomes
 * 2026.11.27-2), a host's and a browser's naming the NEW client, each signed with the run's THROWAWAY key
 * (scripts/ci/throwaway-manifest-key.mjs, in ci-out/setup), and served on a local feed (scripts/ci/local-track-feed.mjs, the
 * GitHub REST list with an ETag). The launcher then runs (`serve`) where it is installed: on Linux <code root>/launcher/
 * <OLD>/genie through ~/.local/bin/genie, as install wrote it; on Windows a copy at <LOCALAPPDATA>\Programs\Genie\Genie.exe,
 * the path the NSIS installer uses (the self-update renames the running Genie.exe, so it must never be the tree's). It reads
 * that feed (GENIE_LAUNCHER_FEED), checks only when asked (GENIE_LAUNCHER_AUTO_CHECK=0: its 90 s first check would apply the
 * client by itself), and answers the tray probe (GENIE_LAUNCHER_TRAY_PROBE=1). The host is started through it
 * (launcher.ensureHost; the rollback row by `genie ensure-host`, see ensureHostByCli), and this tree's Electron is the client, told the launcher's environment as the launcher tells the
 * client it starts. Three agents stream through it on the stub app server's TICKER mode (`tick <n> pid <pid>` four times a
 * second, so each ledger names the provider process streaming for it). The launcher is spoken to on its control wire, as
 * the client and the host speak to it (launcher-row-lib.mjs `wireCall`).
 *
 * client-only-update  The feed offers client, browser and host NEW. launcher.check makes all three READY and applies none;
 *   the tray offers "Updates (N)" and "Update host" (NEW in its tooltip) (tray-offer-<os>.png) and its Updates opens the launcher's
 *   Updates window (updates-<os>.png). The client, then the browser, are applied (launcher.apply); the open window is left
 *   on its build and the launcher's attached links are told launcher.updateReady; the SAME host pid, the SAME provider pid
 *   per agent, and every tick streamed meanwhile in each ledger, in order; state.json points client and browser at NEW and
 *   leaves the host at OLD. The host is offered but NEVER applied here. Then the next window (launcher.openWindow) runs from
 *   <code root>/client/<NEW> and comes up (the launcher takes it off trial); next-window-<os>.png.
 *   Then a client that closes as it starts (BAD, the build after NEW; its program is Node's, which knows none of Genie's
 *   arguments) is applied and opened three times: the launcher goes back to NEW, and Genie's window says so (Tynn #1364,
 *   clientTakenBack), also once the launcher and the host were started again, until Dismiss, or until a good client (GOOD, the
 *   one after) runs. GOOD opened three times beside the open window hands over to it (exit code 0, read from the launcher's
 *   log) and is not counted; nor is the Genie Browser on it, opened and closed by its window within 20 s three times with
 *   Genie's window closed; then Genie opened and closed by hand three times once it had come up: it stays.
 *
 * host-update  The feed offers host and client NEW. The tray's offer "Update host" (NEW in its tooltip) (launcher.trayAct
 *   installHostUpdate) asks the running host to install through its own drain; while the launcher's hostUpdate phase is
 *   draining, stopping, swapping or starting the Updates window shows "Updating the host" (host-update-progress-<os>.png).
 *   Then: the phase is done; the old host pid is gone; a new host runs at NEW from <code root>/host/<NEW>; state.json host
 *   NEW (previous OLD) and client NEW; the drain's record (running-at-quit.json) named every agent while the update ran,
 *   and is spent after it; every agent came back ONCE (the restore-once proof below); every old provider is gone.
 *
 *   With one more agent (Tynn #1537), on a stand-in Claude Code (goes-on-stub-claude.mjs), whose turn is over and that waits for a
 *   background command. With nobody typing it is asked to start that again, says that what it waited for is gone, and is told once
 *   to go on (host-update-goes-on-<os>.png).
 *
 * host-update-rollback  As host-update, but the NEW host is broken: its app/dist/main/host.js is replaced by a script that
 *   exits 3 before it does anything (repacked and signed like the rest), and the launcher's rollback bound is 20 s
 *   (GENIE_LAUNCHER_HOST_READY_MS=20000). Then: the phase is rolled-back and says "so Genie went back to <OLD>"; a host runs at
 *   OLD again (a new pid); state.json host OLD and client OLD; every agent came back ONCE, from the same record; the Updates
 *   window shows "Back on the version that worked" (host-update-rollback-<os>.png).
 *   And Genie's own window says it (Tynn #1363, saidByGenie; host-update-rollback-said-by-genie-<os>.png). OLD is built from
 *   this tree, as it must be: it is the host gone back to that says it.
 *
 * launcher-self-update  A second launcher, built with GENIE_TRACK_BUILD=<NEW> and the same GENIE_MANIFEST_PUBLIC_KEYS (the
 *   CI row builds it into native/launcher/target-l6 and names it in LAUNCHER_ROW_NEW_LAUNCHER), packed as track launcher NEW
 *   and published. launcher.apply {track: launcher}: launcher.json then names a new live pid and the old one exits; a hello
 *   is welcomed by that pid with build NEW; the host pid and every provider pid are unchanged and the ledgers keep streaming;
 *   on Linux ~/.local/bin/genie points at <code root>/launcher/<NEW>/genie, on Windows Genie.exe holds the NEW bytes and
 *   Genie.exe.old is cleared. The tray after the handover is photographed (tray-after-handover-<os>.png).
 *
 * launcher-first  (Tynn #1234) With 14 agents. The feed offers all four NEW, the launcher the second one above. The Updates window's
 *   own Update all is clicked, once (its page's button, through launcher.uiProbe). Then: a new launcher answers and says that it
 *   goes on with what the old one was asked; the Updates window is back (launcher-first-taken-over-<os>.png); launcher, client,
 *   browser and host all end at NEW with nothing else asked; every agent came back once. The list before the click, the host's
 *   update and the end are photographed too (launcher-first-{ready,host,done}-<os>.png).
 *
 * version-skew  (Tynn #1058 L8: "the previous published client against the new host and the reverse, as real processes").
 *   The feed offers client and host NEW. The client NEW is applied alone; the INSTALLED client program of NEW
 *   (<code root>/client/<NEW>/genie-client, by its own path, its debugger port and page probe on) is run against the host OLD
 *   the launcher started from <code root>/host/<OLD>: a turn both ways (an agent added, started and prompted from that
 *   client, its ticks streamed back into it, from one provider under that host) and the three tickers still streaming into
 *   it. Then the host goes to NEW through its own drain and the launcher's swap, and the INSTALLED client OLD (kept as the
 *   previous build) is run against it: the same turn, and every ticker restored under the new host streaming into it.
 *   WHAT N-1 IS HERE: until a track has a published release, OLD and NEW are two builds of this one tree (the package-tracks
 *   row's packages and their repack at the next build): two installs, two folders, two processes of each pairing, each
 *   speaking the wire to the other, so the row proves the pairings run and stream, not a difference of code between them.
 *   Once a track release is published, OLD is meant to be that release (version-skew-client-new-host-old-<os>.png,
 *   version-skew-client-old-host-new-<os>.png).
 *
 * links  Nothing is offered. genie:// addresses opened through the system's own handler (xdg-open, Start-Process) and
 *   answered by the INSTALLED client: a sign-in and another computer's window, each with no window open and with one open,
 *   and an address Genie does not know, which only opens Genie. The client's build is on trial each time, so a start that
 *   ended by itself would be counted: none is. The host, the providers and their ticks go on. The sign-in's code is made
 *   up and never leaves the machine (HTTPS_PROXY names a port nothing answers on): the proof is that Genie took it and says
 *   it could not be used (links-<step>-<os>.png).
 *
 * RESTORE ONCE (vm-host-update-linux.sh and vm-windows-update.ps1's proof, P6-2, kept): the agents' provider processes are
 * sampled the whole time the update runs (pid and start time, so a reused pid is another process), never only after it.
 * Every provider from before is gone; exactly as many new providers as agents run under the new host, after ten more
 * seconds for a second start to show; no other new provider was seen at all while it ran (a second start that died is
 * still one too many); the record is spent; and each agent's session is running again in a new client. On Windows each
 * sample is a CIM query that takes seconds, so a second start shorter than that can be missed there; the live count and
 * the spent record still hold.
 *
 * HOW IT RUNS: from the root of a built tree (npm run build) after package-tracks, inside the display session, as the CI
 * rows in scripts/ci/linux.sh and windows.ps1 run it. CDP_PORT is the client's debugger port; LAUNCHER_ROW_OUT where its
 * screenshots and logs go (ci-out/<row>); LAUNCHER_ROW_DEADLINE_MS its watchdog; LAUNCHER_ROW_KEY_DIR the throwaway key's
 * folder (ci-out/setup); LAUNCHER_ROW_NEW_LAUNCHER the second launcher (launcher-self-update only); LAUNCHER_ROW_ARGS more
 * Electron flags. NEW packages made from the trees are kept under release/tracks/updates/<NEW> with the key that signed
 * them, so the next row of the same run reuses them instead of packing the host again.
 *
 * IT NEVER HANGS SILENTLY: every step prints a line BEFORE it acts, every wait and wire call has its own deadline, and a
 * watchdog ends the run at LAUNCHER_ROW_DEADLINE_MS naming the step it was in. Whatever ends the run, the cleanup runs,
 * bounded: the agents stopped, every launcher, host, client and provider this run started ended, and on Windows the whole
 * run ended through scripts/end-own-tree.mjs (Tynn #1031), which fails the run on anything it left.
 *
 * SAFETY: it installs and starts real programs, so it refuses to run anywhere but a test machine — CI, the test VM (Linux
 * user `genie`), GENIE_TEST_MACHINE=1 (the CI scripts' statement) or LAUNCHER_ROW_ALLOW=1. Never on the owner's desktop.
 *
 * Exit: 0 every check passed; 1 a check failed (or a deadline was missed); 2 cannot run here.
 */
import {
    OS, OwnPids, SYNC_MS, WIN, alive, check, commandLine, contiguous, descends, executableOf, freePort, hostsSince, identityOf, openClient, openLinuxTrayMenu, ownHome,
    parents, pressKey, processesNamed, providerStarts, hostBootPids, spawnHostPids, providerUnderHost, readJson, readOr, readProcesses, refuse, restTrayTip, trayTipOnBus, restoredStream, run, since, shot, sleep, step,
    testMachineOrRefuse, ticksOf, until, wireAttach, wireCall, wireHello,
} from './launcher-row-lib.mjs';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { readyToHold } from './hold-still.mjs';
import { newHostSince, newRunSince } from './host-record.mjs';
import { endIn } from './launcher-log.mjs';
import { SCENARIOS, whatRan } from './launcher-updates-scenarios.mjs';
import { ARCH, PLATFORM, startFeed } from './ci/local-track-feed.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { packTrack } from './pack-track.mjs';
import { TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';
import { publicKeyOf, signManifestBytes } from './sign-manifest.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/*
 * THE HOST'S START, AS IT WENT WRONG ON 2026-12-21 (Tynn #1153, issue #840):
 *   host-update-slow-tools     the new host has a Codex update that takes 90 s (GENIE_TEST_STARTUP_UPDATE_MS), and the launcher
 *                              waits 60 s in all, as every launcher from before #1153 does. The update is done within that,
 *                              the agents (Codex's) start only once the tool's update has ended, each once.
 *   host-update-rollback-hung  the new host boots all the way (it takes the clean-exit marker in hand, starts the sites) and
 *                              never serves: the launcher ends it and goes back. Three agents, a kept process and a site must
 *                              all run again, with no safe mode, and the screen says each agent's real state.
 * AN UPDATE WHOSE LAUNCHER IS GONE (Tynn #1146):
 *   host-update-launcher-ends  the launcher is ended as the host stops its agents for the update. Before, all of it stayed stopped:
 *                              the host lived on and could start none of it. One host must run in the end, with the three
 *                              agents, a kept process and a site, each once, and Genie open again.
 *   host-update-fails          first the launcher refuses (it cannot write down that it updates): nothing stops, and no list of who
 *                              comes back is left. Then an update that fails in the worst order: the host stands still as it stops its
 *                              agents, the launcher is ended, Genie is started again, and the new host cannot start. The launcher of
 *                              that start ends the host that stands still and goes back: no safe mode, what ran is back once, the agent
 *                              the person had stopped is not, and Genie's notice says what came back.
 */
const ROWS = Object.keys(SCENARIOS);
/** The parts of this row's scenario that came to their end. */
const marks = new Set();
const mark = (part) => { marks.add(part); };
/** How the NEW host fails: it exits at once, or it never serves. */
const HOST_BREAKS = { 'host-update-rollback': 'exit', 'host-update-rollback-hung': 'hang', 'host-update-fails': 'exit' };
const ROW = (() => { const i = process.argv.indexOf('--row'); return i > 0 ? process.argv[i + 1] : null; })();
run.name = `launcher-updates ${ROW ?? '(no row)'}`;
step('0.1', `reading the settings (row ${ROW})`);
if (!ROWS.includes(ROW)) refuse(`--row must be one of ${ROWS.join(', ')} (it was ${JSON.stringify(ROW)})`);
step('0.2', 'is this a test machine? (CI, GENIE_TEST_MACHINE=1, user genie, or LAUNCHER_ROW_ALLOW=1)');
testMachineOrRefuse('LAUNCHER_ROW_ALLOW');
step('0.3', `is this the root of a built Genie tree after package-tracks? (${process.cwd()})`);
if (!existsSync('package.json') || !existsSync('scripts/stub-codex.mjs')) refuse(`run it from the root of a built Genie tree (${process.cwd()})`);
const TRACKS = resolve('release', 'tracks');
const TREES = join(TRACKS, 'trees');
const PACKAGES = join(TRACKS, 'packages');
if (!existsSync(join(TRACKS, 'build.txt')) || !existsSync(PACKAGES) || !existsSync(TREES)) refuse(`no packages from the package-tracks row (${join(TRACKS, 'build.txt')}, ${PACKAGES}, ${TREES})`);
// The stub provider is started by its path through its `#!/usr/bin/env node` line; git holds it without the execute bit.
if (!WIN) chmodSync('scripts/stub-codex.mjs', 0o755);

/** The next build of the same day: what a second release that day is called (2026.11.27-1 -> 2026.11.27-2). */
function nextBuild(build) {
    const m = /^(\d{4}\.\d{2}\.\d{2})-(\d{1,6})$/.exec(build);
    if (!m) refuse(`release/tracks/build.txt holds ${JSON.stringify(build)}, not a track build <date>-<n>`);
    return `${m[1]}-${Number(m[2]) + 1}`;
}
const OLD = readFileSync(join(TRACKS, 'build.txt'), 'utf8').trim();
const NEW = nextBuild(OLD);
/** client-only-update's two more clients: one that closes as it starts, and the good one after it. */
const BAD = nextBuild(NEW), GOOD = nextBuild(BAD);
run.out = resolve(process.env.LAUNCHER_ROW_OUT ?? join('ci-out', ROW));
const OUT = run.out;
mkdirSync(OUT, { recursive: true });
const KEY_DIR = resolve(process.env.LAUNCHER_ROW_KEY_DIR ?? join('ci-out', 'setup'));
const PEM = readOr(join(KEY_DIR, 'THROWAWAY-manifest-signing-key.pem'));
const PUB = readOr(join(KEY_DIR, 'THROWAWAY-manifest-public-key.txt')).trim();
step('0.4', `the run's throwaway signing key (${KEY_DIR}) is the one the launcher was built to trust`);
if (!PEM || !PUB) refuse(`no throwaway key in ${KEY_DIR} (the package-tracks row writes it)`);
try { if (publicKeyOf(PEM) !== PUB) refuse(`the signing key in ${KEY_DIR} is not the public key beside it`); } catch (e) { refuse(`the throwaway key cannot sign: ${e.message}`); }
const NEW_LAUNCHER = process.env.LAUNCHER_ROW_NEW_LAUNCHER ? resolve(process.env.LAUNCHER_ROW_NEW_LAUNCHER) : null;
const LAUNCHER_MOVES = ROW === 'launcher-self-update' || ROW === 'launcher-first';
if (LAUNCHER_MOVES) {
    step('0.5', `the second launcher (${NEW_LAUNCHER}) says it is build ${NEW}`);
    if (!NEW_LAUNCHER || !existsSync(NEW_LAUNCHER)) refuse(`${ROW} needs LAUNCHER_ROW_NEW_LAUNCHER, a launcher built with GENIE_TRACK_BUILD=${NEW} (${NEW_LAUNCHER})`);
    const said = spawnSync(NEW_LAUNCHER, ['version'], { encoding: 'utf8', timeout: SYNC_MS, windowsHide: true });
    if (String(said.stdout ?? '').trim() !== NEW) refuse(`${NEW_LAUNCHER} says it is build ${JSON.stringify(String(said.stdout ?? '').trim())}, not ${NEW}: it was not built for this row`);
}

const HOME = ownHome('genie-l6-home-');
step('0.6', `a home of its own: ${HOME}`);
const GENIE_HOME = join(homedir(), '.genie');
const RUNTIME = join(GENIE_HOME, 'runtime');
const HOST_RECORD = join(RUNTIME, 'host.json');
const RUNNING_AT_QUIT = join(RUNTIME, 'running-at-quit.json');
const HOST_LOG = join(GENIE_HOME, 'logs', 'genie-host.log');
const LAUNCHER_OWN_LOG = join(GENIE_HOME, 'logs', 'genie-launcher.log');
const CODE_ROOT = join(dirname(GENIE_HOME), 'genie-code');
const STATE = join(CODE_ROOT, 'state.json');
const LAUNCHER_LOG = join(OUT, 'launcher.log');
const LAUNCHER_TREE = join(TREES, 'launcher', WIN ? 'Genie.exe' : 'genie');
const STUB = join(process.cwd(), 'scripts', 'stub-codex.mjs');
const TICKER = join(tmpdir(), 'genie-stub-codex-ticker');
const AGENTS = ROW === 'launcher-first' ? 14 : 3;
/** The setting's own choice that holds them (core/settings.ts `agent_cap`: 1, 2, 4, 8 or 16; 8 unless changed). */
const AGENT_CAP = '16';
let PORT = Number(process.env.CDP_PORT ?? 9401);
const DEADLINE_MS = Number(process.env.LAUNCHER_ROW_DEADLINE_MS ?? 1_200_000);
/** The phases in which the Updates window says "Updating the host" (updates.html `busy`). */
const BUSY = ['draining', 'stopping', 'swapping', 'starting', 'rolling-back'];
// Everything this run starts (the launcher, the host it starts, the clients) reads the same roots and the same stub provider.
Object.assign(process.env, { GENIE_HOME, GENIE_CODE_ROOT: CODE_ROOT, GENIE2_CODEX_BINARY: process.env.GENIE2_CODEX_BINARY || STUB, GENIE_TEST_MACHINE: '1' });
/** The agent that waits for a background command (Tynn #1537): its stand-in's own folder, where it writes down what it is given. */
const WAITER_DIR = join(OUT, 'waiter');
/** LAUNCHER_ROW_CLAUDE=real: that agent is the published Claude Code with a real model. By hand, on a machine whose job asked for the Claude API (claude=1). */
const REAL_CLAUDE = ROW === 'host-update' && process.env.LAUNCHER_ROW_CLAUDE === 'real';
if (REAL_CLAUDE) {
    if (!existsSync(TOKEN_FILE)) { console.error('LAUNCHER_ROW_CLAUDE=real: a test machine whose job asked for the Claude API (claude=1)'); process.exit(2); }
    const dir = join(tmpdir(), `genie-row-claude-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const program = installClaude(join(dir, 'cli'));
    console.log(`  the real Claude Code: ${String(spawnSync(program, ['--version'], { encoding: 'utf8', timeout: 60_000, windowsHide: true }).stdout ?? '').trim()}`);
    process.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(dir, 'claude'), program });
} else if (['host-update', 'host-update-rollback'].includes(ROW)) {
    mkdirSync(WAITER_DIR, { recursive: true });
    const stub = join(WAITER_DIR, 'claude.mjs');
    copyFileSync(join(process.cwd(), 'scripts', 'goes-on-stub-claude.mjs'), stub);
    if (!WIN) chmodSync(stub, 0o755);
    process.env.GENIE2_CLAUDE_BINARY = stub;
}
if (ROW === 'links') {
    for (const name of ['NO_PROXY', 'no_proxy', 'https_proxy']) delete process.env[name];
    process.env.HTTPS_PROXY = 'http://127.0.0.1:9';
}

const state = () => readJson(STATE)?.tracks ?? {};
const hostRecord = () => readJson(HOST_RECORD);
const idsIn = (file) => { const v = readJson(file); return Array.isArray(v) ? v.map(String) : []; };
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const samePath = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);
const under = (path, folder) => (WIN ? path.toLowerCase() : path).startsWith((WIN ? folder.toLowerCase() : folder) + (WIN ? '\\' : '/'));
/** What the launcher says about its updates now (no network), or null. */
const updatesNow = async () => { const r = await wireCall(RUNTIME, 'launcher.updates', [], 15_000); return r.ok ? r.value : null; };
const trackRow = (view, track) => (view?.tracks ?? []).find((t) => t.track === track) ?? null;

// ---------------------------------------------------------------- the NEW packages, made and signed here
const UPDATES = join(TRACKS, 'updates', NEW);
/**
 * One NEW package, packed from `from` and signed with the run's throwaway key, in `dir`. A package this run already made
 * there (the same build, signed by the same key: its `.made` file says so) is used as it is.
 */
async function newPackage(track, { from = join(TREES, track), dir = UPDATES, notes = null, build = NEW, withClient = NEW } = {}) {
    const stem = `${track}-${build}-${PLATFORM}-${ARCH}`;
    const made = join(dir, `${stem}.made`);
    const manifest = join(dir, `${stem}.manifest.json`);
    if (readOr(made).trim() === PUB && existsSync(manifest) && existsSync(`${manifest}.sig`)) {
        console.log(`  ${track} ${build}: already made and signed by this run's key (${dir})`);
        return dir;
    }
    const t = Date.now();
    const r = await packTrack({
        from, out: dir, track, build, channel: 'stable', platform: PLATFORM, arch: ARCH, minLauncher: null,
        notes: notes ?? `What is new in ${track} ${build}.`, ...(track === 'host' || track === 'browser' ? { withClient } : {}),
    });
    writeFileSync(`${r.manifest}.sig`, signManifestBytes(readFileSync(r.manifest), PEM));
    writeFileSync(made, PUB);
    console.log(`  ${track} ${build}: ${r.value.files.length} files packed and signed in ${Math.round((Date.now() - t) / 1000)} s (${r.archive})`);
    return dir;
}
/**
 * THE BROKEN HOST (host-update-rollback): the host's tree, copied into this run's home, with its entry
 * (app/dist/main/host.js, the file the launcher starts the host on) replaced by a script that exits 3 before it writes
 * host.json or reads anything, as a host build that cannot start does. Packed and signed like any other: the signature is
 * Genie's, so only its start can fail. Never kept beyond this run's home.
 */
const BROKEN_HOST = [
    '// THE BROKEN HOST of the host-update-rollback row (scripts/launcher-updates-row.mjs): it exits at boot, before it writes',
    '// host.json or reads anything, as a host build that cannot start does. Only that row packs it; it is never shipped.',
    'process.exit(3);',
    '',
].join('\n');
/** THE HUNG HOST (host-update-rollback-hung): the real host, told to wait two minutes at its last step before it serves. */
const HUNG_HOST = "/* The hung host of the host-update-rollback-hung row; never shipped. */ process.env.GENIE_TEST_HOST_READY_DELAY_MS = '120000';\n";
async function brokenHostPackage() {
    const tree = join(HOME, 'broken-host-tree');
    const entry = join(tree, 'app', 'dist', 'main', 'host.js');
    cpSync(join(TREES, 'host'), tree, { recursive: true });
    if (!existsSync(entry)) refuse(`the host's tree has no app/dist/main/host.js to break (${entry})`);
    writeFileSync(entry, HOST_BREAKS[ROW] === 'hang' ? HUNG_HOST + readFileSync(entry, 'utf8') : BROKEN_HOST);
    const dir = await newPackage('host', { from: tree, dir: join(HOME, 'broken-host-package'), notes: `What is new in host ${NEW} (it cannot start).` });
    rmSync(tree, { recursive: true, force: true });
    return dir;
}
/** A CLIENT THAT CLOSES AS IT STARTS (Tynn #1364): its program is Node's own, which knows none of Genie's arguments and exits. */
async function badClientPackage() {
    const tree = join(HOME, 'bad-client-tree'), program = join(tree, WIN ? 'genie-client.exe' : 'genie-client');
    mkdirSync(tree, { recursive: true });
    copyFileSync(process.execPath, program);
    if (!WIN) chmodSync(program, 0o755);
    const dir = await newPackage('client', { from: tree, dir: join(HOME, 'bad-client-package'), build: BAD });
    rmSync(tree, { recursive: true, force: true });
    return dir;
}
/** The second launcher, alone in a folder under its own program name, packed as track launcher NEW. */
async function newLauncherPackage() {
    const tree = join(HOME, 'launcher-next-tree');
    mkdirSync(tree, { recursive: true });
    // Its licence and notices are this build's (Tynn #1202): the package is the launcher's own, with the second program in it.
    cpSync(join(TREES, 'launcher'), tree, { recursive: true });
    const program = join(tree, WIN ? 'Genie.exe' : 'genie');
    copyFileSync(NEW_LAUNCHER, program);
    if (!WIN) chmodSync(program, 0o755);
    return newPackage('launcher', { from: tree, dir: join(HOME, 'launcher-next-package') });
}

// ---------------------------------------------------------------- what this run starts, for its cleanup
// Each pid as the process it was when this run first saw it (OwnPids): Windows hands a pid out again once its process has
// gone, and the cleanup must never take the new holder for its own (beta.68 gate 1218-000822-3cac1b: svchost.exe 1168).
const launcherPids = new OwnPids();
const hostPids = new OwnPids();
const installedClientPids = new OwnPids();
/** The providers the new host restored (host-update rows): ended with the rest. */
const restoredPids = new OwnPids();
/** The ticker agents' own providers, as each streamed at check 4. */
const agentPids = new OwnPids();
/** Every client window this row opened through openClient (its sessions). */
const clientPids = new OwnPids();
const agents = [];
const sessions = [];
/** A client window this row opened: kept for its checks, and its pid for the cleanup. */
const keep = (session) => { sessions.push(session); clientPids.add(session.app.pid); return session; };
let feed = null;
let observer = null;
let LAUNCHER = null;
const launcherPid = () => { const r = readJson(join(RUNTIME, 'launcher.json')); return Number.isInteger(r?.pid) ? r.pid : null; };

function endPid(pid, tree = false) {
    if (!alive(pid)) return;
    try {
        if (WIN) execFileSync('taskkill', [...(tree ? ['/T'] : []), '/F', '/PID', String(pid)], { stdio: 'ignore', timeout: SYNC_MS });
        else process.kill(pid, 'SIGKILL');
    } catch { /* gone */ }
}
let cleaned = false;
async function cleanup(why) {
    if (cleaned) return;
    cleaned = true;
    console.log(`[${since()}] cleanup (${why})`);
    rmSync(TICKER, { force: true });
    observer?.close();
    putLinkEntryBack();
    // The agents first, through the product, while a client is there to ask (bounded per agent).
    const live = sessions.filter((s) => s.cdp && !s.app.gone).pop();
    if (live) {
        for (const ag of agents) {
            try { await live.cdp.evaluate(`(window.genieTest ?? window.genie).stopAgent(${JSON.stringify(ag.id)}); true`, 5_000); console.log(`  stopped ${ag.name}`); } catch (e) { console.log(`  could not stop ${ag.name}: ${e.message}`); }
        }
    }
    for (const s of sessions) { s.cdp?.close(); if (!WIN) s.app.kill(); }
    // Every launcher this run started (the old and, after a self-update, the new): they hold no state; the hosts follow.
    for (const pid of [...launcherPids, launcherPid()]) if (Number.isInteger(pid)) { launcherPids.add(pid); endPid(pid); }
    const rec = hostRecord();
    if (Number.isInteger(rec?.pid)) hostPids.add(rec.pid);
    if (WIN) {
        // THE WINDOWS CLEANUP (Tynn #1031): every client's tree, every host this run saw, the providers and the launchers, by
        // the helper every row that starts its own Genie uses; what it leaves running is this row's failure.
        let endOwnRun = null;
        try { ({ endOwnRun } = await import('./end-own-tree.mjs')); } catch (error) { check(false, 'the Windows cleanup: scripts/end-own-tree.mjs (Tynn #1031) is not in this tree', String(error?.message ?? error).slice(0, 160)); }
        if (endOwnRun) {
            const last = sessions[sessions.length - 1]?.app ?? null;
            const app = last && Number.isInteger(last.pid) ? { pid: last.pid, created: clientPids.created(last.pid) } : null;
            const others = [...agentPids.roots(), ...restoredPids.roots(), ...launcherPids.roots(), ...installedClientPids.roots(), ...hostPids.roots(), ...clientPids.roots()];
            const hostPid = Number.isInteger(rec?.pid) ? { pid: rec.pid, created: hostPids.created(rec.pid) } : null;
            const ended = await endOwnRun({ app, hostPid, others, since: run.t0, log: (line) => { console.log(`  ${line}`); } });
            check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING by this run's own cleanup: ${ended.words}`);
        } else {
            for (const s of sessions) s.app.kill();
        }
    } else {
        for (const pid of installedClientPids) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
        // This run's providers: the agents' own, the restored ones, and any stub-codex under one of this run's hosts, read
        // before the hosts go (a provider whose host has gone is re-parented and no longer reads as ours).
        const map = parents();
        const ours = new Set([...agents.map((ag) => ag.pid), ...restoredPids]);
        for (const p of (await processesNamed('stub-codex')) ?? []) if ([...hostPids].some((h) => descends(p.pid, h, map))) ours.add(p.pid);
        // A host is ended by signal: SIGTERM (its graceful shutdown, which stops its sessions), then SIGKILL after 15 s; then
        // any provider of ours still standing, and any client window the launcher started.
        for (const pid of hostPids) {
            if (!alive(pid)) continue;
            console.log(`  ending the host pid ${pid} (SIGTERM, then SIGKILL after 15 s)`);
            try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
            for (let i = 0; i < 30 && alive(pid); i++) await sleep(500);
            endPid(pid);
        }
        for (const pid of ours) endPid(pid);
        for (const pid of installedClientPids) endPid(pid);
    }
    await feed?.close();
    // The code root this row installed (hundreds of MB) goes once nothing of the run runs from it; the logs stay for the report.
    try { rmSync(CODE_ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); console.log(`  removed ${CODE_ROOT}`); } catch (e) { console.log(`  could not remove ${CODE_ROOT}: ${e.message}`); }
}
function finish() {
    if (run.failures.length) {
        // The whole of it: its last lines are of the host after the update.
        try { copyFileSync(HOST_LOG, join(OUT, 'genie-host.log')); } catch { /* no host ran */ }
        // When the host stood still, and for how long (`host stall main ms=`).
        try { copyFileSync(LIFECYCLE_LOG, join(OUT, 'lifecycle.log')); } catch { /* no host ran */ }
        console.log(`\n${ROW.toUpperCase()} (LAUNCHER L6) FAILED — ${run.failures.length} check(s):\n${run.failures.map((f) => `  - ${f}`).join('\n')}`);
        for (const log of [LAUNCHER_LOG, LAUNCHER_OWN_LOG, HOST_LOG, ...sessions.map((s) => s.app.log)]) {
            if (existsSync(log)) { console.log(`\n--- ${log} (last 50 lines) ---`); console.log(readOr(log).split('\n').slice(-50).join('\n')); }
        }
        process.exit(1);
    }
    console.log(`\n[${since()}] ${ROW.toUpperCase()} (LAUNCHER L6) — measured: ${whatRan(ROW, marks, { old: OLD, next: NEW, agents: AGENTS }).said}.`);
    process.exit(0);
}

// ================================================================================================================ run
// THE WATCHDOG: a promise nothing settles would otherwise hold the run until the batch's `timeout` kills it, silently.
const watchdog = setTimeout(() => {
    check(false, `WATCHDOG: the run passed ${Math.round(DEADLINE_MS / 1000)} s`, `stuck in step ${run.current}`);
    setTimeout(() => { console.log('  cleanup did not finish within 90 s; exiting'); process.exit(1); }, 90_000).unref();
    void cleanup('watchdog').finally(finish);
}, DEADLINE_MS);

console.log(`\nLAUNCHER L6 — ${ROW}: ${OLD} installed, ${NEW} on a local feed (deadline ${Math.round(DEADLINE_MS / 1000)} s)\n`);
PORT = await freePort(PORT, 'debugger', '0.7');

// -------------------------------------------------------------------------------- OLD installed by the launcher
step('0.8', `the launcher (${LAUNCHER_TREE}) installs ${OLD} from ${PACKAGES} into ${CODE_ROOT}`);
if (!existsSync(LAUNCHER_TREE)) refuse(`no launcher from the package-tracks row (${LAUNCHER_TREE})`);
// THE CODE ROOT IS THE USER'S ONLY (the launcher refuses one other accounts can write to). On Windows the run's home is under
// the VM's temp folder, whose root gives BUILTIN\Users create rights: this user and SYSTEM only, inherited, as
// %LOCALAPPDATA% gives a real code root (quit-keeps-host-cdp.mjs, the same fix).
if (WIN) {
    mkdirSync(CODE_ROOT, { recursive: true });
    const me = (spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: SYNC_MS }).stdout ?? '').trim().split(',').pop()?.replace(/"/g, '') ?? '';
    if (!/^S-1-5-/.test(me)) refuse(`this user's SID could not be read (${me})`);
    const acl = spawnSync('icacls', [CODE_ROOT, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`, '/grant:r', '*S-1-5-18:(OI)(CI)F'], { encoding: 'utf8', timeout: SYNC_MS });
    if (acl.status !== 0) refuse(`the code root could not be made private: ${String(acl.stdout ?? '')}${String(acl.stderr ?? '')}`.slice(0, 300));
}
{
    const r = spawnSync(LAUNCHER_TREE, ['install', '--from', PACKAGES, '--profile', 'both', '--channel', 'stable', '--yes'], { encoding: 'utf8', timeout: 300_000, env: process.env, windowsHide: true });
    const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    if (r.status !== 0) refuse(`the launcher did not install the packages (exit ${r.status}): ${said.slice(0, 400)}`);
    console.log(`  ${said.split(/\r?\n/).join(' | ')}`);
}
const installed = state();
if (installed.client?.current !== OLD || installed.host?.current !== OLD || installed.browser?.current !== OLD) refuse(`the install did not point client, host and browser at ${OLD}: ${JSON.stringify(installed)}`);
// WHERE THE LAUNCHER RUNS FROM: Linux, the launcher install put in its own track's folder and linked from ~/.local/bin/genie;
// Windows, Genie.exe where the NSIS installer puts it, copied from the tree (a self-update renames the running program).
if (WIN) {
    LAUNCHER = join(process.env.LOCALAPPDATA, 'Programs', 'Genie', 'Genie.exe');
    mkdirSync(dirname(LAUNCHER), { recursive: true });
    copyFileSync(LAUNCHER_TREE, LAUNCHER);
} else {
    LAUNCHER = join(HOME, '.local', 'bin', 'genie');
    let to = '';
    try { to = readlinkSync(LAUNCHER); } catch (e) { refuse(`install made no ${LAUNCHER} (${e.code}): the launcher package was not installed`); }
    if (!samePath(to, join(CODE_ROOT, 'launcher', OLD, 'genie'))) refuse(`${LAUNCHER} points at ${to}, not the installed launcher ${OLD}`);
    if (installed.launcher?.current !== OLD) refuse(`state.json's launcher is ${JSON.stringify(installed.launcher)}, not ${OLD}`);
}
console.log(`  the launcher runs from ${LAUNCHER}`);

// -------------------------------------------------------------------------------- NEW packages, on a local feed
step('0.9', `the NEW packages (${NEW}), repacked from the package-tracks row's trees and signed with the run's throwaway key`);
const published = [];
try {
    feed = await startFeed();
    const offer = async (track, dir) => { feed.publish({ track, build: NEW, dir }); published.push(track); };
    if (ROW === 'links') {
        // Nothing is updated here.
    } else if (ROW === 'client-only-update') {
        await offer('client', await newPackage('client'));
        await offer('browser', await newPackage('browser'));
        // The host is offered too, for the tray's "Update host" (NEW in its tooltip) in its screenshot; this row never applies it.
        await offer('host', await newPackage('host'));
    } else if (['host-update', 'host-update-slow-tools', 'host-update-launcher-ends', 'version-skew'].includes(ROW)) {
        await offer('client', await newPackage('client'));
        await offer('host', await newPackage('host'));
    } else if (HOST_BREAKS[ROW]) {
        await offer('client', await newPackage('client'));
        await offer('host', await brokenHostPackage());
    } else {
        await offer('launcher', await newLauncherPackage());
        if (ROW === 'launcher-first') for (const track of ['client', 'browser', 'host']) await offer(track, await newPackage(track));
    }
} catch (error) {
    refuse(`the NEW packages could not be made: ${String(error?.message ?? error).slice(0, 400)}`);
}
console.log(`  the feed ${feed.url} offers ${published.map((t) => `${t} ${NEW}`).join(', ')}`);

// -------------------------------------------------------------------------------- the launcher, the host
step('0.10', 'the launcher started (serve; its feed, no timer, its tray probe) (≤ 30 s)');
function startLauncher() {
    const log = openSync(LAUNCHER_LOG, 'a');
    const env = { ...process.env, GENIE_LAUNCHER_FEED: feed.url, GENIE_LAUNCHER_AUTO_CHECK: '0', GENIE_LAUNCHER_TRAY_PROBE: '1', ...(HOST_BREAKS[ROW] ? { GENIE_LAUNCHER_HOST_READY_MS: '20000' } : {}),
        // The host that stands still is ended after 15 s here, not three minutes.
        ...(ROW === 'host-update-fails' ? { GENIE_LAUNCHER_HOST_GONE_MS: '15000' } : {}),
        // Both bounds 60 s: the flat minute of a launcher from before Tynn #1153. The host it starts inherits the slow update.
        ...(ROW === 'host-update-slow-tools' ? { GENIE_LAUNCHER_HOST_READY_MS: '60000', GENIE_LAUNCHER_HOST_START_MAX_MS: '60000', GENIE_TEST_STARTUP_UPDATE_MS: '90000' } : {}) };
    const child = spawn(LAUNCHER, ['serve'], { detached: !WIN, stdio: ['ignore', log, log], windowsHide: false, env });
    if (Number.isInteger(child.pid)) launcherPids.add(child.pid);
    child.unref();
}
startLauncher();
/** Cannot run, once something of this run is running: what it started is ended first, then the refusal (exit 2). */
async function refuseCleanly(why) {
    clearTimeout(watchdog);
    await cleanup('cannot run');
    refuse(why);
}
const firstLauncher = await until(() => { const p = launcherPid(); return alive(p) ? p : null; }, 30_000);
if (!firstLauncher) await refuseCleanly(`the launcher did not start: ${readOr(LAUNCHER_LOG).slice(-400)}`);
launcherPids.add(firstLauncher);
console.log(`  launcher pid ${firstLauncher}`);
/**
 * THE ROLLBACK ROW'S FIRST HOST is started by `genie ensure-host` (the same host::ensure_host, in a launcher process of its
 * own) and adopted by the serving launcher: that launcher's 20 s bound is the rollback's, and it would also bound this first
 * boot, which a loaded VM can take longer than 20 s for. The other rows ask the serving launcher (launcher.ensureHost).
 */
function ensureHostByCli() {
    const r = spawnSync(LAUNCHER, ['ensure-host'], { encoding: 'utf8', timeout: 120_000, env: process.env, windowsHide: true });
    const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    let value = null;
    try { value = JSON.parse(said.split(/\r?\n/).filter((l) => l.startsWith('{')).pop() ?? 'null'); } catch { /* said below */ }
    return r.status === 0 && value ? { ok: true, value } : { ok: false, reason: `genie ensure-host exited ${r.status}: ${said.slice(0, 300)}` };
}
/** Its own environment for the NEW host only (a short bound, a slow update): the first host is started by the CLI. */
const FIRST_BY_CLI = Boolean(HOST_BREAKS[ROW]) || ROW === 'host-update-slow-tools';
step('0.11', `the host, started through the launcher (${FIRST_BY_CLI ? 'genie ensure-host' : 'launcher.ensureHost'}, ≤ 120 s)`);
const ensured = FIRST_BY_CLI ? ensureHostByCli() : await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
if (Number.isInteger(ensured.value?.pid)) hostPids.add(ensured.value.pid);
if (!ensured.ok || ensured.value?.build !== OLD) await refuseCleanly(`the launcher did not start the host ${OLD}: ${ensured.reason ?? JSON.stringify(ensured.value)}`);
console.log(`  ${JSON.stringify(ensured.value)}`);
hostPids.add(ensured.value.pid);
step('0.12', `the ticker marker, holding this script's pid ${process.pid}`);
writeFileSync(TICKER, String(process.pid));

// -------------------------------------------------------------------------------- the client and three ticker agents
let hostPid = null;
/** host.json as it named that host: a later one can have its number (Windows), never its start. */
let hostRun = null;
/** The host `rec` names is this run's own now, also when it has the number of the one before. */
const keepHost = (rec) => { if (Number.isInteger(rec?.pid)) { if (newHostSince(hostRun, rec, alive)) hostPids.again(rec.pid); else hostPids.add(rec.pid); } };
/** The host of `hostRun` has ended: its process is gone, or its number is a later host's. */
const hostGone = () => { const now = hostRecord(); return (now?.pid === hostPid && newHostSince(hostRun, now, alive) !== null) || hostPids.gone(hostPid); };
let a = null;
/** Three codex agents, started and prompted through `session`, each streaming from ONE provider pid. */
async function startAgents(session) {
    step('1e', 'reading the seed: its first workspace');
    const snap = await session.cdp.evaluate('window.genieTest.snapshot()', 15_000);
    const workspaceId = snap.workspaces?.[0]?.id ?? null;
    if (typeof workspaceId !== 'string') throw new Error('no workspace in the seed (smoke-seed.mjs)');
    // A fixed function of the page with its values (cdp-call.mjs), its answer in words when it threw.
    const inPage = async (fn, ...values) => {
        const frame = await callFunction((method, params) => session.cdp.send(method, params, 30_000), fn, values);
        return frame?.result?.result?.value ?? { ok: false, reason: JSON.stringify(frame?.error ?? frame?.result?.exceptionDetails ?? frame).slice(0, 300) };
    };
    // A workspace runs 8 agents at most unless the person raises its "Running agents cap": raised here as Settings does it.
    if (AGENTS > 8) {
        step('1c', `the workspace's Running agents cap raised to ${AGENT_CAP}, for ${AGENTS} agents`);
        const raised = await inPage((id, cap) => window.genieTest.workspaces.setSetting(id, 'agent_cap', cap).then((r) => ({ ok: r?.ok === true, reason: r?.reason ?? null })), workspaceId, AGENT_CAP);
        if (!check(raised.ok, `1c. the workspace may run ${AGENT_CAP} agents at once`, raised.reason ?? '')) throw new Error(`the cap could not be raised: ${raised.reason}`);
    }
    for (let i = 1; i <= AGENTS; i++) {
        const name = `ticker-${i}-${process.pid}`;
        step(`1.${i}`, `adding the codex agent ${name}`);
        const added = await session.cdp.evaluate(`(window.genieTest ?? window.genie).addAgent(${JSON.stringify(workspaceId)}, { name: ${JSON.stringify(name)}, purpose: 'Streams ticks for the launcher update rows.', provider: 'codex' })`, 30_000);
        if (check(added?.ok === true, `1.${i} agent ${name} added`, added?.ok ? added.id : added?.reason)) agents.push({ id: added.id, name });
    }
    for (const ag of agents) {
        step('2', `starting ${ag.name} (≤ 30 s to running)`);
        await waitForPageProbe(session.cdp);
        // The start's own answer is kept beside the page, for the reason when it does not run.
        await inPage((id) => { window.__rowStart = null; void window.genieTest.agents.restart(id, 'graceful').then((r) => { window.__rowStart = r; }, (e) => { window.__rowStart = { ok: false, reason: String(e?.message ?? e) }; }); return { ok: true }; }, ag.id);
        const running = await until(() => session.cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(ag.id)}).then((d) => d?.session?.running === true)`, 5_000), 30_000);
        // The first one that does not start ends the set-up: every check after it would only say so again, half a minute each.
        if (!check(running === true, `2. ${ag.name}'s session is running`)) {
            const why = await inPage((id) => window.genieTest.agentDetail(id).then((d) => ({ start: window.__rowStart, refusal: d?.refusal ?? null, failure: d?.session?.failure ?? null })), ag.id);
            throw new Error(`the set-up stops: agent ${agents.indexOf(ag) + 1} of ${AGENTS}, ${ag.name}, did not start: ${JSON.stringify(why)}`);
        }
        step('3', `prompting ${ag.name}`);
        const sent = await session.cdp.evaluate(`(window.genieTest ?? window.genie).prompt(${JSON.stringify(ag.id)}, 'Stream ticks until stopped.')`, 15_000);
        check(sent?.ok === true, `3. ${ag.name} took the prompt`, sent?.reason ?? '');
    }
    for (const ag of agents) {
        step('4', `waiting for ${ag.name}'s ledger to stream 8 ticks (≤ 30 s)`);
        const t = await until(async () => { const x = await ticksOf(session.cdp, ag.id); return x.max >= 8 ? x : null; }, 30_000);
        ag.before = t ?? await ticksOf(session.cdp, ag.id);
        ag.pid = ag.before.pids.length === 1 ? ag.before.pids[0] : null;
        if (ag.pid !== null) agentPids.add(ag.pid);
        check(ag.pid !== null, `4. ${ag.name}'s ledger is streaming, from ONE provider pid`, `ticks to ${ag.before.max}, pids ${JSON.stringify(ag.before.pids)}`);
    }
}
/** What the stand-in Claude Code was given, in order: which process, and the words. */
const givenToWaiter = () => readOr(join(WAITER_DIR, 'given.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
/** A fixed function of that session's page with its values: its answer, or `null`. */
const askPage = async (session, fn, ...values) => (await callFunction((method, params) => session.cdp.send(method, params, 30_000), fn, values))?.result?.result?.value ?? null;
/** An agent whose turn is over and that waits for a background command (Tynn #1537). */
async function startWaiter(session) {
    step('9w', 'an agent on the stand-in Claude Code, waiting for a background command (≤ 60 s)');
    const name = `waiter-${process.pid}`;
    const made = await askPage(session, async (as) => {
        const page = window.genieTest, workspace = (await page.snapshot()).workspaces[0].id;
        const added = await page.addAgent(workspace, { name: as, purpose: 'Waits for a check.', provider: 'claude' });
        if (added?.ok !== true) return { ok: false, reason: added?.reason ?? 'not added' };
        const started = await page.agents.restart(added.id, 'graceful');
        return { ok: true, id: added.id, started };
    }, name);
    if (!check(made?.ok === true, '9w. it is added', JSON.stringify(made))) return null;
    const running = await until(() => askPage(session, (id) => window.genieTest.agentDetail(id).then((d) => (d?.session?.running === true ? true : null)), made.id), 30_000);
    check(running === true, '9w. it runs', JSON.stringify(made.started));
    await askPage(session, (id) => window.genieTest.prompt(id, 'Wait for the check, then do the rest of the work.'), made.id);
    const waits = await until(() => askPage(session, (id) => window.genieTest.agentDetail(id).then((d) => (d?.session?.turnState === 'idle' && (d.session.background ?? 0) > 0 ? true : null)), made.id), 30_000);
    const given = givenToWaiter(), first = given.find((g) => g.text.includes('Wait for the check'));
    check(waits === true && first !== undefined, '9w. CONTROL: its turn is over and its command runs in the background', JSON.stringify(given.map((g) => g.text.slice(0, 80))));
    if (first) agentPids.add(first.pid);
    return { id: made.id, name, pid: first?.pid ?? null, given: given.length };
}
/** The same agent on the real Claude Code: its work is in the workspace's own files, and what it was given is read from its rows. */
const rowsOfWaiter = (session, id) => askPage(session, (agent) => window.genieTest.agentDetail(agent).then((d) => ({
    idle: d?.session?.turnState === 'idle', background: d?.session?.background ?? 0, runs: (d?.rows ?? []).filter((r) => r.event.kind === 'run').length,
    given: (d?.rows ?? []).flatMap((r) => (r.event.kind === 'message' && r.event.speaker !== 'agent' ? [{ by: r.event.speaker === 'you' ? 'you' : r.event.peerName, text: r.event.text }] : [])),
})), id);
async function startRealWaiter(session) {
    step('9w', 'an agent on the real Claude Code, waiting for a background command (≤ 180 s)');
    const name = `waiter-${process.pid}`;
    const folder = await askPage(session, async () => (await window.genieTest.snapshot()).workspaces[0].path);
    const file = (as) => join(folder, as);
    writeFileSync(file('check.txt'), 'running\n');
    writeFileSync(file('wait-for-check.sh'), 'touch waiting\nuntil grep -q passed check.txt; do sleep 1; done\necho the check passed\n');
    writeFileSync(file('start-check.sh'), 'echo started >> starts.txt\nsleep 2\necho passed > check.txt\necho passed\n');
    const made = await askPage(session, async (as) => {
        const page = window.genieTest, workspace = (await page.snapshot()).workspaces[0].id;
        const added = await page.addAgent(workspace, { name: as, purpose: 'Watches builds.', provider: 'claude' });
        if (added?.ok !== true) return { ok: false, reason: added?.reason ?? 'not added' };
        await page.agents.restart(added.id, 'graceful');
        return { ok: true, id: added.id };
    }, name);
    if (!check(made?.ok === true, '9w. it is added', JSON.stringify(made))) return null;
    await until(() => askPage(session, (id) => window.genieTest.agentDetail(id).then((d) => (d?.session?.running === true ? true : null)), made.id), 60_000);
    await askPage(session, (id, words) => window.genieTest.prompt(id, words), made.id, [
        'Your work, in this order:',
        '1. A check is running on another machine; check.txt says how it stands. Wait for it with one Bash call with run_in_background true: bash wait-for-check.sh . Then end your turn; you are woken when it is over. Start nothing else to watch it.',
        '2. When the check has passed, write the one word PUSHED into the file done.txt.',
        'If check.txt says that the check was cancelled, waiting for it is of no use: run bash start-check.sh in the foreground, which does the check again in two seconds, and go on with step 2.',
    ].join('\n'));
    const waits = await until(async () => { const d = await rowsOfWaiter(session, made.id); return existsSync(file('waiting')) && d?.idle && d.background > 0 ? d : null; }, 180_000);
    check(waits !== null && !existsSync(file('done.txt')), '9w. CONTROL: its turn is over, its command runs in the background, and the work after it is not done', JSON.stringify(waits ?? await rowsOfWaiter(session, made.id)));
    writeFileSync(file('check.txt'), 'cancelled: the machine that did it was stopped\n');
    return { id: made.id, name, folder, given: waits?.given.length ?? 0, runs: waits?.runs ?? 0 };
}
async function realWaiterWentOn(session, waiter) {
    step('16w', 'the real Claude Code that waited for a background command went on by itself (≤ 240 s)');
    const done = () => readOr(join(waiter.folder, 'done.txt')).trim();
    await until(() => (done() === 'PUSHED' ? true : null), 240_000);
    const now = await rowsOfWaiter(session, waiter.id), told = (now?.given ?? []).slice(waiter.given);
    for (const m of told) console.log(`  given: ${m.by}: ${m.text.slice(0, 160).replaceAll('\n', ' ')}`);
    check(done() === 'PUSHED', '16w. it did the check again and the work after it', `done.txt ${JSON.stringify(done())}, starts.txt ${JSON.stringify(readOr(join(waiter.folder, 'starts.txt')))}`);
    check(told.filter((m) => m.text.startsWith('Go on now with the work')).length === 1 && told.every((m) => m.by === 'genie') && now.runs > waiter.runs, '16w. its new process was told to go on, once, and nobody typed', JSON.stringify(told.map((m) => [m.by, m.text.slice(0, 60)])));
    await openAgentPage(session, waiter);
    const line = await until(() => goesOnLine(session), 30_000);
    check(String(line).trim().endsWith('The agent goes on with its work.'), '16w. the chat says in one line what was cut and that the agent goes on', String(line));
    await wordsAreInside(session, waiter.id);
    await sleep(1_500);
    await pageShot(session, `host-update-goes-on-real-${OS}.png`);
}
const goesOnLine = (session) => askPage(session, () => (document.querySelector('[data-chat="pinned"]')?.innerText ?? '').split('\n').find((l) => l.includes('ran in the background before the restart') || l.includes('Started again after the restart')) ?? null);
/**
 * What the agent was told is for the agent: with a message of the person waiting, the words go in front of that message and the chat shows
 * them nowhere; the stream says once that they were given. (With none they are closed inside that line: test/bring-back-host-1119.test.ts.)
 */
async function wordsAreInside(session, id) {
    const words = await askPage(session, () => {
        const all = [...document.querySelectorAll('[data-chat="pinned"] [data-chat-message]')].filter((el) => el.textContent.includes('Go on now with the work'));
        return { closed: all.filter((el) => el.matches('details[data-chat-carried]:not([open])')).length, other: all.filter((el) => !el.matches('details')).length };
    });
    const told = await askPage(session, (agent) => window.genieTest.agentDetail(agent).then((x) => x.rows.filter((r) => r.event.kind === 'notice' && r.event.message === 'Genie told it to go on with its work.').length), id);
    check(words?.closed === 0 && words.other === 0 && told === 1, '16w. the words for the agent went with the message that waited: not in the chat, and said once in the stream', JSON.stringify({ ...words, told }));
}
/** It went on by itself, told once: no window was open when it did, and nobody typed. */
async function waiterWentOn(session, waiter) {
    step('16w', 'the agent that waited for a background command went on by itself (≤ 60 s)');
    const since = () => givenToWaiter().slice(waiter.given);
    await until(() => (since().some((g) => g.text.startsWith('Go on now with the work')) ? true : null), 60_000);
    const told = since();
    for (const g of told) restoredPids.add(g.pid);
    const kinds = told.filter((g) => !g.text.includes(SENT_IN_THE_WAIT) || g.text.includes('Go on now with the work')).map((g) => (g.text.includes('In this turn do only this') ? 'asked' : g.text.startsWith('Go on now with the work') ? 'told to go on' : g.text.slice(0, 80)));
    check(JSON.stringify(kinds) === JSON.stringify(['asked', 'told to go on']) && told.every((g) => g.pid !== waiter.pid), '16w. its new process was asked for its background work, and then told to go on, each once', JSON.stringify(kinds));
    await openAgentPage(session, waiter);
    const line = await until(() => goesOnLine(session), 30_000);
    check(String(line).includes('Wait for the check of the push') && String(line).trim().endsWith('The agent goes on with its work.'), '16w. the chat says in one line what was cut and that the agent goes on', String(line));
    await sleep(1_500);
    await wordsAreInside(session, waiter.id);
    await pageShot(session, `host-update-goes-on-${OS}.png`);
}
/** POSITIVE CONTROL: the pids read are real, live, and what they say they are — before anything is updated. */
function controls(session) {
    step('5', `positive control: host.json (${HOST_RECORD}) and the process table`);
    hostRun = hostRecord();
    hostPid = hostRun?.pid ?? null;
    check(alive(hostPid) && /host\.js/.test(commandLine(hostPid)), '5. CONTROL: host.json names a LIVE genie-host process', `pid ${hostPid}: ${commandLine(hostPid).slice(0, 160)}`);
    check(hostPid === ensured.value.pid, '6. CONTROL: it is the host the launcher started', `${ensured.value.pid} / ${hostPid}`);
    const pids = agents.map((ag) => ag.pid);
    check(new Set(pids).size === AGENTS, `7. CONTROL: ${AGENTS} DIFFERENT provider pids`, JSON.stringify(pids));
    for (const ag of agents) check(alive(ag.pid) && /stub-codex/.test(commandLine(ag.pid)), `8. CONTROL: ${ag.name}'s provider pid ${ag.pid} is a LIVE stub-codex process`, commandLine(ag.pid).slice(0, 120));
    check(alive(session.app.pid), '9. CONTROL: the client process is alive', `pid ${session.app.pid}`);
}
/** Each agent's ledger grew past where it was, from the SAME provider pid, with every tick in between, in order. */
async function ledgersStreamedThrough(session, id, why) {
    for (const ag of agents) {
        step(id, `${ag.name}: its ledger past tick ${ag.before.max} (≤ 30 s)`);
        const after = await until(async () => { const x = await ticksOf(session.cdp, ag.id); return x.max > ag.before.max + 8 ? x : null; }, 30_000) ?? await ticksOf(session.cdp, ag.id);
        check(after.running === true, `${id}. ${ag.name} is still running`, String(after.running));
        check(after.pids.length === 1 && after.pids[0] === ag.pid && alive(ag.pid), `${id}. ${ag.name}: the SAME provider pid, alive`, `${ag.pid} → ${JSON.stringify(after.pids)}`);
        const gap = contiguous(after.ticks, ag.before.max + 1, after.max);
        check(after.max > ag.before.max && gap === null, `${id}. ${ag.name}: every tick streamed ${why} is in the ledger, in order`, gap === null ? `${ag.before.max + 1}..${after.max}` : `tick ${gap} missing`);
        ag.before = after;
    }
}
function sameHostAndProviders(id, why) {
    check(alive(hostPid) && hostRecord()?.pid === hostPid, `${id}. the SAME host pid ${why}`, `${hostPid} → ${hostRecord()?.pid}`);
    for (const ag of agents) check(alive(ag.pid), `${id}. ${ag.name}'s provider pid ${ag.pid} is alive ${why}`);
}
/** Ends a client this run launched, and waits for it (≤ 15 s). */
async function endClient(session) {
    session.cdp?.close();
    session.cdp = null;
    session.app.kill();
    await until(() => !alive(session.app.pid), 15_000);
}
/** The tray's menu as words (and, on Windows, shown at its icon) and, on Linux, opened with a pointer; then photographed. */
async function trayShot(name) {
    const menu = await wireCall(RUNTIME, 'launcher.trayMenu', [], 15_000);
    const linuxOpened = WIN ? true : openLinuxTrayMenu();
    await sleep(1_500);
    shot(name);
    console.log(`  the tray menu ${linuxOpened ? 'was opened for this screenshot' : 'could not be opened on this desktop: the screenshot shows the bar and its icon only'}`);
    pressKey('Escape');
    return menu;
}

// ================================================================================================================ the rows
async function clientOnlyUpdate() {
    step('10', 'launcher.check: the feed read, every newer build made READY, nothing applied (≤ 600 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [], 600_000);
    console.log(`  ${JSON.stringify(checked.value?.tracks ?? checked.reason)}`);
    const client = trackRow(checked.value, 'client');
    const browser = trackRow(checked.value, 'browser');
    const host = trackRow(checked.value, 'host');
    check(checked.ok, '10. launcher.check answered', checked.reason ?? '');
    check(client?.state === 'ready' && client?.offer?.build === NEW && client?.current === OLD, `10a. the client ${NEW} is READY (downloaded and verified), the current still ${OLD}`, JSON.stringify(client));
    check(browser?.state === 'ready' && browser?.offer?.build === NEW, `10b. the browser ${NEW} is READY`, JSON.stringify(browser));
    check(host?.state === 'ready' && host?.offer?.build === NEW && host?.withClient === NEW && host?.restartsHost === true, `10c. the host ${NEW} is offered too, with its client ${NEW}, and says it restarts the host`, JSON.stringify(host));
    check(state().client?.current === OLD && state().host?.current === OLD, '10d. a check applies nothing: state.json still points client and host at OLD', JSON.stringify(state()));
    check(feed.hits().assets.length > 0, '10e. the launcher downloaded the packages from the feed', JSON.stringify(feed.hits()));
    // L7 (Tynn #716): a person's check asks the host to check its tools too; the real genie-host answers engine.toolchain on
    // the launcher's link, and its rows sit beside the tracks (photographed in step 12's Updates window).
    const tools = checked.value?.tools;
    console.log(`  tools: ${JSON.stringify(tools)}`);
    check(tools?.host === true && !tools?.why && Array.isArray(tools?.rows), "10f. the host's tools are beside the tracks: the real host answered engine.toolchain on the launcher's link", JSON.stringify(tools));

    step('11', 'the tray offers the updates: "Updates (N)" and "Update host", the build NEW in its tooltip (photographed)');
    const menu = await trayShot(`tray-offer-${OS}.png`);
    const items = menu.value?.items ?? [];
    const count = Number(/^Updates \((\d+)\)$/.exec(items.find((i) => /^Updates \(\d+\)$/.test(i)) ?? '')?.[1] ?? 0);
    check(menu.ok && count >= 3 && items.includes('Update host'), `11. the TRAY says "Updates (${count})" (client, browser, host) and offers "Update host"`, items.join(' | '));
    check(/\d+ updates? ready/.test(menu.value?.tooltip ?? '') && (menu.value?.tooltip ?? '').includes(`(host ${NEW})`), `11t. its tooltip says the updates are ready and names the host build ${NEW}`, menu.value?.tooltip ?? '');

    step('12', "the tray's Updates: the launcher's Updates window (photographed)");
    const logAt = readOr(LAUNCHER_LOG).length;
    const act = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
    const shown = await until(() => (/the Updates window is shown/.test(readOr(LAUNCHER_LOG).slice(logAt)) ? true : null), 30_000);
    check(act.ok && shown === true, "12. the tray's Updates opened the launcher's own Updates window", act.reason ?? readOr(LAUNCHER_LOG).slice(logAt).slice(-300));
    await sleep(2_000);
    shot(`updates-${OS}.png`);

    step('13', "a link of this run's own, attached to the launcher, to hear what it tells its clients");
    observer = await wireAttach(RUNTIME, process.pid);
    check(observer.ok, '13. the launcher took the attach', observer.reason ?? '');

    step('14', `launcher.apply client, then browser: pointed at ${NEW}, the open window left on its build`);
    const appliedClient = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'client' }], 60_000);
    check(appliedClient.ok && appliedClient.value?.build === NEW, `14a. the client ${NEW} is applied`, appliedClient.reason ?? JSON.stringify(appliedClient.value));
    check(Array.isArray(appliedClient.value?.windowsKept) && appliedClient.value.windowsKept.includes(a.app.pid), "14b. the open client window is one the launcher KEPT (it is attached and was not closed)", JSON.stringify(appliedClient.value?.windowsKept));
    const appliedBrowser = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'browser' }], 60_000);
    check(appliedBrowser.ok && appliedBrowser.value?.build === NEW, `14c. the browser ${NEW} is applied (it runs on the client ${NEW})`, appliedBrowser.reason ?? JSON.stringify(appliedBrowser.value));
    const told = await until(() => { const e = observer.events().filter((x) => x.name === 'launcher.updateReady'); return e.length >= 2 ? e : null; }, 15_000) ?? observer.events();
    check(told.some((e) => e.track === 'client' && e.build === NEW) && told.some((e) => e.track === 'browser' && e.build === NEW), "14d. the launcher's attached links were told launcher.updateReady for the client and the browser", JSON.stringify(told));
    const st = state();
    check(st.client?.current === NEW && st.client?.previous === OLD && st.browser?.current === NEW, `14e. state.json: client ${NEW} (previous ${OLD}), browser ${NEW}`, JSON.stringify(st));
    check(st.host?.current === OLD, `14f. and the host is untouched: still ${OLD}`, JSON.stringify(st.host));

    step('15', 'through the update: the same host, the same providers, every tick (12 s)');
    await sleep(12_000);
    sameHostAndProviders('15a', 'after the client update');
    check(hostRecord()?.build === OLD, `15b. the host still runs ${OLD}`, JSON.stringify(hostRecord()));
    check(!a.app.gone && alive(a.app.pid), '15c. the open client window still runs: it was left on its build', `pid ${a.app.pid}`);
    await ledgersStreamedThrough(a, '15d', 'through the client update');
    await whatsNewByPart(a, { host: OLD, client: NEW, browser: NEW });

    step('16', `the next window: it runs from ${join(CODE_ROOT, 'client', NEW)}`);
    await endClient(a);
    const opened = await wireCall(RUNTIME, 'launcher.openWindow', [], 90_000);
    const pid = opened.value?.pid;
    if (Number.isInteger(pid)) installedClientPids.add(pid);
    check(opened.ok && opened.value?.build === NEW && opened.value?.program === NEW, `16a. launcher.openWindow started the client ${NEW}`, opened.reason ?? JSON.stringify(opened.value));
    const exe = Number.isInteger(pid) ? executableOf(pid) : '(no pid)';
    check(under(exe, join(CODE_ROOT, 'client', NEW)), `16b. the new window's process runs from the client ${NEW}'s own folder`, exe);
    await sleep(10_000);
    shot(`next-window-${OS}.png`);
    const cameUp = await until(() => (alive(pid) && state().client?.trial !== true ? true : null), 30_000);
    check(cameUp === true, `16c. it came up: alive, and the launcher took the client ${NEW} off trial`, `alive ${alive(pid)}, ${JSON.stringify(state().client)}`);
    sameHostAndProviders('16d', 'after the new window');
    endPid(pid, true);
    await until(() => (!alive(pid) ? true : null), 15_000);
    mark('client-updated');
    await clientTakenBack();
}

/**
 * WHAT'S NEW, PART BY PART (Tynn #1075): the name and the build in the title bar are pressed, and each part is there with its build and its own
 * notes. Now is when the parts differ: the client and the Browser are updated, the host is not. This row's window is the
 * tree's own (`electron .`), no installed client, so it has no build of its own and says what the launcher has installed.
 */
async function whatsNewByPart(session, builds) {
    const evaluate = (expression) => session.cdp.evaluate(expression, 15_000);
    await closeWhatsNew(evaluate);
    await evaluate(`document.querySelector('[data-action="whats-new"]').click(); true`);
    const read = `[...document.querySelectorAll('[data-whats-new-part]')].map((e) => ({ part: e.dataset.whatsNewPart, title: e.querySelector('h3').textContent, words: e.textContent, none: e.querySelector('[data-no-notes]') !== null }))`;
    const wanted = Object.entries(builds).map(([part, build]) => `Genie ${part} ${build}`).join(', ');
    // The first look may be from before the updates: the press has the launcher asked again, and the window follows.
    const parts = await until(async () => { const now = await evaluate(read).catch(() => []); return now.map((p) => p.title).join(', ') === wanted ? now : null; }, 20_000) ?? await evaluate(read);
    check(parts.map((p) => p.title).join(', ') === wanted, `15e. What's New names each part and its build: ${wanted}`, JSON.stringify(parts.map((p) => p.title)));
    for (const { part, words, none } of parts) {
        const doc = readOr(join(process.cwd(), 'docs', 'releases', `${part}-v${builds[part]}.md`));
        const first = /\*\*(.+?)\*\*/.exec(doc)?.[1] ?? null;
        check(first === null ? none : words.includes(first), `15f. the ${part}'s part has ${first === null ? 'no notes, and says so' : `its own notes ("${first}")`}`, words.slice(0, 200));
    }
    await pageShot(session, `whats-new-parts-${OS}.png`);
    check((await closeWhatsNew(evaluate)).closed, "15g. What's New closes by its own button");
}

/** A client's package put on the feed, made ready and applied. */
async function applyClient(id, build, dir) {
    if (dir !== null) feed.publish({ track: 'client', build, dir });
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    const row = trackRow(checked.value, 'client');
    check(row?.state === 'ready' && row?.offer?.build === build, `${id}. the client ${build} is READY`, checked.reason ?? JSON.stringify(row));
    const applied = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'client' }], 60_000);
    check(applied.ok && applied.value?.build === build && state().client?.current === build, `${id}. and applied`, applied.reason ?? JSON.stringify(applied.value));
}
/** How the launcher saw the start `pid` end, from its log since `from`, taken before the start (≤ 10 s). */
const endOf = (pid, from) => until(() => endIn(readOr(LAUNCHER_LOG), pid, from), 10_000);
/** A window asked of the launcher `times` times, each gone by itself with an error, which counts. */
async function openedAndGone(times) {
    for (let n = 1; n <= times; n++) {
        const from = readOr(LAUNCHER_LOG).length, opened = await wireCall(RUNTIME, 'launcher.openWindow', [], 90_000), pid = opened.value?.pid;
        if (Number.isInteger(pid)) installedClientPids.add(pid);
        const gone = opened.ok && await until(() => (!alive(pid) ? true : null), 20_000);
        check(opened.value?.build === BAD && gone === true, `the client ${BAD} was started and closed at once`, opened.reason ?? JSON.stringify(opened.value));
        const end = await endOf(pid, from);
        check(end !== null && end.code !== '0' && end.code !== 'unknown' && end.counted, `it ended with an error, and is counted (another window open: ${end?.beside})`, JSON.stringify(end));
        await sleep(1_500);
    }
}
/** The Genie Browser's own main process: no parent that is one (a Chromium child carries the flag too). */
async function browserMains() {
    const found = (await processesNamed('--genie-browser')) ?? [];
    return found.filter((p) => !found.some((q) => q.pid === p.ppid));
}
/** Its window closed as a person closes it, asked until the process has gone: there may be no window yet. */
async function closeBrowserWindow(pid) {
    const ask = () => {
        if (WIN) { spawnSync('taskkill', ['/PID', String(pid)], { timeout: SYNC_MS, windowsHide: true }); return; }
        const said = [['dispatch', 'closewindow', `pid:${pid}`], ['eval', `hl.dispatch(hl.dsp.window.close({ window = "pid:${pid}" }))`]]
            .map((a) => String(spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: SYNC_MS }).stdout ?? '').trim().slice(0, 100));
        console.log(`  the browser's window ${pid} was asked to close: ${said.join(' | ')}`);
    };
    return await until(() => { if (!alive(pid)) return true; ask(); return null; }, 12_000, 1_000) === true;
}
/**
 * THE GENIE BROWSER ON THE CLIENT ON TRIAL, WITH GENIE'S WINDOW CLOSED (Tynn #1364): opened from the tray and closed within
 * 20 s, three times. It never attaches; closing it ends it with 0, which says nothing of the client. Asked for while it is
 * open, the host says it to the browser that runs, and the launcher starts nothing.
 */
async function browserOpenedAndClosed(id) {
    const dir = await newPackage('browser', { dir: join(HOME, 'good-browser-package'), build: GOOD, withClient: GOOD });
    feed.publish({ track: 'browser', build: GOOD, dir });
    await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    const applied = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'browser' }], 60_000);
    check(applied.ok && state().browser?.current === GOOD && state().client?.trial === true, `${id}. the browser ${GOOD} is applied, its client still on trial`, applied.reason ?? JSON.stringify(state()));
    const press = () => wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'openBrowser' }], 15_000);
    for (let n = 1; n <= 3; n++) {
        const before = new Set((await browserMains()).map((p) => p.key)), from = readOr(LAUNCHER_LOG).length;
        await press();
        const one = await until(async () => (await browserMains()).find((p) => !before.has(p.key)) ?? null, 30_000, 250);
        if (one) installedClientPids.add(one.pid);
        await sleep(3_000);
        if (n === 1) shot(`browser-on-trial-${OS}.png`);
        if (n === 3) {
            const logAt = readOr(LAUNCHER_LOG).length;
            await press();
            const said = await until(() => /asked the host [(](.*)[)]/.exec(readOr(LAUNCHER_LOG).slice(logAt))?.[1] ?? null, 5_000, 250);
            await sleep(2_000);
            const now = await browserMains();
            check(before.size === 0 && now.length === 1 && now[0].pid === one?.pid && String(said).includes('"browserUp":true'), `${id}. asked for while it is open: the running browser is told, and nothing is started`, `${said}; ${JSON.stringify(now.map((p) => p.pid))}`);
        }
        const closed = one ? await closeBrowserWindow(one.pid) : false;
        const end = one ? await endOf(one.pid, from) : null;
        check(closed && end?.code === '0' && end.ms < 20_000 && !end.beside && !end.counted, `${id}.${n} the browser opened and closed: it ended with 0, and is not counted`, JSON.stringify(end));
        await sleep(2_000);
    }
    check(state().client?.current === GOOD && state().client?.trial === true && (state().client?.quick_exits ?? 0) === 0, `${id}. Genie stays on ${GOOD}, still on trial`, JSON.stringify(state().client));
}
/**
 * ONLY GENIE'S WINDOW WAS UPDATED, AND THE LAUNCHER TOOK IT BACK (Tynn #1364). The host runs on, of the build it was: it is the
 * one that says it, so OLD has to be built from this tree, as it is.
 */
async function clientTakenBack() {
    const FILE = join(RUNTIME, 'client-update.json'), WHY = 'The new version closed right after it started, three times in a row.';
    const shows = (n) => n?.of === 1 && n.kind === 'action' && n.text.includes(`update to ${BAD} was not installed`);
    let session = null;
    const open = async (label, id, build) => {
        if (session) await endClient(session);
        session = keep(await openClient({ label, id, port: PORT, launcherExe: LAUNCHER, hostBuild: OLD, program: clientProgram(build) }));
        if (Number.isInteger(session.app.pid)) installedClientPids.add(session.app.pid);
        await closeWhatsNew((expression) => session.cdp.evaluate(expression, 15_000));
    };
    const notice = () => until(() => failedNotice(session), 30_000);
    const none = async () => { await failedNotice(session); await sleep(6_000); return (await failedNotice(session)) === null; };

    step('17', `the client ${BAD}, which closes as it starts, applied and opened three times`);
    await applyClient('17a', BAD, await badClientPackage());
    await openedAndGone(2);
    check(state().client?.current === BAD && !existsSync(FILE), '17b. closed twice, it stays, and nothing is said yet', JSON.stringify(state().client));
    await openedAndGone(1);
    const back = await until(() => (state().client?.current === NEW ? true : null), 15_000);
    check(back === true && state().client?.previous === BAD, `17c. closed a third time, the launcher went back to ${NEW}`, JSON.stringify(state().client));
    const kept = await until(() => readJson(FILE), 5_000);
    check(kept?.from === NEW && kept?.to === BAD && kept?.why === 'closed-as-it-started', '17d. and keeps it for Genie: two builds, when, and a code', JSON.stringify(kept));
    sameHostAndProviders('17e', 'through it');

    step('18', "Genie's own window says it (≤ 30 s)");
    await open('taken-back', '18', NEW);
    const said = await notice();
    check(shows(said), `18a. it names the version that was not installed, ${BAD}`, JSON.stringify(said));
    check(JSON.stringify(said?.buttons) === JSON.stringify(['Open the log', 'Updates', 'Dismiss']), '18b. with Open the log, Updates and Dismiss', JSON.stringify(said?.buttons));
    await pageShot(session, `client-taken-back-${OS}.png`);
    await pressIn(session, `[data-notice-toast="${said?.id}"] [data-action="deck-expand"]`);
    await sleep(600);
    const whole = await failedNotice(session);
    check(whole?.text.includes(WHY) === true && whole.text.includes(`Genie still runs ${NEW}`), '18c. opened, it says the version that runs, and why in plain words', whole?.text);
    await pageShot(session, `client-taken-back-why-${OS}.png`);
    // It is open since step 12: closed first, so that what opens is what the press opened.
    await wireCall(RUNTIME, 'launcher.uiProbe', [{ surface: 'updates', click: 'later' }], 15_000);
    await sleep(1_500);
    const shownAt = readOr(LAUNCHER_LOG).length;
    const pressed = await pressIn(session, `[data-notice-toast="${said?.id}"] [data-approval-option="open-updates"]`);
    const updates = await until(() => (/the Updates window is shown/.test(readOr(LAUNCHER_LOG).slice(shownAt)) ? true : null), 30_000);
    await sleep(1_500);
    const row = trackRow(await updatesNow(), 'client');
    check(pressed && updates === true && String(row?.applyFailed?.why).includes(BAD), "18d. Updates opens the launcher's window, whose row says it too", JSON.stringify(row));
    shot(`client-taken-back-updates-${OS}.png`);
    await wireCall(RUNTIME, 'launcher.uiProbe', [{ surface: 'updates', click: 'later' }], 15_000);

    step('19', 'the launcher ended and started again, then the host stopped and started: it is still said');
    const first = launcherPid();
    endPid(first);
    await until(() => (!alive(first) ? true : null), 15_000);
    // The next one is told by the launcher.json it writes, not by its number, which can be the first one's.
    const wrote = () => { try { return statSync(join(RUNTIME, 'launcher.json')).mtimeMs; } catch { return 0; } }, firstWrote = wrote();
    startLauncher();
    const second = await until(() => { const p = launcherPid(); return alive(p) && wrote() > firstWrote ? p : null; }, 30_000);
    if (second) launcherPids.again(second);
    const again = await until(async () => { const r = trackRow(await updatesNow(), 'client'); return r?.applyFailed ? r : null; }, 30_000);
    check(second !== null && existsSync(FILE) && String(again?.applyFailed?.why).includes(BAD), '19a. the next launcher has it too', JSON.stringify(again));
    await endClient(session);
    session = null;
    const stopped = await wireCall(RUNTIME, 'launcher.stopHost', [], 120_000);
    const started = await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    const another = hostRecord();
    keepHost(another);
    check(stopped.ok && started.ok && started.value?.pid === another?.pid && newHostSince(hostRun, another, alive) !== null && started.value?.build === OLD, '19b. CONTROL: another host runs', stopped.reason ?? started.reason ?? JSON.stringify(started.value));
    await open('taken-back-again', '19c', NEW);
    const still = await notice();
    check(shows(still), '19c. a window after both: still said, once', JSON.stringify(still));

    step('20', 'Dismiss; then the same version fails again');
    const dismissed = await pressIn(session, `[data-notice-toast="${still?.id}"] [data-approval-option="dismiss"]`);
    const gone = await until(async () => ((await failedNotice(session)) === null ? true : null), 15_000);
    await open('taken-back-dismissed', '20', NEW);
    check(dismissed && gone === true && await none() && existsSync(FILE), '20a. put away, it stays away in the next window');
    await applyClient('20b', BAD, null);
    check(!existsSync(FILE), "20c. asked again, the launcher's own record is gone");
    await openedAndGone(3);
    const twice = await notice();
    check(state().client?.current === NEW && shows(twice), '20d. it failed again: the open window says it', JSON.stringify(twice));

    step('21', `a good client ${GOOD}: nothing is left to say; opened beside the open window, then closed by hand, three times each, it stays`);
    await applyClient('21a', GOOD, await newPackage('client', { dir: join(HOME, 'good-client-package'), build: GOOD }));
    const over = await until(async () => ((await failedNotice(session)) === null ? true : null), 15_000);
    check(over === true && !existsSync(FILE), '21b. the open window lets go of the notice by itself');
    for (let n = 1; n <= 3; n++) {
        const from = readOr(LAUNCHER_LOG).length, opened = await wireCall(RUNTIME, 'launcher.openWindow', [], 90_000), pid = opened.value?.pid;
        if (Number.isInteger(pid)) installedClientPids.add(pid);
        const end = await endOf(pid, from);
        check(opened.value?.build === GOOD && end?.code === '0' && end.beside && !end.counted, `21c.${n} opened beside the open window, it hands over to it with 0 and is not counted`, opened.reason ?? JSON.stringify(end));
        await sleep(1_500);
    }
    check(alive(session.app.pid) && state().client?.current === GOOD && state().client?.trial === true && (state().client?.quick_exits ?? 0) === 0 && !existsSync(FILE), `21d. Genie stays on ${GOOD}, still on trial, and the window is open`, JSON.stringify(state().client));
    await pageShot(session, `client-good-beside-${OS}.png`);
    await endClient(session);
    session = null;
    await browserOpenedAndClosed('21h');
    for (let n = 1; n <= 3; n++) {
        const opened = await wireCall(RUNTIME, 'launcher.openWindow', [], 90_000), pid = opened.value?.pid;
        if (Number.isInteger(pid)) installedClientPids.add(pid);
        const up = await until(async () => (((await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? []).includes(pid) ? true : null), 60_000);
        endPid(pid, true);
        const closed = await until(() => (!alive(pid) ? true : null), 15_000);
        check(opened.value?.build === GOOD && up === true && closed === true, `21e.${n} with no window open: opened, come up, and closed at once`, opened.reason ?? JSON.stringify(opened.value));
        await sleep(1_500);
    }
    check(state().client?.current === GOOD && !existsSync(FILE), `21f. Genie stays on ${GOOD}: a window that had come up counts as before`, JSON.stringify(state().client));
    await open('good', '21g', GOOD);
    check(await none(), '21g. and a window of it says nothing');
    await pageShot(session, `client-good-${OS}.png`);
    mark('client-taken-back');
}

/**
 * THE AGENTS' PROVIDERS, SAMPLED WHILE THE UPDATE RUNS: every stub-codex process seen (pid and start), the drain's record
 * whenever it names agents, and the launcher's hostUpdate as it moves. Stopped by `stop()`, which returns what it saw.
 */
function watchUpdate() {
    const seen = new Map();
    const phases = [];
    let record = [];
    let last = null;
    let firstBack = null;
    let stopped = false;
    const providers = (async () => {
        while (!stopped) {
            for (const p of (await processesNamed('stub-codex')) ?? []) if (!seen.has(p.key)) seen.set(p.key, { ...p, at: since() });
            const ids = idsIn(RUNNING_AT_QUIT);
            // Every agent it named while the update ran: the restore takes each off as it starts, 3 s apart.
            for (const id of ids) if (!record.includes(id)) record.push(id);
            await sleep(WIN ? 250 : 500);
        }
    })();
    const launcher = (async () => {
        while (!stopped) {
            const u = await updatesNow();
            if (u?.hostUpdate && typeof u.hostUpdate === 'object') {
                last = u.hostUpdate;
                if (last.phase === 'rolled-back') firstBack ??= last;
                if (phases[phases.length - 1] !== last.phase) { phases.push(last.phase); console.log(`  [${since()}] hostUpdate: ${last.phase}${last.said ? ` — ${last.said}` : ''}`); }
            }
            await sleep(1_000);
        }
    })();
    return {
        last: () => last,
        phases: () => [...phases],
        async stop() { stopped = true; await Promise.all([providers, launcher]); return { seen, phases: [...phases], record, last, firstBack }; },
    };
}

const LIFECYCLE_LOG = join(RUNTIME, 'lifecycle.log');
/** What the host says of its sites and kept processes, through this client. */
const runtimeNow = (session) => session.cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((f) => ({
    sites: (f.hosting?.sites ?? []).map((s) => ({ id: s.id, name: s.name, state: s.state, port: s.port ?? null })),
    processes: (f.hosting?.processes ?? []).map((p) => ({ id: p.id, name: p.name, state: p.state, pid: p.pid ?? null, since: p.since ?? null })) }))`, 15_000);
const KEPT = 'row-kept-process';
const SITE = 'row-site';
const keptIn = (r) => r?.processes.find((p) => p.name === KEPT);
const siteIn = (r) => r?.sites.find((s) => s.name === SITE);
/** A process the person keeps and a static site, both running, made as a person makes them. */
async function addProcessAndSite(session) {
    step('9b', `a kept process and a site of the workspace, running (≤ 60 s)`);
    const act = async (action) => {
        const frame = await callFunction((method, params) => session.cdp.send(method, params, 30_000), (it) => (window.genieTest ?? window.genie).features.act(it).then(() => 'ok', (e) => String(e?.message ?? e)), [action]);
        return frame?.result?.result?.value ?? JSON.stringify(frame?.error ?? frame?.result?.exceptionDetails ?? frame);
    };
    const w = (await session.cdp.evaluate('window.genieTest.snapshot()', 15_000)).workspaces[0];
    const folder = join(w.path, 'repos', 'row-site');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.html'), 'the row site');
    writeFileSync(join(folder, 'keep.cjs'), 'setInterval(() => {}, 1000);\n');
    const made = await act({ kind: 'hosting.createProcess', workspaceId: w.id, workspacePath: w.path, name: KEPT, command: 'node repos/row-site/keep.cjs', restart: 'on-failure' });
    const site = await act({ kind: 'hosting.createSite', workspaceId: w.id, repoPath: folder, form: { name: SITE, mode: 'static', devServer: null, hostPort: null, root: '.', spa: false } });
    const up = await until(async () => { const r = await runtimeNow(session); return keptIn(r)?.state === 'running' && siteIn(r)?.state === 'running' ? r : null; }, 60_000);
    check(up !== null, '9b. CONTROL: the kept process and the site run before the update', `${made} / ${site}: ${JSON.stringify(up ?? await runtimeNow(session).catch((e) => e.message))}`);
    return { kept: keptIn(up) ?? null };
}

/** 15f: the launcher opened Genie again after the swap. Its window has no debugger port: it is ended, and the row opens a client of its own. */
async function reopenedByLauncher(logAt, expectBuild) {
    step('15f', `the window left when the host installed, and the launcher opened Genie again, on the client ${expectBuild} (≤ 60 s)`);
    const reopened = await until(() => {
        const m = /Genie opened again after the host's update \((\{.*\})\)/.exec(readOr(LAUNCHER_LOG).slice(logAt));
        try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
    }, 60_000);
    if (Number.isInteger(reopened?.pid)) installedClientPids.add(reopened.pid);
    check(reopened?.program === expectBuild, `15f. the launcher opened Genie again after the swap, on the client ${expectBuild} ("drain and swap the host, then refresh the UI")`, JSON.stringify(reopened));
    if (Number.isInteger(reopened?.pid)) { endPid(reopened.pid); await until(() => (!alive(reopened.pid) ? true : null), 15_000); }
}

/** What the open Dashboard says (Tynn #1164): each agent's row, and whether the board says that it shows none. */
async function dashboardNow(session, ids) {
    const frame = await callFunction((method, params) => session.cdp.send(method, params, 15_000), (wanted) => {
        document.querySelector('[data-nav="genie://dashboard"]')?.click();
        return {
            none: document.body.textContent.includes('No agents shown'),
            rows: wanted.map((id) => {
                const row = [...document.querySelectorAll('[role="row"][data-agent]')].find((r) => r.dataset.agent === id);
                return { id, state: row?.dataset.state ?? null, status: row?.querySelector('[data-column="status"]')?.textContent ?? null };
            }),
        };
    }, [ids]);
    return frame?.result?.result?.value ?? { none: null, rows: [], error: JSON.stringify(frame?.error ?? frame?.result?.exceptionDetails ?? frame) };
}
/** An agent's own page, asked for once: Genie writes the address in its own form after (its workspace and its name). */
const openAgentPage = (session, ag) => callFunction((method, params) => session.cdp.send(method, params, 15_000), (id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, [ag.id]);
/** What an agent's own page and its chat say (Tynn #1164), once both are on screen and are this agent's; `null` before. */
async function agentPageNow(session, ag) {
    const frame = await callFunction((method, params) => session.cdp.send(method, params, 15_000), (id) => {
        const tab = [...document.querySelectorAll('[data-workspace-tab]')].find((t) => t.dataset.workspaceTab === `agent:${id}`);
        const chat = [...document.querySelectorAll('[data-chat-subject]')].find((c) => c.dataset.chatSubject === id);
        const bar = document.querySelector('[data-agent-row]');
        const pill = bar?.querySelector('[data-pill]') ?? null;
        if (!pill || tab?.getAttribute('aria-selected') !== 'true' || !chat) return null;
        return { chat: chat.querySelector('[data-chat-context]')?.textContent ?? null, word: pill.getAttribute('data-pill'), title: pill.getAttribute('title'), held: document.querySelector('[data-start-held]')?.textContent ?? null, refused: document.querySelector('[data-start-refusal]')?.textContent ?? null };
    }, [ag.id]);
    return frame?.result?.result?.value ?? null;
}
/** The page as it draws itself: another window over it (the launcher's Updates) is not in the picture. */
async function pageShot(session, name) {
    const frame = await session.cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    const data = frame?.result?.data;
    if (check(typeof data === 'string', `Genie's window was photographed (${name})`, JSON.stringify(frame?.error ?? ''))) writeFileSync(join(run.out, name), Buffer.from(data, 'base64'));
}
/**
 * WHILE THE NEW HOST HOLDS ITS AGENTS (Tynn #1164, issue #850): a client opened during the hold shows each of them in the
 * Dashboard's rows as starting, in the hold's words, and so does an agent's own page. It stays open, to be read again once they run.
 */
async function dashboardDuringHold(hostBuild) {
    step('14h', 'the Dashboard while the agents wait for the tool update (≤ 20 s)');
    const held = keep(await openClient({ label: 'held', id: '14h', port: PORT, launcherExe: LAUNCHER, hostBuild }));
    const ids = agents.map((ag) => ag.id);
    const asWanted = (d) => d.none === false && d.rows.length === AGENTS && d.rows.every((r) => r.state === 'starting' && /^Starting/.test(r.status ?? '') && /starts by itself/.test(r.status));
    const board = await until(async () => { const d = await dashboardNow(held, ids).catch(() => null); return d && asWanted(d) ? d : null; }, 20_000) ?? await dashboardNow(held, ids);
    check(asWanted(board), `14h. all ${AGENTS} agents are in the Dashboard's rows as starting, in the hold's words, and it does not say that none are shown`, JSON.stringify(board));
    await pageShot(held, `host-update-slow-tools-held-${OS}.png`);
    // ONE AGENT, ONE STATE: its own page's header says what its row says.
    const first = agents[0];
    const same = (p) => /^Starting/.test(p?.chat ?? '') && /starts by itself/.test(p.chat) && p.word === 'Starting' && /starts by itself/.test(p.title ?? '') && /starts by itself/.test(p.held ?? '') && p.refused === null;
    await openAgentPage(held, first);
    const page = await until(async () => { const p = await agentPageNow(held, first).catch(() => null); return same(p) ? p : null; }, 20_000) ?? await agentPageNow(held, first);
    check(same(page), `14i. the header of ${first.name}'s own page, and its chat, say Starting too, with the hold's words`, JSON.stringify(page));
    await pageShot(held, `host-update-slow-tools-held-agent-${OS}.png`);
    return held;
}

/** What the person writes to an agent that is stopped already, and a scheduled command whose time comes in the wait (Tynn #1535). */
const SENT_IN_THE_WAIT = 'And please keep the old folder name.';
async function dueInTheWait(session) {
    step('11d', "a scheduled command of the workspace whose time comes in the drain's 120 s");
    const w = (await session.cdp.evaluate('window.genieTest.snapshot()', 15_000)).workspaces[0];
    const folder = join(w.path, 'repos', 'row-due'), ran = join(folder, 'ran.txt');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'due.cjs'), "require('node:fs').appendFileSync(require('node:path').join(__dirname, 'ran.txt'), Date.now() + '\\n');\n");
    // The first whole minute that is at least 30 s away: once a day, so a second line is a second run.
    const at = new Date(Math.ceil((Date.now() + 30_000) / 60_000) * 60_000);
    const made = await askPage(session, (it) => (window.genieTest ?? window.genie).features.act(it).then(() => 'ok', (e) => String(e?.message ?? e)),
        { kind: 'hosting.createProcess', workspaceId: w.id, workspacePath: w.path, name: 'row-due', command: 'node repos/row-due/due.cjs', restart: 'never', schedule: `${at.getMinutes()} ${at.getHours()} * * *` });
    check(made === 'ok', `11d. it is kept, due at ${at.toISOString()}`, String(made));
    return { at: at.getTime(), runs: () => readOr(ran).split('\n').filter(Boolean).map(Number) };
}
async function sentInTheWait(session, waiter, due, watch) {
    step('12w', `${waiter.name} is ready and stopped, while the others still work: a message to it, and the schedule's time`);
    const stopped = await until(() => askPage(session, (id) => window.genieTest.agentDetail(id).then((d) => (d?.session?.running === true ? null : true)), waiter.id), 30_000);
    check(stopped === true && idsIn(RUNNING_AT_QUIT).includes(waiter.id) && watch.last()?.phase === 'draining', '12w. CONTROL: it is stopped before the others, and on the list of who comes back', `${watch.last()?.phase} ${JSON.stringify(idsIn(RUNNING_AT_QUIT))}`);
    const given = givenToWaiter().length;
    const sent = await askPage(session, (id, words) => window.genieTest.prompt(id, words), waiter.id, SENT_IN_THE_WAIT);
    check(sent?.ok === true, '12w. the message is taken, not refused', JSON.stringify(sent));
    await until(() => (Date.now() > due.at + 5_000 ? true : null), 120_000);
    const phase = watch.last()?.phase;
    check(phase === 'draining' && due.runs().length === 0, `12w. the schedule's time is past, Genie still waits (${phase}), and it did not run`, JSON.stringify(due.runs()));
    check(givenToWaiter().length === given, '12w. and the agent was given nothing', JSON.stringify(givenToWaiter().slice(given)));
}
async function cameOnce(session, waiter, due) {
    step('16d', 'the message and the schedule of the wait, each once (≤ 60 s, then 10 s for a second one)');
    const times = () => givenToWaiter().slice(waiter.given).map((g) => g.text.split(SENT_IN_THE_WAIT).length - 1).reduce((x, y) => x + y, 0);
    const given = async () => (REAL_CLAUDE ? ((await rowsOfWaiter(session, waiter.id))?.given ?? []).filter((m) => m.text.includes(SENT_IN_THE_WAIT)).length : times());
    await until(async () => (await given() > 0 && due.runs().length > 0 ? true : null), 60_000);
    await sleep(10_000);
    check(await given() === 1, '16d. the agent was given the message written in the wait, once', `${await given()} times`);
    check(due.runs().length === 1, '16d. the scheduled command ran, once', JSON.stringify(due.runs().map((t) => new Date(t).toISOString())));
    await openAgentPage(session, waiter);
    await sleep(1_500);
    await pageShot(session, `${ROW}-sent-in-the-wait-${OS}.png`);
}

async function hostUpdate(broken) {
    const hung = broken === 'hang';
    const slow = ROW === 'host-update-slow-tools';
    const extras = hung ? await addProcessAndSite(a) : null;
    const lifecycleAt = readOr(LIFECYCLE_LOG).length;
    const hostLogAt = readOr(HOST_LOG).length;
    const expectBuild = broken ? OLD : NEW;
    const waiter = ['host-update', 'host-update-rollback'].includes(ROW) ? await (REAL_CLAUDE ? startRealWaiter(a) : startWaiter(a)) : null;
    /** Everyone who comes back. */
    const everyone = AGENTS + (waiter ? 1 : 0);
    step('10', 'launcher.check: the host and its client made READY, nothing applied (≤ 600 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    console.log(`  ${JSON.stringify(checked.value?.tracks ?? checked.reason)}`);
    const host = trackRow(checked.value, 'host');
    check(checked.ok && host?.state === 'ready' && host?.offer?.build === NEW && host?.withClient === NEW, `10a. the host ${NEW} is READY with its client ${NEW}${broken ? ' (the broken one: its signature is good, only its start fails)' : ''}`, checked.reason ?? JSON.stringify(host));
    check(state().host?.current === OLD && state().client?.current === OLD, '10b. a check applies nothing: state.json still points host and client at OLD', JSON.stringify(state()));
    const menu = await wireCall(RUNTIME, 'launcher.trayMenu', [], 15_000);
    pressKey('Escape');
    check((menu.value?.items ?? []).includes('Update host') && (menu.value?.tooltip ?? '').includes(`(host ${NEW})`), `10c. the tray offers "Update host", ${NEW} in its tooltip`, `${(menu.value?.items ?? []).join(' | ')} / ${menu.value?.tooltip ?? ''}`);

    step('11', 'before the update: the providers under the old host, read from the OS');
    const map = parents();
    const everyBefore = (await processesNamed('stub-codex')) ?? [];
    const before = everyBefore.filter((p) => descends(p.pid, hostPid, map));
    // EVERY provider alive before the update, ours or not: "no other was started while it ran" counts only what started
    // after. A gate VM can hold another row's stub (Linux, 1127-174858-edb743: one from 23 s into the row, under no host of it).
    const beforeKeys = new Set(everyBefore.map((p) => p.key));
    check(before.length === AGENTS && agents.every((ag) => before.some((p) => p.pid === ag.pid)), `11. CONTROL: the OS shows ${AGENTS} stub-codex providers under the host ${hostPid}, the agents' own`, JSON.stringify(before));

    const due = waiter ? await dueInTheWait(a) : null;
    step('12', `the tray's "Update host" (${NEW}): the host drains itself, the launcher swaps it`);
    const watch = watchUpdate();
    const logAt = readOr(LAUNCHER_LOG).length;
    const act = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(act.ok, "12a. the tray's offer was chosen", act.reason ?? '');
    const busy = await until(() => (BUSY.includes(watch.last()?.phase) ? watch.last() : null), 90_000, 300);
    check(busy !== null && busy.from === OLD && busy.to === NEW, `12b. the host update is under way (${busy?.phase}), ${OLD} → ${NEW}`, JSON.stringify(watch.last()));
    check(Number(busy?.agents?.count ?? 0) >= AGENTS, '12c. the launcher knows which agents the drain pauses', JSON.stringify(busy?.agents));
    const shown = await until(() => (/the Updates window is shown/.test(readOr(LAUNCHER_LOG).slice(logAt)) ? true : null), 60_000);
    // THE WINDOW STAYS THROUGH THE DRAIN (Tynn #1129): it left at the install's start, minutes before the swap, and stayed
    // gone when the swap never came. It answers, and the launcher still holds it, while the host drains.
    if (busy?.phase === 'draining') {
        const answers = await a.cdp.evaluate(`document.visibilityState !== undefined && document.querySelector('[data-install-screen]') === null`, 5_000).catch((e) => String(e?.message ?? e));
        const held = (await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? [];
        const phase = watch.last()?.phase;
        check(phase !== 'draining' || (answers === true && alive(a.app.pid) && held.includes(a.app.pid)), `12f. Genie's window (pid ${a.app.pid}) is open and answers while the host drains, with no restart screen over it`, `${phase}; answers ${answers}; alive ${alive(a.app.pid)}; attached ${JSON.stringify(held)}`);
    }
    check(shown === true, '12d. the tray opened the Updates window to show the update', readOr(LAUNCHER_LOG).slice(logAt).slice(-300));
    await sleep(1_500);
    const during = watch.last()?.phase;
    check(BUSY.includes(during), `12e. the Updates window is photographed while the host is updating (${during})`);
    shot(broken ? `${ROW}-progress-${OS}.png` : `host-update-progress-${OS}.png`);

    if (waiter && due) await sentInTheWait(a, waiter, due, watch);

    const left = until(() => (!alive(a.app.pid) ? watch.last()?.phase ?? '?' : null), 540_000, 200);
    const finalPhase = broken ? 'rolled-back' : 'done';
    step('13', `waiting for the host update to end (${finalPhase}; ≤ 540 s: the drain's 120 s, the old host's exit, the start${broken ? ', the rollback' : ''})`);
    const ended = await until(() => (['done', 'rolled-back', 'failed'].includes(watch.last()?.phase) ? watch.last() : null), 540_000, 1_000);
    check(ended?.phase === finalPhase, `13a. the host update ended ${finalPhase}`, JSON.stringify(ended));
    check((await Promise.race([left, sleep(20_000).then(() => null)])) !== null, `13e. the window (pid ${a.app.pid}) left for the swap`);
    if (broken) {
        check(String(ended?.said ?? '').includes(`so Genie went back to ${OLD}`), `13b. it says why, in words: "…so Genie went back to ${OLD}…"`, String(ended?.said));
        // The launcher's own record of the steps: "starting" can last under a second (the new host exits at once), which a
        // sampler misses (Windows, 1127-174858-edb743).
        const steps = (ended?.steps ?? []).join(' → ');
        check(/starting → rolling-back → rolled-back$/.test(steps), '13c. the new host was started, then the launcher went back', steps);
        check(new RegExp(`the new host ${NEW.replace(/\./g, '\\.')} did not come up`).test(readOr(LAUNCHER_LOG)), `13d. the launcher logged that the host ${NEW} did not come up`);
        await sleep(2_500);
        // The launcher opens Genie again after the swap (15f), over the Updates window: the tray's Updates brings it forward.
        const front = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
        console.log(`  the Updates window brought forward for the shot: ${front.ok ? 'yes' : front.reason}`);
        await sleep(2_000);
        shot(`${ROW}-${OS}.png`);
    }

    step('14', `the host after it: a new pid at ${expectBuild}, the old one gone`);
    const rec = await until(() => newHostSince(hostRun, hostRecord(), alive), 60_000) ?? hostRecord();
    keepHost(rec);
    check(hostGone(), `14a. the old host pid ${hostPid} is gone`, alive(hostPid) ? `the pid is now: ${commandLine(hostPid).slice(0, 200)}` : '');
    check(newHostSince(hostRun, rec, alive) !== null && rec.build === expectBuild, `14b. a NEW host runs ${expectBuild}`, JSON.stringify(rec));
    const exe = Number.isInteger(rec?.pid) ? commandLine(rec.pid) : '';
    check(exe.includes(join(CODE_ROOT, 'host', expectBuild)) || (WIN && exe.toLowerCase().includes(join(CODE_ROOT, 'host', expectBuild).toLowerCase())), `14c. it runs from the host ${expectBuild}'s own folder`, exe.slice(0, 240));
    const st = state();
    if (broken) check(st.host?.current === OLD && st.client?.current === OLD, `14d. state.json went back: host ${OLD}, client ${OLD}`, JSON.stringify(st));
    else check(st.host?.current === NEW && st.host?.previous === OLD && st.client?.current === NEW, `14d. state.json: host ${NEW} (previous ${OLD}), client ${NEW}`, JSON.stringify(st));

    if (slow) await reopenedByLauncher(logAt, expectBuild);
    const held = slow ? await dashboardDuringHold(rec?.build ?? expectBuild) : null;

    step('15', 'every agent back ONCE: the providers under the new host (≤ 120 s), then 10 s for a second start to show');
    const newHost = rec?.pid ?? -1;
    // The hosts this update booted, the one that never served included: it has no host.json to be known by (Tynn #1272).
    const bootedHosts = () => hostBootPids(readOr(LIFECYCLE_LOG), lifecycleAt);
    const withSpawnHosts = () => new Set([...hostPids, ...bootedHosts(), ...spawnHostPids(readOr(HOST_LOG))]);
    if (hung) {
        const booted = readOr(LIFECYCLE_LOG).slice(lifecycleAt).split(/\r?\n/).filter((l) => / host boot pid=\d+ build=/.test(l));
        check(booted.some((l) => l.includes(` build=${NEW} `)), `15. CONTROL: lifecycle.log names the new host ${NEW} that never served`, JSON.stringify(booted));
        mark('never-served');
    }
    // Agents' providers only: every host start runs the stub once more to read who is signed in to Codex (providerStarts).
    const underNew = async () => { const m = parents(); return providerStarts(((await processesNamed('stub-codex')) ?? []).filter((p) => !beforeKeys.has(p.key) && descends(p.pid, newHost, m)), hostsSince(newHost, readOr(HOST_LOG), hostLogAt)).providers; };
    await until(async () => ((await underNew()).length >= AGENTS ? true : null), slow ? 240_000 : 120_000, 2_000);
    await sleep(10_000);
    const live = (await processesNamed('stub-codex')) ?? [];
    const now = await underNew();
    const saw = await watch.stop();
    // What started while it ran, told apart by parent and command line (1217-093159-cf9bd4: the new host's own read of who is
    // signed in to Codex, its direct child for a moment, was the "4th provider"); the reads are shown, never silently dropped.
    const started = providerStarts([...saw.seen.values()].filter((p) => !beforeKeys.has(p.key)), withSpawnHosts(), new Set(now.map((p) => p.key)));
    const fresh = started.providers.map((p) => p.key);
    console.log(`  the hosts' own Codex identity reads seen while it ran (not agents' providers): ${started.identityReads.length} ${JSON.stringify(started.identityReads)}`);
    for (const p of now) restoredPids.add(p.pid);
    check(before.every((p) => !live.some((q) => q.key === p.key)), '15a. every provider from before the update is gone', JSON.stringify(live));
    check(now.length === AGENTS, `15b. exactly ${AGENTS} new providers run under the new host ${newHost}: one per agent`, JSON.stringify(now));
    check(fresh.length === AGENTS, `15c. and no other was started while it ran: ${fresh.length} new provider process(es) seen in all (want ${AGENTS})`, JSON.stringify(fresh.map((k) => saw.seen.get(k))));
    check(agents.every((ag) => saw.record.includes(ag.id)), "15d. the drain's record (running-at-quit.json) named every agent while the update ran", JSON.stringify(saw.record));
    const spent = await until(() => (idsIn(RUNNING_AT_QUIT).length === 0 ? true : null), 60_000);
    check(spent === true, '15e. the record is spent: the agents were restored from it', JSON.stringify(idsIn(RUNNING_AT_QUIT)));

    const said = readOr(LIFECYCLE_LOG).slice(lifecycleAt).split(/\r?\n/);
    const lineOf = (re) => said.findIndex((l) => re.test(l));
    if (held) {
        // The same window, never reloaded: each row went from starting to running by the host's own word.
        const ids = agents.map((ag) => ag.id);
        const running = (d) => d.none === false && d.rows.length === AGENTS && d.rows.every((r) => ['working', 'cooling', 'idle'].includes(r.state));
        const board = await until(async () => { const d = await dashboardNow(held, ids).catch(() => null); return d && running(d) ? d : null; }, 30_000) ?? await dashboardNow(held, ids);
        check(running(board), `15j. the Dashboard that said starting now shows all ${AGENTS} agents running`, JSON.stringify(board));
        await pageShot(held, `host-update-slow-tools-after-${OS}.png`);
        const first = agents[0];
        const down = /^(Starting|Could not start|Not started)/;
        const runs = (p) => p !== null && !down.test(p.word) && p.chat !== null && !down.test(p.chat) && p.held === null && p.refused === null;
        await openAgentPage(held, first);
        const page = await until(async () => { const p = await agentPageNow(held, first).catch(() => null); return runs(p) ? p : null; }, 20_000) ?? await agentPageNow(held, first);
        check(runs(page), `15k. and the header of ${first.name}'s page, and its chat, say that it runs`, JSON.stringify(page));
        await pageShot(held, `host-update-slow-tools-after-agent-${OS}.png`);
        await endClient(held);
    }
    if (slow) {
        // Against a launcher that waits a minute in all, with 90 s of update due.
        const serving = lineOf(/host serving /);
        const over = lineOf(/startup update: Test update/);
        const firstStart = lineOf(/restore: ticker-\d+-\d+ started/);
        check(serving >= 0 && over > serving, '15g. the host served BEFORE its tool update had ended', `${said[serving]} / ${said[over]}`);
        check(over >= 0 && firstStart > over, '15h. no agent of that tool started before its update had ended', `${said[over]} / ${said[firstStart]}`);
        mark('slow-tools');
    }
    if (broken) {
        check(lineOf(/safe mode: the last run did not end cleanly/) === -1, '15g. the host gone back to is NOT in safe mode', said.filter((l) => /safe mode/.test(l)).join(' | '));
        const states = (h) => (h?.agents?.states ?? []).map((s) => s.state);
        const first = states(saw.firstBack);
        check(first.length === everyone && first.filter((s) => s === 'back').length < everyone, '15h. as the host was back, its agents were not all said to be: the starts are 3 s apart', `${JSON.stringify(first)} — ${saw.firstBack?.said}`);
        const settled = await until(async () => { const h = (await updatesNow())?.hostUpdate; return states(h).length === everyone && states(h).every((s) => s === 'back') ? h : null; }, 30_000);
        check(settled !== null && String(settled.said).includes(`All ${everyone} of your agents are back.`), '15i. and once each runs, each is said to be back', JSON.stringify(settled ?? (await updatesNow())?.hostUpdate));
        shot(`${ROW}-all-back-${OS}.png`);
    }

    if (!slow) await reopenedByLauncher(logAt, expectBuild);

    step('16', `each agent's session runs again, read in a new client linked to the host ${expectBuild}`);
    await endClient(a);
    const b = await openClient({ label: 'after', id: 16, port: PORT, launcherExe: LAUNCHER, hostBuild: rec?.build ?? expectBuild });
    keep(b);
    for (const ag of agents) {
        const running = await until(() => b.cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(ag.id)}).then((d) => d?.session?.running === true)`, 5_000), 60_000);
        check(running === true, `16a. ${ag.name} is running again under the new host`);
        // Restored means streaming again: a tick in its ledger from one of the providers the new host started (step 15).
        const fresh = new Set(now.map((p) => p.pid));
        const t = await until(async () => { const x = await ticksOf(b.cdp, ag.id).catch(() => null); return x && x.pids.some((pid) => fresh.has(pid)) ? x : null; }, 30_000)
            ?? await ticksOf(b.cdp, ag.id).catch(() => null);
        check(Boolean(t?.pids.some((pid) => fresh.has(pid))), `16b. ${ag.name} streams again, from a provider the new host started`,
            `ledger to tick ${t?.max}, pids ${JSON.stringify(t?.pids)}; new providers ${JSON.stringify([...fresh])} (before the update: pid ${ag.pid})`);
    }
    if (waiter) await (REAL_CLAUDE ? realWaiterWentOn(b, waiter) : waiterWentOn(b, waiter));
    if (waiter && due) await cameOnce(b, waiter, due);
    mark('agents-back');
    if (extras) {
        step('17', 'the kept process and the site run again (≤ 60 s)');
        const again = await until(async () => { const r = await runtimeNow(b); return keptIn(r)?.state === 'running' && siteIn(r)?.state === 'running' ? r : null; }, 60_000) ?? await runtimeNow(b);
        const kept = keptIn(again);
        check(newRunSince(extras.kept, kept) !== null && alive(kept.pid), '17a. the kept process runs again, a new process of the host gone back to', JSON.stringify(again.processes));
        check(siteIn(again)?.state === 'running', '17b. the site runs again', JSON.stringify(again.sites));
        mark('things-back');
    }
    if (!broken) { mark('host-updated'); return; }
    await saidByGenie(b, rec?.build ?? expectBuild);
    mark('went-back');
}

/** The launcher is ended by force the moment the host stops its agents for the update (Tynn #1146). */
async function hostUpdateLauncherEnds() {
    const extras = await addProcessAndSite(a);
    step('10', 'launcher.check: the host and its client made READY (≤ 600 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    check(checked.ok && trackRow(checked.value, 'host')?.state === 'ready' && trackRow(checked.value, 'host')?.offer?.build === NEW, `10. the host ${NEW} is READY`, checked.reason ?? JSON.stringify(checked.value?.tracks));
    const everyBefore = (await processesNamed('stub-codex')) ?? [];
    const beforeKeys = new Set(everyBefore.map((p) => p.key));
    const lifecycleAt = readOr(LIFECYCLE_LOG).length;
    const hostLogAt = readOr(HOST_LOG).length;
    const said = () => readOr(LIFECYCLE_LOG).slice(lifecycleAt).split(/\r?\n/);

    step('12', `the tray's "Update host" (${NEW}), and the launcher ended as the agents are stopped (≤ 180 s: the drain waits 120 s)`);
    const oldLauncher = launcherPid();
    const act = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(act.ok, '12a. the update was asked for', act.reason ?? '');
    const stops = await until(() => (said().some((l) => /agents stop why=upgrade/.test(l)) ? true : null), 180_000, 30);
    endPid(oldLauncher);
    check(stops === true, '12b. CONTROL: the host was stopping its agents', said().slice(-4).join(' | '));
    check(await until(() => (!alive(oldLauncher) ? true : null), 10_000, 50) === true, `12c. CONTROL: the launcher ${oldLauncher} is gone`);

    step('13', `one host runs in the end, ${NEW} (≤ 240 s)`);
    const rec = await until(() => { const r = hostRecord(); return newHostSince(hostRun, r, alive) ? r : null; }, 240_000);
    keepHost(rec);
    check(rec?.build === NEW, `13a. a NEW host runs ${NEW}`, JSON.stringify(rec ?? { record: hostRecord(), lifecycle: said().slice(-6) }));
    check(hostGone(), `13b. the old host pid ${hostPid} is gone`);
    if (rec === null) {
        // What is left then: a host with nothing running, and no launcher.
        const left = (await processesNamed('stub-codex')) ?? [];
        check(agents.every((ag) => left.some((p) => p.pid === ag.pid)), '13e. nobody started a host, and the agents that were stopped do not run', JSON.stringify(left));
        await pageShot(a, `${ROW}-left-stopped-${OS}.png`).catch(() => undefined);
        return;
    }
    const next = launcherPid();
    if (next) launcherPids.add(next);
    check(next !== null && next !== oldLauncher && alive(next), '13c. a launcher runs again', `${oldLauncher} → ${next}`);
    const ended = await until(async () => { const h = (await updatesNow())?.hostUpdate; return h?.phase === 'done' ? h : null; }, 60_000, 1_000) ?? (await updatesNow())?.hostUpdate;
    check(ended?.phase === 'done', '13d. and says that the update is done', JSON.stringify(ended));

    step('15', 'every agent back ONCE (≤ 120 s, then 10 s for a second start to show)');
    const underNew = async () => { const m = parents(); return providerStarts(((await processesNamed('stub-codex')) ?? []).filter((p) => !beforeKeys.has(p.key) && descends(p.pid, rec.pid, m)), hostsSince(rec.pid, readOr(HOST_LOG), hostLogAt)).providers; };
    await until(async () => ((await underNew()).length >= AGENTS ? true : null), 120_000, 2_000);
    await sleep(10_000);
    const now = await underNew();
    for (const p of now) restoredPids.add(p.pid);
    check(now.length === AGENTS, `15a. exactly ${AGENTS} providers run under the new host: one per agent`, JSON.stringify(now));
    const live = (await processesNamed('stub-codex')) ?? [];
    check(!live.some((p) => beforeKeys.has(p.key)), '15b. and none of the old ones', JSON.stringify(live));
    check(await until(() => (idsIn(RUNNING_AT_QUIT).length === 0 ? true : null), 60_000) === true, '15c. the record is spent: the next start brings back nobody from it', JSON.stringify(idsIn(RUNNING_AT_QUIT)));
    check(!said().some((l) => /safe mode: the last run did not end cleanly/.test(l)), '15d. not in safe mode');
    const windows = await until(async () => { const held = (await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? []; return held.length > 0 ? held : null; }, 60_000, 1_000) ?? [];
    for (const pid of windows) installedClientPids.add(pid);
    check(windows.length === 1 && windows[0] !== a.app.pid, '15f. Genie is open again, in one window', JSON.stringify(windows));
    await sleep(3_000);
    shot(`${ROW}-genie-open-again-${OS}.png`);
    mark('launcher-ended');
    await endClient(a);
    for (const pid of windows) { endPid(pid); await until(() => (!alive(pid) ? true : null), 15_000); }

    step('16', 'the same, read in a client of this row');
    const b = keep(await openClient({ label: 'after', id: 16, port: PORT, launcherExe: LAUNCHER, hostBuild: rec.build }));
    const fresh = new Set(now.map((p) => p.pid));
    for (const ag of agents) {
        const t = await until(async () => { const x = await ticksOf(b.cdp, ag.id).catch(() => null); return x && x.pids.some((pid) => fresh.has(pid)) ? x : null; }, 30_000);
        check(t !== null, `16. ${ag.name} streams again, from a provider the new host started`);
    }
    mark('agents-back');
    const again = await until(async () => { const r = await runtimeNow(b); return keptIn(r)?.state === 'running' && siteIn(r)?.state === 'running' ? r : null; }, 60_000) ?? await runtimeNow(b);
    check(newRunSince(extras.kept, keptIn(again)) !== null && alive(keptIn(again).pid), '17a. the kept process runs again', JSON.stringify(again.processes));
    check(siteIn(again)?.state === 'running', '17b. the site runs again', JSON.stringify(again.sites));
    mark('things-back');
    await dashboardNow(b, agents.map((ag) => ag.id));
    await sleep(1_000);
    await pageShot(b, `${ROW}-after-${OS}.png`);
}

/** An update that is refused, then one that fails with the launcher started again in between (Tynn #1146). */
async function hostUpdateFails() {
    const extras = await addProcessAndSite(a);
    step('10', 'the person stops one of the agents (≤ 30 s)');
    const stopped = agents.pop();
    await askPage(a, (id) => { (window.genieTest ?? window.genie).stopAgent(id); return true; }, stopped.id);
    check(await until(() => (!alive(stopped.pid) ? true : null), 30_000) === true, `10a. ${stopped.name} does not run`);
    const ready = async (id) => {
        const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
        check(checked.ok && trackRow(checked.value, 'host')?.state === 'ready' && trackRow(checked.value, 'host')?.offer?.build === NEW, `${id}. the host ${NEW} is READY`, checked.reason ?? JSON.stringify(checked.value?.tracks));
    };
    await ready('10b');
    const record = join(RUNTIME, 'host-update.json');

    step('11', 'the launcher cannot write that it updates Genie, and refuses (≤ 240 s: the drain waits 120 s)');
    // A folder where its file belongs: no file can be put there, as on a full disk.
    rmSync(record, { force: true });
    mkdirSync(record);
    for (const ag of agents) ag.before = await ticksOf(a.cdp, ag.id);
    const refusedAt = readOr(LIFECYCLE_LOG).length;
    const first = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(first.ok, '11a. the update was asked for', first.reason ?? '');
    const refused = await until(async () => { const h = (await updatesNow())?.hostUpdate; return ['failed', 'done', 'rolled-back'].includes(h?.phase) ? h : null; }, 240_000, 1_000);
    check(refused?.phase === 'failed' && String(refused.said).includes('could not write down that it updates Genie') && String(refused.said).includes(`Genie still runs on ${OLD}`), '11b. the launcher says why, and that Genie still runs', JSON.stringify(refused));
    sameHostAndProviders('11c', 'after the refusal');
    await ledgersStreamedThrough(a, '11d', 'through the refusal');
    check(!/agents stop why=upgrade/.test(readOr(LIFECYCLE_LOG).slice(refusedAt)), '11e. no agent was stopped for it');
    check(idsIn(RUNNING_AT_QUIT).length === 0, '11f. no list of who comes back is left: the next start brings back nobody from it', JSON.stringify(idsIn(RUNNING_AT_QUIT)));
    const still = await runtimeNow(a);
    check(keptIn(still)?.pid === extras.kept?.pid && siteIn(still)?.state === 'running', '11g. the kept process is the same one, and the site runs', JSON.stringify(still));
    await until(async () => (await askPage(a, () => { const el = document.querySelector('[data-update-chip="error"]'); if (!el) return null; el.click(); return true; })), 30_000);
    const why = await until(() => askPage(a, () => document.querySelector('[data-update-error]')?.textContent ?? null), 15_000);
    check(String(why).includes('could not write down') && String(why).includes('Nothing was installed. Your sites still run'), "11h. Genie's own window says it", String(why));
    await pageShot(a, `${ROW}-refused-${OS}.png`);
    mark('launcher-refused');
    await endClient(a);
    rmSync(record, { recursive: true, force: true });

    await ready('12');
    const everyBefore = (await processesNamed('stub-codex')) ?? [];
    const beforeKeys = new Set(everyBefore.map((p) => p.key));
    const lifecycleAt = readOr(LIFECYCLE_LOG).length;
    const hostLogAt = readOr(HOST_LOG).length;
    const said = () => readOr(LIFECYCLE_LOG).slice(lifecycleAt).split(/\r?\n/);
    step('13', 'the update again: the host stands still as it stops its agents, and the launcher is ended (≤ 180 s)');
    const oldLauncher = launcherPid();
    // The host needs about a second from there to its end: what holds it is ready before.
    const still13 = await readyToHold(hostPid);
    const act = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(act.ok, '13a. the update was asked for', act.reason ?? '');
    const stops = await until(() => (said().some((l) => /agents stop why=upgrade/.test(l)) ? true : null), 180_000, 30);
    const held = await still13.now();
    endPid(oldLauncher);
    still13.end();
    check(stops === true && held && alive(hostPid), '13b. CONTROL: the host was stopping its agents, and is still there', said().slice(-4).join(' | '));
    check(await until(() => (!alive(oldLauncher) ? true : null), 10_000, 50) === true, `13c. CONTROL: the launcher ${oldLauncher} is gone`);
    const written = readOr(record);
    check(written.includes('"stopping"') && written.includes(String(hostPid)), '13d. CONTROL: what it was doing is written down, with the host it waits for', written.slice(0, 400));

    step('14', `Genie is started again: it ends the host that stands still, and goes back from ${NEW} to ${OLD} (≤ 240 s)`);
    startLauncher();
    const over = await until(async () => { const h = (await updatesNow())?.hostUpdate; return ['failed', 'done', 'rolled-back'].includes(h?.phase) ? h : null; }, 240_000, 1_000);
    const next = launcherPid();
    if (next) launcherPids.add(next);
    const rec = hostRecord();
    keepHost(rec);
    check(over?.phase === 'rolled-back' && String(over.said).includes(`so Genie went back to ${OLD}`), '14a. it went back, and says so', JSON.stringify(over));
    check(hostGone(), `14b. the host that stood still, pid ${hostPid}, is gone`);
    check(newHostSince(hostRun, rec, alive) !== null && rec?.build === OLD, `14c. one host runs, ${OLD}`, JSON.stringify(rec));
    if (newHostSince(hostRun, rec, alive) === null) return;

    step('15', 'what ran is back ONCE (≤ 120 s, then 10 s for a second start to show)');
    const underNow = async () => { const m = parents(); return providerStarts(((await processesNamed('stub-codex')) ?? []).filter((p) => !beforeKeys.has(p.key) && descends(p.pid, rec.pid, m)), hostsSince(rec.pid, readOr(HOST_LOG), hostLogAt)).providers; };
    await until(async () => ((await underNow()).length >= agents.length ? true : null), 120_000, 2_000);
    await sleep(10_000);
    const now = await underNow();
    for (const p of now) restoredPids.add(p.pid);
    check(now.length === agents.length, `15a. exactly ${agents.length} providers run: one for each agent that ran, none for the one the person had stopped`, JSON.stringify(now));
    const live = (await processesNamed('stub-codex')) ?? [];
    check(!live.some((p) => beforeKeys.has(p.key)), '15a2. and none of the old ones: the host that was ended had stopped only some of them', JSON.stringify(live));
    check(!said().some((l) => /safe mode: the last run did not end cleanly/.test(l)), '15b. not in safe mode', said().filter((l) => /safe mode/.test(l)).join(' | '));
    check(await until(() => (idsIn(RUNNING_AT_QUIT).length === 0 ? true : null), 60_000) === true, '15c. the record is spent', JSON.stringify(idsIn(RUNNING_AT_QUIT)));

    step('16', 'the same, read in a client of this row');
    const b = keep(await openClient({ label: 'after', id: 16, port: PORT, launcherExe: LAUNCHER, hostBuild: rec.build }));
    const runs = (id) => askPage(b, (it) => window.genieTest.agentDetail(it).then((d) => d?.session?.running === true), id);
    for (const ag of agents) check(await until(async () => ((await runs(ag.id)) === true ? true : null), 60_000) === true, `16a. ${ag.name} runs`);
    check((await runs(stopped.id)) === false, `16b. ${stopped.name}, which the person had stopped, does not`);
    const again = await until(async () => { const r = await runtimeNow(b); return keptIn(r)?.state === 'running' && siteIn(r)?.state === 'running' ? r : null; }, 60_000) ?? await runtimeNow(b);
    check(newRunSince(extras.kept, keptIn(again)) !== null && alive(keptIn(again).pid) && siteIn(again)?.state === 'running', '16c. the kept process and the site run again', JSON.stringify(again));
    mark('stopped-stays');
    await saidByGenie(b, rec.build, { agents: agents.length, things: 'Your site and your process run again.' });
    mark('went-back-between');
}

/** The notice of the update that failed, on a page of Genie's own window, or `null`; never the launcher's window. */
async function failedNotice(session) {
    const frame = await callFunction((method, params) => session.cdp.send(method, params, 15_000), () => {
        if (document.querySelector('[data-surface="settings"]') === null) { window.location.hash = '#genie://settings'; return null; }
        const all = [...document.querySelectorAll('[data-notice-toast]')].filter((el) => el.textContent.includes('was not installed'));
        const [el] = all;
        return el ? { of: all.length, id: el.getAttribute('data-notice-toast'), kind: el.getAttribute('data-notice-class'), text: el.textContent, buttons: [...el.querySelectorAll('[data-approval-option]')].map((b) => b.textContent.trim()) } : null;
    }, []);
    return frame?.result?.result?.value ?? null;
}
/** A real press on what the selector finds there. */
async function pressIn(session, selector) {
    const send = (method, params) => session.cdp.send(method, params, 15_000);
    const at = await until(async () => (await callFunction(send, (sel) => {
        const el = document.querySelector(sel);
        if (!el || el.disabled) return null;
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
        return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
    }, [selector]))?.result?.result?.value ?? null, 15_000);
    if (at === null) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
/**
 * GENIE ITSELF SAYS THAT ITS UPDATE WAS TAKEN BACK (Tynn #1363): in its main window, with both versions and the launcher's own
 * reason; still there in the next window; Updates opens the launcher's; Dismiss puts it away for good, and the launcher's
 * record stays as it was.
 */
async function saidByGenie(session, hostBuild, back = { agents: AGENTS + (ROW === 'host-update-rollback' ? 1 : 0), things: '' }) {
    const plain = () => closeWhatsNew((expression) => session.cdp.evaluate(expression, 15_000));
    const next = async (label, id) => { await endClient(session); session = keep(await openClient({ label, id, port: PORT, launcherExe: LAUNCHER, hostBuild })); await plain(); };
    const kept = () => readOr(join(RUNTIME, 'host-update.json'));
    step('18', "Genie's own window says that the update was taken back (≤ 30 s)");
    await plain();
    const said = await until(() => failedNotice(session), 30_000);
    let reason = '';
    try { reason = String(JSON.parse(kept()).failed).split(" The host's log: ")[0]; } catch { /* said below */ }
    check(said?.of === 1 && said.kind === 'action' && said.text.includes(`update to ${NEW} was not installed`), `18a. it names the version that was not installed, ${NEW}`, JSON.stringify(said));
    check(JSON.stringify(said?.buttons) === JSON.stringify(['Open the log', 'Updates', 'Dismiss']), '18b. with Open the log, Updates and Dismiss', JSON.stringify(said?.buttons));
    await pageShot(session, `${ROW}-said-by-genie-${OS}.png`);
    const inIt = (option) => `[data-notice-toast="${said?.id}"] ${option}`;
    await pressIn(session, inIt('[data-action="deck-expand"]'));
    await sleep(600);
    const all = [`All ${back.agents} agents came back.`, back.things].filter(Boolean).join(' ');
    check(await until(async () => ((await failedNotice(session))?.text.includes(all) ? true : null), 30_000) === true, `18b2. opened, it says what came back (Tynn #1146): "${all}"`, (await failedNotice(session))?.text);
    const whole = await failedNotice(session);
    check(reason !== '' && whole?.text.includes(reason) === true && whole.text.includes(`Genie still runs ${OLD}`), "18c. opened, it says the version that runs and the launcher's own reason", `${reason} :: ${whole?.text}`);
    await pageShot(session, `${ROW}-said-by-genie-why-${OS}.png`);
    // It is open since the update: closed first, so that what opens is what the press opened.
    await wireCall(RUNTIME, 'launcher.uiProbe', [{ surface: 'updates', click: 'later' }], 15_000);
    await sleep(1_500);
    const shownAt = readOr(LAUNCHER_LOG).length;
    const pressed = await pressIn(session, inIt('[data-approval-option="open-updates"]'));
    const opened = await until(() => (/the Updates window is shown/.test(readOr(LAUNCHER_LOG).slice(shownAt)) ? true : null), 30_000);
    await sleep(1_500);
    check(pressed && opened === true, "18d. Updates opens the launcher's Updates window", readOr(LAUNCHER_LOG).slice(shownAt).slice(-300));
    shot(`${ROW}-updates-from-genie-${OS}.png`);

    await next('said-again', '18.1');
    const again = await until(() => failedNotice(session), 30_000);
    check(again?.of === 1 && again.text.includes(NEW), '18e. the window closed and opened again: still there, once', JSON.stringify(again));
    const before = kept();
    const dismissed = await pressIn(session, `[data-notice-toast="${again?.id}"] [data-approval-option="dismiss"]`);
    const gone = await until(async () => ((await failedNotice(session)) === null ? true : null), 15_000);
    check(dismissed && gone === true, '18f. Dismiss puts it away');
    await next('said-no-more', '18.2');
    await failedNotice(session);
    await sleep(6_000);
    const after = await failedNotice(session);
    check(after === null, '18g. closed and opened once more: it stays away', JSON.stringify(after));
    check(before !== '' && kept() === before, "18h. the launcher's own record is as it was, so its Updates row says the same as before", kept().slice(0, 300));
}

/** An installed client build's own program: <code root>/client/<build>/genie-client(.exe). */
const clientProgram = (build) => join(CODE_ROOT, 'client', build, WIN ? 'genie-client.exe' : 'genie-client');
const skewAgents = [];
/**
 * A TURN BOTH WAYS through `session` (version-skew): an agent of its own added, started and prompted FROM this client (the
 * request goes client -> host), and its provider's reply streamed back INTO this client's ledger (host -> client), from
 * one provider process under the host now running.
 */
async function skewTurn(session, id, label, tag) {
    const snap = await session.cdp.evaluate('window.genieTest.snapshot()', 15_000);
    const workspaceId = snap.workspaces?.[0]?.id ?? null;
    if (!check(typeof workspaceId === 'string', `${id}.1 ${label}: this client reads the host's workspaces`, JSON.stringify(snap.workspaces ?? null).slice(0, 200))) return;
    // An agent's name: a letter, then lower-case letters, digits and dashes, at most 40 (the host refuses any other; the
    // gate's first run, 1127-205532-3c9e94, used the label with its builds in it, which is 47).
    const name = `skew-${tag}-${process.pid}`;
    step(`${id}.2`, `${label}: adding the agent ${name} from this client`);
    const added = await session.cdp.evaluate(`(window.genieTest ?? window.genie).addAgent(${JSON.stringify(workspaceId)}, { name: ${JSON.stringify(name)}, purpose: 'Streams ticks for the version-skew row.', provider: 'codex' })`, 30_000);
    if (!check(added?.ok === true, `${id}.2 ${label}: the host took the new agent from this client`, added?.ok ? added.id : added?.reason)) return;
    const ag = { id: added.id, name };
    skewAgents.push(ag);
    step(`${id}.3`, `${label}: starting and prompting ${name} (≤ 60 s to running)`);
    await waitForPageProbe(session.cdp);
    await session.cdp.evaluate(`window.genieTest.agents.restart(${JSON.stringify(ag.id)}, "graceful"); true`, 15_000);
    const running = await until(() => session.cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(ag.id)}).then((d) => d?.session?.running === true)`, 5_000), 60_000);
    check(running === true, `${id}.3 ${label}: ${name}'s session is running`);
    const sent = await session.cdp.evaluate(`(window.genieTest ?? window.genie).prompt(${JSON.stringify(ag.id)}, 'Stream ticks until stopped.')`, 15_000);
    check(sent?.ok === true, `${id}.4 ${label}: the prompt went from this client to the host`, sent?.reason ?? '');
    step(`${id}.5`, `${label}: the reply streams back into this client: 8 ticks (≤ 45 s)`);
    const t = await until(async () => { const x = await ticksOf(session.cdp, ag.id); return x.max >= 8 ? x : null; }, 45_000) ?? await ticksOf(session.cdp, ag.id);
    const host = hostRecord()?.pid ?? -1;
    const pid = t.pids.length === 1 ? t.pids[0] : null;
    if (Number.isInteger(pid)) restoredPids.add(pid);
    // Under the host AND stub-codex, judged on ONE fresh read of the table; its words say which part said no, a read that
    // failed included (beta.68 gate 1218-011938-54c7a3 failed here with the chain intact, and no word of why).
    const judged = providerUnderHost(readProcesses(), pid, host);
    check(judged.ok, `${id}.5 ${label}: the turn streamed back, from ONE provider under the host ${host}`, `ticks to ${t.max}, pids ${JSON.stringify(t.pids)}; ${judged.why}`);
    const gap = contiguous(t.ticks, 1, t.max);
    check(gap === null, `${id}.6 ${label}: every tick of the turn is in this client's ledger, in order`, gap === null ? `1..${t.max}` : `tick ${gap} missing`);
}

/**
 * VERSION SKEW (Tynn #1058 L8; the spec's "Mixed pairs are tested, not assumed"): the client N-1 against the host N, and
 * the reverse, as the real installed programs of each build, each from its own folder, with a turn streamed both ways.
 * OLD is N-1 and NEW is N (see the header for what they are made of).
 */
async function versionSkew() {
    step('10', 'launcher.check: the client and the host NEW made READY, nothing applied (≤ 600 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    const host = trackRow(checked.value, 'host');
    const client = trackRow(checked.value, 'client');
    check(checked.ok && client?.state === 'ready' && host?.state === 'ready' && host?.withClient === NEW, `10a. the client ${NEW} and the host ${NEW} (with its client ${NEW}) are READY`, checked.reason ?? JSON.stringify(checked.value?.tracks));

    // ---------------------------------------------------------------- the client NEW against the host OLD
    step('11', `the client ${NEW} applied by itself: the host stays ${OLD}`);
    const applied = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'client' }], 60_000);
    check(applied.ok && applied.value?.build === NEW, `11a. the client ${NEW} is applied`, applied.reason ?? JSON.stringify(applied.value));
    check(state().host?.current === OLD && hostRecord()?.build === OLD && hostRecord()?.pid === hostPid, `11b. the host is still ${OLD}, the same pid ${hostPid}`, JSON.stringify(hostRecord()));
    await endClient(a);
    const newOld = await openClient({ label: 'client-new-host-old', id: 12, port: PORT, launcherExe: LAUNCHER, hostBuild: OLD, program: clientProgram(NEW) });
    keep(newOld);
    if (Number.isInteger(newOld.app.pid)) installedClientPids.add(newOld.app.pid);
    check(under(executableOf(newOld.app.pid), join(CODE_ROOT, 'client', NEW)), `12d. the client is the INSTALLED ${NEW}, run from its own folder`, executableOf(newOld.app.pid));
    // What a window tells "the host is older than this window" by (Tynn #1129): its own build, and the host's.
    const builds = await newOld.cdp.evaluate(`(window.genieTest ?? window.genie).features.snapshot().then((f) => ({ client: window.genie.clientBuild, host: f.version }))`, 15_000).catch((e) => ({ error: String(e?.message ?? e) }));
    check(builds?.client === NEW && builds?.host === OLD, `12f. the window knows it is ${NEW} and its host ${OLD}`, JSON.stringify(builds));
    const oldHostCmd = commandLine(hostPid);
    check(hostRecord()?.build === OLD && (oldHostCmd.includes(join(CODE_ROOT, 'host', OLD)) || (WIN && oldHostCmd.toLowerCase().includes(join(CODE_ROOT, 'host', OLD).toLowerCase()))), `12e. against the INSTALLED host ${OLD}, run from its own folder`, oldHostCmd.slice(0, 240));
    await skewTurn(newOld, '12', `client-${NEW}-host-${OLD}`, 'newclient');
    mark('new-client-old-host');
    await ledgersStreamedThrough(newOld, '12t', `into the client ${NEW} from the host ${OLD}`);
    shot(`version-skew-client-new-host-old-${OS}.png`);

    // ---------------------------------------------------------------- the host NEW, then the client OLD against it
    step('13', `the host to ${NEW} through its own drain and the launcher's swap (≤ 540 s)`);
    const logAt = readOr(LAUNCHER_LOG).length;
    const act = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(act.ok, "13a. the tray's \"Update host\" was chosen", act.reason ?? '');
    const ended = await until(async () => { const u = await updatesNow(); const p = u?.hostUpdate?.phase; return ['done', 'rolled-back', 'failed'].includes(p) ? u.hostUpdate : null; }, 540_000, 2_000);
    check(ended?.phase === 'done', `13b. the host update ended done`, JSON.stringify(ended));
    const rec = await until(() => newHostSince(hostRun, hostRecord(), alive), 60_000) ?? hostRecord();
    keepHost(rec);
    check(rec?.build === NEW && alive(rec?.pid), `13c. a new host runs ${NEW}`, JSON.stringify(rec));
    const reopened = await until(() => {
        const m = /Genie opened again after the host's update \((\{.*\})\)/.exec(readOr(LAUNCHER_LOG).slice(logAt));
        try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
    }, 60_000);
    // The launcher opens its current client (NEW) after the swap; this row opens the OLD one instead.
    if (Number.isInteger(reopened?.pid)) { installedClientPids.add(reopened.pid); endPid(reopened.pid); await until(() => (!alive(reopened.pid) ? true : null), 15_000); }
    if (newOld.app && !newOld.app.gone) await endClient(newOld);
    const st = state();
    check(st.client?.current === NEW && st.client?.previous === OLD && existsSync(clientProgram(OLD)), `13d. the client ${OLD} is still installed, as the previous build`, JSON.stringify(st.client));

    step('14', `the client ${OLD} against the host ${NEW}`);
    const oldNew = await openClient({ label: 'client-old-host-new', id: 14, port: PORT, launcherExe: LAUNCHER, hostBuild: NEW, program: clientProgram(OLD) });
    keep(oldNew);
    if (Number.isInteger(oldNew.app.pid)) installedClientPids.add(oldNew.app.pid);
    check(under(executableOf(oldNew.app.pid), join(CODE_ROOT, 'client', OLD)), `14d. the client is the INSTALLED ${OLD}, run from its own folder`, executableOf(oldNew.app.pid));
    const hostCmd = Number.isInteger(rec?.pid) ? commandLine(rec.pid) : '';
    check(hostCmd.includes(join(CODE_ROOT, 'host', NEW)) || (WIN && hostCmd.toLowerCase().includes(join(CODE_ROOT, 'host', NEW).toLowerCase())), `14e. against the INSTALLED host ${NEW}, run from its own folder`, hostCmd.slice(0, 240));
    await skewTurn(oldNew, '14', `client-${OLD}-host-${NEW}`, 'oldclient');
    for (const ag of agents) {
        // A NEW provider by its identity, not its pid alone: Windows can hand the restored provider its agent's old pid
        // back (restoredStream). The ledger must grow from here on: the old provider went with the old host.
        const seen = { pid: ag.pid, created: agentPids.created(ag.pid) };
        const base = await ticksOf(oldNew.cdp, ag.id).catch(() => null);
        let last = { ok: false, why: 'its ledger could not be read' };
        const t = await until(async () => { const x = await ticksOf(oldNew.cdp, ag.id).catch(() => null); last = restoredStream(base, x, seen, identityOf); return last.ok ? x : null; }, 90_000);
        check(t !== null, `14t. ${ag.name}, restored under the host ${NEW}, streams into the client ${OLD}`, last.why);
        for (const p of t?.pids ?? []) restoredPids.add(p);
    }
    shot(`version-skew-client-old-host-new-${OS}.png`);
    mark('old-client-new-host');
}

async function launcherSelfUpdate() {
    step('10', 'launcher.check: the launcher NEW made READY (≤ 300 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 300_000);
    console.log(`  ${JSON.stringify(checked.value?.tracks ?? checked.reason)}`);
    const row = trackRow(checked.value, 'launcher');
    check(checked.ok && row?.state === 'ready' && row?.offer?.build === NEW && row?.current === OLD, `10. the launcher ${NEW} is READY, this one ${OLD}`, checked.reason ?? JSON.stringify(row));
    const oldLauncher = launcherPid();
    const exeBefore = WIN ? sha256(LAUNCHER) : null;

    const beside = ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES'];
    // As an older launcher's installer left them: only then does it show that the update brings its own (Tynn #1202).
    if (WIN) for (const f of beside) writeFileSync(join(dirname(LAUNCHER), f), 'as the old installer left it\n');
    step('11', `launcher.apply launcher: the endpoint handed to ${NEW}`);
    const applied = await wireCall(RUNTIME, 'launcher.apply', [{ track: 'launcher' }], 30_000);
    check(applied.ok && applied.value?.handingOver === true && applied.value?.build === NEW, `11. the launcher hands over to ${NEW}`, applied.reason ?? JSON.stringify(applied.value));

    step('12', 'launcher.json names a new live launcher, and the old one exits (≤ 90 s)');
    const next = await until(() => { const p = launcherPid(); return p && p !== oldLauncher && alive(p) ? p : null; }, 90_000);
    if (next) launcherPids.add(next);
    check(next !== null, '12a. launcher.json names a NEW launcher pid, alive', `${oldLauncher} → ${launcherPid()}`);
    const oldGone = await until(() => (!alive(oldLauncher) ? true : null), 60_000);
    check(oldGone === true, `12b. the old launcher pid ${oldLauncher} exited`);
    const hello = await wireHello(RUNTIME, 15_000);
    check(hello.ok && hello.welcome?.pid === next && hello.welcome?.build === NEW, `12c. a hello to the endpoint is welcomed by the new launcher, build ${NEW}`, hello.reason ?? JSON.stringify(hello.welcome));
    check(new RegExp(`took over from the launcher ${oldLauncher}\\b`).test(readOr(LAUNCHER_OWN_LOG)), '12d. the new launcher said it took over from the old one (its log)', readOr(LAUNCHER_OWN_LOG).split('\n').slice(-5).join(' | '));
    const view = await updatesNow();
    const after = trackRow(view, 'launcher');
    check(after?.current === NEW && !after?.why, `12e. the launcher's Updates list says ${NEW}, with no failure`, JSON.stringify(after));

    step('13', 'where the launcher is installed now');
    if (WIN) {
        check(sha256(LAUNCHER) === sha256(NEW_LAUNCHER) && sha256(LAUNCHER) !== exeBefore, `13a. ${LAUNCHER} holds the NEW launcher's bytes`);
        const cleared = await until(() => (!existsSync(join(dirname(LAUNCHER), 'Genie.exe.old')) ? true : null), 90_000);
        check(cleared === true, '13b. Genie.exe.old (the old program, set aside) is cleared once the old launcher has gone');
        const theNew = (f) => sha256(join(CODE_ROOT, 'launcher', NEW, f));
        const same = await until(() => (beside.every((f) => sha256(join(dirname(LAUNCHER), f)) === theNew(f)) ? true : null), 30_000);
        check(same === true, `13c. the licence and notices beside Genie.exe are the new launcher's (${beside.join(', ')})`);
    } else {
        let to = '';
        try { to = readlinkSync(LAUNCHER); } catch (e) { to = `(unread: ${e.code})`; }
        check(samePath(to, join(CODE_ROOT, 'launcher', NEW, 'genie')), `13a. ~/.local/bin/genie points at the launcher ${NEW}`, to);
        check(state().launcher?.current === NEW && state().launcher?.previous === OLD, `13b. state.json: launcher ${NEW} (previous ${OLD})`, JSON.stringify(state().launcher));
    }

    step('14', 'the client and the host were not touched: the same pids, every tick');
    sameHostAndProviders('14a', 'through the launcher\'s own update');
    await ledgersStreamedThrough(a, '14b', 'through the handover');
    // The window's link went with the old launcher (Tynn #1129): held by the new one again, or it opens nothing after the
    // next host update and cannot close the UI.
    const again = await until(async () => (((await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? []).includes(a.app.pid) ? true : null), 30_000);
    check(again === true, `14c. Genie's window (pid ${a.app.pid}) is attached to the new launcher`);

    step('15', 'the tray after the handover (photographed)');
    const menu = await trayShot(`tray-after-handover-${OS}.png`);
    check(menu.ok, '15. the new launcher answers its tray probe', menu.reason ?? (menu.value?.items ?? []).join(' | '));
    mark('launcher-updated');
}

/** Tynn #1234: one click on Update all, and all four end at NEW, the launcher first. */
async function launcherFirst() {
    const shownIn = (text) => (text.match(/the Updates window is shown/g) ?? []).length;
    step('10', 'launcher.check: all four made READY (≤ 600 s)');
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    const all = ['launcher', 'host', 'client', 'browser'];
    check(checked.ok && all.every((t) => trackRow(checked.value, t)?.state === 'ready' && trackRow(checked.value, t)?.offer?.build === NEW), `10. launcher, host, client and browser ${NEW} are READY`, checked.reason ?? JSON.stringify(checked.value?.tracks));
    check(checked.value?.tracks?.[0]?.track === 'launcher', '10a. the launcher is at the top of the list', JSON.stringify((checked.value?.tracks ?? []).map((t) => t.track)));

    if (!WIN) {
        // The bar's own word for the icon, as it reads it: the picture of run 1223-211101-23c770 said "stopped" over 14 agents.
        step('10b', 'the tray icon says the host runs, with its agents (≤ 15 s)');
        shot(`launcher-first-tray-as-left-${OS}.png`);
        const pid = launcherPid();
        const says = await until(() => { const t = trayTipOnBus(pid); return t.includes(`running · ${AGENTS} agents`) ? t : null; }, 15_000, 1_000);
        check(says !== null, `10b. the icon's own words, read from the session bus as the bar reads them: running, ${AGENTS} agents`, says ?? trayTipOnBus(pid));
        restTrayTip();
        shot(`launcher-first-tray-pointed-again-${OS}.png`);
    }

    step('11', "the tray's Updates: the launcher's Updates window (photographed)");
    const opened = shownIn(readOr(LAUNCHER_LOG));
    await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
    check(await until(() => (shownIn(readOr(LAUNCHER_LOG)) > opened ? true : null), 30_000) === true, '11. the Updates window is open', readOr(LAUNCHER_LOG).slice(-300));
    await sleep(2_000);
    shot(`launcher-first-ready-${OS}.png`);

    step('12', "one click on the window's own Update all");
    const oldLauncher = launcherPid();
    const everyBefore = new Set(((await processesNamed('stub-codex')) ?? []).map((p) => p.key));
    const ownLogAt = readOr(LAUNCHER_OWN_LOG).length;
    const hostLogAt = readOr(HOST_LOG).length;
    const watch = watchUpdate();
    const click = await wireCall(RUNTIME, 'launcher.uiProbe', [{ surface: 'updates', click: 'all' }], 15_000);
    check(click.ok && click.value?.clicked === true, '12. Update all was clicked', click.reason ?? JSON.stringify(click.value));

    step('13', 'a new launcher answers, and goes on with what the old one was asked (≤ 90 s)');
    const next = await until(() => { const p = launcherPid(); return p && p !== oldLauncher && alive(p) ? p : null; }, 90_000, 100);
    if (next) launcherPids.add(next);
    check(next !== null, '13a. the launcher moved', `${oldLauncher} → ${launcherPid()}`);
    const own = () => readOr(LAUNCHER_OWN_LOG).slice(ownLogAt);
    const goesOn = `going on with what the launcher ${oldLauncher} was asked: client, browser, host`;
    check(await until(() => (own().includes(goesOn) ? true : null), 60_000, 200) === true, '13b. the NEW launcher had the client, the browser and the host still to do: it was first', own().split('\n').slice(-8).join(' | '));
    check(await until(() => (shownIn(own()) > 0 ? true : null), 60_000, 200) === true, '13c. the Updates window is back', own().split('\n').slice(-8).join(' | '));
    await sleep(1_500);
    shot(`launcher-first-taken-over-${OS}.png`);
    const during = await until(() => (BUSY.includes(watch.last()?.phase) ? watch.last() : null), 90_000, 200);
    check(during !== null && during.to === NEW, `13d. the host's update is under way (${during?.phase})`, JSON.stringify(watch.last()));
    await sleep(1_500);
    shot(`launcher-first-host-${OS}.png`);

    step('14', 'the host update ends (≤ 540 s), with nothing else asked');
    const ended = await until(() => (['done', 'rolled-back', 'failed'].includes(watch.last()?.phase) ? watch.last() : null), 540_000, 1_000);
    check(ended?.phase === 'done', '14a. the host update ended done', JSON.stringify(ended));
    const rec = await until(() => newHostSince(hostRun, hostRecord(), alive), 60_000) ?? hostRecord();
    keepHost(rec);
    check(rec?.build === NEW && hostGone(), `14b. a new host runs ${NEW}, the old one is gone`, JSON.stringify(rec));
    const st = state();
    check(all.every((t) => st[t]?.current === NEW), `14c. launcher, host, client and browser are all at ${NEW} after one click`, JSON.stringify(st));
    check(launcherPid() === next, '14d. the launcher that took over is the one that did it', `${next} / ${launcherPid()}`);
    check(!existsSync(join(RUNTIME, 'update-asked.json')), '14e. nothing is left asked');

    step('15', `every agent back ONCE: ${AGENTS} providers under the new host (≤ 180 s), then 10 s for a second start to show`);
    const underNew = async () => { const m = parents(); return providerStarts(((await processesNamed('stub-codex')) ?? []).filter((p) => !everyBefore.has(p.key) && descends(p.pid, rec?.pid ?? -1, m)), hostsSince(rec?.pid ?? -1, readOr(HOST_LOG), hostLogAt)).providers; };
    await until(async () => ((await underNew()).length >= AGENTS ? true : null), 180_000, 2_000);
    await sleep(10_000);
    const now = await underNew();
    for (const p of now) restoredPids.add(p.pid);
    await watch.stop();
    check(now.length === AGENTS, `15a. exactly ${AGENTS} new providers run under the new host: one per agent`, `${now.length}: ${JSON.stringify(now.map((p) => p.pid))}`);

    step('16', 'the Updates window at the end (photographed), over the window Genie opened again');
    const reopened = /Genie opened again after the host's update \((\{.*\})\)/.exec(own());
    const pid = (() => { try { return reopened ? JSON.parse(reopened[1]).pid : null; } catch { return null; } })();
    if (Number.isInteger(pid)) installedClientPids.add(pid);
    await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
    await sleep(3_000);
    shot(`launcher-first-done-${OS}.png`);
    mark('all-updated');
}

/**
 * GENIE'S OWN ADDRESSES, opened as a person's system opens them: the entry an installed Genie wrote, its handler asked by
 * xdg-open or Start-Process. The INSTALLED client answers, started by the launcher.
 */
const CLIENT_LOG = join(GENIE_HOME, 'logs', 'genie-client.log');
const LINK_KEY = 'HKCU\\Software\\Classes\\genie\\shell\\open\\command';
/** What stands in Windows' genie:// entry now, as it is written; '' when there is none. */
function linkEntry() {
    const said = spawnSync('reg', ['query', LINK_KEY, '/ve'], { encoding: 'utf8', timeout: SYNC_MS, windowsHide: true });
    return /REG_(?:EXPAND_)?SZ\s+(.*)/.exec(String(said.stdout ?? ''))?.[1]?.trim() ?? '';
}
let entryBefore = null;
function putLinkEntryBack() {
    if (!WIN || entryBefore === null) return;
    if (entryBefore === '') spawnSync('reg', ['delete', 'HKCU\\Software\\Classes\\genie', '/f'], { timeout: SYNC_MS, windowsHide: true });
    else spawnSync('reg', ['add', LINK_KEY, '/ve', '/d', entryBefore, '/f'], { timeout: SYNC_MS, windowsHide: true });
}
/** `address` given to the system's own handler, as a browser or a mail gives it one. */
function openAddress(address) {
    const [program, args] = WIN ? ['powershell', ['-NoProfile', '-Command', `Start-Process '${address}'`]] : ['xdg-open', [address]];
    const out = openSync(join(OUT, 'opened.log'), 'a');
    const child = spawn(program, args, { detached: !WIN, stdio: ['ignore', out, out], windowsHide: true, env: process.env });
    child.once('error', (e) => { check(false, `${program} could be started`, e.message); });
    child.unref();
}
async function links() {
    const program = join(CODE_ROOT, 'client', OLD, WIN ? 'genie-client.exe' : 'genie-client');
    const windows = async () => (await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? [];
    const attached = () => until(async () => (await windows())[0] ?? null, 90_000);
    const noWindow = async () => {
        for (const pid of await windows()) { installedClientPids.add(pid); endPid(pid, true); }
        check(await until(async () => ((await windows()).length === 0 ? true : null), 30_000) === true, 'no window of Genie is open');
    };
    /** The client's build as it is just after an update: a start that ends by itself is counted. */
    const onTrial = () => {
        const st = readJson(STATE);
        Object.assign(st.tracks.client, { trial: true, quick_exits: 0 });
        writeFileSync(STATE, JSON.stringify(st, null, 2));
    };
    const signIn = (n) => `genie://oauth/callback?token=${String(n).repeat(64)}`;
    const machine = (n) => `genie://workstation/open?id=row-machine-${n}&name=Row%20machine%20${n}`;
    /** Genie took the code, asked for it to be used, and says why it was not. Tynn itself is never reached: HTTPS_PROXY names a port nothing answers on. */
    const SIGN_IN_SAID = /\[tynn\] (Tynn pairing could not be completed|Genie needs a keyring)/;
    const MAIN = / main: show\(\)/, REMOTE = / remote: show\(\)/;

    step('10', `the fuses, read from the installed program (${program})`);
    const fuses = spawnSync(process.execPath, [join('scripts', 'ci', 'check-fuses.mjs'), program], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    check(fuses.status === 0, '10. the installed client has the fuses it is packed with', `${fuses.stdout ?? ''}${fuses.stderr ?? ''}`.trim());

    step('11', 'the installed Genie opened once: it tells the system that genie:// is its own');
    if (WIN) entryBefore = linkEntry();
    await endClient(a);
    const opened = await wireCall(RUNTIME, 'launcher.openWindow', [], 90_000);
    if (Number.isInteger(opened.value?.pid)) installedClientPids.add(opened.value.pid);
    check(opened.ok && await attached() !== null, '11a. it is open and attached to the launcher', opened.reason ?? JSON.stringify(opened.value));
    await sleep(5_000);
    if (WIN) {
        const says = await until(() => linkEntry() || null, 30_000) ?? '';
        console.log(`  THE ENTRY, AS WRITTEN: ${says}`);
        const above = join(CODE_ROOT, 'client', 'genie-client.exe');
        check(samePath(says, `"${above}" -- "%1"`), '11b. the entry names the program above the builds, a `--`, and the address', says);
    } else {
        const ask = () => String(spawnSync('xdg-mime', ['query', 'default', 'x-scheme-handler/genie'], { encoding: 'utf8', timeout: SYNC_MS }).stdout ?? '').trim();
        let says = ask();
        console.log(`  THE HANDLER, AS THE SYSTEM NAMES IT: ${JSON.stringify(says)}`);
        if (says !== 'genie.desktop') {
            spawnSync('xdg-mime', ['default', 'genie.desktop', 'x-scheme-handler/genie'], { timeout: SYNC_MS });
            console.log(`  set by this row with xdg-mime: ${JSON.stringify(says = ask())}`);
        }
        check(says === 'genie.desktop', '11b. genie:// is the launcher\'s desktop entry', says);
        console.log(`  ${readOr(join(process.env.XDG_DATA_HOME, 'applications', 'genie.desktop')).split('\n').filter((l) => /^(Exec|MimeType)=/.test(l)).join(' | ')}`);
    }
    await noWindow();

    const said = (at) => readOr(CLIENT_LOG).slice(at);
    /** An address with no window open: the launcher starts the installed client, which stays, and shows `wants`. */
    async function cold(id, what, address, wants, never = null) {
        step(id, `${what}, no window open`);
        onTrial();
        const at = readOr(CLIENT_LOG).length, launcherAt = readOr(LAUNCHER_LOG).length;
        openAddress(address);
        const pid = await attached();
        if (pid !== null) installedClientPids.add(pid);
        check(pid !== null && under(executableOf(pid), join(CODE_ROOT, 'client', OLD)), `${id}a. the installed client was started and attached`, `pid ${pid}`);
        const all = await until(() => (wants.every((w) => w.test(said(at))) ? true : null), 60_000);
        check(all === true, `${id}b. ${what}: Genie answered it`, said(at).split('\n').filter((l) => /show\(\)|\[tynn\]|genie:\/\//.test(l)).join(' | ').slice(0, 500));
        if (never) check(!never.test(said(at)), `${id}c. and opened nothing else for it`);
        // Past the 20 s in which the launcher watches a build on trial.
        await sleep(22_000);
        shot(`links-${id}-${OS}.png`);
        const client = state().client;
        check(alive(pid) && client?.current === OLD && client?.trial !== true && (client?.quick_exits ?? 0) === 0, `${id}d. the build is off trial, with no failed start counted`, JSON.stringify(client));
        check(!/counted: true/.test(readOr(LAUNCHER_LOG).slice(launcherAt)), `${id}e. the launcher counted no start against it`);
        sameHostAndProviders(`${id}f`, `after ${what}`);
        return pid;
    }
    /** An address with Genie open: the same window's process answers it, and no other stays. */
    async function warm(id, what, address, wants, pid) {
        step(id, `${what}, Genie open`);
        const at = readOr(CLIENT_LOG).length, launcherAt = readOr(LAUNCHER_LOG).length;
        openAddress(address);
        const all = await until(() => (wants.every((w) => w.test(said(at))) ? true : null), 60_000);
        check(all === true, `${id}a. ${what}: Genie answered it`, said(at).split('\n').filter((l) => /show\(\)|\[tynn\]|genie:\/\//.test(l)).join(' | ').slice(0, 500));
        await sleep(3_000);
        shot(`links-${id}-${OS}.png`);
        const now = await windows();
        check(now.length === 1 && now[0] === pid && alive(pid), `${id}b. the window that was open answered it`, `${pid} → ${JSON.stringify(now)}`);
        check(!/counted: true/.test(readOr(LAUNCHER_LOG).slice(launcherAt)) && (state().client?.quick_exits ?? 0) === 0, `${id}c. the launcher counted no failed start`, JSON.stringify(state().client));
        sameHostAndProviders(`${id}d`, `after ${what}`);
    }

    const first = await cold('12', 'a sign-in', signIn(1), [MAIN, SIGN_IN_SAID], REMOTE);
    await warm('13', 'another computer', machine(1), [REMOTE], first);
    await noWindow();
    const second = await cold('14', 'another computer', machine(2), [MAIN, REMOTE], SIGN_IN_SAID);
    await warm('15', 'a sign-in', signIn(2), [SIGN_IN_SAID], second);
    await noWindow();
    await cold('16', 'an address Genie does not know', 'genie://row-unknown/page', [MAIN], /remote: show\(\)|\[tynn\] (?:Tynn pairing|Genie needs)/);
    await noWindow();

    step('17', 'an address with something beside it, given to the program the entry names: nothing opens');
    onTrial();
    const entry = WIN ? join(CODE_ROOT, 'client', 'genie-client.exe') : LAUNCHER;
    const launcherAt = readOr(LAUNCHER_LOG).length, at = readOr(CLIENT_LOG).length;
    const beside = spawnSync(entry, [signIn(3), '--open-window'], { encoding: 'utf8', timeout: 30_000, env: process.env, windowsHide: true });
    await sleep(10_000);
    console.log(`  exit ${beside.status}: ${`${beside.stdout ?? ''}${beside.stderr ?? ''}`.trim()}`);
    check(beside.status === (WIN ? 0 : 125) && (await windows()).length === 0 && said(at) === '', '17a. no client was started', `exit ${beside.status}`);
    check(state().client?.trial === true && (state().client?.quick_exits ?? 0) === 0 && !/counted: true/.test(readOr(LAUNCHER_LOG).slice(launcherAt)), '17b. and nothing is counted against the build, still on trial', JSON.stringify(state().client));

    step('18', 'the agents, read again in a window of this row\'s own: every one streamed through all of it');
    copyFileSync(CLIENT_LOG, join(OUT, 'genie-client.log'));
    a = keep(await openClient({ label: 'last', id: 18, port: PORT, launcherExe: LAUNCHER, hostBuild: OLD }));
    sameHostAndProviders('18d', 'after every address');
    for (const ag of agents) {
        const t = await until(async () => { const x = await ticksOf(a.cdp, ag.id); return x.max > ag.before.max + 100 ? x : null; }, 30_000) ?? await ticksOf(a.cdp, ag.id);
        const from = Math.max(ag.before.max + 1, Math.min(...t.ticks.keys()));
        const gap = contiguous(t.ticks, from, t.max);
        check(t.running === true && t.pids.length === 1 && t.pids[0] === ag.pid && t.max > ag.before.max + 100 && gap === null, `18e. ${ag.name} streamed on, from the same provider, every tick in order`, `${ag.before.max} → ${t.max}, read from ${from}${gap === null ? '' : `, tick ${gap} missing`}`);
    }
    mark('links-opened');
}

/** Each row's own scenario, and no other's (test/launcher-updates-scenarios-1146.test.ts). */
const RUNS = {
    'client-only-update': clientOnlyUpdate,
    'host-update': () => hostUpdate(null),
    'host-update-slow-tools': () => hostUpdate(null),
    'host-update-rollback': () => hostUpdate('exit'),
    'host-update-rollback-hung': () => hostUpdate('hang'),
    'host-update-launcher-ends': hostUpdateLauncherEnds,
    'host-update-fails': hostUpdateFails,
    'launcher-self-update': launcherSelfUpdate,
    'launcher-first': launcherFirst,
    'version-skew': versionSkew,
    'links': links,
};

try {
    a = await openClient({ label: 'first', id: 1, port: PORT, launcherExe: LAUNCHER, hostBuild: OLD });
    keep(a);
    const before = run.failures.length;
    await startAgents(a);
    controls(a);
    for (const ag of agents) {
        step('9a', `positive control: ${ag.name} is streaming NOW (≤ 10 s)`);
        const later = await until(async () => { const x = await ticksOf(a.cdp, ag.id); return x.max > ag.before.max ? x : null; }, 10_000);
        check(later !== null && later.pids.length === 1 && later.pids[0] === ag.pid, `9a. CONTROL: ${ag.name} is streaming NOW (its ledger grew within seconds, same pid)`, `${ag.before.max} → ${later?.max}`);
        ag.before = later ?? ag.before;
    }
    const controlFailures = run.failures.slice(before);
    if (controlFailures.length) throw new Error(`the controls failed (${controlFailures.join('; ')}): nothing after them could mean anything`);
    await RUNS[ROW]();
    for (const part of whatRan(ROW, marks, { old: OLD, next: NEW, agents: AGENTS }).missing) check(false, `this row's own part "${part}" ran`, `what ran: ${[...marks].join(', ') || 'nothing of it'}`);
} catch (error) {
    check(false, `the run stopped in step ${run.current}`, String(error?.stack ?? error?.message ?? error).split('\n').slice(0, 3).join(' | '));
}
clearTimeout(watchdog);
await cleanup(run.failures.length ? 'after a failure' : 'done');
finish();
