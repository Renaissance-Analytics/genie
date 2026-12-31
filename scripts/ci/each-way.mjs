#!/usr/bin/env node
/**
 * ONE ROW FOR A CHECK WITH SEVERAL WAYS TO RUN (Tynn #1530).
 *
 *   node scripts/ci/each-way.mjs <way,way> <script> [argument ...]      `{}` in an argument is the way
 *
 * Every way is run, one after the other, also after one that failed. Exit 0 all passed, 1 one did not, 64 none was named.
 */
import { spawnSync } from 'node:child_process';

const [list = '', script, ...args] = process.argv.slice(2), ways = list.split(',').filter(Boolean);
if (ways.length === 0 || !script) { console.error('usage: each-way.mjs <way,way> <script> [argument ...]'); process.exit(64); }
let bad = 0;
for (const way of ways) {
    const run = spawnSync(process.execPath, [script, ...args.map((arg) => arg.replaceAll('{}', way))], { stdio: ['ignore', 'inherit', 'inherit'] });
    if (run.status !== 0) bad += 1;
}
process.exit(bad === 0 ? 0 : 1);
