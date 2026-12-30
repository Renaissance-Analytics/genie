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
function held(body: string): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'hold-stack-')); dirs.push(dir);
    const watcher = join(dir, 'hold-stack.mjs'), log = join(dir, 'lifecycle.log'), program = join(dir, 'program.mjs');
    writeFileSync(watcher, transformSync(readFileSync(resolve('src/main/hold-stack.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code);
    writeFileSync(log, '');
    writeFileSync(program, `
        import { execFileSync } from 'node:child_process';
        import { watchHolds } from ${JSON.stringify(pathToFileURL(watcher).href)};
        const watch = watchHolds({ file: ${JSON.stringify(log)}, heldMs: 1_000, tickMs: 100 });
        const beats = setInterval(() => watch.beat(), 50);
        const rest = (ms) => new Promise((done) => setTimeout(done, ms));
        function secretWork(ms, secret) { const until = Date.now() + ms; let n = 0; while (Date.now() < until) n += secret.length; return n; }
        function theLook(ms) { return secretWork(ms, 'MESSAGE-SECRET') + 1; }
        await rest(1_500);
        ${body}
        await rest(600);
        clearInterval(beats); watch.stop();
    `);
    const run = spawnSync(process.execPath, [program], { encoding: 'utf8', timeout: 40_000, windowsHide: true });
    expect({ code: run.status, err: run.stderr }).toEqual({ code: 0, err: '' });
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
