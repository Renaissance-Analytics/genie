#!/usr/bin/env node
/**
 * EVERY TEST FILE RAN, OR IT IS NAMED AND THE ROW FAILS (Tynn #1840; test/unrun-tests-1840.test.ts holds it).
 *
 *   node scripts/ci/unrun-tests.mjs <vitest-results.json> [--shard=i/n]
 *
 * A file that cannot start, for its environment is not there, is in no count and no FAIL line, and the results say success. So vitest is asked
 * for the files it takes, by the config of the folder this is started in, and each that is not in the results is named. With --shard, given as it
 * was to the suite, only the files of that shard are asked for: vitest's own sequencer picks them, as it does for the run.
 *
 * It writes what it found beside the results, as unrun-tests.json. Results that are not there or cannot be read are no proof that all ran.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createVitest } from 'vitest/node';

const [resultsFile, ...rest] = process.argv.slice(2), shard = rest.find((a) => a.startsWith('--shard='))?.slice('--shard='.length);
const named = (file) => relative(process.cwd(), resolve(file)).split(/[\\/]/).join('/');

/** The files vitest takes here. */
async function taken() {
    const vitest = await createVitest('test', { watch: false, ...(shard === undefined ? {} : { shard }) });
    try {
        const all = await vitest.globTestSpecifications();
        const own = shard === undefined ? all : await new vitest.config.sequence.sequencer(vitest).shard([...all]);
        return [...new Set(own.map((one) => named(one.moduleId)))].sort();
    } finally {
        await vitest.close();
    }
}

let code = 1;
try {
    const ran = new Set(JSON.parse(readFileSync(resultsFile, 'utf8')).testResults.map((file) => named(file.name)));
    const files = await taken(), missing = files.filter((file) => !ran.has(file));
    writeFileSync(join(dirname(resolve(resultsFile)), 'unrun-tests.json'), `${JSON.stringify({ taken: files.length, missing })}\n`);
    if (files.length === 0) console.log('UNRUN not known: vitest takes no test file here');
    else if (missing.length === 0) { console.log(`UNRUN none: each of the ${files.length} test files vitest takes is in its results`); code = 0; }
    else console.log([`UNRUN ${missing.length} of ${files.length} test files did not run, and no test of them is counted:`, ...missing.map((file) => `UNRUN   ${file}`)].join('\n'));
} catch (error) {
    console.log(`UNRUN not known: ${error instanceof Error ? error.message : String(error)} (${resultsFile ?? 'no results file was given'})`);
}
process.exit(code);
