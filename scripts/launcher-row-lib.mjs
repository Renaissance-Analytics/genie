/**
 * WHAT THE LAUNCHER'S VM ROWS SHARE (Tynn #1058). The helpers scripts/quit-keeps-host-cdp.mjs (L5) grew, taken out so the
 * L6 update rows (scripts/launcher-updates-row.mjs) use the same ones: the step lines and PASS/FAIL checks, every wait
 * bounded, the process table read from the OS, the screen photographed as the person sees it, the Linux tray's menu opened
 * with a pointer, Genie's page and its debugger, the ticker agents' ledgers, and the launcher's control wire spoken from
 * Node. quit-keeps-host-cdp.mjs keeps its own copies for now; it can import these once it is next changed.
 *
 * Nothing here launches anything by itself: every function is called by a row that has already refused to run off a test
 * machine (`testMachineOrRefuse`).
 */
import { mainWindow } from './cdp-main-window.mjs';
import { parseProcessRead, tableScript } from './end-own-tree.mjs';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

export const WIN = process.platform === 'win32';
export const OS = WIN ? 'windows' : 'linux';
/** Bounds for the process calls a row makes synchronously: none may block a run. */
export const SYNC_MS = 15_000;

// ---------------------------------------------------------------- the run: its clock, its steps, its checks
/** What the row is doing and what has failed: one per process. `name` heads the refusal and the verdict lines. */
export const run = { t0: Date.now(), current: 'start', failures: [], name: 'launcher-row', out: process.cwd() };
export const since = () => `${((Date.now() - run.t0) / 1000).toFixed(1)}s`;
/** Every step names itself BEFORE it acts: a hang always says where it stopped. */
export function step(id, what) {
    run.current = `${id} ${what}`;
    console.log(`[${since()}] step ${id}: ${what}`);
}
export function check(ok, label, detail = '') {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) run.failures.push(label);
    return ok;
}
/** Cannot run here: said, and exit 2. */
export function refuse(why) {
    console.error(`${run.name}: CANNOT RUN — ${why}`);
    process.exit(2);
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** `p`, or a rejection naming what missed its deadline. */
export function within(ms, what, p) {
    let t;
    return Promise.race([p, new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`deadline: ${what} did not answer within ${Math.round(ms / 1000)} s`)), ms); })])
        .finally(() => clearTimeout(t));
}
/** Retry `what` (each attempt bounded too) until it answers truthy or `ms` runs out; the last value either way. */
export async function until(what, ms, interval = 500) {
    const end = Date.now() + ms;
    let last = null;
    while (Date.now() < end) {
        try { last = await within(Math.max(1_000, Math.min(15_000, end - Date.now())), 'an attempt', Promise.resolve().then(what)); } catch { last = null; }
        if (last) return last;
        await sleep(interval);
    }
    return last;
}
export const readOr = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
export const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

/** It launches Electron and real hosts, so it runs only on a test machine; anywhere else it refuses (exit 2). */
export function testMachineOrRefuse(allowVar) {
    const user = process.env.USER ?? process.env.LOGNAME ?? process.env.USERNAME ?? '';
    const ok = process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1' || process.env[allowVar] === '1' || (process.platform === 'linux' && user === 'genie');
    if (!ok) refuse(`it launches Electron and real hosts, so it runs only on a test machine (CI, GENIE_TEST_MACHINE=1, the test VM as user \`genie\`, or ${allowVar}=1); user is "${user}"`);
}

/**
 * A HOME OF ITS OWN: a new directory is HOME, USERPROFILE, APPDATA, LOCALAPPDATA, XDG_CONFIG_HOME and XDG_DATA_HOME for
 * the row and everything it starts (the launcher's desktop entry and ~/.local/bin/genie land in it, never the VM user's),
 * and smoke-seed.mjs writes its workspace in a fresh folder there (the seed takes its cwd, and must never take the
 * checkout's). Node's own directory goes first on PATH, so the stub provider's `#!/usr/bin/env node` finds node without a
 * shim that reads the real home. A seed that fails is "cannot run here", said with its words.
 */
export function ownHome(prefix) {
    // On the work tree's disk, never the system's temp folder: each home holds a whole code root (hundreds of MB), and the
    // Linux image's /tmp has a quota (run 1127-141104-e4b35f: "Disk quota exceeded" for every row after the first).
    const homes = process.env.LAUNCHER_ROW_HOMES || resolve('.row-homes');
    mkdirSync(homes, { recursive: true });
    const root = mkdtempSync(join(homes, prefix));
    const env = { HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share') };
    for (const dir of [env.APPDATA, env.LOCALAPPDATA, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME]) mkdirSync(dir, { recursive: true });
    Object.assign(process.env, env);
    delete process.env.GENIE_HOME;
    process.env.PATH = `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`;
    const workspace = join(root, 'workspace');
    mkdirSync(workspace, { recursive: true });
    const seeded = spawnSync(process.execPath, [resolve('scripts', 'smoke-seed.mjs')], { cwd: workspace, encoding: 'utf8', timeout: 60_000, env: process.env, windowsHide: true });
    if (seeded.status !== 0) refuse(`the seed could not be written in ${root} (exit ${seeded.status}${seeded.error ? `, ${seeded.error.message}` : ''}): ${String(`${seeded.stderr ?? ''}\n${seeded.stdout ?? ''}`).trim().split(/\r?\n/).filter((l) => /\S/.test(l) && !/^\s+at /.test(l)).slice(0, 6).join(' | ')}`);
    console.log(`  ${String(seeded.stdout ?? '').trim()}`);
    return root;
}

// ---------------------------------------------------------------- the process table (the OS's word, not Genie's)
export function alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
/**
 * A READ OF THE PROCESS TABLE THAT FAILED IS SAID AS ONE (beta.68 gate 1218-011938-54c7a3, Windows version-skew 14.5).
 * These helpers used to answer an EMPTY parent map when PowerShell's read failed, and a command line from a minute-old
 * copy of the table keyed by pid alone (a pid handed out again since read as another program), so a check failed as "not
 * under the host" with the chain intact. Now every read is fresh, a failed or unfinished read is retried a bounded number
 * of times (`readWithRetries`), and one that still fails is a failure of the READ, in those words.
 */
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
/**
 * Up to `tries` reads, `pause` ms apart, until one IS a read; each failed one said in the log.
 * @param {() => { ok: boolean, rows: any[], error: string | null }} readOnce
 */
export function readWithRetries(readOnce, { tries = 3, pause = 1_000, log = (line) => { console.log(line); }, wait = sleepSync, what = 'the process table' } = {}) {
    let last = { ok: false, rows: [], error: 'not read' };
    for (let i = 1; i <= tries; i++) {
        last = readOnce();
        if (last.ok) return { ...last, tries: i };
        log(`  (${what}: read ${i} of ${tries} failed: ${last.error})`);
        if (i < tries) wait(pause);
    }
    return { ...last, ok: false, tries };
}
/** One read on Windows: every process (`pids` null) or only those, as scripts/end-own-tree.mjs reads them. */
function readOnceWindows(pids) {
    try {
        const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', tableScript(pids)], { encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
        return parseProcessRead(out, { whole: pids === null });
    } catch (error) {
        return { ok: false, rows: [], error: error.code === 'ETIMEDOUT' ? 'PowerShell took over 120 s' : String(error.message).split(/\r?\n/)[0].slice(0, 160) };
    }
}
/** One read on Linux, from /proc: `created` is the start time in clock ticks since boot (its identity, like Windows'). */
function readOnceLinux(pids) {
    let names;
    try { names = pids === null ? readdirSync('/proc').filter((n) => /^\d+$/.test(n)) : pids.map(String); } catch (error) { return { ok: false, rows: [], error: `/proc: ${error.code ?? error.message}` }; }
    const rows = [];
    for (const name of names) {
        const stat = readOr(`/proc/${name}/stat`);
        const rest = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
        if (rest.length < 20) continue;
        let cmd = '';
        try { cmd = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' '); } catch { /* gone meanwhile */ }
        rows.push({ pid: Number(name), ppid: Number(rest[1]), created: Number(rest[19]), name: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')), cmd });
    }
    if (pids === null && rows.length === 0) return { ok: false, rows, error: '/proc listed no process' };
    return { ok: true, rows, error: null };
}
/**
 * The process table now (`pids` null), or only `pids`: `{ ok, rows, error, tries }`. A read that failed, did not finish
 * or (whole) printed nothing is NOT an empty table: `ok` is false and `error` says why, after up to 3 tries.
 * @param {ReadonlyArray<number> | null} [pids]
 */
export function readProcesses(pids = null) {
    if (pids !== null && pids.length === 0) return { ok: true, rows: [], error: null, tries: 0 };
    return readWithRetries(() => (WIN ? readOnceWindows(pids) : readOnceLinux(pids)));
}
/** A process's command line, or why it could not be read: never an empty string that reads as "not that program". */
export function commandLine(pid) {
    if (!WIN) {
        try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim(); } catch (error) { return `(unread: ${error.code ?? error.message})`; }
    }
    if (!Number.isSafeInteger(Number(pid)) || Number(pid) <= 0) return `(unread: not a pid: ${pid})`;
    const read = readProcesses([Number(pid)]);
    if (!read.ok) return `(unread: the process table could not be read (${read.tries} tries): ${read.error})`;
    const row = read.rows.find((r) => r.pid === Number(pid));
    if (!row) return '(unread: no such process)';
    return row.cmd || '(unread: it has no command line)';
}
/**
 * WHICH process a pid names now, by its creation time (Windows: CIM's CreationDate in ms, as end-own-tree.mjs reads it):
 * a number; null when no process has that pid; undefined when the table could not be read.
 */
export function identityOf(pid) {
    if (!WIN) return undefined;
    const read = readProcesses([pid]);
    if (!read.ok) { console.log(`  (pid ${pid}: which process it is was not read: ${read.error})`); return undefined; }
    return read.rows.find((r) => r.pid === pid)?.created ?? null;
}
/**
 * THE PIDS A RUN LEARNED, EACH AS THE PROCESS IT WAS WHEN FIRST SEEN (beta.68 gate 1218-000822-3cac1b): a provider's pid,
 * handed by Windows to a new svchost.exe after the provider had gone, was taken by the cleanup for the run's own. The
 * identity is read ONCE, at first sight (or given, when the caller has it); adding the pid again never reads it again,
 * because by then the pid may name something else. `roots()` is what scripts/end-own-tree.mjs takes. Iterates as pids.
 */
export class OwnPids {
    constructor(identify = identityOf) { this.identify = identify; this.first = new Map(); }
    add(pid, created) {
        if (!Number.isSafeInteger(pid) || pid <= 0 || this.first.has(pid)) return this;
        this.first.set(pid, created !== undefined ? created : this.identify(pid));
        return this;
    }
    /** The number is known to be of another process of this run now: kept with that one's start. */
    again(pid) { this.first.delete(pid); return this.add(pid); }
    has(pid) { return this.first.has(pid); }
    created(pid) { return this.first.get(pid); }
    /** Whether the process this run knew by `pid` has ended: no process has the pid, or another one does. Unread = not gone. */
    gone(pid, isAlive = alive) {
        if (!isAlive(pid)) return true;
        const was = this.first.get(pid);
        const now = this.identify(pid);
        return now === null || (typeof was === 'number' && typeof now === 'number' && now !== was);
    }
    get size() { return this.first.size; }
    [Symbol.iterator]() { return this.first.keys(); }
    roots() { return [...this.first].map(([pid, created]) => ({ pid, created })); }
}
/** The program a process runs, by its path (Linux: /proc/<pid>/exe; Windows: its ExecutablePath), or why it is unread. */
export function executableOf(pid) {
    if (!WIN) { try { return execFileSync('readlink', ['-f', `/proc/${pid}/exe`], { encoding: 'utf8', timeout: SYNC_MS }).trim(); } catch (e) { return `(unread: ${e.message.slice(0, 80)})`; } }
    try {
        return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").ExecutablePath`], { encoding: 'utf8', timeout: 60_000, windowsHide: true }).trim() || '(unread: no such process)';
    } catch (e) { return `(unread: ${String(e.message).slice(0, 80)})`; }
}
const execAsync = (file, args, options) => new Promise((resolveIt) => { execFile(file, args, options, (error, stdout) => resolveIt({ error, stdout: String(stdout ?? '') })); });
/**
 * Every live process whose command line holds `needle`, as `{pid, ppid, key, cmd}`, where `key` is `pid@<its start>`: a pid
 * the OS reused for another process is another key; `cmd` is its command line (Linux: its argv joined by spaces), which
 * says WHAT it was started to do (`providerStarts`). Linux reads /proc; Windows one filtered CIM query (asynchronous, so
 * the row's other waits keep running), which leaves out PowerShell itself (its own command line holds the needle).
 */
export async function processesNamed(needle) {
    if (!WIN) {
        const out = [];
        for (const name of readdirSync('/proc')) {
            if (!/^\d+$/.test(name)) continue;
            let cmd = '';
            try { cmd = readFileSync(`/proc/${name}/cmdline`, 'utf8'); } catch { continue; }
            if (!cmd.includes(needle)) continue;
            const stat = readOr(`/proc/${name}/stat`);
            const rest = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
            if (rest.length < 20) continue;
            out.push({ pid: Number(name), ppid: Number(rest[1]), key: `${name}@${rest[19]}`, cmd: cmd.split('\0').filter(Boolean).join(' ') });
        }
        return out;
    }
    const script = `Get-CimInstance Win32_Process -Filter "Name <> 'powershell.exe' AND CommandLine LIKE '%${needle}%'" | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CreationDate.ToFileTimeUtc())|$($_.CommandLine)" }`;
    const r = await execAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 90_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    if (r.error) return null;
    // The command line last, and whole: it may hold a `|` of its own.
    return r.stdout.split(/\r?\n/).map((l) => l.trim().split('|')).filter((p) => p.length >= 4 && /^\d+$/.test(p[0])).map(([pid, ppid, start, ...cmd]) => ({ pid: Number(pid), ppid: Number(ppid), key: `${pid}@${start}`, cmd: cmd.join('|') }));
}
/** Every process's parent, now: pid -> ppid (Linux /proc; Windows one CIM read). Throws when the table cannot be read. */
export function parents() {
    const map = new Map();
    if (!WIN) {
        for (const name of readdirSync('/proc')) {
            if (!/^\d+$/.test(name)) continue;
            const stat = readOr(`/proc/${name}/stat`);
            const rest = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
            if (rest.length > 1) map.set(Number(name), Number(rest[1]));
        }
        return map;
    }
    // A table that could not be read is not a table where nothing descends: the read's failure, in its words.
    const read = readProcesses();
    if (!read.ok) throw new Error(`the process table could not be read (${read.tries} tries): ${read.error}`);
    for (const r of read.rows) map.set(r.pid, r.ppid);
    return map;
}
/** Whether `pid` is `ancestor` or started under it, by the parent pids (bounded: a chain is never this long). */
export function descends(pid, ancestor, map) {
    let at = pid;
    for (let i = 0; i < 16 && Number.isInteger(at) && at > 1; i++) {
        if (at === ancestor) return true;
        at = map.get(at);
    }
    return false;
}
/**
 * Whether `pid` is a stub-codex provider under `host`, judged on ONE read (its parents and its command line from the same
 * table), and when it is not, WHICH part said no: the read, the pid missing, the chain, or the program.
 * @param {{ ok: boolean, rows: Array<{ pid: number, ppid: number, name: string, cmd: string }>, error: string | null, tries?: number }} read
 * @param {number | null} pid @param {number} host @returns {{ ok: boolean, why: string }}
 */
export function providerUnderHost(read, pid, host) {
    if (!Number.isInteger(pid)) return { ok: false, why: 'no single provider pid' };
    if (!read.ok) return { ok: false, why: `the process table could not be read (${read.tries ?? 1} tries): ${read.error}` };
    const byPid = new Map(read.rows.map((r) => [r.pid, r]));
    const self = byPid.get(pid);
    if (!self) return { ok: false, why: `pid ${pid} is not in the process table (${read.rows.length} processes read)` };
    const map = new Map(read.rows.map((r) => [r.pid, r.ppid]));
    const under = descends(pid, host, map);
    const path = [];
    for (let at = pid, i = 0; i < 16 && Number.isInteger(at) && at > 1; i++, at = map.get(at)) { path.push(at); if (at === host) break; }
    const chain = path.map((p) => (byPid.has(p) ? `${byPid.get(p).name} ${p}` : String(p))).join(' → ');
    const stub = /stub-codex/.test(self.cmd);
    const parts = [under ? `under the host: ${chain}` : `NOT under the host ${host}: ${chain}`, stub ? 'runs stub-codex' : `does NOT run stub-codex: ${self.cmd.slice(0, 160) || '(no command line)'}`];
    return { ok: under && stub, why: parts.join('; ') };
}
/** How every Codex App Server is started, agents' and reads alike (prism-acp's codex transport; src/main/account-identity.ts). */
const CODEX_APP_SERVER = / app-server --listen stdio:\/\/$/;
/** The spawn hosts genie-host names in its own log as they come up. */
export function spawnHostPids(log) { return new Set([...String(log).matchAll(/spawn host ready pid=(\d+) /g)].map((m) => Number(m[1]))); }
/**
 * Every host that booted, by the line each writes in lifecycle.log before it reads or starts anything (src/main/genie-host.ts),
 * so also one that never served and has no host.json (Tynn #1272). From `at` on, where the log ended before; the whole log
 * when it was begun anew.
 */
export function hostBootPids(log, at = 0) { return new Set([...(log.length >= at ? log.slice(at) : log).matchAll(/^\S+ host boot pid=(\d+) build=/gm)].map((m) => Number(m[1]))); }
/** The hosts of `host` itself: it, and the spawn hosts its log names from `at` on (where the log ended before it started; the whole log when it was begun anew). */
export function hostsSince(host, log, at) { return new Set([host, ...spawnHostPids(log.length >= at ? log.slice(at) : log)]); }
/**
 * WHICH stub-codex PROCESSES ARE AGENTS' PROVIDERS (beta.68 gate 1217-093159-cf9bd4, host-update-rollback 15c): `seen` as
 * `processesNamed` gives them, split into `providers` and `identityReads`. Every host start reads who is signed in to
 * Codex (src/main/account-identity.ts): the configured Codex — the stub — run as the App Server by the host ITSELF, asked
 * `account/read`, gone in well under a second; once its spawn hosts are up, one of them runs it for the host
 * (`spawnHostPids`, given in `hostPids` too, as is a host that never served: `hostBootPids`). An agent's provider is never a host's direct child: prism-acp starts it
 * under its supervisor. So a read is a process whose parent is one of `hostPids` AND whose command line is the App
 * Server's; anything else — a second supervised start included, or one seen without its command line — is a provider.
 *
 * A PID IS USED AGAIN (run 1223-211101-23c770, Windows: the 14th agent's supervisor got the old host's 8908, and its provider
 * was taken for a read): for what runs under the new host give only its own hosts (`hostsSince`), and for the whole update
 * give `known`, the keys already found to be providers.
 */
export function providerStarts(seen, hostPids, known = new Set()) {
    const providers = [];
    const identityReads = [];
    for (const p of seen) (!known.has(p.key) && hostPids.has(p.ppid) && CODEX_APP_SERVER.test(String(p.cmd ?? '').trim()) ? identityReads : providers).push(p);
    return { providers, identityReads };
}

// ---------------------------------------------------------------- the screen, as the person sees it
/** The whole screen: grim on Linux, the desktop's own copy on Windows (scripts/ci/screenshot.ps1). Says where it went. */
export function shot(name) {
    mkdirSync(run.out, { recursive: true });
    const file = join(run.out, name);
    if (WIN) spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts', 'ci', 'screenshot.ps1'), '-Out', file], { timeout: SYNC_MS, windowsHide: true });
    else spawnSync('grim', [file], { timeout: SYNC_MS });
    console.log(existsSync(file) ? `SCREENSHOT ${file}` : `  no screenshot could be taken: ${file}`);
    return existsSync(file);
}
/** A key, as the person's keyboard sends it to the window in front (wtype on Wayland; SendKeys on Windows). */
export function pressKey(key) {
    if (WIN) spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${key === 'Escape' ? '{ESC}' : key}')`], { timeout: SYNC_MS, windowsHide: true });
    else spawnSync('wtype', ['-k', key], { timeout: SYNC_MS });
}
/** The keys that work a window without a mouse, as this system's keyboard names them; `Back` is Shift and Tab together. */
const PERSON_KEYS = WIN ? { Tab: '{TAB}', Back: '+{TAB}', Enter: '{ENTER}', Space: ' ' } : { Tab: 'Tab', Enter: 'Return', Space: 'space' };
export function personKey(name) {
    if (name === 'Back' && !WIN) spawnSync('wtype', ['-M', 'shift', '-k', 'Tab', '-m', 'shift'], { timeout: SYNC_MS });
    else pressKey(PERSON_KEYS[name]);
}
/** Windows: the person's hand on the tray and on the launcher's question (scripts/tray-hand.ps1): `{ ok, front, said }`. */
export function trayHand(what, args = {}) {
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts', 'tray-hand.ps1'), '-Do', what, ...Object.entries(args).flatMap(([name, value]) => value === true ? [`-${name}`] : [`-${name}`, String(value)])], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    try { return JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { return { ok: false, front: null, said: `the hand did not answer: ${`${r.error?.message ?? ''} ${r.stderr ?? ''} ${r.stdout ?? ''}`.trim().slice(0, 300)}` }; }
}
/** The window in front: `{ title, process, pid }`, or null when it cannot be read. */
export function windowInFront() {
    if (WIN) return trayHand('front').front;
    try {
        const w = JSON.parse(spawnSync('hyprctl', ['activewindow', '-j'], { encoding: 'utf8', timeout: SYNC_MS }).stdout);
        return { title: w.title ?? '', process: w.class ?? '', pid: w.pid ?? 0 };
    } catch { return null; }
}
/** Whether that is the question of the launcher `pid`. */
export const questionInFront = (front, pid) => front?.pid === pid && front.title === 'Genie';
/** A key for the launcher's question and for nothing else: with another window in front, which would get it, it is not pressed. `{ ok, front }`. */
export function pressInQuestion(key, pid) {
    if (WIN) return trayHand('keys', { Of: pid, Keys: key });
    const front = windowInFront(), ok = questionInFront(front, pid);
    if (ok) pressKey(key);
    return { ok, front };
}
/**
 * THE LINUX TRAY'S MENU, OPENED AS A PERSON OPENS IT (best effort, for a screenshot; quit-keeps-host-cdp.mjs's way):
 * Waybar draws a StatusNotifierItem's menu and only a pointer opens it. Omarchy keeps the tray's icons in a drawer behind
 * its "<": the cursor goes there (Hyprland's dispatch or ydotool, checked with `hyprctl cursorpos`), the bar is read again,
 * and the icon that appeared is right-clicked. Each step says whether it worked; a row never fails on it.
 */
function screenPixels() {
    const r = spawnSync('grim', ['-t', 'ppm', '-'], { maxBuffer: 64 * 1024 * 1024, timeout: SYNC_MS, encoding: 'buffer' });
    if (r.status !== 0 || !r.stdout || r.stdout.length < 16) return null;
    return parsePpm(r.stdout);
}
/** grim's `-t ppm` output (binary P6, maxval 255) as { w, h, px } (px: RGB, row by row); null for anything else. */
export function parsePpm(buf) {
    const fields = [];
    let i = 0;
    const space = (b) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;
    while (fields.length < 4 && i < buf.length) {
        while (space(buf[i])) i++;
        let j = i;
        while (j < buf.length && !space(buf[j])) j++;
        fields.push(buf.subarray(i, j).toString('latin1'));
        i = j;
    }
    if (fields[0] !== 'P6' || fields[3] !== '255') return null;
    return { w: Number(fields[1]), h: Number(fields[2]), px: buf.subarray(i + 1) };
}

// ---------------------------------------------------------------- the desktop kept quiet while a window is measured
/*
 * THE DESKTOP'S OWN NOTIFICATIONS ARE NOT GENIE'S, AND ARE GONE BEFORE A GENIE WINDOW IS JUDGED (beta.68's gate, item
 * 1215-173036-291009: step 7's tray panel under Omarchy's four first-run toasts, 2017 of 3264 edge pixels). Measured on
 * the queue's Omarchy 4.5 image (items 1215-181909-d0db32, 1215-182343-522402, 1215-183409-be41d7): its notifier is the
 * Omarchy shell (quickshell -p /usr/share/omarchy/shell); first run posts critical toasts that never time out (the last
 * of them from a detached step that waits for the network); org.freedesktop.Notifications.CloseNotification answers and
 * removes nothing; the shell's own IPC (`omarchy-shell notifications dismissAll`) takes them all down; Do Not Disturb
 * silences an app's toast but not Omarchy's own nor a bare `notify-send -u critical`. So: first run waited out, DND on
 * for the rest of the run, every toast dismissed, and the toast count read where a frame is judged
 * (test/launcher-quiet-desktop.test.ts).
 */
const OMARCHY_TREE = '/usr/share/omarchy';
/** The environment `omarchy-shell` needs, from a row that is not one of the session's apps; null with no Omarchy shell. */
export function omarchyShellEnv(base = process.env, exists = existsSync, uid = process.getuid?.() ?? 1000) {
    const tree = base.OMARCHY_PATH || OMARCHY_TREE;
    if (!exists(`${tree}/shell/shell.qml`)) return null;
    return { ...base, OMARCHY_PATH: tree, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', XDG_RUNTIME_DIR: base.XDG_RUNTIME_DIR || `/run/user/${uid}` };
}
/** The shell's `notifications probe` answer: `{toasts, dnd}`, or null for anything else (never a made-up 0). */
export function notifierState(text) {
    for (const line of String(text ?? '').split('\n')) {
        try {
            const j = JSON.parse(line);
            if (j && Number.isInteger(j.toasts)) return { toasts: j.toasts, dnd: j.doNotDisturb === true };
        } catch { /* not its answer */ }
    }
    return null;
}
/** Omarchy's first run still running (its provisioning, or its detached first-run step that posts once online). */
export function firstRunPending(argvs) {
    return argvs.some((argv) => argv.some((a) => /(^|\/)omarchy-provision-first-run$/.test(a) || a.includes('/install/user/first-run/')));
}
/**
 * Who spoiled a watched window's frames. A frame is `{off, n, toasts}` (toasts: the notifier's count as it was grabbed;
 * null when unread) or null (no frame). Bad frames drawn while the desktop showed toasts are the OS notifier's; any
 * other bad frame is Genie's own and is never excused. `rewatch`: every bad frame was under toasts, so the window is
 * judged again once they are dismissed.
 */
export function badFramesCause(frames, limit) {
    let bad = 0;
    let underToasts = 0;
    for (const f of frames) {
        if (f && f.off <= limit) continue;
        bad++;
        if (f && Number.isInteger(f.toasts) && f.toasts > 0) underToasts++;
    }
    return { bad, underToasts, withoutToasts: bad - underToasts, rewatch: bad > 0 && underToasts === bad };
}
/** An `omarchy-shell` call: `{status, out, err}`; null with no Omarchy shell. */
export function omarchyShell(...args) {
    const env = omarchyShellEnv();
    if (!env) return null;
    const r = spawnSync('omarchy-shell', args, { encoding: 'utf8', timeout: 5_000, env });
    return { status: r.status, out: String(r.stdout ?? '').trim(), err: String(r.stderr || r.error?.code || '').trim() };
}
/** What the Omarchy shell draws now: `{toasts, dnd}`, or null (no shell, or it did not answer). */
export function notifierNow() {
    if (WIN) return null;
    const r = omarchyShell('notifications', 'probe');
    return r ? notifierState(r.out) : null;
}
function processArgvs() {
    const out = [];
    for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
        try { out.push(readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)); } catch { /* gone */ }
    }
    return out;
}
let firstRunSettled = false;
/**
 * The desktop made quiet (Linux; Windows has no notifier the rows meet): on Omarchy, its first run waited out (once,
 * up to 3 min), Do Not Disturb turned on, every toast dismissed through the shell's own IPC and the count read back;
 * elsewhere, mako's, swaync's or dunst's own dismiss-all. Returns `{toasts, said}`: toasts is what the notifier still
 * draws (null when it cannot be read).
 */
export function quietDesktop() {
    if (WIN) return { toasts: 0, said: 'windows' };
    const said = [];
    if (omarchyShellEnv()) {
        if (!firstRunSettled) {
            const t0 = Date.now();
            while (firstRunPending(processArgvs()) && Date.now() - t0 < 180_000) spawnSync('sleep', ['1']);
            said.push(firstRunPending(processArgvs()) ? 'Omarchy\'s first run still runs after 180 s' : `Omarchy's first run done (waited ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
            const dnd = omarchyShell('notifications', 'setDnd', 'on');
            said.push(`do not disturb: ${dnd.out || dnd.err}`);
            firstRunSettled = true;
        }
        const d = omarchyShell('notifications', 'dismissAll');
        said.push(`dismissAll: ${d.out || d.err || `exit ${d.status}`}`);
        spawnSync('sleep', ['0.4']);
        const now = notifierNow();
        said.push(`toasts now ${now ? now.toasts : 'unread'}`);
        return { toasts: now ? now.toasts : null, said: said.join('; ') };
    }
    for (const [cmd, ...args] of [['makoctl', 'dismiss', '--all'], ['swaync-client', '--close-all'], ['dunstctl', 'close-all']]) {
        const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5_000 });
        if (r.status === 0) said.push(`${cmd} ${args.join(' ')}: done`);
    }
    spawnSync('sleep', ['0.4']);
    return { toasts: null, said: said.join('; ') || 'no notification daemon answered' };
}

// ---------------------------------------------------------------- the tray panel's own pixels (Tynn #788)
/** The tray panel's page paints its padding nothing but this (#100c28). */
export const PANEL_RGB = [0x10, 0x0c, 0x28];
const near = (img, k, rgb, tol) => Math.abs(img.px[k] - rgb[0]) <= tol && Math.abs(img.px[k + 1] - rgb[1]) <= tol && Math.abs(img.px[k + 2] - rgb[2]) <= tol;
/**
 * THE PANEL'S EDGE PIXELS: every pixel of its padding bands (left, right, top and bottom, inside its border and clear of
 * its rounded corners) in a frame of exactly its window's rectangle, compared with its colour. Tolerance 12 a channel
 * (the compositor's own rounding). A toast, a tooltip, a window drawn over it, or the panel not yet drawn to its full
 * rectangle (Hyprland's pop-in, #788) changes them. The row allows 3% of them to differ.
 */
export function edgePixels(img, rgb = PANEL_RGB, tol = 12) {
    let n = 0;
    let off = 0;
    let first = null;
    const look = (u, v) => {
        if (u < 0 || v < 0 || u >= img.w || v >= img.h) return;
        n++;
        const k = (v * img.w + u) * 3;
        if (!near(img, k, rgb, tol)) { off++; if (!first) first = `(${u},${v}) rgb(${img.px[k]},${img.px[k + 1]},${img.px[k + 2]})`; }
    };
    for (let v = 18; v < img.h - 18; v++) for (const u of [2, 3, 4, img.w - 5, img.w - 4, img.w - 3]) look(u, v);
    for (let u = 18; u < img.w - 18; u++) for (const v of [2, 3, img.h - 4, img.h - 3]) look(u, v);
    return { n, off, first };
}
/** The launch pad's window below its aurora: the theme's .win::after, #0a0820. */
export const PAD_RGB = [0x0a, 0x08, 0x20];
/**
 * THE LAUNCH PAD'S EDGE PIXELS (#788), as edgePixels is the panel's: in a frame of exactly its window (520x640), its side
 * bands (columns 2-4 in from each edge) from 45% of its height down, where the theme's aurora has faded into #0a0820, and
 * its bottom band, clear of its 34 px padding's words. Tolerance 12 a channel. A cut pad, or a window over its edge,
 * changes them.
 */
export function padEdgePixels(img, rgb = PAD_RGB, tol = 12) {
    let n = 0;
    let off = 0;
    let first = null;
    const look = (u, v) => {
        if (u < 0 || v < 0 || u >= img.w || v >= img.h) return;
        n++;
        const k = (v * img.w + u) * 3;
        if (!near(img, k, rgb, tol)) { off++; if (!first) first = `(${u},${v}) rgb(${img.px[k]},${img.px[k + 1]},${img.px[k + 2]})`; }
    };
    for (let v = Math.floor(img.h * 0.45); v < img.h - 18; v++) for (const u of [2, 3, 4, img.w - 5, img.w - 4, img.w - 3]) look(u, v);
    for (let u = 18; u < img.w - 18; u++) for (const v of [img.h - 6, img.h - 5, img.h - 4, img.h - 3]) look(u, v);
    return { n, off, first };
}
/**
 * WHERE THE PANEL IS DRAWN, as the frame shows it: the first and last column, and row, at least `share` of whose pixels
 * are the panel's colour (its words and icons sit inside; what is behind it is not its colour). { x, y, w, h } in the
 * frame's own coordinates, or null when nothing of it is there.
 */
export function panelBounds(img, rgb = PANEL_RGB, tol = 12, share = 0.3) {
    const cols = new Uint32Array(img.w);
    const rows = new Uint32Array(img.h);
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (near(img, (y * img.w + x) * 3, rgb, tol)) { cols[x]++; rows[y]++; }
    const firstLast = (counts, len) => { let a = -1; let b = -1; for (let i = 0; i < counts.length; i++) if (counts[i] >= len * share) { if (a < 0) a = i; b = i; } return a < 0 ? null : [a, b]; };
    const xs = firstLast(cols, img.h);
    const ys = firstLast(rows, img.w);
    if (!xs || !ys) return null;
    return { x: xs[0], y: ys[0], w: xs[1] - xs[0] + 1, h: ys[1] - ys[0] + 1 };
}
/** A frame ({ w, h, px } RGB) as a PNG file's bytes (8-bit RGB, no filter), so the frame a check read can be kept. */
export function pngOf(img) {
    const table = pngOf.crc ??= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
        return Buffer.concat([len, body, sum]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(img.w, 0); ihdr.writeUInt32BE(img.h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const stride = img.w * 3;
    const raw = Buffer.alloc((stride + 1) * img.h);
    for (let y = 0; y < img.h; y++) img.px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function cursorAt() {
    const r = spawnSync('hyprctl', ['-i', '0', 'cursorpos'], { encoding: 'utf8', timeout: SYNC_MS });
    const m = /(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(r.stdout ?? '');
    return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}
function runsOf(w, from, hit) {
    const out = [];
    for (let x = from; x < w; x++) {
        if (!hit(x)) continue;
        const last = out[out.length - 1];
        if (last && x - last.to <= 3) last.to = x; else out.push({ from: x, to: x });
    }
    return out;
}
const lum = (img, x, y) => { const k = (y * img.w + x) * 3; return (img.px[k] + img.px[k + 1] + img.px[k + 2]) / 3; };
const YDOTOOL_SOCK = '/tmp/genie-ydotool.sock';
let ydotoolUp = false;
export function ydotool(args) {
    if (!ydotoolUp) {
        // -Sy: the test image carries no sync database, and `pacman -S` alone answers "target not found" (the webkit rows in
        // scripts/ci/linux.sh install the same way). What it said is printed: a silent failure cost L5 its tray menu shot.
        if (spawnSync('sh', ['-c', 'command -v ydotool'], { timeout: SYNC_MS }).status !== 0) {
            const got = spawnSync('sudo', ['-n', 'pacman', '-Sy', '--needed', '--noconfirm', 'ydotool'], { encoding: 'utf8', timeout: 180_000 });
            console.log(`  linux tray: pacman -Sy ydotool: exit ${got.status} ${String(got.stderr || got.stdout || '').trim().split('\n').slice(-2).join(' | ').slice(0, 200)}`);
        }
        const ids = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;
        spawn('sudo', ['-n', 'ydotoold', `--socket-path=${YDOTOOL_SOCK}`, `--socket-own=${ids}`], { detached: true, stdio: 'ignore' }).unref();
        for (let i = 0; i < 50 && !existsSync(YDOTOOL_SOCK); i++) spawnSync('sleep', ['0.1']);
        console.log(`  linux tray: ydotoold's socket ${existsSync(YDOTOOL_SOCK) ? 'is up' : 'did not appear in 5 s'}`);
        ydotoolUp = true;
    }
    return spawnSync('ydotool', args, { encoding: 'utf8', timeout: SYNC_MS, env: { ...process.env, YDOTOOL_SOCKET: YDOTOOL_SOCK } });
}
export function moveCursor(x, y) {
    for (let i = 0; i < 12; i++) {
        const c = cursorAt();
        if (!c) break;
        const dx = Math.round(x - c.x);
        const dy = Math.round(y - c.y);
        if (Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return `ydotool, ${i} move(s)`;
        const r = ydotool(['mousemove', '-x', String(Math.max(-400, Math.min(400, dx))), '-y', String(Math.max(-400, Math.min(400, dy)))]);
        if (r.status !== 0) { console.log(`  linux tray: ydotool mousemove: exit ${r.status} ${r.error ? r.error.message : ''} ${String(r.stderr || r.stdout || '').trim().slice(0, 160)}`); break; }
        spawnSync('sleep', ['0.15']);
    }
    const tries = [
        ['hyprctl', ['-i', '0', 'dispatch', 'movecursor', String(x), String(y)]],
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch("movecursor", "${x} ${y}")`]],
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch("movecursor ${x} ${y}")`]],
        // Hyprland's Lua config takes a dispatcher object, not its name ("hl.dispatch: expected a dispatcher").
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch(hl.dsp.movecursor(${x}, ${y}))`]],
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch(hl.dsp.movecursor({ x = ${x}, y = ${y} }))`]],
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch(hl.dsp.cursor.move(${x}, ${y}))`]],
        ['hyprctl', ['-i', '0', 'eval', `hl.dispatch(hl.dsp.cursor.move({ x = ${x}, y = ${y} }))`]],
    ];
    for (const [cmd, args] of tries) {
        const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: SYNC_MS });
        const c = cursorAt();
        if (c && Math.abs(c.x - x) <= 3 && Math.abs(c.y - y) <= 3) return args.slice(2).join(' ');
        console.log(`  linux tray: ${args.slice(2).join(' ')} -> ${String(r.stdout ?? '').trim().slice(0, 80)} (cursor ${JSON.stringify(c)})`);
    }
    return null;
}
export function openLinuxTrayMenu() {
    const bar = screenPixels();
    if (!bar) { console.log('  linux tray: the screen could not be read (grim -t ppm)'); return false; }
    const rows = Math.min(28, bar.h);
    const bright = (img) => (x) => { for (let y = 4; y < rows - 4; y++) if (lum(img, x, y) > 120) return true; return false; };
    const glyphs = runsOf(bar.w, Math.floor(bar.w * 0.75), bright(bar));
    console.log(`  linux tray: the bar's right group: ${JSON.stringify(glyphs)}`);
    if (glyphs.length === 0) return false;
    const expander = { x: Math.round((glyphs[0].from + glyphs[0].to) / 2), y: Math.round(rows / 2) };
    const how = moveCursor(expander.x, expander.y);
    if (!how) { console.log('  linux tray: Hyprland did not move the cursor'); return false; }
    console.log(`  linux tray: the cursor is on the drawer at ${expander.x},${expander.y} (${how})`);
    spawnSync('sleep', ['1.2']);
    const open = screenPixels();
    if (!open) return false;
    const changed = runsOf(open.w, Math.floor(open.w * 0.5), (x) => { for (let y = 0; y < rows; y++) if (Math.abs(lum(open, x, y) - lum(bar, x, y)) > 40) return true; return false; });
    console.log(`  linux tray: what the drawer showed: ${JSON.stringify(changed)}`);
    const icons = changed.filter((r) => r.to - r.from >= 8 && Math.abs((r.from + r.to) / 2 - expander.x) > 10);
    if (icons.length === 0) return false;
    const ours = icons[icons.length - 1];
    const at = { x: Math.round((ours.from + ours.to) / 2), y: expander.y };
    if (!moveCursor(at.x, at.y)) return false;
    const click = ydotool(['click', '0xC1']);
    console.log(`  linux tray: right-click on ${at.x},${at.y} (ydotool exit ${click.status}${click.stderr ? `: ${String(click.stderr).trim().slice(0, 120)}` : ''})`);
    return click.status === 0;
}

/** What the launcher `pid`'s tray icon says when pointed at, asked of the session bus as the bar asks it (Linux). */
export function trayTipOnBus(pid) {
    const names = spawnSync('busctl', ['--user', 'list', '--no-legend', '--acquired'], { encoding: 'utf8', timeout: SYNC_MS });
    const name = String(names.stdout ?? '').split('\n').map((l) => l.trim().split(/\s+/)[0]).find((n) => n.startsWith(`org.kde.StatusNotifierItem-${pid}-`));
    if (!name) return `(no tray icon of ${pid} on the bus)`;
    const r = spawnSync('busctl', ['--user', '--json=short', 'get-property', name, '/StatusNotifierItem', 'org.kde.StatusNotifierItem', 'ToolTip'], { encoding: 'utf8', timeout: SYNC_MS });
    return r.status === 0 ? String(r.stdout).trim() : `(unread: ${String(r.stderr ?? r.error?.message ?? '').trim().slice(0, 160)})`;
}
/** The pointer taken off whatever it rests on, and put back: what it points at is then asked for its words again (Linux). */
export function restTrayTip() {
    const at = cursorAt();
    if (!at) { console.log('  linux tray: the pointer could not be read'); return; }
    console.log(`  linux tray: the pointer rests at ${at.x},${at.y}`);
    moveCursor(400, 400);
    spawnSync('sleep', ['1.5']);
    moveCursor(at.x, at.y);
    spawnSync('sleep', ['1.5']);
}

/**
 * THE LINUX TRAY'S ICON, LEFT-CLICKED AS A PERSON CLICKS IT (Tynn #1058, #1514: a left click on a StatusNotifierItem is
 * its Activate, which opens Genie's tray panel). The drawer behind Omarchy's "<" opened as `openLinuxTrayMenu` opens it,
 * then each icon it showed is left-clicked, right to left, until `opened()` says the panel is up. Returns where the click
 * was ({x, y}, the screen's pixels), or null with each step said.
 */
export async function leftClickLinuxTrayIcon(opened) {
    const bar = screenPixels();
    if (!bar) { console.log('  linux tray: the screen could not be read (grim -t ppm)'); return null; }
    const rows = Math.min(28, bar.h);
    const bright = (img) => (x) => { for (let y = 4; y < rows - 4; y++) if (lum(img, x, y) > 120) return true; return false; };
    const glyphs = runsOf(bar.w, Math.floor(bar.w * 0.75), bright(bar));
    console.log(`  linux tray: the bar's right group: ${JSON.stringify(glyphs)}`);
    if (glyphs.length === 0) return null;
    const expander = { x: Math.round((glyphs[0].from + glyphs[0].to) / 2), y: Math.round(rows / 2) };
    const how = moveCursor(expander.x, expander.y);
    if (!how) { console.log('  linux tray: Hyprland did not move the cursor'); return null; }
    console.log(`  linux tray: the cursor is on the drawer at ${expander.x},${expander.y} (${how})`);
    spawnSync('sleep', ['1.2']);
    const open = screenPixels();
    if (!open) return null;
    const changed = runsOf(open.w, Math.floor(open.w * 0.5), (x) => { for (let y = 0; y < rows; y++) if (Math.abs(lum(open, x, y) - lum(bar, x, y)) > 40) return true; return false; });
    console.log(`  linux tray: what the drawer showed: ${JSON.stringify(changed)}`);
    const icons = changed.filter((r) => r.to - r.from >= 8 && Math.abs((r.from + r.to) / 2 - expander.x) > 10).reverse();
    for (const icon of icons) {
        const at = { x: Math.round((icon.from + icon.to) / 2), y: expander.y };
        if (!moveCursor(at.x, at.y)) return null;
        const click = ydotool(['click', '0xC0']);
        console.log(`  linux tray: left-click on ${at.x},${at.y} (ydotool exit ${click.status}${click.stderr ? `: ${String(click.stderr).trim().slice(0, 120)}` : ''})`);
        if (click.status === 0 && (await opened())) return at;
        pressKey('Escape');
    }
    return null;
}

// ---------------------------------------------------------------- ports, CDP (Genie's page)
/** Is anything answering HTTP on the port? Bounded: a port that accepts and never answers counts as busy, after 3 s. */
export async function answers(port) {
    try {
        await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3_000) });
        return true;
    } catch (e) {
        return e?.name === 'TimeoutError' ? 'accepts but does not answer' : false;
    }
}
/** Who holds a listening port, in the OS's words (`ss -ltnp` and each owner's command line; Linux only). */
function portOwners(port) {
    if (process.platform !== 'linux') return '(not read off Linux)';
    let ss = '';
    try { ss = execFileSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8', timeout: SYNC_MS }).trim(); } catch (e) { return `ss failed: ${e.message}`; }
    const pids = [...new Set([...ss.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1])))];
    return [`  ss -ltnp 'sport = :${port}':`, `    ${ss || '(no listener)'}`, ...pids.map((pid) => `    pid ${pid}: ${commandLine(pid).slice(0, 300)}`)].join('\n');
}
/**
 * A port the previous Genie should have let go of: named, given 30 s to come free, and if it is STILL held a failed check
 * (someone holds a dead Genie's port, a finding of its own) and the run carries on on the first free port above.
 */
export async function freePort(port, label, id) {
    step(id, `is the ${label} port ${port} free? (≤ 3 s)`);
    const busy = await answers(port);
    if (!busy) return port;
    console.log(`  the ${label} port ${port} is held (${busy === true ? 'it answers' : busy}):`);
    console.log(portOwners(port));
    const freed = await until(async () => !(await answers(port)), 30_000, 1_000);
    if (freed) { console.log(`  the ${label} port ${port} came free`); return port; }
    check(false, `${id}. the ${label} port ${port} is still held after the previous Genie ended (its holder is named above)`);
    for (let p = port + 100; p < port + 200; p++) if (!(await answers(p))) { console.log(`  this run uses the ${label} port ${p} instead`); return p; }
    refuse(`no free ${label} port in ${port + 100}..${port + 199}`);
}
export async function targetOn(port, kind, ms) {
    let last = 'no attempt';
    const found = await until(async () => {
        try {
            const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3_000) })).json();
            // Genie's MAIN window by its URL (cdp-main-window.mjs): the host-wait window opens first and has no window.genie.
            const t = kind === 'page' ? mainWindow(targets) : targets.find((x) => x.webSocketDebuggerUrl);
            if (!t) last = `no ${kind} yet (${targets.length} targets)`;
            return t ?? null;
        } catch (e) { last = String(e?.message ?? e); return null; }
    }, ms);
    if (!found) throw new Error(`no ${kind} on port ${port} within ${Math.round(ms / 1000)} s: ${last}`);
    return found;
}
export class Cdp {
    #ws; #id = 1; #pending = new Map(); #label;
    static async connect(url, label) {
        const c = new Cdp();
        c.#label = label;
        c.#ws = new WebSocket(url);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        c.#ws.addEventListener('close', () => { for (const r of c.#pending.values()) r({ error: { message: 'socket closed' } }); c.#pending.clear(); });
        await within(15_000, `the ${label} socket`, new Promise((res, rej) => {
            c.#ws.addEventListener('open', res, { once: true });
            c.#ws.addEventListener('error', () => rej(new Error(`${label}: socket error`)), { once: true });
        }));
        return c;
    }
    send(method, params = {}, ms = 30_000) {
        const id = this.#id++;
        return within(ms, `${this.#label} ${method}`, new Promise((r) => { this.#pending.set(id, r); this.#ws.send(JSON.stringify({ id, method, params })); }))
            .finally(() => this.#pending.delete(id));
    }
    async evaluate(expression, ms = 30_000) {
        const f = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, ms);
        if (f.error) throw new Error(`${this.#label}: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`${this.#label} threw: ${f.result.exceptionDetails.exception?.description ?? f.result.exceptionDetails.text ?? '?'}`);
        return f.result.result.value;
    }
    close() { try { this.#ws.close(); } catch { /* gone */ } }
}

// ---------------------------------------------------------------- this tree's Electron, as the client the row drives
function launchArgs() {
    const args = [];
    if (process.platform === 'linux') {
        args.push('--no-sandbox');
        if (process.env.XDG_SESSION_TYPE === 'x11' || process.env.XDG_SESSION_TYPE === 'wayland') args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    }
    for (const a of (process.env.LAUNCHER_ROW_ARGS ?? '').split(/\s+/)) if (a && !args.includes(a)) args.push(a);
    return args;
}
/** Electron's binary, by its own path (node_modules/electron's answer): never npx, which reads npm's cache under the home. */
const electronBinary = () => createRequire(import.meta.url)('electron');
/**
 * This tree's Electron as a Genie client, told the launcher's environment as the launcher tells the client it starts
 * (GENIE_LAUNCHER_EXE, GENIE_LAUNCHER_HOST_BUILD), so it adopts that host and attaches to that launcher; its page on the
 * debugger port, its window.genie loaded. Every wait is bounded and named by the caller's step. With `program` (Tynn #1058
 * L8, version-skew), an INSTALLED client build is run instead, from its own folder: the real program of that build.
 */
export async function openClient({ label, id, port, launcherExe, hostBuild, program = null }) {
    step(`${id}a`, `launching Genie (${program ? `the installed ${program}` : "this tree's Electron"}, ${label}), linked to the host ${hostBuild}`);
    mkdirSync(run.out, { recursive: true });
    const log = join(run.out, `client-${label}.log`);
    const out = openSync(log, 'a');
    const argv = [...(program ? [] : ['.']), `--remote-debugging-port=${port}`, ...launchArgs()];
    const child = spawn(program ?? electronBinary(), argv, { detached: !WIN, stdio: ['ignore', out, out], windowsHide: false, env: { ...process.env, GENIE_LAUNCHER_EXE: launcherExe, GENIE_LAUNCHER_HOST_BUILD: hostBuild, GENIE_PAGE_PROBE: '1' } });
    let gone = false;
    child.once('exit', () => { gone = true; });
    child.once('error', () => { gone = true; });
    console.log(`  launched (${label}) pid ${child.pid}: ${program ?? 'electron'} ${argv.join(' ')}  → ${log}`);
    const app = {
        log, pid: child.pid ?? null,
        get gone() { return gone; },
        kill() {
            if (gone || !child.pid) return;
            try {
                if (WIN) execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', timeout: SYNC_MS });
                else process.kill(-child.pid, 'SIGKILL');
            } catch { /* gone */ }
        },
    };
    const session = { app, cdp: null };
    step(`${id}b`, `waiting for the window on the debugger port ${port} (≤ 90 s)`);
    const page = await targetOn(port, 'page', 90_000);
    session.cdp = await Cdp.connect(page.webSocketDebuggerUrl, `${label} page`);
    step(`${id}c`, 'waiting for the page to load window.genie (≤ 60 s)');
    const ready = await until(() => session.cdp.evaluate('typeof window.genie === "object" && document.readyState === "complete"', 5_000), 60_000);
    if (ready !== true) throw new Error(`${label}: window.genie never appeared within 60 s`);
    return session;
}

// ---------------------------------------------------------------- the ledger's word: which pid streams, up to which tick
export async function ticksOf(cdp, agentId) {
    const json = await cdp.evaluate(`window.genieTest.agentDetail(${JSON.stringify(agentId)}).then((d) => JSON.stringify({ running: d?.session?.running ?? null, rows: d?.rows ?? [] }))`, 10_000);
    const detail = JSON.parse(json);
    const text = JSON.stringify(detail.rows);
    const ticks = new Map();
    for (const m of text.matchAll(/tick (\d+) pid (\d+)/g)) ticks.set(Number(m[1]), Number(m[2]));
    const pids = [...new Set(ticks.values())];
    const max = ticks.size === 0 ? 0 : Math.max(...ticks.keys());
    return { running: detail.running, ticks, pids, max, size: text.length };
}
/**
 * CHECK 14t: an agent restored under the new host streams from a NEW provider (item 1218-015619-710676, run 1). Its ledger
 * grew since `before` (read after the host update, when the old provider had gone), and it shows a provider other than
 * the one `seen` at check 4: another pid, or the SAME pid naming another process (`identityNow` gives its creation time;
 * Windows hands a freed pid out again within seconds: ticker-3's old provider pid 2704 became the new host's spawn host).
 * `before` null: the ledger could not be read before the wait, so growth is not asked for.
 * @returns {{ ok: boolean, why: string }}
 */
export function restoredStream(before, x, seen, identityNow) {
    if (!x) return { ok: false, why: 'its ledger could not be read' };
    const said = `ticks to ${x.max}, pids ${JSON.stringify(x.pids)}, ledger ${before?.size ?? '(unread)'} → ${x.size} chars`;
    if (!x.running) return { ok: false, why: `its session is not running (${said})` };
    if (before && x.size <= before.size) return { ok: false, why: `its ledger did not grow (${said})` };
    if (x.pids.some((p) => p !== seen.pid)) return { ok: true, why: said };
    if (!x.pids.includes(seen.pid)) return { ok: false, why: `no provider in its ledger (${said})` };
    const now = identityNow(seen.pid);
    if (typeof seen.created === 'number' && typeof now === 'number' && now !== seen.created) {
        return { ok: true, why: `${said}; pid ${seen.pid} is a NEW process (created ${now}; the provider before the update was created ${seen.created}): the pid was handed out again` };
    }
    const what = now === null ? 'has gone' : typeof now !== 'number' || typeof seen.created !== 'number' ? 'could not be told apart from the provider before the update (its creation time unread)' : 'is still the provider from before the update';
    return { ok: false, why: `no new provider in its ledger (${said}; pid ${seen.pid} ${what})` };
}
/** The first tick missing from `from` to `to`, or null when every one is there. */
export const contiguous = (ticks, from, to) => { for (let n = from; n <= to; n++) if (!ticks.has(n)) return n; return null; };

// ---------------------------------------------------------------- the launcher's control wire, spoken from Node
/**
 * THE CONTROL WIRE (native/launcher/src/control.rs): JSON lines on the endpoint `<runtime>/launcher.json` names (a per-user
 * named pipe on Windows, `launcher.sock` elsewhere), the token in `<runtime>/launcher.token`, a `hello` with an offer at
 * the launcher's own schema (read from launcher.json, so the pair always agrees), then calls and their results. Every
 * answer is `{ok, value | reason, welcome}`, never a throw: a launcher that is not there, refuses or does not answer is said.
 */
export const launcherRecordIn = (runtime) => readJson(join(runtime, 'launcher.json'));
function wireOpen(runtime, ms) {
    return new Promise((resolveIt) => {
        const record = launcherRecordIn(runtime);
        const token = readOr(join(runtime, 'launcher.token')).trim();
        if (!record?.endpoint || !token) { resolveIt({ error: `no launcher record or token in ${runtime}` }); return; }
        const socket = connect({ path: record.endpoint });
        let buffer = '';
        const frames = [];
        const waiters = [];
        const timer = setTimeout(() => { socket.destroy(); resolveIt({ error: `the launcher's endpoint ${record.endpoint} did not welcome within ${Math.round(ms / 1000)} s` }); }, ms);
        const deliver = (frame) => { const w = waiters.findIndex((x) => x.match(frame)); if (w >= 0) waiters.splice(w, 1)[0].resolve(frame); else frames.push(frame); };
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            buffer += chunk;
            let i;
            while ((i = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, i).trim();
                buffer = buffer.slice(i + 1);
                if (!line) continue;
                try { deliver(JSON.parse(line)); } catch { /* not a frame */ }
            }
        });
        const closed = [];
        socket.on('close', () => { for (const w of waiters.splice(0)) w.resolve(null); for (const c of closed) c(); });
        socket.on('error', (e) => { clearTimeout(timer); resolveIt({ error: `the launcher's endpoint ${record.endpoint}: ${e.message}` }); });
        const next = (match, wait) => {
            const at = frames.findIndex(match);
            if (at >= 0) return Promise.resolve(frames.splice(at, 1)[0]);
            return new Promise((r) => { const w = { match, resolve: r }; waiters.push(w); setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); r(null); } }, wait); });
        };
        socket.on('connect', async () => {
            socket.write(`${JSON.stringify({ kind: 'hello', auth: { kind: 'token', token }, label: 'genie launcher row', track: 'client', schema: record.schema, minSchema: record.schema, capabilities: ['launcher@1'] })}\n`);
            const welcome = await next((f) => f.kind === 'welcome' || f.kind === 'refused', ms);
            clearTimeout(timer);
            if (!welcome) { socket.destroy(); resolveIt({ error: 'the launcher closed the link before it welcomed' }); return; }
            if (welcome.kind === 'refused') { socket.destroy(); resolveIt({ error: `the launcher refused: ${welcome.reason}` }); return; }
            resolveIt({ socket, welcome, record, next, frames, onClose: (f) => closed.push(f) });
        });
    });
}
let callId = 0;
/** One call on a link of its own: hello, the call, its result; the link closed after, whatever happened. */
export async function wireCall(runtime, method, args = [], ms = 30_000) {
    const link = await wireOpen(runtime, Math.min(ms, 15_000));
    if (link.error) return { ok: false, reason: link.error, welcome: null };
    const id = ++callId;
    link.socket.write(`${JSON.stringify({ kind: 'call', id, method, args })}\n`);
    const result = await link.next((f) => f.kind === 'result' && f.id === id, ms);
    link.socket.destroy();
    if (!result) return { ok: false, reason: `${method} was not answered within ${Math.round(ms / 1000)} s (or the link closed)`, welcome: link.welcome };
    return result.ok === true ? { ok: true, value: result.value ?? null, welcome: link.welcome } : { ok: false, reason: result.reason ?? `${method} failed`, code: result.code, welcome: link.welcome };
}
/** A hello alone: the launcher's welcome (its pid and build), or why there is none. */
export async function wireHello(runtime, ms = 10_000) {
    const link = await wireOpen(runtime, ms);
    if (link.error) return { ok: false, reason: link.error };
    link.socket.destroy();
    return { ok: true, welcome: link.welcome, record: link.record };
}
/**
 * A link held open with `launcher.attach {pid}`, as a client holds its own: every event the launcher says on it is kept.
 * The row attaches in ITS OWN pid, so the launcher's events are observed without standing in for a window; nothing the
 * update rows do closes the clients (no closeUi, no shutDown), which would make the launcher wait for this pid.
 */
export async function wireAttach(runtime, pid) {
    const link = await wireOpen(runtime, 15_000);
    if (link.error) return { ok: false, reason: link.error, events: () => [], close() {} };
    const id = ++callId;
    link.socket.write(`${JSON.stringify({ kind: 'call', id, method: 'launcher.attach', args: [{ pid }] })}\n`);
    const result = await link.next((f) => f.kind === 'result' && f.id === id, 15_000);
    return {
        ok: result?.ok === true, reason: result?.reason ?? null,
        /** The events said on this link so far (frames of kind `event`). */
        events: () => link.frames.filter((f) => f.kind === 'event'),
        close: () => link.socket.destroy(),
    };
}
