import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * A ROW THAT CHECKED NOTHING IS NOT GREEN (Tynn #1283). scripts/ci/counted-row.mjs runs a row's script, says how many checks it
 * made and fails when that is none, whatever the script's own exit status says. Real processes, with scripts of a few lines.
 */
const runner = join(__dirname, '..', 'scripts', 'ci', 'counted-row.mjs');
let dir = '';
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'counted-row-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** The runner over a script that prints `lines` and exits with `code`. */
function run(lines: readonly string[], code = 0): { status: number | null; out: string } {
    const file = join(dir, `row-${++n}.mjs`);
    writeFileSync(file, `for (const l of ${JSON.stringify(lines)}) console.log(l);\nprocess.exitCode = ${code};\n`);
    const r = spawnSync(process.execPath, [runner, 'sample', process.execPath, file], { encoding: 'utf8', timeout: 30_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const GOOD = ['### sample 0-CONTROL-it-is-there=PASS', '[10:00:01] a word', '### sample 1-the-link-opens=PASS  {"a":1}', '### sample=PASS'];

describe('a row says how many checks it made', () => {
    it('passes, with their number, and the script is heard', () => {
        const r = run(GOOD);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed$/m);
        expect(r.out).toContain('[10:00:01] a word');
        expect(r.status).toBe(0);
    });

    it('counts a check whose name holds a space', () => {
        expect(run(['### sample 1-the page of today=PASS', '### sample=PASS']).out).toMatch(/^CHECKS sample 1 ran, 0 failed$/m);
    });

    it('counts the phone\'s checks, which are written another way', () => {
        const r = run(['PASS the first page came', 'PASS the next one: 300 ms', '', '2/2 phone page checks passed']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed$/m);
        expect(r.status).toBe(0);
    });
});

describe('the other ways a script says its checks and its end (Tynn #1530)', () => {
    it('a line with the time before it, and ALL PROVEN', () => {
        const r = run(['[10:00:01] PASS the card came {"a":1}', '[10:00:02] PASS it stays', '[10:00:03] ALL PROVEN']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed$/m);
        expect(r.status).toBe(0);
        const bad = run(['[10:00:01] PASS the card came', '[10:00:02] FAIL it stays', '[10:00:03] NOT PROVEN: it stays']);
        expect(bad.out).toMatch(/^CHECKS sample 2 ran, 1 failed: a check failed$/m);
        expect(bad.status).toBe(1);
    });

    it('SAMPLE_RESULT code=0; any other code is a FAIL, also where a later one is 0', () => {
        expect(run(['PASS A1 it came :: {}', 'SAMPLE_RESULT code=0 passed=1/1']).status).toBe(0);
        const r = run(['PASS A1 it came :: {}', 'SAMPLE_RESULT code=1 passed=1/1', 'PASS B1 it came :: {}', 'SAMPLE_RESULT code=0 passed=1/1']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed: its result is FAIL$/m);
        expect(r.status).toBe(1);
    });

    it('they end before they say it', () => {
        expect(run(['[10:00:01] PASS the card came']).out).toMatch(/: it ended before its result$/m);
        expect(run(['PASS A1 it came :: {}']).out).toMatch(/: it ended before its result$/m);
    });
});

describe('a row that proved nothing fails', () => {
    it('no check at all, although the script says it passed', () => {
        const r = run(['### sample=PASS']);
        expect(r.out).toMatch(/^CHECKS sample 0 ran, 0 failed: no check ran$/m);
        expect(r.status).toBe(1);
    });

    it('only its own tidying up was checked', () => {
        const r = run(['### sample z-everything-started-is-ended=PASS', '### sample=PASS']);
        expect(r.out).toMatch(/^CHECKS sample 0 ran, 0 failed: no check ran$/m);
        expect(r.status).toBe(1);
    });

    it('it ended before its last line', () => {
        const r = run(GOOD.slice(0, 3));
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed: it ended before its result$/m);
        expect(r.status).toBe(1);
    });
});

describe('a row that failed stays failed', () => {
    it('a failed check, although the script exits with 0', () => {
        const r = run([GOOD[0]!, '### sample 1-the-link-opens=FAIL  null', '### sample=PASS']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 1 failed: a check failed$/m);
        expect(r.status).toBe(1);
    });

    it('its own result says FAIL, although no check failed and the script exits with 0', () => {
        const r = run([...GOOD.slice(0, 3), '### sample=FAIL  failed: something else']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed: its result is FAIL$/m);
        expect(r.status).toBe(1);
    });

    it('a failed tidying up fails it too', () => {
        const r = run([...GOOD.slice(0, 3), '### sample z-everything-started-is-ended=FAIL', '### sample=PASS']);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 1 failed: a check failed$/m);
        expect(r.status).toBe(1);
    });

    it('the script\'s own exit status', () => {
        const r = run(GOOD, 3);
        expect(r.out).toMatch(/^CHECKS sample 2 ran, 0 failed: it exited with 3$/m);
        expect(r.status).toBe(1);
    });

    it('a script that is not there', () => {
        const r = spawnSync(process.execPath, [runner, 'sample', join(dir, 'no-such-program')], { encoding: 'utf8', timeout: 30_000 });
        expect(`${r.stdout}`).toMatch(/^CHECKS sample 0 ran, 0 failed: .*could not be started/m);
        expect(r.status).toBe(1);
    });
});
