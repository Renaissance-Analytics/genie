#!/usr/bin/env node
/**
 * A ROW THAT SAYS HOW MANY CHECKS IT MADE, AND IS RED WHEN THAT IS NONE (Tynn #1283).
 *
 *   node scripts/ci/counted-row.mjs <row> <command> [argument ...]
 *
 * Runs the command, passes on what it says, and counts its checks: `### <name> <check>=PASS|FAIL` (the *-cdp.mjs scripts) and
 * `PASS|FAIL <words>` (scripts/mobile-proof, and others, some with `[hh:mm:ss] ` before it). A check whose name begins with `z-` is the script's own tidying up: it can fail the
 * row, and it is not counted, since a row that only ended what it started has proved nothing.
 *
 * Its result is `### <name>=PASS|FAIL`, `n/m ... checks passed`, `<NAME>_RESULT code=<n>`, or `ALL PROVEN` and `NOT PROVEN`.
 *
 * Then one line, `CHECKS <row> <n> ran, <f> failed`, which linux.sh and windows.ps1 repeat on the row's ROW line. Exit 1, with the
 * reason on that line, when a check failed, its result is FAIL, the command failed, it ended before its
 * result, or no check ran at all.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [row, command, ...args] = process.argv.slice(2);
if (!row || !command) { console.error('usage: counted-row.mjs <row> <command> [argument ...]'); process.exit(64); }

let ran = 0, failed = 0, result = null;
function read(written) {
    const line = written.replace(/^\[\d\d:\d\d:\d\d\] /, '');
    // The row's own result: no space before its `=`, so never taken for a check. A FAIL stays, whatever is said after it.
    const said = /^### \S+=(PASS|FAIL)\b/.exec(line)?.[1] ?? (/^(?:\d+\/\d+ .*checks passed|[A-Z_]+_RESULT code=0\b|ALL PROVEN$)/.test(line) ? 'PASS' : /^(?:[A-Z_]+_RESULT code=|NOT PROVEN\b)/.test(line) ? 'FAIL' : null);
    if (said) { if (result !== 'FAIL') result = said; return; }
    const check = /^### \S+ (.+?)=(PASS|FAIL)\b/.exec(line) ?? /^()(PASS|FAIL) \S/.exec(line);
    if (!check) return;
    if (!check[1].startsWith('z-')) ran += 1;
    if (check[2] === 'FAIL') failed += 1;
}
function finish(why) {
    const reason = why ?? (failed > 0 ? 'a check failed' : result === 'FAIL' ? 'its result is FAIL' : ran === 0 ? 'no check ran' : result === null ? 'it ended before its result' : null);
    console.log(`CHECKS ${row} ${ran} ran, ${failed} failed${reason === null ? '' : `: ${reason}`}`);
    process.exitCode = reason === null ? 0 : 1;
}

const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout });
lines.on('line', (line) => { console.log(line); read(line); });
const heard = new Promise((done) => { lines.on('close', done); });
child.on('error', (error) => finish(`${command} could not be started (${error.code ?? error.message})`));
child.on('exit', async (code, signal) => {
    // What it wrote last is read first; a process it left behind may hold the pipe open, and is not waited for.
    await Promise.race([heard, new Promise((done) => { setTimeout(done, 5_000).unref(); })]);
    child.stdout.destroy();
    // A failed check says more than the exit status that comes with it.
    finish(code === 0 || (code !== null && failed > 0) ? undefined : signal ? `it was ended by ${signal}` : `it exited with ${code}`);
});
