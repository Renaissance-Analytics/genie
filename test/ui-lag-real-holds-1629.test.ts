import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { machineOver, parseReadings, readProcStat, sharedClockMs, startMachineLoad, type MachineOver } from '../scripts/perf-lag/machine-load.mjs';
import { hostBudgetVerdict, hostGapCause, indexProfile, type CpuProfile } from '../scripts/perf-lag/ui-lag-analyze.mjs';

/*
 * A SAMPLER THAT WAS SILENT (Tynn #1629). genie-host's own profiler takes no sample while the host waits for another program, on Windows and
 * on Linux alike (0 samples in 200 ms, runs 1231-074250-d8f406 and 1231-074258-ae3a83), and none while the machine runs nobody (1231-035938-03db7f:
 * one sample in 102.7 ms, right after two stalls of the machine). So its silence says nothing. How busy the machine was, read by another
 * process, says whose the moment was: a machine with a processor free could have run the host.
 */
const nodes: CpuProfile['nodes'] = [
    { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 3, 4, 5] },
    { id: 2, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
    { id: 3, callFrame: { functionName: '(program)', url: '', lineNumber: -1 } },
    { id: 4, callFrame: { functionName: 'readFileSync', url: 'node:fs', lineNumber: 0 } },
    { id: 5, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
];
const IDLE = 2, PROGRAM = 3, JS = 4, GC = 5;
const BUSY: MachineOver = { processors: 8, free: 0.1, stolenMs: 0, silentMs: 0, busy: true }, FREE: MachineOver = { ...BUSY, free: 6.4, busy: false };
/** Idle before and after a gap from 1000 to 1103 ms, and in it a sample of this kind at each of these moments. */
function late(kind: number, moments: readonly number[], machine: MachineOver | null) {
    const at: Array<[number, number]> = [];
    for (let t = 0; t <= 1000; t += 1) at.push([t, IDLE]);
    for (const t of moments) at.push([t, kind]);
    for (let t = 1152; t < 1300; t += 1) at.push([t, IDLE]);
    return hostGapCause(indexProfile({ nodes, startTime: 0, endTime: 1_300_000, samples: at.map(([, id]) => id), timeDeltas: at.map(([t], i) => (t - (i ? at[i - 1]![0] : 0)) * 1000) }), 1000.5, 1103.2, { machine });
}
const every = (step: number) => Array.from({ length: Math.floor(102 / step) }, (_, i) => 1001 + i * step);

describe('a late moment in which the sampler was silent', () => {
    it('counts against Genie when a processor was free, and the line says so', () => {
        for (const moments of [[], [1001]]) expect(late(PROGRAM, moments, FREE)).toMatchObject({ cause: 'genie', why: expect.stringMatching(/^no sample taken for \d+(\.\d)? ms; the machine was not busy \(6\.4 of 8 processors free, 0 ms taken by other machines, 0 ms in which its own reader was not run\)$/) });
        // One sample as the host went idle does not make the rest idle.
        expect(late(IDLE, [1001], FREE).cause).toBe('genie');
    });
    it('is the machine\'s when it was busy, with the number', () => {
        for (const moments of [[], [1001]]) expect(late(PROGRAM, moments, BUSY)).toMatchObject({ cause: 'machine', why: expect.stringContaining('the machine was busy (0.1 of 8 processors free') });
    });
    it('counts against Genie when nobody knows how busy the machine was', () => {
        expect(late(PROGRAM, [], null)).toMatchObject({ cause: 'genie', why: expect.stringContaining('how busy the machine was is not known') });
    });
    it('stays Genie\'s when a sample shows a call of Genie\'s, or its memory being cleaned up, on a busy machine too', () => {
        for (const kind of [JS, GC]) expect(late(kind, [1001], BUSY).cause).toBe('genie');
    });
    it('CONTROL: sampled moments are judged by their samples, whatever the machine did', () => {
        for (const step of [1, 1.6, 7.2, 20]) for (const machine of [BUSY, FREE, null]) {
            expect(late(PROGRAM, every(step), machine).cause, `one every ${step} ms`).toBe('genie');
            expect(late(IDLE, every(step), machine).cause, `idle, one every ${step} ms`).toBe('machine');
        }
    });
    it('what was counted against Genie is listed with why, as what was not', () => {
        const gap = (machine: MachineOver) => ({ startedMs: 1000.5, endedMs: 1103.2, ms: 102.7, cause: late(PROGRAM, [], machine) });
        expect(hostBudgetVerdict([gap(FREE), gap(BUSY)], 100)).toMatchObject({ ok: false, over: 1, counted: [{ ms: 102.7, why: expect.stringContaining('not busy') }], stalls: [{ ms: 102.7, why: expect.stringContaining('was busy') }] });
    });
});

describe('how busy the machine was', () => {
    /** Eight processors, read every 10 ms from 0 to 400, each reading `free` processors idle since the one before. */
    const read = (free: (t: number) => number, without: (t: number) => boolean = () => false, stolen: (t: number) => number = () => 0) => {
        const all = []; let idleMs = 1_000, stolenMs = 0;
        for (let at = 0; at <= 400; at += 10) { idleMs += free(at) * 10; stolenMs += stolen(at); if (!without(at)) all.push({ at, idleMs, stolenMs, processors: 8 }); }
        return all;
    };
    it('one processor free all along could have run it; less than half of one could not', () => {
        expect(machineOver(read(() => 1), 105, 205)).toEqual({ processors: 8, free: 1, stolenMs: 0, silentMs: 0, busy: false });
        expect(machineOver(read(() => 0.3), 105, 205)).toMatchObject({ free: 0.3, busy: true });
        expect(machineOver(read((t) => (t > 100 && t <= 210 ? 0 : 8)), 105, 205), 'only that moment counts').toMatchObject({ free: 0, busy: true });
    });
    it('taken by other machines, or nobody run at all, for half of it', () => {
        expect(machineOver(read(() => 7, undefined, (t) => (t > 120 && t <= 190 ? 10 : 0)), 105, 205)).toMatchObject({ stolenMs: 70, busy: true });
        expect(machineOver(read(() => 7, (t) => t > 110 && t < 190), 105, 205)).toMatchObject({ silentMs: 80, busy: true });
        expect(machineOver(read(() => 7, (t) => t > 110 && t < 150), 105, 205)).toMatchObject({ silentMs: 40, busy: false });
    });
    it('no readings on both sides of it: not known', () => {
        expect(machineOver(read(() => 1), 350, 450)).toBeNull();
        expect(machineOver(read(() => 1), -5, 50)).toBeNull();
        expect(machineOver([], 0, 10)).toBeNull();
    });
    it('a processor that waits for a disk is free; a line half written is no reading', () => {
        expect(readProcStat('cpu  100 0 50 4000 300 0 5 20 0 0\ncpu0 50 0 25 2000 150 0 2 10 0 0\ncpu1 50 0 25 2000 150 0 3 10 0 0\nintr 1\n')).toEqual({ idleMs: 43_000, stolenMs: 200, processors: 2 });
        expect(parseReadings('10.5 100 0 8\n20.5 2')).toEqual([{ at: 10.5, idleMs: 100, stolenMs: 0, processors: 8 }]);
    });
});

describe('this machine, read by another process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'real-holds-'));
    afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
    const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // The other side, a wait for another program on an idle machine, is the row's own control: a suite of tests leaves no machine idle.
    it('with more programs at work than it has processors it is busy', async () => {
        const load = startMachineLoad(join(dir, 'load.txt')), n = cpus().length;
        // The row starts the reader long before it needs it. Here the whole suite can be at work: it waits for the first reading, and for one past the end.
        const upTo = async (at: number) => { for (let i = 0; i < 100 && !load.readings().some((r) => r.at >= at); i += 1) await rest(100); };
        await upTo(0);
        const at = Array.from({ length: n * 2 }, () => spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(), 20000); setImmediate(function f() { const t = Date.now(); while (Date.now() - t < 50); setImmediate(f); })'], { stdio: 'ignore', windowsHide: true }));
        try {
            await rest(2_000);
            const from = sharedClockMs(); await rest(500); const to = sharedClockMs();
            await upTo(to);
            expect(load.readings().length, 'the machine was read').toBeGreaterThan(1);
            expect(machineOver(load.readings(), from, to)).toMatchObject({ processors: n, busy: true });
        } finally { load.stop(); for (const c of at) c.kill(); }
    }, 60_000);
});

it('the row judges by it on both systems, and shows itself that a wait for another program is counted', () => {
    const row = readFileSync(resolve('scripts/ui-lag-cdp.mjs'), 'utf8');
    expect(row).not.toMatch(/samplesEveryHold/);
    expect(row).toMatch(/hostGapCause\(hostIdx, [^\n]*\{ machine: machineOver\(/);
    expect(row).toMatch(/await call\(hostCdp, uiLagControlWaitHost, /);
});
