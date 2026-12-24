#!/usr/bin/env node
/**
 * THE OLDEST CLAUDE CODE GENIE ACCEPTS REALLY STARTS (Tynn #1226), on a TEST MACHINE only: it installs real versions of it.
 *
 *   node scripts/claude-oldest-real.mjs <folder for the installs>
 *
 * Which version that is, is prism-acp's to say: its driver is started on a stand-in of version 0.0.1 and its refusal is read, so a
 * new prism-acp moves this check by itself. Then the real program: that version and the ones after it, through the same driver,
 * until one starts, and the published version just before it, which must be refused. Genie tells the person the first that starts
 * (CLAUDE_CLI_MINIMUM). No account, no key, no message: the driver only asks it to initialize.
 * `### claude-oldest <check>=PASS|FAIL`, then `### claude-oldest=PASS|FAIL`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';

const AT = resolve(process.argv[2] ?? join(tmpdir(), 'claude-oldest'));
/** How many versions after prism's own are tried before this gives up. */
const TRIES = 20;
const failures = [];
const check = (ok, name, detail) => { console.log(`### claude-oldest ${name}=${ok ? 'PASS' : 'FAIL'}${detail === undefined ? '' : `  ${JSON.stringify(detail).slice(0, 400)}`}`); if (!ok) failures.push(name); };
const over = () => { console.log(`### claude-oldest=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`); process.exit(failures.length ? 1 : 0); };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const parts = (v) => v.split('.').map(Number);
const older = (a, b) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

/** Through the driver as Genie starts it, in an empty account folder: whether it got through its start, and what was said if not. */
async function starts(run) {
    const said = [];
    let ended = false, ready = false;
    const driver = new ClaudeDriver({ cwd: mkdtempSync(join(tmpdir(), 'cwd-')), configDir: mkdtempSync(join(tmpdir(), 'cfg-')), permissionPrompts: { tools: ['Bash', 'PowerShell'] }, ...run }, {
        onProtocolError: (p) => { said.push(p); }, onStderr: (l) => { said.push(l); }, onExit: () => { ended = true; },
    });
    driver.start();
    driver.modelState().then(() => { ready = true; }, (e) => { said.push(e.message); });
    for (let i = 0; i < 300 && !ended && !ready; i++) await wait(100);
    // An answer that is refused ends it a moment later.
    for (let i = 0; i < 20 && !ended; i++) await wait(100);
    const up = ready && !ended;
    if (!ended) driver.kill('SIGTERM');
    for (let i = 0; i < 50 && !ended; i++) await wait(100);
    return { up, said };
}

mkdirSync(AT, { recursive: true });
const standIn = join(AT, 'stand-in.cjs');
writeFileSync(standIn, `require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.type === 'control_request') console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { claude_code_version: '0.0.1', models: [] } } })); });\n`);
const refusal = await starts({ binary: process.execPath, binaryArgs: [standIn] });
const asked = refusal.said.map((s) => /\b(\d+\.\d+\.\d+) or later\b/.exec(s)?.[1]).find(Boolean);
check(!refusal.up && asked !== undefined, 'prism-says-which', { asked, said: refusal.said });
if (!asked) over();

const listed = JSON.parse(spawnSync('npm', ['view', '@anthropic-ai/claude-code', 'versions', '--json'], { encoding: 'utf8' }).stdout).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => (older(a, b) ? -1 : 1));
const real = async (v) => {
    const got = spawnSync('npm', ['install', '--prefix', join(AT, v), '--no-audit', '--no-fund', `@anthropic-ai/claude-code@${v}`], { encoding: 'utf8' });
    if (got.status !== 0) return { up: false, said: [`not installed: ${got.stderr.slice(-300)}`] };
    const r = await starts({ binary: join(AT, v, 'node_modules', '.bin', 'claude') });
    console.log(`${v} ${r.up ? 'starts' : 'does not start'}  ${JSON.stringify(r.said).slice(0, 300)}`);
    return r;
};
let first = null;
for (const v of listed.filter((x) => !older(x, asked)).slice(0, TRIES)) if ((await real(v)).up) { first = v; break; }
check(first !== null, 'one-of-them-starts', { asked, first });
const before = listed.filter((v) => first !== null && older(v, first)).at(-1);
const refused = before === undefined ? null : await real(before);
check(refused?.up === false, 'the-one-before-does-not', { before, said: refused?.said });
const told = /CLAUDE_CLI_MINIMUM = '([\d.]+)'/.exec(readFileSync(new URL('../src/core/claude-cli-version.ts', import.meta.url), 'utf8'))?.[1];
check(told === first, 'genie-names-the-first-that-starts', { told, first });
over();
