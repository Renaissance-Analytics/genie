import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { HEARTBEAT_MS, StallWatchdog } from '../src/main/stall-watchdog.js';

/** Genie-host's log names what its loop was held by (Tynn #1629). Each case is a program of its own: the loop looked at is its first thread's. */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** Runs `body` in a program whose loop is watched, and answers what stands in its log. */
function held(body: string, { options = '', end = 'clearInterval(beats); watch.stop();', says = /^$/, ended }: { options?: string; end?: string; says?: RegExp; ended?: (ms: number, stderr: string) => void } = {}): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'hold-stack-')); dirs.push(dir);
    const watcher = join(dir, 'hold-stack.mjs'), log = join(dir, 'lifecycle.log'), program = join(dir, 'program.mjs');
    writeFileSync(watcher, transformSync(readFileSync(resolve('src/main/hold-stack.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code);
    writeFileSync(log, '');
    writeFileSync(program, `
        import { execFileSync } from 'node:child_process';
        import { watchHolds } from ${JSON.stringify(pathToFileURL(watcher).href)};
        const watch = watchHolds({ file: ${JSON.stringify(log)}, heldMs: 1_000, tickMs: 100, ${options} });
        const beats = setInterval(() => watch.beat(), 50);
        const rest = (ms) => new Promise((done) => setTimeout(done, ms));
        function secretWork(ms, secret) { const until = Date.now() + ms; let n = 0; while (Date.now() < until) n += secret.length; return n; }
        function theLook(ms) { return secretWork(ms, 'MESSAGE-SECRET') + 1; }
        const by = { ['send({"text":"KEY-SECRET"})'](ms) { return secretWork(ms, 'MESSAGE-SECRET'); } };
        await rest(1_500);
        ${body}
        await rest(600);
        ${end}
    `);
    const run = spawnSync(process.execPath, [program], { encoding: 'utf8', timeout: 40_000, windowsHide: true });
    const over = Date.now();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toMatch(says);
    ended?.(over - Number(run.stdout), run.stderr);
    return readFileSync(log, 'utf8').split('\n').filter(Boolean);
}

describe('what held the loop', () => {
    it('is named by its functions, innermost first, and by nothing of what they worked on', { timeout: 60_000 }, () => {
        const lines = held('theLook(1_700);');
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/^\d{4}-\S+Z host stall main stack ms=1\d00 top=secretWork program\.mjs:\d+ stack=secretWork program\.mjs:\d+ < theLook program\.mjs:\d+/);
        expect(lines[0]).not.toContain('MESSAGE-SECRET');
        expect(lines[0], 'no folder').not.toMatch(/[\\/]/);
    });
    it('is written while it still holds, so a program that is ended has said it', { timeout: 60_000 }, () => {
        const lines = held(`const { readFileSync } = await import('node:fs'); const from = Date.now(); let there = false;
            (function neverGivesBack() { while (Date.now() - from < 8_000 && !there) there = readFileSync(process.argv[1].replace('program.mjs', 'lifecycle.log'), 'utf8').includes('neverGivesBack'); })();
            if (!there) process.exitCode = 3;`);
        expect(lines[0]).toContain('neverGivesBack');
    });
    it('is asked for again when it has lasted twice as long, and not with every tick', { timeout: 60_000 }, () => {
        const lines = held('theLook(3_500);');
        expect(lines).toHaveLength(2);
        expect(lines[1]).toContain('secretWork');
    });
    it('a program it waits for: named once that is over, with how long the answer took', { timeout: 60_000 }, () => {
        const lines = held("(function waitsForAProgram() { execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 3000)']); })();");
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/ answered_after_ms=\d+ .*waitsForAProgram program\.mjs:\d+/);
    });
    it('a second hold is named as the first was', { timeout: 60_000 }, () => {
        const lines = held('theLook(1_700); await rest(500); (function another() { secretWork(1_700, "x"); })();');
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain('theLook'); expect(lines[1]).toContain('another');
    });
    it('CONTROL: a shorter one, and a loop that rests, leave nothing', { timeout: 60_000 }, () => {
        expect(held('theLook(500); await rest(2_500); theLook(500);')).toEqual([]);
    });
});

// As the host starts it: with no numbers of its own (Tynn #1729: a deliberate hold of 1.5 s in a real host left no name).
const AS_THE_HOST = 'heldMs: undefined, tickMs: undefined';
const of = (line: string): number => Number(/ ms=(\d+) /.exec(line)?.[1]);

describe('what held the host, at the host\'s own numbers', () => {
    it('a hold of 1.5 s is named, once', { timeout: 60_000 }, () => {
        const lines = held('theLook(1_500);', { options: AS_THE_HOST });
        expect(lines).toHaveLength(1);
        expect(of(lines[0]!)).toBe(1_000);
        expect(lines[0]).toMatch(/ top=secretWork program\.mjs:\d+ stack=secretWork program\.mjs:\d+ < theLook program\.mjs:\d+/);
    });
    it('a hold of 20 s is named after one second, after five, and then each time it has lasted twice as long', { timeout: 60_000 }, () => {
        const lines = held('theLook(23_000);', { options: AS_THE_HOST });
        expect(lines.map(of)).toEqual([1_000, 5_000, 10_000, 20_000]);
        for (const line of lines) expect(line).toContain('theLook');
    });
    it('CONTROL: half a second is no hold', { timeout: 60_000 }, () => {
        expect(held('theLook(500); await rest(1_000); theLook(500);', { options: AS_THE_HOST })).toEqual([]);
    });
});

describe('what it may cost', () => {
    it('many short holds do not use up the lines of a long one', { timeout: 60_000 }, () => {
        const lines = held('for (let i = 0; i < 4; i += 1) { theLook(800); await rest(300); } (function theLongOne() { secretWork(2_000, "x"); })();', { options: 'firstMs: 400, heldMs: 1_500, most: 2' });
        expect(lines).toHaveLength(3);
        expect(lines[0]).toContain('theLook'); expect(lines[1]).toContain('theLook');
        expect(lines[2]).toContain('theLongOne');
        expect(of(lines[2]!)).toBe(1_500);
    });
    it('writes so many lines an hour and no more, and says in the next how many it did not read', { timeout: 60_000 }, () => {
        const lines = held('for (let i = 0; i < 4; i += 1) { theLook(1_300); await rest(300); } await rest(5_000); theLook(1_300);', { options: 'most: 2, hourMs: 9_000' });
        expect(lines.filter((l) => l.includes(' top='))).toHaveLength(3);
        expect(lines[2]).toMatch(/ host stall main stack: 2 more questions in the hour before were not asked, 2 an hour are$/);
        expect(lines[3]).toContain('theLook');
    });
    it('a value in the name of a function is not written as it stands', { timeout: 60_000 }, () => {
        const lines = held(`by['send({"text":"KEY-SECRET"})'](1_700);`);
        expect(lines[0]).toContain('secretWork');
        expect(lines[0]).not.toMatch(/KEY-SECRET|MESSAGE-SECRET/);
    });
});

describe('it never keeps the program', () => {
    // Whoever asks counts as a debugger, which Node may say when the program ends at that moment.
    const says = /^(?:Waiting for the debugger to disconnect\.\.\.\r?\n)?$/;
    const left = (end: string, body = ''): number => { const at = performance.now(); held(body, { end, says }); return performance.now() - at; };
    /** How long it is from the moment a program says it ends until it is gone. */
    let asked = 0;
    const gone = (body: string): number => { let took = -1; held(`${body} process.stdout.write(String(Date.now())); process.exit(0);`, { says, ended: (n, stderr) => { took = n; if (stderr !== '') asked += 1; } }); return took; };
    it('one that has nothing left to do ends, though nobody stopped the thread', { timeout: 60_000 }, () => { expect(left('clearInterval(beats);')).toBeLessThan(15_000); });
    it('one that says it ends is gone, though nobody stopped the thread', { timeout: 60_000 }, () => { expect(left('process.exit(0);')).toBeLessThan(15_000); });
    it('one that ends straight out of a hold is gone: while it is asked, and after', { timeout: 60_000 }, () => {
        expect(left('', 'theLook(1_050); process.exit(0);')).toBeLessThan(15_000);
        expect(left('', "execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 2500)']); process.exit(0);")).toBeLessThan(15_000);
    });
    it('one that ends just as it is asked, whenever that is, is gone at once', { timeout: 120_000 }, () => {
        const moments = [950, 980, 1_000, 1_020, 1_050, 1_100, 1_500];
        asked = 0;
        for (const ms of moments) {
            const took = gone(`theLook(${ms});`);
            expect(took, String(ms)).toBeGreaterThanOrEqual(0);
            expect(took, String(ms)).toBeLessThan(2_000);
        }
        console.log(`ENDED WHILE ASKED: ${asked} of ${moments.length} moments met Node's line about the debugger`);
    });
    it('CONTROL: one that something keeps at its end is seen to stay', { timeout: 60_000 }, () => {
        expect(gone("process.once('exit', () => { theLook(2_500); });")).toBeGreaterThanOrEqual(2_400);
    });
});

describe('the watchdog', () => {
    it('says with every beat that the loop goes on', () => {
        let beat = (): void => undefined, beats = 0;
        const dog = new StallWatchdog({ log: () => undefined, every: (fn, ms) => { expect(ms).toBe(HEARTBEAT_MS); beat = fn; return () => undefined; }, onBeat: () => { beats += 1; } });
        dog.start(); beat(); beat();
        expect(beats).toBe(2);
    });
    it('is the host\'s: its beats feed the second thread, which writes to the host\'s own log', () => {
        const host = readFileSync(resolve('src/main/genie-host.ts'), 'utf8');
        expect(host).toMatch(/const holds = watchHolds\(\{ file: join\(runtime, 'lifecycle\.log'\) \}\);/);
        expect(host).toMatch(/new StallWatchdog\(\{[^\n]*onBeat: \(\) => holds\.beat\(\)/);
    });
});
