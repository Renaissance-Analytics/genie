import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { firstSampleWith, hostGapCause, indexProfile, type CpuProfile } from '../scripts/perf-lag/ui-lag-analyze.mjs';

/*
 * A SAMPLER THAT WAS SILENT (Tynn #1629, run 1231-035938-03db7f, the one red row of its round). The host was late by 102.7 ms,
 * right after two stalls of the machine of 462 and 274 ms. One sample was taken in it, "(program)", where one is due every
 * millisecond; it counted as busy, so the row blamed Genie. On Windows that silence is the machine's: in holds by native code and
 * by the system, with every processor busy, the longest silence was 28.5 ms (1231-054524-3fab49). On Linux a large file read
 * silences the sampler for 118 ms (1231-054514-829ed9), so there it excuses nothing.
 */
const nodes: CpuProfile['nodes'] = [
    { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 3, 4, 5] },
    { id: 2, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
    { id: 3, callFrame: { functionName: '(program)', url: '', lineNumber: -1 } },
    { id: 4, callFrame: { functionName: 'readFileSync', url: 'node:fs', lineNumber: 0 } },
    { id: 5, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
];
const IDLE = 2, PROGRAM = 3, JS = 4, GC = 5;
/** Idle before and after a gap from 1000 to 1103 ms, and in it a sample of this kind at each of these moments. */
function late(kind: number, moments: readonly number[]) {
    const at: Array<[number, number]> = [];
    for (let t = 0; t <= 1000; t += 1) at.push([t, IDLE]);
    for (const t of moments) at.push([t, kind]);
    for (let t = 1152; t < 1300; t += 1) at.push([t, IDLE]);
    return hostGapCause(indexProfile({ nodes, startTime: 0, endTime: 1_300_000, samples: at.map(([, id]) => id), timeDeltas: at.map(([t], i) => (t - (i ? at[i - 1]![0] : 0)) * 1000) }), 1000.5, 1103.2, { samplesEveryHold: true });
}
const every = (step: number) => Array.from({ length: Math.floor(102 / step) }, (_, i) => 1001 + i * step);

describe('one sample over a whole late moment', () => {
    it('is the machine\'s where the sampler samples every hold, with its numbers', () => {
        expect(late(PROGRAM, [1001])).toMatchObject({ cause: 'machine', samples: 1, busyMs: 151, idleMs: 0, why: '1 sample in 102.7 ms, where one is due every ms: the profiler thread was not run either' });
    });
    it('stays Genie\'s where nothing says that the sampler samples every hold', () => {
        const index = indexProfile({ nodes, startTime: 0, endTime: 300_000, samples: [IDLE, PROGRAM, IDLE], timeDeltas: [0, 100_000, 150_000] });
        expect(hostGapCause(index, 99, 202).cause).toBe('genie');
    });
    it('stays Genie\'s when that sample shows a call of Genie\'s, or its memory being cleaned up', () => {
        for (const kind of [JS, GC]) expect(late(kind, [1001]).cause).toBe('genie');
    });
    it('stays Genie\'s in native code that is sampled, also as thinly as was ever measured, and more than twice as thinly', () => {
        for (const step of [1, 1.6, 7.2, 20]) expect(late(PROGRAM, every(step)).cause, `one every ${step} ms`).toBe('genie');
    });
    it('the row says it on Windows alone', () => {
        const row = readFileSync(resolve('scripts/ui-lag-cdp.mjs'), 'utf8');
        expect(row.match(/samplesEveryHold/g)).toHaveLength(1);
        expect(row).toMatch(/hostGapCause\(hostIdx, [^\n]*\{ samplesEveryHold: WIN \}\)/);
    });
});

// On Windows, where the rule says it (above). Linux is no place for it: there the sampler is silent for the whole of a wait for another
// program (0 samples in 200 ms and more, run 1231-074250-d8f406), so nothing can be said from its silence.
describe.runIf(process.platform === 'win32')('a real hold by native code', () => {
    const dir = mkdtempSync(join(tmpdir(), 'real-holds-')), big = randomBytes(12_000_000), file = join(dir, 'big.bin');
    writeFileSync(file, big);
    afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
    const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
    function theMark() { const end = performance.now() + 40; while (performance.now() < end); }
    async function judged(hold: () => void) {
        const session = new Session(); session.connect();
        const post = (method: string, params: object = {}) => new Promise<unknown>((ok, no) => { session.post(method, params, (error, answer) => { if (error) no(error); else ok(answer); }); });
        try {
            await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: 1000 }); await post('Profiler.start');
            await rest(60);
            const marked = performance.now(); theMark();
            await rest(60);
            const from = performance.now(); hold(); const to = performance.now();
            await rest(60);
            const index = indexProfile((await post('Profiler.stop') as { profile: CpuProfile }).profile), offset = firstSampleWith(index, 'theMark')! - marked;
            return { ms: to - from, ...hostGapCause(index, from + offset, to + offset, { samplesEveryHold: true }) };
        } finally { session.disconnect(); }
    }
    it.each([
        ['packing data', () => { gzipSync(big); }],
        ['another program it waits for', () => { execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 200)'], { windowsHide: true }); }],
        ['reading a large file', () => { const end = performance.now() + 120; while (performance.now() < end) readFileSync(file); }],
    ])('%s is Genie\'s', async (_what, hold) => {
        const got = await judged(hold);
        expect(got.ms).toBeGreaterThan(50);
        expect(got.samples).toBeGreaterThan(0);
        expect(got, JSON.stringify(got)).toMatchObject({ cause: 'genie' });
    }, 30_000);
});
