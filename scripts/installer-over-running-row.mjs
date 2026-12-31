#!/usr/bin/env node
/**
 * THE DOWNLOADED INSTALLER OVER A GENIE THAT IS THERE (Tynn #1532), in a test VM only. The version before is the published
 * one: 2.0.0-beta.70's own installer (Windows) or AppImage (Linux) puts it there, so its folder, uninstaller, shortcuts
 * and registry entries are what a person has. The installer that comes over it is the one this tree builds.
 *
 *   node scripts/installer-over-running-row.mjs --cases <a,b,...>
 *
 * A STAND-IN LAUNCHER: the published launcher rightly refuses packages Genie's release key did not sign, and this run's are
 * signed with a throwaway key. So after the published install its program is replaced by the same source at the same tag,
 * unmodified, built here to trust that key as well (release/standin; scripts/ci/standin-launcher.mjs). The
 * client, the browser and the host are the published ones.
 *
 * EVERY CASE starts anew: nothing of Genie, the version before installed, its launcher and host running, two agents
 * streaming, their channel "dev" (so that an update that changes it is seen). The cases:
 *   person       Genie's window open, started as by a double click: the question first, nothing changed on disk while it is asked; Update; it
 *                says that it works, then that it is done. Launcher, client, browser and host are the new ones, each agent
 *                came back once, the programs folder is whole, nothing of the person's is lost, the channel is kept.
 *   cancel       Cancel at the question: not a file of the programs changed, the same launcher, host and providers.
 *   silent       (Windows) /S: the same end as `person`, exit 0, no window.
 *   same         (Windows) the version that is there: it says so and opens Genie. Nothing changed. On Linux `person` starts the
 *                AppImage once more at its end: it opens Genie at once, since the AppImage a person downloaded is what many
 *                of them start Genie with, long after it has updated itself.
 *   older        an older package than what is there: refused with why, nothing changed. Silent on Windows: not exit 0. On
 *                Linux Genie is opened at once, as for the same one, and its log says why nothing was installed.
 *   On Linux an AppImage started with an address (genie://) or another word hands it to the Genie that is there, whether what
 *   it carries is newer (`cancel`), the same (`person`) or older (`older`).
 *   foreign      packages another key signed: refused with why, nothing changed.
 *   swapped      a file of the new host changed between the installer's check and the update: that build is refused by the
 *                launcher that runs; the host of before goes on.
 *   killed       the installer and all it started ended while it unpacks: the Genie of before runs, and starts again.
 *   damaged      (Windows) uninstaller, licences and the Apps entry gone, as an earlier installer left them after Cancel:
 *                a newer installer updates, and the folder is whole.
 *   damaged-same (Windows) the same folder and the version that is there: whole again, nothing restarted.
 *   closed       Genie not running: it ends at the new version, and nothing runs that did not.
 *   started      Genie not running, and started while the installer unpacks: that Genie does the update, its agents are kept.
 *   started-late the same, started when all is unpacked: whichever of the two comes first, one version is here and runs.
 *   one-drive    (Windows) `person` with TEMP on Genie's own drive, as most people have it.
 *
 * WHAT THE PERSON SEES is photographed, one state per picture: over-<case>-<state>-<os>.png.
 * Needs: package-tracks, the stand-in, a desktop session. Exit: 0 every check passed; 1 a check failed; 2 cannot run here.
 */
import {
    OS, SYNC_MS, WIN, alive, check, executableOf, openClient, pressKey, processesNamed, quietDesktop, readJson, readOr, refuse, run, shot, since,
    sleep, step, testMachineOrRefuse, ticksOf, until, wireCall, wireHello,
} from './launcher-row-lib.mjs';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { newHostSince } from './host-record.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { signManifestBytes } from './sign-manifest.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CASES = ['person', 'cancel', 'silent', 'same', 'older', 'foreign', 'swapped', 'killed', 'damaged', 'damaged-same', 'closed', 'started', 'started-late', 'one-drive'];
const WINDOWS_ONLY = ['silent', 'same', 'damaged', 'damaged-same', 'one-drive'];
const at = process.argv.indexOf('--cases');
const asked = at > 0 ? String(process.argv[at + 1]).split(',').filter(Boolean) : [];
run.name = 'installer-over-running';
run.out = resolve(process.env.OVER_ROW_OUT ?? join('ci-out', 'installer-over-running'));
if (!asked.length || asked.some((c) => !CASES.includes(c))) refuse(`usage: --cases ${CASES.join(',')}`);
if (!WIN && asked.some((c) => WINDOWS_ONLY.includes(c))) refuse(`${WINDOWS_ONLY.join(', ')} are of Windows`);
testMachineOrRefuse('LAUNCHER_ROW_ALLOW');
mkdirSync(run.out, { recursive: true });

const BEFORE = '2026.12.29-1';
const RELEASE = '2.0.0-beta.70';
const AGENTS = 2;
const HOME = homedir();
const LOCAL = process.env.LOCALAPPDATA ?? join(HOME, 'AppData', 'Local');
const GHOME = join(HOME, '.genie');
const RUNTIME = join(GHOME, 'runtime');
const CODE = WIN ? join(LOCAL, 'Genie') : join(process.env.XDG_DATA_HOME || join(HOME, '.local', 'share'), 'genie');
const FOLDER = join(LOCAL, 'Programs', 'Genie');
const EXE = WIN ? join(FOLDER, 'Genie.exe') : join(HOME, '.local', 'bin', 'genie');
const UNINSTALL_KEY_ROOT = 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall';
const SETUP = resolve(process.env.LAUNCHER_ROW_KEY_DIR ?? join('ci-out', 'setup'));
const STANDIN = resolve('release', 'standin', WIN ? 'Genie.exe' : 'genie');
const PACKAGES = resolve('release', 'tracks', 'packages');
const NEW = readOr(join('release', 'tracks', 'build.txt')).trim();
/** The release this tree is of, and how the two are named to a person: by release, with the build beside it when that is the same. */
const NEW_RELEASE = String(readJson(resolve('package.json'))?.version);
const HERE = NEW_RELEASE === RELEASE ? `${RELEASE} (${BEFORE})` : RELEASE;
const COMES = NEW_RELEASE === RELEASE ? `${NEW_RELEASE} (${NEW})` : NEW_RELEASE;
const NEWER_RELEASE = '2.9.0';
const NEW_LAUNCHER = resolve('native', 'launcher', 'target-l3', 'release', WIN ? 'genie.exe' : 'genie');
const CACHE = resolve('release', 'published');
const INSTALLER_LOG = join(GHOME, 'logs', 'installer.log');
const TICKER = join(tmpdir(), 'genie-stub-codex-ticker');
const STUB = resolve('scripts', 'stub-codex.mjs');
const DEBUG_PORT = 9486;
const DEADLINE = Number(process.env.OVER_ROW_DEADLINE_MS ?? 2_700_000);
let port = Number(process.env.CDP_PORT ?? 9470);
if (!NEW || !existsSync(NEW_LAUNCHER)) refuse('nothing was packaged per track (release/tracks, target-l3): see the package-tracks row');
if (!existsSync(STANDIN)) refuse(`no stand-in launcher at ${STANDIN}: see scripts/ci/standin-launcher.mjs`);
setTimeout(() => { check(false, `WATCHDOG: the row passed ${DEADLINE / 1000} s`, `stuck in step ${run.current}`); finish(); }, DEADLINE).unref();

// ---------------------------------------------------------------- small readers
const sh = (file, args, opts = {}) => spawnSync(file, args, { encoding: 'utf8', timeout: SYNC_MS * 8, windowsHide: true, ...opts });
const ps = (text, ms = 60_000) => (sh('powershell', ['-NoProfile', '-NonInteractive', '-Command', text], { timeout: ms }).stdout ?? '').trim();
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const tracks = () => readJson(join(CODE, 'state.json'))?.tracks ?? {};
const builds = () => Object.fromEntries(['launcher', 'client', 'browser', 'host'].map((t) => [t, tracks()[t]?.current ?? null]));
const hostRecord = () => readJson(join(RUNTIME, 'host.json'));
const launcherPid = () => readJson(join(RUNTIME, 'launcher.json'))?.pid ?? null;
const programBuild = () => (existsSync(EXE) ? (sh(EXE, ['version'], { timeout: 20_000 }).stdout ?? '').trim() : '(not there)');
const providers = async () => (await processesNamed('stub-codex.mjs') ?? []).map((p) => p.key).sort();
/** Genie's own processes, each with its start: Windows gives the number of one that ended to the next, so a number alone does not say which it is. */
async function genies() {
    for (let i = 0; i < 3; i++) { const seen = await processesNamed('enie'); if (seen) return seen; }
    throw new Error("Genie's processes could not be read");
}
const keysOf = async (...pids) => (await genies()).filter((p) => pids.includes(p.pid)).map((p) => p.key);
/** Those of `was` that still run, and any host of the version before, in words. */
const ofBefore = async (was) => (await genies()).filter((p) => was.keys.includes(p.key) || p.cmd.includes(join(CODE, 'host', BEFORE))).map((p) => `${p.key} ${p.cmd.slice(0, 160)}`);
const picture = (what) => { if (!WIN) quietDesktop(); return shot(`over-${CASE}-${what}-${OS}.png`); };
let CASE = '';

/** Every file under `dir`, with its size and content: what "nothing changed on disk" is held to. */
function tree(dir, skip = () => false) {
    const out = {};
    const walk = (d, rel) => {
        for (const e of existsSync(d) ? readdirSync(d, { withFileTypes: true }) : []) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (skip(r)) continue;
            if (e.isDirectory()) walk(join(d, e.name), r);
            else if (e.isFile()) { const f = join(d, e.name); const s = statSync(f); out[r] = s.size > 4_000_000 ? `${s.size}@${s.mtimeMs}` : `${s.size} ${sha(f)}`; }
        }
    };
    walk(dir, '');
    return out;
}
/** The programs: the installer's folder and the launcher's builds. The launcher's own scratch is not one of them. */
const programs = () => ({ folder: WIN ? tree(FOLDER) : {}, code: tree(CODE, (r) => /^(downloads|state\.lock)/.test(r)) });
function difference(a, b) {
    const said = [];
    for (const part of Object.keys(a)) for (const f of new Set([...Object.keys(a[part]), ...Object.keys(b[part])])) if (a[part][f] !== b[part][f]) said.push(`${part}/${f} ${!(f in b[part]) ? 'gone' : !(f in a[part]) ? 'new' : 'changed'}`);
    return said;
}
/** What is the person's: agents, settings, workspaces. */
const PERSONS = ['agents.json', 'settings.json', 'workspaces.json'];
const mine = () => {
    const ids = (file) => { const v = readJson(join(RUNTIME, file)); const list = Array.isArray(v) ? v : Object.values(v ?? {}).find(Array.isArray) ?? []; return list.map((x) => x?.id).filter(Boolean).sort(); };
    return { agents: ids('agents.json'), workspaces: ids('workspaces.json'), settings: readOr(join(RUNTIME, 'settings.json')) };
};
const appsEntry = () => (WIN ? ps(`Get-ChildItem '${UNINSTALL_KEY_ROOT}' | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.UninstallString -like '*Programs*Genie*' } | ForEach-Object { "$($_.DisplayVersion)|$($_.UninstallString)" }`) : '');
const FOLDER_FILES = ['Genie.exe', 'Uninstall Genie.exe', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES'];
function folderWhole(id) {
    if (!WIN) return;
    const missing = FOLDER_FILES.filter((f) => !existsSync(join(FOLDER, f)));
    check(missing.length === 0, `${id}. the programs folder is whole, its uninstaller and licences included`, missing.length ? `missing: ${missing.join(', ')}` : '');
    check(!existsSync(join(FOLDER, 'packages')), `${id}. no packages were left behind in it`);
    const entry = appsEntry();
    check(/\|.*Uninstall Genie\.exe/.test(entry), `${id}. Windows' list of apps still has Genie, with its uninstaller`, entry || 'no entry');
}

// ---------------------------------------------------------------- the version before, as a person has it
const PROGRAMS_OF_GENIE = WIN ? ['Genie.exe', 'genie-host', 'genie-client', 'launcher-setup', 'stub-codex.mjs'] : [`${CODE}/`, '/tmp/.mount_', 'stub-codex.mjs', '/.local/bin/genie', 'Genie-over'];
async function endAll() {
    for (let round = 0; round < 2; round++) {
        for (const needle of PROGRAMS_OF_GENIE) for (const p of await processesNamed(needle) ?? []) {
            if (p.pid === process.pid) continue;
            try { if (WIN) sh('taskkill', ['/F', '/T', '/PID', String(p.pid)]); else process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
        }
        await sleep(1_500);
    }
}
async function nothingThere() {
    step(`${CASE}.0`, 'a clean start: every Genie process ended, the programs, the data root and the entries gone');
    await endAll();
    if (WIN) ps(`Get-ChildItem '${UNINSTALL_KEY_ROOT}' | Where-Object { (Get-ItemProperty $_.PSPath).UninstallString -like '*Programs*Genie*' } | Remove-Item -Recurse -Force; Remove-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Run' -Name Genie -ErrorAction SilentlyContinue`);
    else for (const f of [EXE, join(HOME, '.local', 'share', 'applications', 'genie.desktop')]) rmSync(f, { force: true });
    for (const dir of [GHOME, CODE, ...(WIN ? [FOLDER] : [])]) rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 1_000 });
    if (existsSync(CODE) || existsSync(GHOME)) throw new Error('what was there before could not be removed');
}
async function publishedInstaller() {
    const name = WIN ? `Genie-${RELEASE}-setup.exe` : `Genie-${RELEASE}.AppImage`;
    const file = join(CACHE, name);
    if (existsSync(file)) return file;
    mkdirSync(CACHE, { recursive: true });
    const base = `https://github.com/Renaissance-Analytics/genie/releases/download/v${RELEASE}`;
    const get = async (n) => { const r = await fetch(`${base}/${n}`, { signal: AbortSignal.timeout(600_000) }); if (!r.ok) refuse(`${base}/${n} answered ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
    const bytes = await get(name);
    const wanted = /sha512: (\S+)/.exec((await get(WIN ? 'latest.yml' : 'latest-linux.yml')).toString('utf8'))?.[1];
    if (createHash('sha512').update(bytes).digest('base64') !== wanted) refuse(`${name} is not the file its release names`);
    writeFileSync(`${file}.part`, bytes, { mode: 0o755 });
    renameSync(`${file}.part`, file);
    console.log(`  downloaded ${name}, ${bytes.length} bytes, the sha512 its release names`);
    return file;
}
const people = [];
/** The agents of this case: `{id, name, key}`, the provider's key being its pid and start. */
let agents = [];
let session = null;
const launcherEnv = () => ({ ...process.env, GENIE_LAUNCHER_AUTO_CHECK: '0', GENIE2_CODEX_BINARY: STUB });
function serve() {
    mkdirSync(join(GHOME, 'logs'), { recursive: true });
    const log = openSync(join(GHOME, 'logs', 'row-launcher.log'), 'a');
    spawn(EXE, ['serve'], { detached: true, stdio: ['ignore', log, log], windowsHide: true, env: launcherEnv() }).unref();
}
/** Linux: an AppImage mounts itself with FUSE 2, which this image has not; installed as a person does who opens one. */
function needFuse() {
    const there = () => /libfuse[.]so[.]2/.test(sh('ldconfig', ['-p']).stdout ?? '');
    if (WIN || there()) return;
    const r = sh('sudo', ['-n', 'pacman', '-Sy', '--needed', '--noconfirm', 'fuse2'], { timeout: 300_000 });
    if (!there()) refuse(`FUSE 2 could not be installed, and no AppImage starts without it: ${String(r.stderr).slice(-300)}`);
}
async function installBefore() {
    needFuse();
    const file = await publishedInstaller();
    step(`${CASE}.1`, `the published ${RELEASE} (${BEFORE}) installed, its launcher then the stand-in`);
    if (WIN) {
        const r = sh(file, ['/S'], { timeout: 600_000 });
        if (r.status !== 0) throw new Error(`the published installer ended with ${r.status}`);
    } else {
        chmodSync(file, 0o755);
        const r = sh(file, [], { timeout: 300_000, env: { ...process.env, APPIMAGE_SILENT_INSTALL: 'true', GENIE_LAUNCHER_AUTO_CHECK: '0' } });
        const there = await until(() => builds().host === BEFORE && builds().launcher === BEFORE, 180_000, 1_000);
        if (!there) throw new Error(`the published AppImage did not install (exit ${r.status}): ${String(r.stderr).slice(0, 300)}`);
        await sleep(3_000);
    }
    await endAll();
    const program = WIN ? EXE : join(CODE, 'launcher', BEFORE, 'genie');
    const published = sha(program);
    copyFileSync(STANDIN, program);
    if (!WIN) chmodSync(program, 0o755);
    if (sha(program) === published) throw new Error('the stand-in is the published program');
    if (programBuild() !== BEFORE) throw new Error(`the stand-in says ${programBuild()}, not ${BEFORE}`);
    // The data the first start made is not this case's: seeded anew.
    rmSync(GHOME, { recursive: true, force: true, maxRetries: 8, retryDelay: 1_000 });
    const ws = join(tmpdir(), 'over-workspace');
    rmSync(ws, { recursive: true, force: true });
    mkdirSync(ws, { recursive: true });
    const seeded = sh(process.execPath, [resolve('scripts', 'smoke-seed.mjs')], { cwd: ws });
    if (seeded.status !== 0) throw new Error(`the seed failed: ${seeded.stderr}`);
    // The channel a person can choose, so that one an update puts back to stable is seen.
    const st = readJson(join(CODE, 'state.json'));
    for (const t of Object.values(st.tracks)) t.channel = 'dev';
    writeFileSync(join(CODE, 'state.json'), JSON.stringify(st, null, 2));
}
/** A function run in Genie's page, the values as its arguments. */
async function inGenie(s, ms, fn, ...args) {
    const f = await callFunction((method, params) => s.cdp.send(method, params, ms), fn, args);
    if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
    return f.result.result.value;
}
const runs = (s, agent, ms) => inGenie(s, ms, (id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), agent);
async function atWork() {
    step(`${CASE}.2`, `its launcher and host running, ${AGENTS} agents streaming`);
    writeFileSync(TICKER, String(process.pid));
    serve();
    if (!await until(async () => (await wireHello(RUNTIME, 3_000)).ok, 60_000)) throw new Error('the launcher of before did not answer');
    const ensured = await wireCall(RUNTIME, 'launcher.ensureHost', [], 120_000);
    if (!ensured.ok || ensured.value?.build !== BEFORE) throw new Error(`the host of before did not start: ${JSON.stringify(ensured)}`);
    session = await window_(BEFORE, 'before');
    const id = await session.cdp.evaluate('window.genieTest.snapshot().then((s) => s.workspaces[0].id)', 20_000);
    agents = [];
    for (let i = 1; i <= AGENTS; i++) {
        const added = await inGenie(session, 30_000, (at, name) => (window.genieTest ?? window.genie).addAgent(at, { name, purpose: 'Streams ticks.', provider: 'codex' }), id, `over-${i}`);
        if (added?.ok !== true) throw new Error(`agent ${i} was not added: ${JSON.stringify(added)}`);
        await inGenie(session, 15_000, (a) => { void window.genieTest.agents.restart(a, 'graceful'); }, added.id);
        if (!await until(() => runs(session, added.id, 5_000), 40_000)) throw new Error(`agent ${i} did not start`);
        await inGenie(session, 15_000, (a) => (window.genieTest ?? window.genie).prompt(a, 'Stream ticks until stopped.'), added.id);
        agents.push({ id: added.id, name: `over-${i}` });
    }
    for (const a of agents) if (!await until(async () => (await ticksOf(session.cdp, a.id)).max >= 4, 40_000)) throw new Error(`${a.name} does not stream`);
    const was = { launcher: launcherPid(), host: hostRecord()?.pid, hostRun: hostRecord(), providers: await providers(), mine: mine(), programs: programs() };
    was.keys = await keysOf(was.launcher, was.host);
    check(was.keys.length === 2, `${CASE}.2 CONTROL: launcher and host are known by number and start`, was.keys.join(' '));
    check(alive(was.launcher) && alive(was.host) && was.providers.length === AGENTS, `${CASE}.2 CONTROL: a live launcher and host, ${AGENTS} agents each with its own provider`, `launcher ${was.launcher}, host ${was.host}, providers ${was.providers.join(' ')}`);
    check(was.mine.agents.length >= AGENTS && was.mine.workspaces.length > 0, `${CASE}.2 CONTROL: the person's agents and workspaces are read`, JSON.stringify(was.mine).slice(0, 200));
    return was;
}
async function window_(build, label) {
    const s = await openClient({ label: `${CASE}-${label}`, id: `${CASE}.w`, port: port++, launcherExe: EXE, hostBuild: hostRecord()?.build ?? build, program: join(CODE, 'client', build, WIN ? 'genie-client.exe' : 'genie-client') });
    people.push(s);
    await closeWhatsNew((x) => s.cdp.evaluate(x));
    await waitForPageProbe(s.cdp);
    return s;
}
async function closeWindow(s) {
    s?.cdp?.close();
    s?.app.kill();
    await sleep(2_500);
}

// ---------------------------------------------------------------- the installer of this tree
/** The installer this run comes over with: `NEW`'s, or one whose packages another key signed. */
function installerOf(kind) {
    const file = resolve('release', 'over', WIN ? `Genie-over-${kind}-launcher-setup.exe` : `Genie-over-${kind}.AppImage`);
    if (existsSync(file)) return file;
    step(`${CASE}.i`, `this tree's installer, ${kind === 'foreign' ? 'its packages signed with a key nobody trusts' : 'as it is built'}`);
    mkdirSync(resolve('release', 'over'), { recursive: true });
    let from = PACKAGES;
    if (kind === 'foreign') {
        from = resolve('release', 'over', 'foreign-packages');
        mkdirSync(from, { recursive: true });
        const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
        for (const f of readdirSync(PACKAGES)) {
            if (f.endsWith('.manifest.json.sig')) writeFileSync(join(from, f), signManifestBytes(readFileSync(join(PACKAGES, f.slice(0, -4))), pem));
            else copyFileSync(join(PACKAGES, f), join(from, f));
        }
    }
    // As a release builds what a person downloads: the bridge (scripts/build-track-packages.mjs), under a version of its own.
    const r = spawnSync(process.execPath, ['scripts/build-track-packages.mjs', 'bridge', '--version', '2.0.0', '--launcher', NEW_LAUNCHER, '--from', from], { stdio: 'inherit', timeout: 600_000, windowsHide: true });
    if (r.status !== 0) throw new Error(`the installer was not built (exit ${r.status})`);
    const out = resolve('release', 'tracks', 'bridge');
    const made = readdirSync(out).find((f) => (WIN ? /-setup\.exe$/ : /\.AppImage$/).test(f));
    if (!made) throw new Error(`no installer in ${out}`);
    renameSync(join(out, made), file);
    if (!WIN) chmodSync(file, 0o755);
    return file;
}
/** What the installer said, from where this case began. */
let logFrom = 0;
const saidLog = () => readOr(INSTALLER_LOG).slice(logFrom);
const saidLine = (re) => saidLog().split(/\r?\n/).find((l) => re.test(l)) ?? null;
/** Started as a person starts it: the shell opens the file. `ended` is null while it runs. */
function start(file, args = [], env = {}) {
    logFrom = readOr(INSTALLER_LOG).length;
    const log = openSync(join(run.out, `installer-${CASE}.log`), 'a');
    const child = spawn(file, args, { detached: !WIN, stdio: ['ignore', log, log], windowsHide: false, env: { ...launcherEnv(), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DEBUG_PORT}`, ...env } });
    const it = { pid: child.pid, ended: null };
    child.once('exit', (code) => { it.ended = code ?? -1; });
    child.once('error', (e) => { it.ended = String(e.message); });
    return it;
}
/** The installer's window: on Windows by its page, on Linux by the keyboard and what it says. */
async function pageOf() {
    try { return (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`, { signal: AbortSignal.timeout(3_000) })).json()).find((t) => t.type === 'page' && /Update Genie/.test(t.title ?? '')) ?? null; } catch { return null; }
}
/** One debugger call to the installer's page; null when there is no page or no answer. */
async function toPage(method, params) {
    const page = await pageOf();
    if (!page) return null;
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    try {
        return await new Promise((done, failed) => {
            const t = setTimeout(() => failed(new Error('no answer')), 8_000);
            ws.onerror = () => { clearTimeout(t); failed(new Error('no debugger')); };
            ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
            ws.onmessage = (m) => { const v = JSON.parse(String(m.data)); if (v.id === 1) { clearTimeout(t); done(v.result ?? null); } };
        });
    } catch { return null; } finally { ws.close(); }
}
const inPage = async (expression) => (await toPage('Runtime.evaluate', { expression, returnByValue: true }))?.result?.value ?? null;
const screen = async () => (WIN ? (await inPage('window.genieOver ? window.genieOver.state() : null')) : (() => { const l = saidLog().split(/\r?\n/).filter((x) => /over: screen /.test(x)).pop(); return l ? JSON.parse(l.slice(l.indexOf('over: screen ') + 13)) : null; })());
const shows = (name, ms) => until(async () => { const s = await screen(); return s?.screen === name ? s : null; }, ms, 300);
/** A real click on the button, where it is drawn (Windows); its key on Linux. */
async function press(id) {
    // Genie's own window comes back in front of it, focused; a person then goes to this one first.
    if (!WIN) { toFront(); await sleep(700); pressKey(id === 'cancel' || id === 'close' ? 'Escape' : 'Return'); return; }
    const drawn = await inPage("Object.fromEntries([...document.querySelectorAll('button')].map((b) => [b.id, b.getBoundingClientRect()]).filter(([, r]) => r.width > 0).map(([id, r]) => [id, { x: r.x + r.width / 2, y: r.y + r.height / 2 }]))");
    const at = drawn?.[id] ?? null;
    if (!check(at !== null, `${CASE}. the button "${id}" is drawn`)) return;
    for (const type of ['mousePressed', 'mouseReleased']) await toPage('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
}
const hyprSays = (what) => { try { return JSON.parse(sh('hyprctl', ['-i', '0', '-j', what]).stdout); } catch { return []; } };
const itsWindow = () => hyprSays('clients').find((c) => c.title === 'Update Genie');
function toFront() {
    const w = itsWindow();
    if (w) sh('hyprctl', ['-i', '0', 'dispatch', `hl.dsp.focus({ window = "address:${w.address}" })`]);
}
/** Linux: the installer's window as Hyprland has it: at its own size, whole, and clear of the desktop's bars. */
function standsClear() {
    if (WIN) return;
    const w = itsWindow();
    const m = hyprSays('monitors').find((x) => x.id === w?.monitor);
    const [left, top, right, bottom] = m?.reserved ?? [0, 0, 0, 0];
    const inside = Boolean(w && m) && w.at[0] >= m.x + left && w.at[1] >= m.y + top && w.at[0] + w.size[0] <= m.x + m.width / m.scale - right && w.at[1] + w.size[1] <= m.y + m.height / m.scale - bottom;
    check(inside && w.size[0] < 700, `${CASE}.3 its window stands at its own size, clear of the desktop's bar`, JSON.stringify({ at: w?.at, size: w?.size, floating: w?.floating, reserved: m?.reserved }));
}
/** The whole question: nothing on disk is changed while it is asked. */
async function question(it, was) {
    const s = await shows('ask', 90_000);
    if (!check(Boolean(s), `${CASE}.3 the installer asks first, in Genie's own window`, s ? '' : `it shows ${JSON.stringify(await screen())}, ended ${it.ended}; it said ${saidLog().slice(-300)}`)) { picture('no-question'); return false; }
    await sleep(1_500);
    picture('question');
    standsClear();
    const words = JSON.stringify(s);
    check(s.from === HERE && s.to === COMES, `${CASE}.3 it names the version that is there and the one that comes, ${HERE} and ${COMES}`, words.slice(0, 400));
    check(/agent/i.test(words) && /restart/i.test(words), `${CASE}.3 it says that running agents are restarted`, words.slice(0, 400));
    const changed = difference(was.programs, programs());
    check(changed.length === 0, `${CASE}.3 nothing of the programs was changed while it asks`, changed.slice(0, 6).join('; '));
    check(alive(was.launcher) && alive(was.host), `${CASE}.3 Genie still runs while it asks`);
    return true;
}

// ---------------------------------------------------------------- what holds after
async function isNew(was, { running = true } = {}) {
    const id = `${CASE}.5`;
    const updated = tracks();
    const b = builds();
    check(['client', 'browser', 'host'].every((t) => b[t] === NEW) && (b.launcher === NEW || WIN), `${id} launcher, client, browser and host are ${NEW}`, JSON.stringify(b));
    check(programBuild() === NEW, `${id} the program every shortcut opens is ${NEW}`, programBuild());
    check(Object.values(tracks()).every((t) => t.channel === 'dev'), `${id} the channel the person had is kept`, JSON.stringify(Object.fromEntries(Object.entries(tracks()).map(([k, v]) => [k, v.channel]))));
    folderWhole(id);
    if (WIN) check(existsSync(join(FOLDER, 'Uninstall Genie.exe')) && !readFileSync(join(FOLDER, 'Uninstall Genie.exe')).equals(was.uninstaller ?? Buffer.alloc(0)), `${id} the uninstaller is this installer's`);
    if (!running) return;
    const hello = await wireHello(RUNTIME, 10_000);
    check(hello.ok && hello.welcome?.build === NEW, `${id} the launcher that answers is ${NEW}`, JSON.stringify(hello.welcome ?? hello.reason).slice(0, 200));
    const host = hostRecord();
    check(newHostSince(was.hostRun, host, alive) !== null && host.build === NEW && executableOf(host.pid).includes(NEW), `${id} the host that runs is ${NEW}`, `${host?.pid} ${host?.build} ${executableOf(host?.pid ?? 0)}`);
    let left = null;
    await until(async () => (left = await ofBefore(was)).length === 0, 10_000, 1_000);
    check(left?.length === 0, `${id} the launcher and the host of before have ended`, left?.join('; ') ?? 'not read');
    const back = await until(async () => { const now = await providers(); return now.length === AGENTS && now.every((k) => !was.providers.includes(k)) ? now : null; }, 90_000, 2_000);
    await sleep(8_000);
    const now = await providers();
    check(Boolean(back) && now.length === AGENTS && JSON.stringify(now) === JSON.stringify(back), `${id} each of the ${AGENTS} agents came back once`, `before ${was.providers.join(' ')}; now ${now.join(' ')}`);
    await personsThings(was);
    if (was.open) {
        const shown = await until(async () => { const p = await windowsOpen(); return p.length === 1 && executableOf(p[0]).includes(NEW) ? p : null; }, 60_000, 500);
        check(Boolean(shown), `${id} Genie's window, open before, is open again and is ${NEW}`, (await windowsOpen()).map((p) => executableOf(p)).join(' '));
        await sleep(3_000);
        picture('window-again');
        await windowsGone(id);
    }
    const s = await window_(NEW, 'after');
    for (const a of agents) check(await until(() => runs(s, a.id, 8_000), 60_000) === true, `${id} ${a.name} runs in the new Genie`);
    picture('genie-after');
    await closeWindow(s);
    console.log(`  state.json, what the new Genie's first windows changed in it: ${stateDifference(updated, tracks()).join('; ') || 'nothing'}`);
}
function personsThings(was) {
    const now = mine();
    check(JSON.stringify(now.agents) === JSON.stringify(was.mine.agents) && JSON.stringify(now.workspaces) === JSON.stringify(was.mine.workspaces), `${CASE}.6 no agent and no workspace is lost`, JSON.stringify(now).slice(0, 200));
    check(now.settings === was.mine.settings, `${CASE}.6 the settings are as they were`);
    for (const f of PERSONS) check(existsSync(join(RUNTIME, f)), `${CASE}.6 ${f} is there`);
}
async function isAsBefore(was, { folder = true } = {}) {
    const id = `${CASE}.5`;
    const changed = difference(was.programs, programs()).filter((l) => folder || !l.startsWith('folder/'));
    check(changed.length === 0, `${id} not a file of the programs changed`, changed.slice(0, 8).join('; '));
    check(alive(was.launcher) && launcherPid() === was.launcher && alive(was.host) && hostRecord()?.pid === was.host, `${id} the same launcher and host run on`, `launcher ${was.launcher} -> ${launcherPid()}, host ${was.host} -> ${hostRecord()?.pid}`);
    check(JSON.stringify(await providers()) === JSON.stringify(was.providers), `${id} the same provider of every agent runs on`);
    if (folder) folderWhole(id);
    await personsThings(was);
}
const ended = (it, ms) => until(() => (it.ended === null ? null : { code: it.ended }), ms, 300);
async function opensGenie(id) {
    const w = await until(async () => (await processesNamed('genie-client') ?? []).length > 0, 60_000, 1_000);
    check(w === true, `${id} Genie opens`);
}

// ---------------------------------------------------------------- the cases
/** `meanwhile` is what the person does while it works. */
async function updatePressed(was, it, meanwhile = async () => {}) {
    await press('update');
    const works = await shows('work', 15_000);
    check(Boolean(works), `${CASE}.4 it says at once that it works`, JSON.stringify(works ?? await screen()));
    const other = meanwhile().catch((e) => check(false, `${CASE}.4 what was done meanwhile`, String(e?.stack ?? e).slice(0, 400)));
    await sleep(1_200);
    picture('working');
    let agentsSeen = false;
    const done = await until(async () => { const s = await screen(); if (!agentsSeen && s?.steps?.[2]?.state === 'now') { agentsSeen = true; picture('restarting-agents'); } return s && ['done', 'failed', 'unfinished'].includes(s.screen) ? s : it.ended !== null ? { screen: 'ended', code: it.ended } : null; }, 600_000, 500);
    await other;
    was.agentsSeen = agentsSeen;
    was.note = done?.note;
    if (done?.screen === 'done') {
        // Read in the moment it says so: what runs, and not what state.json names.
        const l = await wireHello(RUNTIME, 3_000), h = hostRecord();
        check(!l.ok || l.welcome?.build === NEW, `${CASE}.4 when it says so, the launcher that answers is ${NEW}`, JSON.stringify(l.welcome ?? l.reason).slice(0, 160));
        check(!alive(h?.pid) || (h.build === NEW && executableOf(h.pid).includes(NEW)), `${CASE}.4 when it says so, the host that runs is ${NEW}`, `${h?.pid} ${h?.build}`);
    }
    await sleep(1_500);
    picture(done?.screen === 'done' ? 'done' : 'not-done');
    check(done?.screen === 'done' && done.lead === `Genie is now ${COMES}.`, `${CASE}.4 it says that it is done, and which version Genie is now`, JSON.stringify(done).slice(0, 500));
    if (done?.screen !== 'done') return false;
    await press('close');
    const e = await ended(it, 60_000);
    check(e?.code === 0, `${CASE}.4 the installer ended well`, `exit ${e?.code}`);
    return true;
}
async function person(env = {}, open = true) {
    const was = await atWork();
    was.open = open;
    if (WIN) was.uninstaller = readFileSync(join(FOLDER, 'Uninstall Genie.exe'));
    const file = installerOf('new');
    if (!open) await closeWindow(session);
    const it = start(file, [], env);
    if (!await question(it, was)) return;
    if (!await updatePressed(was, it)) return;
    await isNew(was);
    if (WIN) return;
    const now = { launcher: launcherPid(), host: hostRecord()?.pid, providers: await providers(), mine: mine(), programs: programs() };
    await justOpens('person.7', /which is installed/);
    await handsOn('person.7');
    await isAsBefore(now);
}
/** Every value of state.json that is not what it was. */
function stateDifference(a, b, at = '') {
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return [`${at} ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => stateDifference(a[k], b[k], at ? `${at}.${k}` : k));
}
const RUNS = {
    person: () => person(),
    'one-drive': async () => {
        const t = join(LOCAL, 'Temp');
        mkdirSync(t, { recursive: true });
        await person({ TEMP: t, TMP: t }, false);
    },
    async cancel() {
        const was = await atWork();
        const it = start(installerOf('new'));
        if (!await question(it, was)) return;
        await press('cancel');
        const e = await ended(it, 30_000);
        check(e !== null, 'cancel.4 the installer ends');
        await isAsBefore(was);
        picture('after');
        await closeWindow(session);
        if (WIN) return;
        await handsOn('cancel.7');
        await isAsBefore(was);
    },
    async silent() {
        const was = await atWork();
        was.uninstaller = readFileSync(join(FOLDER, 'Uninstall Genie.exe'));
        const file = installerOf('new');
        await closeWindow(session);
        const it = start(file, ['/S']);
        let window = false;
        const e = await until(async () => { if (await pageOf()) window = true; return it.ended === null ? null : { code: it.ended }; }, 600_000, 1_000);
        check(e?.code === 0, 'silent.4 it ended well', `exit ${e?.code}; it said ${saidLog().slice(-400)}`);
        check(window === false, 'silent.4 it showed no window');
        await isNew(was);
    },
    async same() {
        // The version that is there is the installer's own: the packages of before, by the new launcher's own hand.
        const was = await atWork();
        await closeWindow(session);
        claim(NEW, undefined, NEW_RELEASE);
        const it = start(installerOf('new'));
        const s = await shows('same', 90_000);
        check(s?.lead === `Version ${NEW_RELEASE} is already installed on this computer.`, 'same.4 it says that this version is installed', JSON.stringify(s ?? await screen()));
        await sleep(1_500);
        picture('same');
        unclaim();
        was.programs = programs();
        await press('open');
        check((await ended(it, 60_000))?.code === 0, 'same.4 the installer ended well', `exit ${it.ended}`);
        await opensGenie('same.4');
        await isAsBefore(was);
    },
    async older() {
        const was = await atWork();
        await closeWindow(session);
        const newer = '2999.01.01-1';
        claim(newer, WIN ? undefined : ['launcher'], NEWER_RELEASE);
        if (!WIN) {
            await justOpens('older.4', /newer 2999[.]01[.]01-1 is installed/);
            await handsOn('older.4');
            unclaim();
            return isAsBefore(was);
        }
        const it = start(installerOf('new'));
        const s = await shows('failed', 90_000);
        check(Boolean(s) && s.lead.includes(`(${NEWER_RELEASE})`) && s.lead.includes(`(${NEW_RELEASE})`), 'older.4 it is refused, with why', JSON.stringify(s ?? await screen()));
        await sleep(1_500);
        picture('refused');
        await press('close');
        const e = await ended(it, 30_000);
        check(e !== null && e.code !== 0, 'older.4 the installer says that it did not install', `exit ${e?.code}`);
        if (WIN) {
            const quiet = start(installerOf('new'), ['/S']);
            const q = await ended(quiet, 120_000);
            check(q !== null && q.code !== 0 && Boolean(saidLine(/newer/)), 'older.4 silent: not exit 0, and why is said', `exit ${q?.code}; ${saidLine(/newer/)}`);
        }
        unclaim();
        await isAsBefore(was);
    },
    async foreign() {
        const was = await atWork();
        await closeWindow(session);
        const it = start(installerOf('foreign'));
        const s = await shows('failed', 90_000);
        check(Boolean(s) && /not signed by Genie/.test(s.lead) && !/signature/.test(JSON.stringify(s)), 'foreign.4 it is refused: not signed by Genie', JSON.stringify(s ?? await screen()));
        check(Boolean(saidLine(/refused: .*signature is not Genie/)), 'foreign.4 the exact reason is in the log', saidLog().slice(-300));
        await sleep(1_500);
        picture('refused');
        await press('close');
        const e = await ended(it, 30_000);
        check(e !== null && e.code !== 0, 'foreign.4 the installer says that it did not install', `exit ${e?.code}`);
        await isAsBefore(was);
    },
    async swapped() {
        const was = await atWork();
        const file = installerOf('new');
        await closeWindow(session);
        const it = start(file);
        if (!await question(it, was)) return;
        await press('update');
        // The moment the new host's folder is complete, before the launcher that runs is asked for it.
        const host = join(CODE, 'host', NEW);
        const program = join(host, WIN ? 'genie-host.exe' : 'genie-host');
        const there = await until(() => existsSync(join(host, '.complete')), 300_000, 20);
        if (!check(there === true, 'swapped.4 CONTROL: the new host was unpacked')) return;
        writeFileSync(program, 'not the file that was checked');
        // The launcher, the window and the browser are the new ones by then, so it is no Genie that was not updated.
        const s = await shows('unfinished', 600_000);
        check(s?.lead === 'The files of the new version are not the ones Genie signed. Download Genie again from its own page.', 'swapped.4 it says why', JSON.stringify(s ?? await screen()));
        check(s?.title === 'The update did not finish' && s.note === "Genie's launcher, window and browser are the new ones already. Open Genie to see where it is.", 'swapped.4 it says that the update did not finish, and which parts are new', JSON.stringify(s ?? await screen()));
        const at = builds();
        check(at.client === NEW && at.browser === NEW && programBuild() === NEW, 'swapped.4 those parts are the new ones', JSON.stringify(at));
        check(Boolean(saidLine(new RegExp(`did not accept the host ${NEW}`))), 'swapped.4 the exact reason is in the log', saidLog().slice(-300));
        await sleep(1_500);
        picture('unfinished');
        if (WIN) check(await inPage("['close', 'open'].every((id) => document.getElementById(id).getBoundingClientRect().width > 0)") === true, 'swapped.4 Close and Open Genie are there');
        check(readOr(program).startsWith('not the file'), 'swapped.4 CONTROL: the changed file was the one looked at');
        await press('close');
        check(((await ended(it, 30_000))?.code ?? 0) !== 0, 'swapped.4 the installer says that it did not install', `exit ${it.ended}`);
        check(alive(was.host) && hostRecord()?.pid === was.host && builds().host === BEFORE, 'swapped.5 the host of before runs on, and is the one named', `${JSON.stringify(builds())}`);
        check(JSON.stringify(await providers()) === JSON.stringify(was.providers), 'swapped.5 no agent was restarted');
        folderWhole('swapped.5');
        await personsThings(was);
    },
    async killed() {
        const was = await atWork();
        const file = installerOf('new');
        await closeWindow(session);
        const it = start(file);
        if (!await question(it, was)) return;
        await press('update');
        check(await unpacking() === true, 'killed.4 CONTROL: it was in the middle of unpacking');
        if (WIN) sh('taskkill', ['/F', '/T', '/PID', String(it.pid)]); else try { process.kill(-it.pid, 'SIGKILL'); } catch { /* gone */ }
        await ended(it, 15_000);
        await sleep(2_000);
        check(alive(was.launcher) && alive(was.host) && JSON.stringify(await providers()) === JSON.stringify(was.providers), 'killed.5 Genie and its agents run on');
        check(Object.values(builds()).every((b) => b === null || b === BEFORE) && programBuild() === BEFORE, 'killed.5 every program is the one of before', JSON.stringify(builds()));
        folderWhole('killed.5');
        // As after a power cut: nothing runs, and Genie is started again.
        await endAll();
        serve();
        const again = await until(async () => (await wireHello(RUNTIME, 3_000)).ok, 60_000);
        const host = await wireCall(RUNTIME, 'launcher.ensureHost', [], 180_000);
        check(again === true && host.ok && host.value?.build === BEFORE, 'killed.6 the Genie of before starts again', JSON.stringify(host).slice(0, 200));
        await personsThings(was);
    },
    async damaged() {
        const was = await atWork();
        was.uninstaller = readFileSync(join(FOLDER, 'Uninstall Genie.exe'));
        damage();
        was.programs = programs();
        const file = installerOf('new');
        await closeWindow(session);
        const it = start(file);
        if (!await question(it, was)) return;
        if (await updatePressed(was, it)) await isNew(was);
    },
    async 'damaged-same'() {
        const was = await atWork();
        await closeWindow(session);
        damage();
        claim(NEW);
        const it = start(installerOf('new'));
        const s = await shows('same', 90_000);
        check(Boolean(s), 'damaged-same.4 it says that this version is installed', JSON.stringify(s ?? await screen()));
        folderWhole('damaged-same.4 before anything is pressed:');
        picture('same');
        unclaim();
        await press('open');
        check((await ended(it, 60_000))?.code === 0, 'damaged-same.4 the installer ended well', `exit ${it.ended}`);
        was.programs = { ...was.programs, code: programs().code };
        await isAsBefore(was, { folder: false });
        folderWhole('damaged-same.5');
    },
    async closed() {
        const { was, it } = await shutDownAndAsked();
        if (!it) return;
        if (await updatePressed(was, it)) await isNew(was, { running: false });
        check(!alive(launcherPid()) && !alive(hostRecord()?.pid), 'closed.5 nothing was started that did not run');
        await personsThings(was);
    },
    async started() {
        const { was, it } = await shutDownAndAsked();
        if (!it) return;
        const done = await updatePressed(was, it, async () => {
            check(await unpacking() === true, 'started.4 CONTROL: it was in the middle of unpacking');
            await openedAgain();
            Object.assign(was, { open: true, launcher: launcherPid(), host: hostRecord()?.pid, hostRun: hostRecord(), providers: await providers() });
            was.keys = await keysOf(was.launcher, was.host);
            check(was.keys.length === 2 && alive(was.launcher) && alive(was.host) && hostRecord()?.build === BEFORE, 'started.4 CONTROL: the Genie of before was started', JSON.stringify(hostRecord()).slice(0, 200));
        });
        console.log(`  now: ${JSON.stringify(builds())}; the program ${programBuild()}; launcher ${was.launcher} -> ${launcherPid()}, host ${was.host} -> ${hostRecord()?.pid} ${hostRecord()?.build}`);
        if (!done) return;
        check(was.agentsSeen && was.note === 'Your agents were restarted and go on.', 'started.4 it says that the agents are restarted, now that some run', was.note);
        await isNew(was);
    },
    async 'started-late'() {
        const { was, it } = await shutDownAndAsked();
        if (!it) return;
        const done = await updatePressed(was, it, async () => {
            // The host is the last to be unpacked.
            check(await until(() => existsSync(join(CODE, 'host', NEW, '.complete')), 300_000, 20) === true, 'started-late.4 CONTROL: all was unpacked');
            open();
        });
        console.log(`  now: ${JSON.stringify(builds())}; the program ${programBuild()}; launcher ${launcherPid()}`);
        if (!done) return;
        was.open = true;
        // A Genie that came in the moment it was changed is told that one is there already; the person opens it again.
        if (!(await wireHello(RUNTIME, 3_000)).ok) { console.log('  the installer was first: Genie is opened again'); await openedAgain(); }
        await isNew(was);
    },
};
/** Genie at work, then shut down; the newer installer started, and its question on the screen. */
async function shutDownAndAsked() {
    const was = await atWork();
    if (WIN) was.uninstaller = readFileSync(join(FOLDER, 'Uninstall Genie.exe'));
    const file = installerOf('new');
    await closeWindow(session);
    const q = sh(EXE, ['shut-down'], { timeout: 240_000 });
    // It answers as it begins to go.
    const gone = await until(async () => ((await ofBefore(was)).length === 0 ? true : null), 60_000, 500);
    check(q.status === 0 && gone === true, `${CASE}.2 CONTROL: Genie was shut down`, `exit ${q.status}`);
    // The host's own stop keeps who ran, and who was in the middle of a turn, from the release after 2.0.0-beta.70 on (Tynn #1602;
    // scripts/stop-remembers-cdp.mjs shows it). The version before is still that one here, and only its Quit in Genie's window, a
    // window of the system's own that nothing here can press, wrote the two lists: they are written as that Quit does. Once
    // RELEASE is a newer one this row writes nothing, and they have to be there.
    const lists = ['running-at-quit.json', 'interrupted-at-quit.json'].map((list) => join(RUNTIME, list));
    if (RELEASE === '2.0.0-beta.70') for (const list of lists) writeFileSync(list, JSON.stringify(agents.map((a) => a.id)));
    const kept = lists.map((list) => readJson(list) ?? []);
    check(kept.every((ids) => agents.every((a) => ids.includes(a.id))), `${CASE}.2 the agents that ran are kept for the next start`, JSON.stringify(kept));
    was.programs = programs();
    const it = start(file);
    const s = await shows('ask', 90_000);
    if (!check(Boolean(s), `${CASE}.3 the installer asks first`, JSON.stringify(s ?? await screen()))) { picture('no-question'); return { was, it: null }; }
    await sleep(1_500);
    picture('question');
    check(difference(was.programs, programs()).length === 0, `${CASE}.3 nothing of the programs was changed while it asks`);
    return { was, it };
}
const unpacking = () => until(() => ['client', 'host', 'launcher', 'browser'].some((t) => existsSync(join(CODE, t)) && readdirSync(join(CODE, t)).some((d) => d.endsWith('.partial'))), 180_000, 20);
/** Genie opened by its own program, as a shortcut does. */
function open() {
    const log = openSync(join(GHOME, 'logs', 'row-launcher.log'), 'a');
    spawn(EXE, [], { detached: true, stdio: ['ignore', log, log], windowsHide: false, env: launcherEnv() }).unref();
}
/** The same, and waited for: its launcher, its host, and the agents that ran before. */
async function openedAgain() {
    open();
    if (!await until(async () => (await wireHello(RUNTIME, 3_000)).ok, 60_000, 200)) throw new Error('the launcher did not answer');
    if (!await until(() => (alive(hostRecord()?.pid) ? true : null), 120_000, 200)) throw new Error('the host did not start');
}
/** The client's own log: which window it showed, and for what. */
const CLIENT_LOG = join(GHOME, 'logs', 'genie-client.log');
const windowsOpen = async () => (await wireCall(RUNTIME, 'launcher.status', [], 15_000)).value?.clients ?? [];
/** Linux: the AppImage started with `args` opens the Genie that is there, which shows `wants`; it asks nothing. */
async function opensInstalled(id, args, wants, why = null) {
    const from = readOr(CLIENT_LOG).length;
    const it = start(installerOf('new'), args);
    if (why) check(Boolean(await until(() => saidLine(why), 60_000, 500)), `${id} the log says why nothing is installed`, saidLog().slice(-300));
    const shown = await until(() => (wants.test(readOr(CLIENT_LOG).slice(from)) ? true : null), 90_000, 500);
    const pids = await windowsOpen();
    check(shown === true && pids.length === 1 && executableOf(pids[0]).startsWith(join(CODE, 'client')), `${id} the installed Genie opens${args.length ? ` with "${args[0].split('?')[0]}"` : ''}`, `${pids.map((p) => executableOf(p)).join(' ')}; ${readOr(CLIENT_LOG).slice(from).split(/\r?\n/).filter((l) => /show[(][)]/.test(l)).join(' | ').slice(0, 300)}`);
    check((await ended(it, 60_000))?.code === 0, `${id} the AppImage ended well`, `exit ${it.ended}`);
    check((await screen()) === null, `${id} it asked nothing`, JSON.stringify(await screen()));
    await sleep(3_000);
    picture(`opens-${id.replace(/[^a-z]+/g, '-').replace(/-$/, '')}`);
    await windowsGone(id);
}
async function windowsGone(id) {
    for (const p of await windowsOpen()) try { process.kill(p, 'SIGKILL'); } catch { /* it has ended */ }
    check(await until(async () => ((await windowsOpen()).length === 0 ? true : null), 30_000) === true, `${id} CONTROL: its window is closed again`);
}
const MAIN = / main: show[(][)]/;
const REMOTE = / remote: show[(][)]/;
const justOpens = (id, why) => opensInstalled(`${id} nothing newer:`, [], MAIN, why);
/** An address, and another word, given to the AppImage reach the Genie that is there. */
async function handsOn(id) {
    await opensInstalled(`${id} an address:`, ['genie://workstation/open?id=row-machine-1&name=Row%20machine%201'], REMOTE);
    await opensInstalled(`${id} a word:`, ['open'], MAIN);
}
/** The folder an earlier installer left after Cancel: Genie.exe alone, and no entry in Windows' list of apps. */
function damage() {
    for (const f of readdirSync(FOLDER)) if (f !== 'Genie.exe') rmSync(join(FOLDER, f), { recursive: true, force: true });
    ps(`Get-ChildItem '${UNINSTALL_KEY_ROOT}' | Where-Object { (Get-ItemProperty $_.PSPath).UninstallString -like '*Programs*Genie*' } | Remove-Item -Recurse -Force`);
}
/** What state.json says is installed, for the cases that only ask what would be installed over what. */
let stateBefore = null;
let claimed = null;
let claimedHost = null;
function claim(build, of = ['client', 'browser', 'host', 'launcher'], release = null) {
    const file = join(CODE, 'state.json');
    stateBefore = readFileSync(file);
    const st = JSON.parse(stateBefore.toString('utf8'));
    for (const t of of) st.tracks[t] = { ...(st.tracks[t] ?? { previous: null, channel: 'dev' }), current: build };
    // Linux: the AppImage hands over to the launcher state.json names, so there is one: the launcher of before, under that name.
    if (!WIN) cpSync(join(CODE, 'launcher', BEFORE), join(CODE, 'launcher', build), { recursive: true });
    claimed = build;
    // The release that build says it is of, where an installed host has it.
    if (release && of.includes('host') && !existsSync(join(CODE, 'host', build))) {
        mkdirSync(join(CODE, 'host', build, 'app'), { recursive: true });
        writeFileSync(join(CODE, 'host', build, 'app', 'package.json'), JSON.stringify({ name: 'genie', version: release }));
        claimedHost = join(CODE, 'host', build);
    }
    writeFileSync(file, JSON.stringify(st, null, 2));
}
function unclaim() {
    if (!WIN && claimed) rmSync(join(CODE, 'launcher', claimed), { recursive: true, force: true });
    claimed = null;
    if (claimedHost) rmSync(claimedHost, { recursive: true, force: true });
    claimedHost = null;
    if (stateBefore) writeFileSync(join(CODE, 'state.json'), stateBefore);
    stateBefore = null;
}

// ---------------------------------------------------------------- the run
let finished = false;
function finish() {
    if (finished) return;
    finished = true;
    for (const c of asked) console.log(`### installer-over-running ${c}=${results[c] ?? 'NOT RUN'}`);
    console.log(`\n[${since()}] ${run.failures.length ? `FAILED: ${run.failures.join('; ')}` : 'every check passed'}`);
    process.exit(run.failures.length ? 1 : 0);
}
const results = {};
console.log(`\nINSTALLER OVER RUNNING (${OS}): ${RELEASE} (${BEFORE}) as published, ${NEW} over it\n`);
for (const c of asked) {
    CASE = c;
    const before = run.failures.length;
    try {
        await nothingThere();
        await installBefore();
        await RUNS[c]();
    } catch (error) {
        check(false, `${c}: the case stopped at step ${run.current}`, String(error?.stack ?? error).slice(0, 600));
        picture('stopped');
    }
    for (const s of people.splice(0)) await closeWindow(s);
    // When each host of this case began and when it served: the next case starts with nothing there.
    writeFileSync(join(run.out, `lifecycle-${c}.log`), readOr(join(GHOME, 'runtime', 'lifecycle.log')));
    results[c] = run.failures.length === before ? 'PASS' : 'FAIL';
    if (results[c] === 'FAIL') {
        const copy = join(run.out, `installer-said-${c}.log`);
        writeFileSync(copy, `${readOr(INSTALLER_LOG)}\n--- the launcher\n${readOr(join(GHOME, 'logs', 'genie-launcher.log')).slice(-6_000)}\n--- the row's launcher\n${readOr(join(GHOME, 'logs', 'row-launcher.log')).slice(-6_000)}`);
        console.log(`--- what was said (${copy}):\n${readFileSync(copy, 'utf8').split('\n').slice(-40).join('\n')}`);
    }
    console.log(`[${since()}] CASE ${c}: ${results[c]}\n`);
}
await endAll().catch(() => {});
rmSync(TICKER, { force: true });
finish();
