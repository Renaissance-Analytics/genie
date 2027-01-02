#!/usr/bin/env node
/**
 * NODE.JS IS MISSING, AND THE LINE THAT SAYS SO LEADS TO IT (Tynn #1767), in the real app on Windows. Test machine only.
 *
 * A Codex as `npm install -g` leaves it, npm's own batch file on PATH before its script, signed out. The machine's own Node.js is there when Genie starts and is taken away
 * afterwards, as an uninstall does it: its program gets another name until this run ends.
 *
 *   1. Log in, and Take Over of another agent: each says in a line under the title bar that Node.js is missing, with a button to the Toolchain.
 *   2. The button opens the Toolchain at Node.js. The lines stay.
 *   3. Node.js is installed there with a press, which shows that it works.
 *   4. Try again at each line: the sign-in and the Take Over open. Nothing was closed or started anew.
 *
 *   node scripts/node-missing-cdp.mjs [out-dir]
 *
 * `### node-missing <check>=PASS|FAIL`, then `### node-missing=`. Node.js comes from its vendor, over the network.
 */
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { click, gone, has, text } from './cdp-hands.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'win32') {
    console.error('refusing: this starts Electron, and the fault is one of Windows; a Windows test machine only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = 9577, OUT = resolve(process.argv[2] ?? 'ci-out/node-missing'), BEGAN = Date.now();
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### node-missing ${name}=${ok ? 'PASS' : 'FAIL'}${detail ? `  ${String(detail).replace(/\s+/g, ' ').slice(0, 420)}` : ''}`); if (!ok) failures.push(name); };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'node-missing-')), home = join(root, 'home'), runtime = join(home, '.genie', 'runtime');
const workspace = join(home, 'projects', 'orbit-api'), RECORD = join(root, 'codex-started.jsonl'), log = join(OUT, 'electron.log');
const npms = join(home, 'AppData', 'Roaming', 'npm', 'node_modules', '@openai', 'codex');
for (const d of [runtime, workspace, join(npms, 'bin'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));
writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'orbit-api' }));
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'orbitapi', path: workspace }]));
const ATLAS = `agent_${'17671767'.repeat(4)}`, BEACON = `agent_${'17671768'.repeat(4)}`;
const agent = (id, name) => ({ id, workspaceId: 'orbitapi', provider: 'codex', name, instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' });
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([agent(ATLAS, 'atlas'), agent(BEACON, 'beacon')]));

// The stand-in: newer than any, so that Genie's start does not put the vendor's own in its place; signed out, and in a terminal it writes down how it was started and stays.
const codex = join(root, 'codex.mjs'), script = join(npms, 'bin', 'codex.js');
writeFileSync(join(npms, 'package.json'), '{"name":"@openai/codex","type":"commonjs"}');
writeFileSync(codex, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('codex-cli 99.0.0'); process.exit(0); }
if (args[0] === 'login' && args[1] === 'status') { console.log('Not logged in'); process.exit(1); }
if (args.includes('app-server')) await import(${JSON.stringify(pathToFileURL(resolve('scripts/stub-codex.mjs')).href)});
else {
    appendFileSync(${JSON.stringify(RECORD)}, JSON.stringify({ args, node: process.execPath }) + '\\n');
    console.log('codex is open here');
    process.stdin.resume();
    setInterval(() => {}, 1000);
}
`);
writeFileSync(script, `import(${JSON.stringify(pathToFileURL(codex).href)});\n`);
// npm's own batch file, word for word (cmd-shim): it takes the Node.js beside it, or the one on PATH.
const wraps = join(home, 'AppData', 'Roaming', 'npm');
writeFileSync(join(wraps, 'codex.cmd'), ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '', String.raw`IF EXIST "%dp0%\node.exe" (`, String.raw`  SET "_prog=%dp0%\node.exe"`, ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '', String.raw`endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\node_modules\@openai\codex\bin\codex.js" %*`, ''].join(String.fromCharCode(13, 10)));
const started = () => { try { return readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), GENIE_PAGE_PROBE: '1' };
for (const name of ['GENIE_HOME', 'GENIE2_CODEX_BINARY', 'CODEX_HOME', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete env[name];
const pathName = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
const places = env[pathName].split(delimiter).filter((d) => d !== '' && !['codex.exe', 'codex.cmd', 'codex.bat'].some((f) => existsSync(join(d, f))));
env[pathName] = [wraps, ...places].join(delimiter);
/** The machine's Node.js, all of them that a lookup would find; this run itself goes on with the one it has open. */
const nodes = [...new Set(places.map((d) => resolve(d, 'node.exe').toLowerCase()))].filter((f) => existsSync(f)), away = [];
const takeAway = () => { for (const f of nodes) if (!away.includes(f)) { renameSync(f, `${f}.away`); away.push(f); } };
const putBack = () => { for (const f of away.splice(0)) try { renameSync(`${f}.away`, f); } catch (error) { console.log(`not put back: ${error.message}`); } };
process.on('exit', putBack);

const out = openSync(log, 'a');
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', out, out] });
const hostPid = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
let p = null;
const go = (route) => p.evaluate((r) => { window.location.hash = `#${r}`; return true; }, route);
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
async function pictures(name, looks = [[1440, 'light'], [1440, 'dark'], [480, 'light'], [480, 'dark']]) {
    for (const [width, look] of looks) {
        await p.size(width, 900); await theme(look); await sleep(500);
        // Nothing of the line runs out of the window or lies over its words.
        const bad = await p.evaluate(() => [...document.querySelectorAll('[data-take-over-notice] *:not(svg, svg *)')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.outerHTML.slice(0, 90)));
        check(bad.length === 0, `${name}-fits-at-${width}-${look}`, bad.join(' '));
        // Narrow, the buttons are under the words; wide, beside them. And no line takes much of the window.
        const lines = await p.evaluate(() => [...document.querySelectorAll('[data-take-over-notice="refused"]')].map((e) => ({ under: e.querySelector('[data-take-over-do]').getBoundingClientRect().top >= e.querySelector('[data-take-over-words]').getBoundingClientRect().bottom, tall: Math.round(e.getBoundingClientRect().height) })));
        check(lines.length > 0 && lines.every((l) => l.under === (width < 576) && l.tall <= 110), `${name}-buttons-where-there-is-room-at-${width}-${look}`, JSON.stringify(lines));
        await p.shot(join(OUT, `${name}-${width}-${look}.png`));
    }
    await p.size(1440, 900); await theme('dark');
}
/** The line of one agent, by its name. */
const line = (name) => p.evaluate((n) => [...document.querySelectorAll('[data-take-over-notice="refused"]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).find((t) => t.startsWith(`${n}:`)) ?? null, name);
const LOGIN = '[data-surface="agent"] [data-action="provider-login"]', OVER = '[data-action="take-over"]';

setTimeout(() => { check(false, 'the-15-min-cap'); putBack(); void endOwnRun({ app, hostPid: hostPid(), since: BEGAN }).then(() => process.exit(1)); }, 15 * 60_000).unref();
try {
    const target = await until(async () => mainWindow(await targets()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));
    await go(`genie://agent/${ATLAS}`);
    check(await has(p, LOGIN, 120_000), '0-CONTROL-with-nodejs-there-the-agent-is-known-to-be-signed-out');
    let why = '';
    const taken = await until(async () => { try { takeAway(); return true; } catch (error) { why = error.message; return null; } }, 60_000, 1_000);
    check(taken && nodes.length > 0 && nodes.every((f) => !existsSync(f)), '0-nodejs-is-taken-away', `${nodes.join(', ')} ${why}`);

    // 1. BOTH SAY IT.
    check(await click(p, LOGIN), '1-log-in-is-pressed');
    const signIn = await until(() => line('atlas'), 30_000);
    check(/login could not start: Codex needs Node[.]js/.test(signIn ?? ''), '1a-the-sign-in-says-why-it-did-not-open', signIn);
    await go(`genie://agent/${BEACON}`);
    check(await click(p, OVER), '1b-take-over-is-pressed');
    const over = await until(() => line('beacon'), 30_000);
    check(/Take Over did not open: Codex needs Node[.]js/.test(over ?? ''), '1c-the-take-over-says-why-it-did-not-open', over);
    check((await p.evaluate(() => document.querySelectorAll('[data-action="take-over-toolchain"]').length)) === 2, '1d-each-has-a-button-to-the-toolchain');
    check(started().length === 0, '1e-nothing-was-started', JSON.stringify(started()));
    await pictures('1-both-lines');

    // 2. TO WHERE IT IS INSTALLED.
    check(await click(p, '[data-action="take-over-toolchain"]'), '2-the-button-is-pressed');
    check(await has(p, '[data-toolchain-panel="node"]', 90_000), '2a-the-toolchain-is-open-at-nodejs');
    check((await line('atlas')) !== null && (await line('beacon')) !== null, '2b-the-lines-stay');
    const INSTALL = '[data-toolchain-panel="node"] [data-node-install]';
    check(await has(p, INSTALL, 90_000), '2c-and-it-offers-to-install-it', await text(p, '[data-toolchain-panel="node"]'));
    check(/Codex can.t run/.test(await text(p, '[data-settings-toolchain]') ?? ''), '2d-CONTROL-the-toolchain-says-that-codex-cannot-run');
    await pictures('2-the-toolchain-at-nodejs');

    // 3. INSTALLED THERE.
    check(await click(p, INSTALL), '3-install-is-pressed');
    const works = await until(() => text(p, '[data-panel-busy="node"]'), 10_000, 100);
    check(works !== null, '3a-it-shows-that-it-works', works);
    await p.shot(join(OUT, '3-installing-1440-dark.png'));
    check(await has(p, '[data-toolchain-panel="node"] [data-node-version]', 420_000) && await gone(p, '[data-panel-busy="node"]', 60_000), '3b-and-is-installed', await text(p, '[data-toolchain-panel="node"]'));
    check(await until(async () => /Node[.]js is installed now/.test(await line('atlas') ?? '') && /Node[.]js is installed now/.test(await line('beacon') ?? ''), 20_000), '3c-the-lines-say-that-it-is-there', await line('atlas'));
    check(await until(async () => !/Codex can.t run/.test(await text(p, '[data-settings-toolchain]') ?? ''), 30_000), '3d-nothing-says-any-more-that-codex-cannot-run');
    await pictures('3-installed', [[1440, 'dark'], [480, 'light']]);

    // 4. ASKED AGAIN, FROM THE SAME LINES.
    check(await click(p, '[data-action="sign-in-again"]'), '4-try-again-at-the-sign-in');
    const login = await until(() => started().find((s) => s.args[0] === 'login') ?? null, 60_000);
    check(login !== null && /[.]genie/.test(login.node), '4a-the-sign-in-opens-with-the-nodejs-genie-installed', JSON.stringify(login));
    check(await until(async () => (await line('atlas')) === null, 15_000), '4b-and-its-line-goes', await line('atlas'));
    const drawn = (await targets()).filter((t) => t.type === 'page').length;
    check(await click(p, '[data-action="take-over-again"]'), '4c-try-again-at-the-take-over');
    const tui = await until(() => started().find((s) => s.args[0] !== 'login') ?? null, 60_000);
    check(tui !== null && /[.]genie/.test(tui.node), '4d-the-take-over-opens-with-it', JSON.stringify(tui));
    check(await until(async () => (await line('beacon')) === null, 15_000), '4e-and-its-line-goes', await line('beacon'));
    check(await until(async () => (await targets()).filter((t) => t.type === 'page').length > drawn, 20_000), '4f-in-a-window-of-its-own');
    await p.shot(join(OUT, '4-both-opened-1440-dark.png'));
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    putBack();
    check((await endOwnRun({ app, hostPid: hostPid(), since: BEGAN })).ok, 'z-everything-started-is-ended');
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### node-missing=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
