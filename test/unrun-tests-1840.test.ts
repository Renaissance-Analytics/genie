import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linuxRow, windowsFunction } from './helpers/ci-scripts.js';

/**
 * A TEST FILE THAT DID NOT RUN IS NAMED, AND THE ROW FAILS (Tynn #1840). A file whose environment is not there is in no count and no FAIL
 * line, and the results say success. The fixture has one beside two that run; real vitest runs them here, whole and in shards.
 */
const FIXTURE = resolve('test/fixtures/unrun-tests'), VITEST = resolve('node_modules/vitest/vitest.mjs'), SCRIPT = resolve('scripts/ci/unrun-tests.mjs');
const LIMIT = 120_000, GONE = 'no-environment.case.ts';
let dir = '';
const node = (...args: string[]) => { const x = spawnSync(process.execPath, args, { cwd: FIXTURE, encoding: 'utf8', env: { ...process.env, VITEST: '', NO_COLOR: '1' } }); return { code: x.status, out: x.stdout, all: x.stdout + x.stderr }; };
const suite = (name: string, ...args: string[]) => { const results = join(dir, `${name}.json`); return { results, ...node(VITEST, 'run', '--reporter=json', `--outputFile.json=${results}`, ...args) }; };
const inResults = (results: string): string[] => (JSON.parse(readFileSync(results, 'utf8')) as { testResults: { name: string }[] }).testResults.map((f) => f.name.replace(/^.*[/]/, '')).sort();
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'unrun-tests-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the test files that vitest takes, beside those in its results', () => {
    it('one whose environment is not there is named, and it fails', () => {
        const run = suite('whole');
        // What made this needed: the results do not say a word of it.
        expect([inResults(run.results), (JSON.parse(readFileSync(run.results, 'utf8')) as { success: boolean }).success]).toEqual([['one.case.ts', 'two.case.ts'], true]);
        const said = node(SCRIPT, run.results);
        expect([said.code, said.out.trim().split(/\r?\n/)]).toEqual([1, ['UNRUN 1 of 3 test files did not run, and no test of them is counted:', `UNRUN   ${GONE}`]]);
        expect(JSON.parse(readFileSync(join(dir, 'unrun-tests.json'), 'utf8'))).toEqual({ taken: 3, missing: [GONE] });
    }, LIMIT);

    it('CONTROL: when all ran it names none and passes', () => {
        const run = suite('whole'), results = join(dir, 'all.json'), kept = JSON.parse(readFileSync(run.results, 'utf8')) as { testResults: { name: string }[] };
        const [one] = kept.testResults;
        writeFileSync(results, JSON.stringify({ ...kept, testResults: [...kept.testResults, { ...one!, name: one!.name.replace(/[^/]*$/, GONE) }] }));
        const said = node(SCRIPT, results);
        expect([said.code, said.out.trim()]).toEqual([0, 'UNRUN none: each of the 3 test files vitest takes is in its results']);
    }, LIMIT);

    it('a shard answers for its own files alone: over all shards it is named once, and nothing else is', () => {
        const named: string[] = [], taken: number[] = [];
        for (const shard of ['1/3', '2/3', '3/3']) {
            const run = suite(`shard-${shard[0]!}`, `--shard=${shard}`), said = node(SCRIPT, run.results, `--shard=${shard}`), { taken: of, missing } = JSON.parse(readFileSync(join(dir, 'unrun-tests.json'), 'utf8')) as { taken: number; missing: string[] };
            expect(said.code, said.all).toBe(missing.length === 0 ? 0 : 1);
            named.push(...missing); taken.push(of);
        }
        expect([named, taken]).toEqual([[GONE], [1, 1, 1]]);
    }, LIMIT);

    it.each([['are not there', null], ['cannot be read', '{not json']])('results that %s are no proof: it says so and fails', (_what, text) => {
        const results = join(dir, `bad-${String(text === null)}.json`);
        if (text !== null) writeFileSync(results, text);
        const said = node(SCRIPT, results);
        expect([said.code, said.out]).toEqual([1, expect.stringContaining('UNRUN not known')]);
    }, LIMIT);
});

describe('both unit rows end with it, and its failure is theirs (scripts/ci)', () => {
    it('linux.sh', () => {
        const row = linuxRow('unit'), at = row.indexOf('node scripts/ci/unrun-tests.mjs "$OUT/vitest-results.json"');
        expect(at, 'after the table of slow tests').toBeGreaterThan(row.indexOf('slow-tests.mjs'));
        expect(row.slice(at)).toMatch(/^[^\n]*[|][|] [{] \[ "[$]code" != 0 \] [|][|] code=1; [}]\n\s*return "[$]code"/);
    });
    it('windows.ps1', () => {
        const row = windowsFunction('Row-unit'), at = row.indexOf('node scripts/ci/unrun-tests.mjs $results');
        expect(at, 'after the table of slow tests').toBeGreaterThan(row.indexOf('slow-tests.mjs'));
        expect(row.slice(at)).toMatch(/^[^\n]*\n\s*[$]unrun = [$]LASTEXITCODE\n\s*if \([$]code -ne 0\) [{] throw "npm test failed [^\n]*\n\s*if \([$]unrun -ne 0\) [{] throw /);
    });
});
