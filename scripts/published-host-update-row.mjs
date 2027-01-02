#!/usr/bin/env node
/**
 * THE OWNER'S OWN UPGRADE PATH, WITH THE PUBLISHED PROGRAMS (Tynn #1153, issue #840). The host-update rows
 * (launcher-updates-row.mjs) build every program from this tree; this one downloads the releases a person has and upgrades
 * them as that person does, with real CLI updates due.
 *
 *   node scripts/published-host-update-row.mjs --launcher published|<exe> --cli due|current --phases <a,b,...>
 *                                              [--candidate <folder of signed packages>] [--name <label>]
 *
 * INSTALLED, UNMODIFIED, from github.com/Renaissance-Analytics/genie/releases: host 2026.12.18-1, client, browser and
 * launcher 2026.12.18-2. The launcher installs 2026.12.18-1's three packages, then takes the client and the browser
 * 2026.12.18-2 from its feed: a host is installed only with its own client, so that is how a person comes to the pair.
 * The feed is local (GENIE_LAUNCHER_FEED, the launcher's own setting) and serves the releases' own signed files.
 *
 * THE LAUNCHER: `published` is the release's program. A path is a STAND-IN: the same source (tag launcher-v2026.12.18-2)
 * built in the VM with a throwaway manifest key in GENIE_MANIFEST_PUBLIC_KEYS, because the published one rightly refuses
 * a candidate that Genie's release key did not sign. Every line of such a run calls it a stand-in.
 *
 * THE CLI UPDATES (`--cli due`): an older native Claude Code where its vendor puts it, an older npm copy of Codex first on
 * PATH and an older standalone Codex after it, each installed by its vendor's own installer; the host updates them to what
 * the registry names. The downloads go through scripts/ci/slow-downloads.mjs (HTTPS_PROXY, and on Windows the user's
 * proxy setting, which the vendors' PowerShell reads) at SLOW_BYTES_PER_S: only the line is slow, no program is touched.
 * `--cli current` installs the newest of each: the same path with nothing due.
 *
 * WHAT RUNS: three agents on the REAL Codex CLI (its model is a stand-in on 127.0.0.1, so no account), a kept process, a
 * hosted site and, where this machine has a Docker engine, one Redis.
 *
 * THE PHASES, in the order given, on one home:
 *   incident   the published host 2026.12.18-2 is the candidate. THE POSITIVE CONTROL: it passes only when the failure of
 *              2026-12-21 happens (ended after a minute, back on 18-1, safe mode, nothing running, "Your agents are back").
 *              Then the person leaves safe mode and starts everything again: the state the owner's machine is in.
 *   refused    the packages in --candidate, which the release key did not sign: the launcher's exact words; nothing changed.
 *   upgrade    the packages in --candidate (or, with none, the published host 2026.12.18-2): the host serves, no rollback,
 *              not in safe mode, every agent answers, the process, the site and the engine run, and the CLIs' versions.
 *
 * To run it on a DRAFTED round before it is published: put the round's signed packages for this platform in a folder and
 * give it as --candidate with --launcher published --phases incident,upgrade.
 *
 * Only on a test machine (`testMachineOrRefuse`). Exit: 0 every check passed; 1 a check failed; 2 cannot run here.
 */
import {
    OS, OwnPids, SYNC_MS, WIN, alive, check, commandLine, descends, executableOf, freePort, openClient, ownHome, parents, processesNamed,
    readJson, readOr, refuse, run, shot, since, sleep, step, testMachineOrRefuse, until, wireCall,
} from './launcher-row-lib.mjs';
import { newHostSince, newRunSince } from './host-record.mjs';
import { callFunction } from './cdp-call.mjs';
import { ARCH, PLATFORM, startFeed } from './ci/local-track-feed.mjs';
import { startSlowDownloads } from './ci/slow-downloads.mjs';
import { repliesIn, startStandinModel } from './ci/standin-responses-api.mjs';
import { packTrack } from './pack-track.mjs';
import { signManifestBytes } from './sign-manifest.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const LAUNCHER_ARG = arg('launcher', 'published');
const STANDIN = LAUNCHER_ARG !== 'published';
const CLI = arg('cli', 'due');
const PHASES = String(arg('phases', '')).split(',').filter(Boolean);
const NAME = arg('name', PHASES.join('-') || 'none');
run.name = `published-host-update ${NAME}`;
step('0.1', `the settings: launcher ${STANDIN ? `STAND-IN ${LAUNCHER_ARG}` : 'published'}, CLIs ${CLI}, phases ${PHASES.join(', ')}`);
if (!['due', 'current'].includes(CLI) || PHASES.length === 0 || PHASES.some((p) => !['incident', 'refused', 'upgrade'].includes(p))) refuse('usage: --launcher published|<exe> --cli due|current --phases incident,refused,upgrade [--candidate <folder>]');
testMachineOrRefuse('LAUNCHER_ROW_ALLOW');
const CANDIDATE = arg('candidate') ? resolve(arg('candidate')) : null;
if (PHASES.includes('refused') && !CANDIDATE) refuse('the refused phase needs --candidate');

const HAVE_HOST = '2026.12.18-1';
const HAVE = '2026.12.18-2';
const RELEASES = 'https://github.com/Renaissance-Analytics/genie/releases/download';
const EXT = WIN ? 'zip' : 'tar.zst';
const AGENTS = 3;
const SLOW_BYTES_PER_S = Number(process.env.SLOW_BYTES_PER_S ?? 2_500_000);
/** Older versions of each CLI, still published by its vendor. */
const OLD_CLAUDE = process.env.OLD_CLAUDE ?? '2.1.346';
const OLD_CODEX = process.env.OLD_CODEX ?? '0.177.1';
run.out = resolve(process.env.LAUNCHER_ROW_OUT ?? join('ci-out', `published-${NAME}`));
const OUT = run.out;
mkdirSync(OUT, { recursive: true });
const DEADLINE_MS = Number(process.env.LAUNCHER_ROW_DEADLINE_MS ?? 2_700_000);

/** The candidate's build, as its host package names it; and the tracks the folder holds for this machine. */
const packagesIn = (dir) => readdirSync(dir).flatMap((f) => { const m = /^(client|host|browser|launcher)-(\d{4}\.\d{2}\.\d{2}-\d+)-(\w+)-(\w+)\.manifest\.json$/.exec(f); return m && m[3] === PLATFORM && m[4] === ARCH ? [{ track: m[1], build: m[2] }] : []; });
const candidatePackages = CANDIDATE ? packagesIn(CANDIDATE) : [];
const NEW = CANDIDATE ? candidatePackages.find((p) => p.track === 'host')?.build : HAVE;
if (!NEW || (CANDIDATE && !candidatePackages.some((p) => p.track === 'client'))) refuse(`${CANDIDATE} does not hold a host and a client package for ${PLATFORM} ${ARCH}: ${JSON.stringify(candidatePackages)}`);

// ---------------------------------------------------------------- the releases, downloaded once for every run of the job
const DOWNLOADS = resolve('release', 'published');
async function download(url, file) {
    if (existsSync(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(`${file}.part`));
    renameSync(`${file}.part`, file);
}
/** A track's three published files, in `release/published/<build>`. */
async function published(track, build) {
    const dir = join(DOWNLOADS, build);
    const stem = `${track}-${build}-${PLATFORM}-${ARCH}`;
    for (const file of [`${stem}.manifest.json`, `${stem}.manifest.json.sig`, `${stem}.${EXT}`]) await download(`${RELEASES}/${track}-v${build}/${file}`, join(dir, file));
    return dir;
}
step('0.2', `the published releases: host ${HAVE_HOST}; client, browser, launcher and host ${HAVE} (${RELEASES})`);
try {
    for (const t of ['client', 'host', 'browser']) await published(t, HAVE_HOST);
    for (const t of ['client', 'host', 'browser', 'launcher']) await published(t, HAVE);
} catch (error) { refuse(`a published release could not be downloaded: ${error.message}`); }
for (const f of readdirSync(join(DOWNLOADS, HAVE)).concat(readdirSync(join(DOWNLOADS, HAVE_HOST))).filter((n) => n.endsWith(EXT))) console.log(`  ${f}`);

// ---------------------------------------------------------------- a home of its own, and where everything is in it
const HOME = ownHome('genie-published-');
const GENIE_HOME = join(homedir(), '.genie');
const RUNTIME = join(GENIE_HOME, 'runtime');
const HOST_LOG = join(GENIE_HOME, 'logs', 'genie-host.log');
const LIFECYCLE_LOG = join(RUNTIME, 'lifecycle.log');
const CODE_ROOT = join(dirname(GENIE_HOME), 'genie-code');
const LAUNCHER_LOG = join(OUT, 'launcher.log');
const NPM_BIN = WIN ? join(process.env.APPDATA, 'npm') : join(HOME, '.npm-global', 'bin');
const NATIVE_BIN = join(HOME, '.local', 'bin');
const CODEX_BIN = WIN ? join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin') : NATIVE_BIN;
for (const d of [NPM_BIN, NATIVE_BIN, CODEX_BIN]) mkdirSync(d, { recursive: true });
// The npm copy of Codex is first on PATH, as it was on the machine of the incident; the standalone one after it.
process.env.PATH = [NPM_BIN, CODEX_BIN, NATIVE_BIN, process.env.PATH].join(delimiter);
process.env.NPM_CONFIG_PREFIX = WIN ? NPM_BIN : join(HOME, '.npm-global');
Object.assign(process.env, { GENIE_HOME, GENIE_CODE_ROOT: CODE_ROOT });
// The published programs run as a person's do: none of the settings only a test machine has reaches them.
for (const name of ['GENIE_TEST_MACHINE', 'CI', 'GENIE2_CODEX_BINARY', 'GENIE2_CLAUDE_BINARY', 'CLAUDE_CONFIG_DIR']) delete process.env[name];
// Codex asks Windows itself where the user's profile is, not USERPROFILE: this run's own is named to it.
process.env.CODEX_HOME = join(HOME, '.codex');
mkdirSync(process.env.CODEX_HOME, { recursive: true });

const state = () => readJson(join(CODE_ROOT, 'state.json'))?.tracks ?? {};
const hostRecord = () => readJson(join(RUNTIME, 'host.json'));
const launcherPid = () => { const r = readJson(join(RUNTIME, 'launcher.json')); return Number.isInteger(r?.pid) ? r.pid : null; };
const updatesNow = async () => { const r = await wireCall(RUNTIME, 'launcher.updates', [], 15_000); return r.ok ? r.value : null; };
const rowOf = (view, track) => (view?.tracks ?? []).find((t) => t.track === track) ?? null;
const clientProgram = (build) => join(CODE_ROOT, 'client', build, WIN ? 'genie-client.exe' : 'genie-client');
/** What the host wrote in its lifecycle log from `at` on. */
const lifecycle = (at = 0) => readOr(LIFECYCLE_LOG).slice(at).split(/\r?\n/).filter(Boolean);
const SAFE = /safe mode: the last run did not end cleanly/;

// ---------------------------------------------------------------- what this run starts, and its cleanup
const launcherPids = new OwnPids();
const hostPids = new OwnPids();
const clientPids = new OwnPids();
const agents = [];
let session = null;
let LAUNCHER = null;
let feed = null;
let model = null;
let slow = null;
let PORT = Number(process.env.CDP_PORT ?? 9438);
function endPid(pid) {
    if (!alive(pid)) return;
    try { if (WIN) execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', timeout: SYNC_MS }); else process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}
/** The user's proxy setting on Windows, which PowerShell's web requests read; null puts it back to none. */
function windowsProxy(at) {
    if (!WIN) return;
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const reg = (...args) => spawnSync('reg', args, { encoding: 'utf8', timeout: SYNC_MS, windowsHide: true });
    if (at === null) { reg('add', key, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'); reg('delete', key, '/v', 'ProxyServer', '/f'); return; }
    reg('add', key, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', `https=${at}`, '/f');
    reg('add', key, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f');
}
let cleaned = false;
async function cleanup(why) {
    if (cleaned) return;
    cleaned = true;
    console.log(`[${since()}] cleanup (${why})`);
    windowsProxy(null);
    for (const [from, name] of [[LIFECYCLE_LOG, 'lifecycle.log'], [HOST_LOG, 'genie-host.log'], [join(GENIE_HOME, 'logs', 'genie-launcher.log'), 'genie-launcher.log'], [join(CODE_ROOT, 'state.json'), 'state.json']]) if (existsSync(from)) copyFileSync(from, join(OUT, name));
    if (slow) writeFileSync(join(OUT, 'downloads.json'), JSON.stringify(slow.log(), null, 2));
    session?.cdp?.close();
    session?.app.kill();
    for (const pid of [...launcherPids, launcherPid()]) if (Number.isInteger(pid)) { launcherPids.add(pid); endPid(pid); }
    const rec = hostRecord();
    if (Number.isInteger(rec?.pid)) hostPids.add(rec.pid);
    if (WIN) {
        const { endOwnRun } = await import('./end-own-tree.mjs');
        const ended = await endOwnRun({ app: null, hostPid: Number.isInteger(rec?.pid) ? { pid: rec.pid, created: hostPids.created(rec.pid) } : null, others: [...launcherPids.roots(), ...hostPids.roots(), ...clientPids.roots()], since: run.t0, log: (line) => { console.log(`  ${line}`); } });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : ended.words);
    } else {
        for (const pid of hostPids) { if (!alive(pid)) continue; try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } for (let i = 0; i < 30 && alive(pid); i++) await sleep(500); endPid(pid); }
        for (const pid of clientPids) endPid(pid);
    }
    for (const kind of ['container', 'volume']) for (const it of dockerHas(kind)) if (!dockerBefore[kind].includes(it)) spawnSync('docker', kind === 'volume' ? ['volume', 'rm', '-f', it] : ['rm', '-f', it], { timeout: 60_000 });
    await feed?.close(); await model?.close(); await slow?.close();
    try { rmSync(CODE_ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log(`  could not remove ${CODE_ROOT}: ${e.message}`); }
}
function finish() {
    if (run.failures.length) {
        console.log(`\nPUBLISHED HOST UPDATE ${NAME} FAILED — ${run.failures.length} check(s):\n${run.failures.map((f) => `  - ${f}`).join('\n')}`);
        for (const log of ['launcher.log', 'lifecycle.log', 'genie-host.log']) { console.log(`\n--- ${log} (last 60 lines) ---`); console.log(readOr(join(OUT, log)).split('\n').slice(-60).join('\n')); }
        process.exit(1);
    }
    console.log(`\n[${since()}] PUBLISHED HOST UPDATE ${NAME} PASSED (launcher: ${STANDIN ? 'a STAND-IN built from its tag, not the published binary' : 'the published binary'}; phases ${PHASES.join(', ')}).`);
    process.exit(0);
}
setTimeout(() => {
    check(false, `WATCHDOG: the run passed ${Math.round(DEADLINE_MS / 1000)} s`, `stuck in step ${run.current}`);
    setTimeout(() => process.exit(1), 90_000).unref();
    void cleanup('watchdog').finally(finish);
}, DEADLINE_MS).unref();
/** Cannot go on: what runs is ended first. */
async function stop(why) { await cleanup('cannot run'); refuse(why); }

// ---------------------------------------------------------------- the page, asked with fixed functions
const page = async (fn, args = [], ms = 30_000) => {
    const frame = await callFunction((method, params) => session.cdp.send(method, params, ms), fn, args);
    const thrown = frame?.error ?? frame?.result?.exceptionDetails;
    if (thrown) throw new Error(JSON.stringify(thrown).slice(0, 400));
    return frame?.result?.result?.value;
};
const act = (action, ms = 60_000) => page((it) => (window.genieTest ?? window.genie).features.act(it).then(() => 'ok', (e) => String(e?.message ?? e)), [action], ms);
const agentNow = (id) => page((it) => window.genieTest.agentDetail(it).then((d) => ({ running: d?.session?.running === true, text: JSON.stringify(d?.rows ?? []) })), [id], 15_000);
const hostedNow = () => page(() => (window.genieTest ?? window.genie).features.snapshot().then((f) => ({
    version: f.version ?? null,
    sites: (f.hosting?.sites ?? []).map((s) => ({ id: s.id, name: s.name, state: s.state })),
    processes: (f.hosting?.processes ?? []).map((p) => ({ id: p.id, name: p.name, state: p.state, pid: p.pid ?? null, since: p.since ?? null })),
    engines: (f.services?.instances ?? []).map((s) => ({ id: s.instance.id, status: s.status, note: s.note ?? null })) })), [], 15_000);
const KEPT = 'row-kept-process';
const SITE = 'row-site';
const kept = (r) => r?.processes.find((p) => p.name === KEPT);
const site = (r) => r?.sites.find((s) => s.name === SITE);
let ENGINE = false;
/** Docker's containers and volumes now; what this run added goes with it, or the next case's engine finds its name taken. */
const dockerHas = (kind) => (ENGINE ? String(spawnSync('docker', kind === 'volume' ? ['volume', 'ls', '-q'] : ['ps', '-aq', '--no-trunc'], { encoding: 'utf8', timeout: 30_000 }).stdout ?? '').split(/\s+/).filter(Boolean) : []);
const dockerBefore = { container: [], volume: [] };
/** Everything but the agents, running. */
const hostedUp = (r) => kept(r)?.state === 'running' && alive(kept(r)?.pid) && site(r)?.state === 'running' && (!ENGINE || r.engines[0]?.status === 'running');

async function openWindow(label, build) {
    session = await openClient({ label, id: `w-${label}`, port: PORT, launcherExe: LAUNCHER, hostBuild: hostRecord()?.build ?? '', program: clientProgram(build) });
    clientPids.add(session.app.pid);
}
async function closeWindow() {
    if (!session) return;
    session.cdp?.close();
    session.app.kill();
    await until(() => (!alive(session.app.pid) ? true : null), 15_000);
    session = null;
}
/** Each agent answers a prompt: a stand-in reply its ledger did not hold before. */
async function agentsAnswer(id, why) {
    for (const ag of agents) {
        const before = new Set(repliesIn((await agentNow(ag.id)).text));
        const sent = await page((a, text) => (window.genieTest ?? window.genie).prompt(a, text), [ag.id, `Say one word (${id}).`], 30_000);
        const fresh = await until(async () => { const now = repliesIn((await agentNow(ag.id)).text).filter((n) => !before.has(n)); return now.length > 0 ? now : null; }, 60_000);
        const answered = check(sent?.ok === true && fresh !== null, `${id}. ${ag.name} answers a prompt ${why}`, `sent ${JSON.stringify(sent)}; new replies ${JSON.stringify(fresh)}`);
        if (!answered) { console.log(`  its ledger's end: ${(await agentNow(ag.id)).text.slice(-600)}; the stand-in model has answered ${model.served()} time(s) in all`); break; }
    }
}
async function startAgents(id) {
    for (const ag of agents) await page((a) => { window.genieTest.agents.restart(a, 'graceful'); return true; }, [ag.id], 15_000);
    for (const ag of agents) check(await until(async () => ((await agentNow(ag.id)).running ? true : null), 90_000) === true, `${id}. ${ag.name}'s session runs`);
}

// ---------------------------------------------------------------- the CLIs, by their vendors' own installers
const npmCli = [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '/usr/lib/node_modules/npm/bin/npm-cli.js'].find((p) => existsSync(p));
function command(what, file, args, more = {}, ms = 600_000) {
    const env = { ...process.env, ...more };
    for (const k of ['HTTPS_PROXY', 'https_proxy']) delete env[k];
    const t = Date.now();
    const r = spawnSync(file, args, { encoding: 'utf8', timeout: ms, env, windowsHide: true });
    console.log(`  ${what}: exit ${r.status}${r.error ? ` (${r.error.message})` : ''} in ${Math.round((Date.now() - t) / 1000)} s`);
    if (r.status !== 0) console.log(`    ${String(`${r.stdout ?? ''}\n${r.stderr ?? ''}`).trim().split(/\r?\n/).slice(-8).join('\n    ')}`);
    return r;
}
/** A vendor's install script, saved to a file and run from it: the path and the version are arguments, never command text. */
function vendor(what, from, version) {
    const dir = mkdtempSync(join(HOME, 'vendor-'));
    const script = join(dir, WIN ? 'install.ps1' : 'install.sh');
    const got = command(`${what}: its script`, WIN ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe') : 'curl', ['-fsSL', '-o', script, `https://${from}/${WIN ? 'install.ps1' : 'install.sh'}`], {}, 60_000);
    if (got.status !== 0) return got;
    if (WIN) return command(what, 'powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, version]);
    // Codex's sh installer takes its version from the environment, Claude Code's as its argument.
    return from.startsWith('claude') ? command(what, 'bash', [script, version]) : command(what, 'sh', [script], { CODEX_NON_INTERACTIVE: '1', CODEX_RELEASE: version });
}
const CLAUDE = join(NATIVE_BIN, WIN ? 'claude.exe' : 'claude');
const STANDALONE = join(CODEX_BIN, WIN ? 'codex.exe' : 'codex');
const NPM_CODEX = join(NPM_BIN, WIN ? 'codex.cmd' : 'codex');
// On Linux the standalone Codex and the native Claude Code share ~/.local/bin; the npm copy is in the npm prefix.
// npm's codex.cmd only starts this file with node: it is read the same way, with no cmd.exe between.
const NPM_CODEX_ENTRY = join(NPM_BIN, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
const versionOf = (file) => {
    if (!existsSync(file)) return null;
    const [program, args] = file.endsWith('.cmd') ? [process.execPath, [NPM_CODEX_ENTRY, '--version']] : [file, ['--version']];
    const r = spawnSync(program, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    return /\d+\.\d+\.\d+/.exec(String(r.stdout ?? ''))?.[0] ?? `(unread: exit ${r.status} ${String(r.stderr ?? r.error ?? '').trim().slice(0, 120)})`;
};
const cliVersions = () => ({ claude: versionOf(CLAUDE), codexNpm: versionOf(NPM_CODEX), codexStandalone: versionOf(STANDALONE) });
const latestOf = async (pkg) => (await (await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`, { signal: AbortSignal.timeout(30_000) })).json()).version;
let LATEST = null;
/** The CLIs as this run wants them, installed at full speed. What is already so is left alone. */
async function installClis(id) {
    LATEST ??= { claude: await latestOf('@anthropic-ai/claude-code'), codex: await latestOf('@openai/codex') };
    const want = CLI === 'due' ? { claude: OLD_CLAUDE, codexNpm: OLD_CODEX, codexStandalone: OLD_CODEX } : { claude: LATEST.claude, codexNpm: null, codexStandalone: LATEST.codex };
    windowsProxy(null);
    let now = cliVersions();
    if (now.claude !== want.claude) vendor(`Claude Code ${want.claude}, its vendor's installer`, 'claude.ai', want.claude);
    if (now.codexStandalone !== want.codexStandalone) vendor(`Codex ${want.codexStandalone} (standalone), its vendor's installer`, 'chatgpt.com/codex', want.codexStandalone);
    if (want.codexNpm !== null && now.codexNpm !== want.codexNpm) command(`Codex ${want.codexNpm} (npm)`, process.execPath, [npmCli, 'install', '-g', `@openai/codex@${want.codexNpm}`]);
    // An update that ended in the incident leaves the newest Claude Code in its versions folder, and the next one would
    // only link it: taken away, so that the next one downloads it too.
    if (CLI === 'due') rmSync(join(HOME, '.local', 'share', 'claude', 'versions', LATEST.claude), { recursive: true, force: true });
    if (slow) windowsProxy(`127.0.0.1:${slow.port}`);
    now = cliVersions();
    check(JSON.stringify(now) === JSON.stringify(want), `${id}. CONTROL: the CLIs before the update are ${CLI === 'due' ? 'older than the newest' : 'the newest'}`, `${JSON.stringify(now)}; the registry's newest ${JSON.stringify(LATEST)}`);
    // Codex says "signed out" with no login at all; a login it never sends anywhere (its model is the stand-in) says it is in.
    // Something may have written a config.toml already: the stand-in's settings go around it (TOML's top-level keys first).
    const config = join(HOME, '.codex', 'config.toml');
    const written = readOr(config);
    if (written) console.log(`  a config.toml was there already (${written.length} characters)`);
    if (!written.includes('[model_providers.standin]')) writeFileSync(config, `${model.settings}\n${written}\n${model.provider}`);
    if (!existsSync(join(HOME, '.codex', 'auth.json'))) {
        const r = spawnSync(STANDALONE, ['login', '--with-api-key'], { input: 'not-a-key-the-model-is-a-stand-in\n', encoding: 'utf8', timeout: 60_000, windowsHide: true });
        console.log(`  codex login (a stand-in): exit ${r.status} ${String(r.stdout || r.stderr || '').trim().slice(0, 160)}`);
    }
}

// ================================================================================================================ the update
/** The launcher's phases as they pass, and the first moment a NEW host has answered, both from the click on. */
function watchUpdate(oldHost, earlier) {
    const t0 = Date.now();
    const at = {};
    let last = null;
    let served = null;
    let stopped = false;
    const secs = () => Math.round((Date.now() - t0) / 100) / 10;
    const loop = (async () => {
        while (!stopped) {
            const rec = hostRecord();
            if (served === null && newHostSince(oldHost, rec, alive)) { served = { at: secs(), pid: rec.pid, build: rec.build }; hostPids.again(rec.pid); console.log(`  [${since()}] host.json: ${JSON.stringify(served)}`); }
            // The launcher keeps the update before this one until its first step: that word is not about this click.
            const word = (await updatesNow())?.hostUpdate;
            const u = word && JSON.stringify(word) === earlier ? null : word;
            if (u && u.phase !== last?.phase) { at[u.phase] ??= secs(); console.log(`  [${since()}] hostUpdate ${u.phase}${u.said ? ` — ${u.said}` : ''}`); }
            if (u) last = u;
            await sleep(400);
        }
    })();
    return { last: () => last, at, served: () => served, async stop() { stopped = true; await loop; } };
}
/** Publish `packages` from `dir`, check as a person does, and return the launcher's answer. */
async function offer(id, dir, packages) {
    for (const p of packages) feed.publish({ ...p, dir });
    step(id, `launcher.check: the feed offers ${packages.map((p) => `${p.track} ${p.build}`).join(', ')} (≤ 600 s)`);
    const checked = await wireCall(RUNTIME, 'launcher.check', [{ tools: false }], 600_000);
    for (const t of checked.value?.tracks ?? []) console.log(`  ${JSON.stringify(t)}`);
    return checked;
}
/** The tray's "Update host", as a person chooses it, followed to its end. */
async function updateHost(id, to) {
    const was = hostRecord();
    const before = { pid: was?.pid ?? null, host: was, lifecycle: readOr(LIFECYCLE_LOG).length, launcher: readOr(LAUNCHER_LOG).length };
    const old = (await processesNamed('app-server')) ?? [];
    const map = parents();
    const providers = old.filter((p) => descends(p.pid, before.pid, map));
    check(providers.length >= AGENTS, `${id}a. CONTROL: Codex's processes run under the host ${before.pid}`, `${providers.length}`);
    slow?.setRate(SLOW_BYTES_PER_S);
    step(id, `the tray's "Update host" to ${to}, the line now ${SLOW_BYTES_PER_S} bytes a second (≤ 540 s)`);
    const watch = watchUpdate(before.host, JSON.stringify((await updatesNow())?.hostUpdate));
    const clicked = await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'installHostUpdate' }], 15_000);
    check(clicked.ok, `${id}b. the tray's offer was chosen`, clicked.reason ?? '');
    await until(() => (watch.at.starting !== undefined || ['done', 'rolled-back', 'failed'].includes(watch.last()?.phase) ? true : null), 300_000, 300);
    shot(`${NAME}-${id}-updating-${OS}.png`);
    const ended = await until(() => (['done', 'rolled-back', 'failed'].includes(watch.last()?.phase) ? watch.last() : null), 540_000, 500);
    await until(() => newHostSince(before.host, hostRecord(), alive), 60_000);
    await watch.stop();
    const rec = hostRecord();
    if (Number.isInteger(rec?.pid)) hostPids.add(rec.pid);
    console.log(`  the launcher's phases, seconds from the click: ${JSON.stringify(watch.at)}; the first new host.json: ${JSON.stringify(watch.served())}`);
    console.log(`  the launcher's last word: ${JSON.stringify(ended)}`);
    // The window the launcher opened again has no debugger port: it is ended, and this run opens its own.
    const reopened = await until(() => { const m = /Genie opened again after the host's update \((\{.*\})\)/.exec(readOr(LAUNCHER_LOG).slice(before.launcher)); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } }, 60_000);
    console.log(`  Genie opened again: ${JSON.stringify(reopened)}`);
    await sleep(4_000);
    await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
    await sleep(2_500);
    shot(`${NAME}-${id}-after-${OS}.png`);
    if (Number.isInteger(reopened?.pid)) { clientPids.add(reopened.pid); endPid(reopened.pid); await until(() => (!alive(reopened.pid) ? true : null), 15_000); }
    await closeWindow();
    return { before, ended, rec, at: watch.at, served: watch.served(), reopened, providers };
}
const lineWith = (lines, re) => lines.find((l) => re.test(l)) ?? null;

async function incident() {
    const id = 'I';
    const checked = await offer(`${id}1`, join(DOWNLOADS, HAVE), [{ track: 'host', build: HAVE }]);
    check(rowOf(checked.value, 'host')?.state === 'ready', `${id}1. the published host ${HAVE} is ready`, checked.reason ?? '');
    const u = await updateHost(`${id}2`, HAVE);
    const said = lifecycle(u.before.lifecycle);
    console.log(said.filter((l) => /startup update|safe mode|host serving|boot step=startup/.test(l)).map((l) => `  | ${l}`).join('\n'));
    const waited = Math.round(((u.at['rolling-back'] ?? u.at['rolled-back'] ?? 0) - (u.at.starting ?? 0)) * 10) / 10;
    check(u.ended?.phase === 'rolled-back', `${id}3. THE INCIDENT: the launcher gave up on ${HAVE} and went back`, JSON.stringify(u.at));
    check(waited >= 55 && waited <= 80, `${id}4. THE INCIDENT: it waited its flat minute`, `${waited} s in "starting"`);
    check(lineWith(said, /startup updates: begin/) !== null && CLI === 'due', `${id}5. THE INCIDENT: the new host was running its startup updates`, lineWith(said, /startup updates: begin/) ?? '');
    const carried = slow.log().filter((d) => d.slowed && d.bytes > 20_000_000);
    check(carried.length > 0, `${id}5b. CONTROL: because a CLI was downloading over the slow line`, JSON.stringify(carried));
    check(u.rec?.build === HAVE_HOST && alive(u.rec?.pid), `${id}6. THE INCIDENT: the host ${HAVE_HOST} runs again`, JSON.stringify(u.rec));
    check(lineWith(said, SAFE) !== null, `${id}7. THE INCIDENT: it came up in safe mode`, lineWith(said, SAFE) ?? '(no such line)');
    check(/Your agents are back/.test(String(u.ended?.said)), `${id}8. THE INCIDENT: the launcher said "Your agents are back"`, String(u.ended?.said));
    const st = state();
    check(st.host?.current === HAVE_HOST && st.host?.previous === HAVE && st.client?.current === HAVE, `${id}9. now the machine is as the owner's: host ${HAVE_HOST} (previous ${HAVE}), client ${HAVE}`, JSON.stringify(st));
    await openWindow('after-incident', HAVE);
    await sleep(30_000);
    const running = [];
    for (const ag of agents) running.push((await agentNow(ag.id)).running);
    const hosted = await hostedNow();
    check(running.every((r) => !r), `${id}10. THE INCIDENT: no agent runs, 30 s after a window opened`, JSON.stringify(running));
    check(!hostedUp(hosted) && kept(hosted)?.state !== 'running' && site(hosted)?.state !== 'running', `${id}11. THE INCIDENT: the kept process and the site are stopped`, JSON.stringify(hosted));
    shot(`${NAME}-incident-safe-mode-${OS}.png`);

    step(`${id}12`, 'what a person does next: the CLIs as they were, safe mode left, everything started again');
    slow?.setRate(0);
    await until(async () => (((await processesNamed('install'))?.filter((p) => /claude|codex/i.test(p.cmd)) ?? []).length === 0 ? true : null), 120_000, 3_000);
    await installClis(`${id}12`);
    check(await act({ kind: 'safeMode.leave' }) === 'ok', `${id}13. safe mode is left`);
    const now = await hostedNow();
    if (kept(now)?.state !== 'running') console.log(`  start the process: ${await act({ kind: 'hosting.startProcess', processId: kept(now)?.id })}`);
    if (site(now)?.state !== 'running') console.log(`  start the site: ${await act({ kind: 'hosting.startSite', siteId: site(now)?.id })}`);
    if (ENGINE && now.engines[0]?.status !== 'running') console.log(`  start the engine: ${await act({ kind: 'services.start', serviceId: now.engines[0]?.id }, 180_000)}`);
    await startAgents(`${id}14`);
    const up = await until(async () => { const r = await hostedNow(); return hostedUp(r) ? r : null; }, 90_000, 2_000);
    check(up !== null, `${id}15. the process, the site${ENGINE ? ' and the engine' : ''} run again`, JSON.stringify(up ?? await hostedNow()));
    await agentsAnswer(`${id}16`, `on the host ${HAVE_HOST}`);
}

async function refused() {
    const id = 'R';
    const before = { pid: hostRecord()?.pid, st: JSON.stringify(state()) };
    const checked = await offer(`${id}1`, CANDIDATE, candidatePackages);
    console.log(`  EXACT ANSWER of launcher.check: ${JSON.stringify(checked.ok ? { ok: true, tracks: checked.value?.tracks } : checked)}`);
    for (const p of candidatePackages) {
        const row = rowOf(checked.value, p.track);
        check(/signature is not Genie's/.test(JSON.stringify(row ?? checked.reason ?? '')), `${id}2. the ${p.track} ${p.build}, not signed by the release key, is refused in words`, String(row?.why ?? checked.reason));
        check(!existsSync(join(CODE_ROOT, p.track, p.build)), `${id}3. and no ${p.track} ${p.build} is on the disk`);
    }
    await wireCall(RUNTIME, 'launcher.trayAct', [{ action: 'updates' }], 15_000);
    await sleep(3_000);
    shot(`${NAME}-refused-${OS}.png`);
    check(JSON.stringify(state()) === before.st && hostRecord()?.pid === before.pid && alive(before.pid), `${id}4. the installed builds and the running host ${before.pid} are as they were`);
    await agentsAnswer(`${id}5`, 'after the refusal');
}

async function upgrade() {
    const id = 'U';
    const from = hostRecord()?.build;
    const keptThen = kept(await hostedNow()) ?? null, keptBefore = keptThen?.pid ?? null, keptLine = commandLine(keptBefore);
    // Every terminal and kept process is one helper program of the host's (Tynn #1303): the ones of the host before.
    const helpersBefore = ((await processesNamed('fancy-pty-helper')) ?? []).map((p) => p.pid);
    check(alive(keptBefore) && helpersBefore.length > 0, `${id}0. CONTROL: the kept process runs, and the host before has terminal helpers`, JSON.stringify({ keptBefore, helpersBefore }));
    const downloaded = slow.log().length;
    const checked = await offer(`${id}1`, CANDIDATE ?? join(DOWNLOADS, HAVE), CANDIDATE ? candidatePackages : [{ track: 'host', build: HAVE }]);
    const row = rowOf(checked.value, 'host');
    if (!check(row?.state === 'ready' && row?.offer?.build === NEW, `${id}1. the host ${NEW} is ready`, checked.reason ?? JSON.stringify(row))) return;
    const u = await updateHost(`${id}2`, NEW);
    check(u.ended?.phase === 'done', `${id}3. the update ended "done", with no rollback`, JSON.stringify({ at: u.at, said: u.ended?.said, steps: u.ended?.steps }));
    check(u.rec?.build === NEW && newHostSince(u.before.host, u.rec, alive) !== null, `${id}4. the host ${NEW} serves`, JSON.stringify(u.rec));
    const waited = Math.round(((u.at.done ?? NaN) - (u.at.starting ?? NaN)) * 10) / 10;
    check(waited < 60, `${id}5. it served within the published launcher's minute`, `${waited} s in "starting"`);
    const st = state();
    check(st.host?.current === NEW && st.host?.previous === from && st.client?.current === NEW, `${id}6. state.json: host ${NEW} (previous ${from}), client ${NEW}`, JSON.stringify(st));
    check(u.providers.every((p) => !alive(p.pid) || !/app-server/.test(commandLine(p.pid))), `${id}7. every Codex process of the host before is gone`);

    await openWindow('after-upgrade', NEW);
    check(executableOf(session.app.pid).toLowerCase().includes(join('client', NEW).toLowerCase()), `${id}10. the window is the installed client ${NEW}`, executableOf(session.app.pid));
    await sleep(3_000);
    // What a person sees while the CLIs update: the window is there, and the agents wait for their tool.
    shot(`${NAME}-while-tools-update-${OS}.png`);
    const runningThen = [];
    for (const ag of agents) runningThen.push((await agentNow(ag.id)).running);
    console.log(`  agents running when Genie opened: ${JSON.stringify(runningThen)}; the updates over: ${lineWith(lifecycle(u.before.lifecycle), /startup updates: (done|time limit)/) !== null}`);

    step(`${id}8`, 'the start\'s CLI updates end (≤ 600 s)');
    const over = await until(() => lineWith(lifecycle(u.before.lifecycle), /startup updates: (done|time limit|stopped)/), 600_000, 2_000);
    const said = lifecycle(u.before.lifecycle);
    console.log(said.filter((l) => /startup update|safe mode|host serving|restore|held|hold/.test(l)).map((l) => `  | ${l}`).join('\n'));
    check(over !== null, `${id}8. the updates came to an end`, over ?? '');
    check(lineWith(said, SAFE) === null, `${id}9. the host is not in safe mode`, lineWith(said, SAFE) ?? '');

    for (const ag of agents) {
        const back = await until(async () => ((await agentNow(ag.id)).running ? true : null), 180_000, 2_000);
        check(back === true, `${id}11. ${ag.name} runs again by itself`);
    }
    await agentsAnswer(`${id}12`, `on the host ${NEW}`);
    const hosted = await until(async () => { const r = await hostedNow(); return hostedUp(r) ? r : null; }, 90_000, 2_000) ?? await hostedNow();
    check(newRunSince(keptThen, kept(hosted)) !== null && alive(kept(hosted).pid), `${id}13. the kept process runs again`, JSON.stringify(hosted.processes));
    const helpersNow = (await processesNamed('fancy-pty-helper')) ?? [], treeNow = parents(), host = hostRecord()?.pid;
    // A number is given out again: another program under it is not the process of before. A line that could not be read counts as still there.
    const lineNow = commandLine(keptBefore), another = !lineNow.startsWith('(unread') && lineNow !== keptLine;
    check(!alive(keptBefore) || another || kept(hosted)?.pid === keptBefore, `${id}13b. and the one of the host before has ended`, String(keptBefore));
    check(helpersNow.length > 0 && helpersNow.every((p) => descends(p.pid, host, treeNow)), `${id}13c. every terminal helper is the new host's: none was left behind`, JSON.stringify({ host, helpersBefore, helpersNow }));
    check(site(hosted)?.state === 'running', `${id}14. the site runs again`, JSON.stringify(hosted.sites));
    if (ENGINE) check(hosted.engines[0]?.status === 'running', `${id}15. the engine runs`, JSON.stringify(hosted.engines));
    shot(`${NAME}-upgraded-window-${OS}.png`);
    const last = (await updatesNow())?.hostUpdate;
    check(last?.phase === 'done' && !/went back/.test(String(last?.said)), `${id}16. the old launcher's screen says the update is done, and nothing false`, JSON.stringify(last));
    const versions = cliVersions();
    console.log(`  CLI VERSIONS AFTER: ${JSON.stringify(versions)}; the registry's newest ${JSON.stringify(LATEST)}`);
    check(versions.claude === LATEST.claude, `${id}17. Claude Code is the newest`, JSON.stringify(versions));
    // Since Tynn #1155 a host runs and updates the copy in the vendor's own place and leaves every other copy alone.
    check(versions.codexStandalone === LATEST.codex, `${id}18. the Codex in its vendor's place is the newest`, JSON.stringify(versions));
    check(versions.codexNpm === (CLI === 'due' ? OLD_CODEX : null), `${id}18b. the person's own npm copy is left as it was`, JSON.stringify(versions));
    const tree = parents();
    const ran = [];
    for (const p of ((await processesNamed('app-server')) ?? []).filter((q) => descends(q.pid, hostRecord()?.pid, tree))) ran.push(executableOf(p.pid));
    const programs = [...new Set(ran)].map((file) => ({ file, version: versionOf(file) }));
    check(ran.length >= AGENTS && programs.every((q) => q.version === LATEST.codex && !/node_modules/.test(q.file)), `${id}18c. every agent runs that newest Codex, and none the npm copy`, JSON.stringify({ processes: ran.length, programs }));
    if (CLI === 'due') {
        const downloads = slow.log().slice(downloaded).filter((d) => d.slowed && d.bytes > 20_000_000);
        check(downloads.length >= 2, `${id}19. CONTROL: the slow line carried both CLIs' downloads`, JSON.stringify(downloads));
    }
}

// ================================================================================================================ run
try {
    PORT = await freePort(PORT, 'debugger', '0.3');
    slow = await startSlowDownloads();
    model = await startStandinModel();
    feed = await startFeed();

    step('1', `the launcher: ${STANDIN ? `a STAND-IN (${LAUNCHER_ARG}), not the published binary` : `the published ${HAVE}`}`);
    const unpacked = join(HOME, 'launcher-unpacked');
    mkdirSync(unpacked, { recursive: true });
    const program = join(unpacked, WIN ? 'Genie.exe' : 'genie');
    // Windows' own tar reads a zip; Git's, first on some PATHs, does not.
    if (STANDIN) copyFileSync(resolve(LAUNCHER_ARG), program);
    else execFileSync(WIN ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', join(DOWNLOADS, HAVE, `launcher-${HAVE}-${PLATFORM}-${ARCH}.${EXT}`), '-C', unpacked], { timeout: 120_000 });
    if (!WIN) chmodSync(program, 0o755);
    const said = spawnSync(program, ['version'], { encoding: 'utf8', timeout: SYNC_MS, windowsHide: true });
    check(String(said.stdout ?? '').trim() === HAVE, `1. the ${STANDIN ? 'stand-in ' : ''}launcher says it is ${HAVE}`, String(said.stdout ?? '').trim());

    step('2', `it installs the client, the host and the browser ${HAVE_HOST}`);
    const from = join(HOME, 'install-from');
    mkdirSync(from, { recursive: true });
    for (const f of readdirSync(join(DOWNLOADS, HAVE_HOST))) copyFileSync(join(DOWNLOADS, HAVE_HOST, f), join(from, f));
    if (!WIN) {
        // Linux keeps the launcher as a package beside the others: the published one, or the stand-in packed as one.
        if (STANDIN) {
            const packed = await packTrack({ from: unpacked, out: from, track: 'launcher', build: HAVE, channel: 'stable', platform: PLATFORM, arch: ARCH, minLauncher: null, notes: 'The stand-in launcher.' });
            writeFileSync(`${packed.manifest}.sig`, signManifestBytes(readFileSync(packed.manifest), readFileSync(join('ci-out', 'setup', 'THROWAWAY-manifest-signing-key.pem'), 'utf8')));
        } else for (const f of readdirSync(join(DOWNLOADS, HAVE)).filter((n) => n.startsWith('launcher-'))) copyFileSync(join(DOWNLOADS, HAVE, f), join(from, f));
    } else {
        // The code root is the user's only, as %LOCALAPPDATA% gives a real one (launcher-updates-row.mjs, the same step).
        mkdirSync(CODE_ROOT, { recursive: true });
        const me = (spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: SYNC_MS }).stdout ?? '').trim().split(',').pop()?.replace(/"/g, '') ?? '';
        if (!/^S-1-5-/.test(me)) await stop(`this user's SID could not be read (${me})`);
        spawnSync('icacls', [CODE_ROOT, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`, '/grant:r', '*S-1-5-18:(OI)(CI)F'], { encoding: 'utf8', timeout: SYNC_MS });
    }
    const installed = spawnSync(program, ['install', '--from', from, '--profile', 'both', '--channel', 'stable', '--yes'], { encoding: 'utf8', timeout: 600_000, windowsHide: true });
    console.log(`  ${`${installed.stdout ?? ''}${installed.stderr ?? ''}`.trim().split(/\r?\n/).join(' | ')}`);
    if (installed.status !== 0) await stop(`the install failed (exit ${installed.status})`);
    rmSync(from, { recursive: true, force: true });
    if (WIN) { LAUNCHER = join(process.env.LOCALAPPDATA, 'Programs', 'Genie', 'Genie.exe'); mkdirSync(dirname(LAUNCHER), { recursive: true }); copyFileSync(program, LAUNCHER); }
    else LAUNCHER = join(HOME, '.local', 'bin', 'genie');

    step('3', 'the launcher runs, told where its feed is, and starts the host (no CLI is installed yet, so none is due)');
    windowsProxy(`127.0.0.1:${slow.port}`);
    const log = openSync(LAUNCHER_LOG, 'a');
    // HTTPS_PROXY reaches the host and its installers through the launcher, as a person's own environment would.
    const env = { ...process.env, GENIE_LAUNCHER_FEED: feed.url, GENIE_LAUNCHER_AUTO_CHECK: '0', GENIE_LAUNCHER_TRAY_PROBE: '1', HTTPS_PROXY: slow.url, https_proxy: slow.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
    const child = spawn(LAUNCHER, ['serve'], { detached: !WIN, stdio: ['ignore', log, log], windowsHide: false, env });
    if (Number.isInteger(child.pid)) launcherPids.add(child.pid);
    child.unref();
    if (!await until(() => (alive(launcherPid()) ? true : null), 30_000)) await stop(`the launcher did not start: ${readOr(LAUNCHER_LOG).slice(-400)}`);
    const first = await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    if (Number.isInteger(first.value?.pid)) hostPids.add(first.value.pid);
    if (!first.ok || first.value?.build !== HAVE_HOST) await stop(`the host ${HAVE_HOST} did not start: ${first.reason ?? JSON.stringify(first.value)}`);

    step('4', `the client and the browser ${HAVE}, from the feed`);
    await offer('4', join(DOWNLOADS, HAVE), [{ track: 'client', build: HAVE }, { track: 'browser', build: HAVE }]);
    for (const track of ['client', 'browser']) { const r = await wireCall(RUNTIME, 'launcher.apply', [{ track }], 60_000); check(r.ok && r.value?.build === HAVE, `4. the ${track} ${HAVE} is applied`, r.reason ?? ''); }
    const st = state();
    check(st.host?.current === HAVE_HOST && st.client?.current === HAVE && st.browser?.current === HAVE, `4a. installed: host ${HAVE_HOST}, client and browser ${HAVE}, launcher ${HAVE}`, JSON.stringify(st));

    step('5', 'the CLIs, by their vendors\' installers');
    await installClis('5');

    step('6', 'a window, three agents on the real Codex, a kept process, a site and, with Docker, an engine');
    await openWindow('first', HAVE);
    const w = await page(() => window.genieTest.snapshot().then((s) => ({ id: s.workspaces[0].id, path: s.workspaces[0].path })), []);
    const folder = join(w.path, 'repos', 'row-site');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.html'), 'the row site');
    writeFileSync(join(folder, 'keep.cjs'), 'setInterval(() => {}, 1000);\n');
    const docker = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    ENGINE = docker.status === 0 && /\d/.test(String(docker.stdout));
    console.log(`  Docker: ${ENGINE ? `server ${String(docker.stdout).trim()}` : `NO ENGINE on this machine (${String(docker.stderr || docker.error?.message || '').trim().slice(0, 160)}): no service engine is part of this run`}`);
    console.log(`  process: ${await act({ kind: 'hosting.createProcess', workspaceId: w.id, workspacePath: w.path, name: KEPT, command: 'node repos/row-site/keep.cjs', restart: 'on-failure' })}`);
    console.log(`  site: ${await act({ kind: 'hosting.createSite', workspaceId: w.id, repoPath: folder, form: { name: SITE, mode: 'static', devServer: null, hostPort: null, root: '.', spa: false } })}`);
    for (const kind of ['container', 'volume']) dockerBefore[kind] = dockerHas(kind);
    if (ENGINE) console.log(`  engine: ${await act({ kind: 'services.create', form: { workspaceId: w.id, engine: 'redis', major: '8', scope: 'dedicated' }, consent: true }, 300_000)}`);
    for (let i = 1; i <= AGENTS; i++) {
        const name = `real-${i}-${process.pid}`;
        const added = await page((ws, n) => (window.genieTest ?? window.genie).addAgent(ws, { name: n, purpose: 'Answers for the published-programs row.', provider: 'codex' }), [w.id, name]);
        if (check(added?.ok === true, `6. the agent ${name} is added`, added?.reason ?? '')) agents.push({ id: added.id, name });
    }
    await startAgents('6a');
    await agentsAnswer('6b', `on the host ${HAVE_HOST}`);
    const up = await until(async () => { const r = await hostedNow(); return hostedUp(r) ? r : null; }, 90_000, 2_000);
    check(up !== null, `6c. CONTROL: the kept process, the site${ENGINE ? ' and the engine' : ''} run`, JSON.stringify(up ?? await hostedNow()));
    shot(`${NAME}-before-${OS}.png`);

    for (const phase of PHASES) {
        if (run.failures.length > 0) { console.log(`  the phase ${phase} is not run: a check before it failed`); check(false, `the phase ${phase} was not run`); continue; }
        console.log(`\n================ ${phase} (launcher: ${STANDIN ? 'STAND-IN' : 'published'})`);
        await { incident, refused, upgrade }[phase]();
    }
} catch (error) {
    check(false, `the run stopped in step ${run.current}`, String(error?.stack ?? error).slice(0, 800));
    shot(`${NAME}-stopped-${OS}.png`);
}
await cleanup('done');
finish();
