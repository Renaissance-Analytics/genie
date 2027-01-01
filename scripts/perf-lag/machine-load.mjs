/**
 * HOW BUSY THE MACHINE WAS, read by another process than the one that is judged (Tynn #1629). genie-host's own profiler says nothing
 * about a moment in which it took no sample: a wait for another program silences it just as a machine that runs nobody does. This process
 * reads the machine's own counters every 10 ms, on the clock every process of a machine shares (`process.hrtime`).
 *
 * `node machine-load.mjs <file>` writes one line a reading: that clock in ms, the processors' idle time so far in ms, the time other
 * machines took from this one (Linux on a virtual machine; 0 elsewhere), the number of processors.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';

const EVERY_MS = 10;
export const sharedClockMs = () => Number(process.hrtime.bigint()) / 1e6;

/** Linux counts a processor that waits for a disk apart from an idle one; both are free. In hundredths of a second. */
export function readProcStat(text) {
    const lines = text.split('\n'), [, , , , idle, iowait, , , steal] = lines[0].trim().split(/\s+/).map(Number);
    return { idleMs: (idle + iowait) * 10, stolenMs: (steal || 0) * 10, processors: lines.filter((l) => /^cpu\d/.test(l)).length };
}
function readMachine() {
    if (process.platform === 'linux') return readProcStat(readFileSync('/proc/stat', 'utf8'));
    const all = cpus();
    return { idleMs: all.reduce((a, c) => a + c.times.idle, 0), stolenMs: 0, processors: all.length };
}

export function startMachineLoad(file) {
    writeFileSync(file, '');
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), file], { stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    return { stop: () => { child.kill(); }, readings: () => parseReadings(readFileSync(file, 'utf8')) };
}
export const parseReadings = (text) => text.split('\n').slice(0, -1).map((l) => l.split(' ').map(Number)).filter((r) => r.length === 4 && r.every(Number.isFinite))
    .map(([at, idleMs, stolenMs, processors]) => ({ at, idleMs, stolenMs, processors }));

/**
 * The machine over [fromMs, toMs] of the shared clock, or null when the readings do not cover it. `free`: how many processors had nothing
 * to do, on average. `silentMs`: how long this reader was not run either. `busy`: nobody could have been run for it: less than half a
 * processor was free, or other machines or nobody at all had it for at least half of that time.
 */
export function machineOver(readings, fromMs, toMs) {
    const a = readings.findLastIndex((r) => r.at <= fromMs), b = readings.findIndex((r) => r.at >= toMs);
    if (a < 0 || b < 0 || b <= a) return null;
    const first = readings[a], last = readings[b], wall = last.at - first.at, span = toMs - fromMs, r1 = (v) => Math.round(v * 10) / 10;
    let silentMs = 0;
    for (let i = a; i < b; i += 1) {
        const hole = Math.min(readings[i + 1].at, toMs) - Math.max(readings[i].at, fromMs);
        if (hole > 3 * EVERY_MS) silentMs += hole;
    }
    const free = Math.max(0, last.idleMs - first.idleMs) / wall, stolenMs = Math.max(0, last.stolenMs - first.stolenMs);
    return { processors: last.processors, free: r1(free), stolenMs: r1(stolenMs), silentMs: r1(silentMs), busy: free < 0.5 || stolenMs >= span / 2 || silentMs >= span / 2 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const file = process.argv[2];
    let lines = '';
    setInterval(() => { const m = readMachine(); lines += `${sharedClockMs()} ${m.idleMs} ${m.stolenMs} ${m.processors}\n`; }, EVERY_MS);
    setInterval(() => { if (lines) { appendFileSync(file, lines); lines = ''; } }, 100);
    // Never longer than what started it.
    const parent = process.ppid;
    setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 2_000);
}
