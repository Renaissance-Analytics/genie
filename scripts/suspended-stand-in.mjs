/**
 * A STAND-IN THAT WAS NEVER WOKEN (Tynn #1643), on Windows. prism-acp 0.51.0 starts a program asleep, puts it into the group that ends together, and
 * wakes it. Where Genie's host ends between the first two, the program belongs to no group: it sleeps for good, and the row that ended the host is
 * red for a process it did not leave (measured: 5 of 120 hosts ended within 0.6 s of such a start).
 *
 * THIS FILE GOES, with its call in accounts-popover-cdp.mjs, when Genie takes the prism-acp version in which a program is born inside its group.
 *
 * Only that is cleared away: this run's own stand-in by its full path, every thread of it asleep, no work done, its parent gone. Anything else that is
 * left stays, and the row guard of scripts/ci/windows.ps1 is red for it.
 */
import { execFile } from 'node:child_process';

const END = 'END-OF-PROCESSES';
const SCRIPT = `$ErrorActionPreference = 'Stop'; $t = @{}; Get-Process | ForEach-Object { $n = 0; $s = 0; try { foreach ($x in $_.Threads) { $n++; if ("$($x.ThreadState)" -eq 'Wait' -and "$($x.WaitReason)" -eq 'Suspended') { $s++ } } } catch { $n = 0; $s = 0 }; $t[[int]$_.Id] = "$n|$s" }; `
    + `Get-CimInstance Win32_Process | ForEach-Object { $c = 0; if ($_.CreationDate) { $c = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }; $h = $t[[int]$_.ProcessId]; if (-not $h) { $h = '0|0' }; "$($_.ProcessId)|$($_.ParentProcessId)|$c|$([uint64]$_.KernelModeTime + [uint64]$_.UserModeTime)|$h|$($_.CommandLine)" }; '${END}'`;

/** The words of a command line, without their quotes. */
const words = (cmd) => [...cmd.matchAll(/"([^"]*)"|([^ "]+)/g)].map((m) => (m[1] ?? m[2]).toLowerCase());

/** @param {readonly import('./suspended-stand-in.d.mts').Left[]} rows every process there is @param {string} file the stand-in, by its full path */
export function leftSuspended(rows, file) {
    const by = new Map(rows.map((r) => [r.pid, r]));
    return rows.filter((r) => {
        // A process younger than its child only has the number its parent had.
        const parent = by.get(r.ppid), orphan = !parent || parent.created > r.created;
        return words(r.cmd).includes(file.toLowerCase()) && r.threads > 0 && r.suspended === r.threads && r.cpu === 0 && orphan;
    });
}

/** Ends those that are left, and says it in one line. How many there were. */
export async function clearSuspended(file, ports = machinePorts()) {
    const left = leftSuspended(await ports.table(), file);
    if (left.length === 0) return 0;
    for (const { pid } of left) ports.kill(pid);
    ports.log(`cleared away: ${left.length} stand-in${left.length === 1 ? '' : 's'} that prism-acp started asleep and never woke, as the host ended meanwhile (pid ${left.map((r) => r.pid).join(', ')})`);
    return left.length;
}

export function machinePorts(log = (line) => { console.log(line); }) {
    return {
        table: () => new Promise((done, failed) => {
            execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, out, err) => {
                const lines = String(out ?? '').split(/\r?\n/);
                if (error || !lines.includes(END)) { failed(new Error(`the processes could not be read: ${error ? `exit ${error.code ?? error.signal}: ${String(err).trim().slice(0, 600)}` : 'no end mark'}`)); return; }
                done(lines.flatMap((line) => {
                    const m = /^(\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|(.*)$/.exec(line);
                    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), created: Number(m[3]), cpu: Number(m[4]), threads: Number(m[5]), suspended: Number(m[6]), cmd: m[7] }] : [];
                }));
            });
        }),
        kill: (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ } },
        log,
    };
}
