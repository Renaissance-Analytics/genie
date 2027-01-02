#!/usr/bin/env node
/**
 * A process this run started stands still, and goes on: so a picture can be taken before its answer comes. TEST MACHINE only, and
 * only ever by the pid of a process the caller started itself. Windows has no signal for it; its debuggers use this call.
 *   node scripts/hold-still.mjs --check     tries it on a child of its own: `### hold-still <check>=PASS|FAIL`, then `### hold-still=`
 */
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const WIN = process.platform === 'win32';
/** PowerShell's words for the call, and the process's own handle in `$p`. Its progress lines would stand where an error is read. */
const given = (pid, call) => `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; Add-Type -Namespace W -Name N -MemberDefinition '[DllImport("ntdll.dll")] public static extern int ${call}(IntPtr h);'; $p = Get-Process -Id ${Number(pid)}; $h = $p.Handle;`;
const powershell = (script) => ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

export function hold(pid, stop) {
    if (!WIN) { process.kill(pid, stop ? 'SIGSTOP' : 'SIGCONT'); return; }
    const call = stop ? 'NtSuspendProcess' : 'NtResumeProcess';
    const r = spawnSync('powershell', powershell(`${given(pid, call)} if ([W.N]::${call}($h) -ne 0) { exit 1 }`), { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    if (r.status !== 0) throw new Error(`${call}: ${(r.stderr || String(r.error)).trim().slice(0, 300)}`);
}

/**
 * The same, made ready beforehand, for a moment that is over in a second: on Windows the first call takes longer than that to start.
 * `now` holds it at once and says whether it did; `end` lets go of what was made ready, not of the process.
 */
export async function readyToHold(pid) {
    if (!WIN) return { now: async () => { try { process.kill(pid, 'SIGSTOP'); return true; } catch { return false; } }, end: () => {} };
    const call = 'NtSuspendProcess';
    const script = `${given(pid, call)} [Console]::Out.WriteLine('ready'); if ([Console]::In.ReadLine() -eq 'now') { [Console]::Out.WriteLine('held ' + [W.N]::${call}($h)) }`;
    const child = spawn('powershell', powershell(script), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '', over = false;
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
    child.stdin.on('error', () => { /* it has ended: said by what it wrote */ });
    child.on('error', (e) => { err += e.message; over = true; }); child.on('exit', () => { over = true; });
    const says = async (what, ms) => { const end = Date.now() + ms; while (!out.includes(what) && !over && Date.now() < end) await new Promise((r) => setTimeout(r, 10)); return out.includes(what); };
    if (!await says('ready', 60_000)) { child.kill(); throw new Error(`${call} could not be made ready: ${err.trim().slice(0, 300) || 'no answer in 60 s'}`); }
    return { now: async () => { child.stdin.write('now\n'); await says('held', 10_000); return /held 0/.test(out); }, end: () => { child.stdin.end(); child.kill(); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv[2] !== '--check') { console.error('usage: node scripts/hold-still.mjs --check'); process.exit(2); }
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
    let ticks = 0, failed = false;
    const child = spawn(process.execPath, ['-e', 'setInterval(() => process.stdout.write("."), 100)'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    child.stdout.on('data', (d) => { ticks += d.length; });
    const during = async (ms) => { const was = ticks; await new Promise((r) => setTimeout(r, ms)); return ticks - was; };
    const check = (ok, name, detail) => { console.log(`### hold-still ${name}=${ok ? 'PASS' : 'FAIL'}  ${detail}`); if (!ok) failed = true; };
    try {
        await during(1_500);
        const before = await during(3_000); check(before >= 10, '0-CONTROL-it-ticks', `${before} ticks in 3 s`);
        hold(child.pid, true); await during(500);
        const still = await during(3_000); check(still === 0, '1-held-it-does-not', `${still} ticks in 3 s`);
        hold(child.pid, false); await during(500);
        const after = await during(3_000); check(after >= 10, '2-let-go-it-goes-on', `${after} ticks in 3 s`);
        const ready = await readyToHold(child.pid), asked = Date.now(), held = await ready.now(), ms = Date.now() - asked; await during(200);
        const again = await during(3_000); check(held && ms < 500 && again === 0, '2b-made-ready-it-is-held-at-once', `${ms} ms, then ${again} ticks in 3 s`);
        ready.end(); hold(child.pid, false); await during(500);
        const goes = await during(3_000); check(goes >= 10, '2c-and-goes-on', `${goes} ticks in 3 s`);
        check(child.exitCode === null && child.signalCode === null, '3-it-is-the-same-process', `exit ${child.exitCode} ${child.signalCode}`);
    } catch (error) { check(false, 'it-ran-to-its-end', error.message); } finally { child.kill('SIGKILL'); }
    console.log(`### hold-still=${failed ? 'FAIL' : 'PASS'}`);
    process.exit(failed ? 1 : 0);
}
