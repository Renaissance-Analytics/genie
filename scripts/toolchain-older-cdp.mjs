#!/usr/bin/env node
/**
 * THE OLDER VERSIONS OF A LANGUAGE, REMOVED WITH ONE BUTTON (Tynn #1780), IN THE REAL APP with its genie-host on a home of their own, on a
 * test machine, with a real mouse. Every version is the real one of its maker, held to its sha256: Node of nodejs.org on both systems, PHP 8.1 and
 * Python as their makers' Windows builds, and on Linux built here from their sources, as Genie builds them there. (Genie itself installs only the
 * newest patch of a line, so the older ones are put in their place by this row.)
 *
 *   0. PHP, HELD BY A SITE OF A SLEEPING WORKSPACE: that patch is not offered, its row names the site and the workspace, and its own Remove is not live.
 *   1. PHP: that site is set to the line instead, and one button is there for the two older patches. It asks once, and names both with folder
 *      and size; one yes, and both are gone from the list and the disk. The newest stays. A patch that did not serve is said on the page, with the reason.
 *   2. NODE: one older patch is in use (a program runs from it) and a scheduled task that has not run is set to another: their rows say so, and neither
 *      is offered. The task's command names the folder by the home folder's short name. The last one comes into use while the question is open: it
 *      stays, and the page says why (Tynn #1238). Then a workspace's settings cannot be read: its own Remove asks first, and takes it on a yes.
 *   3. PYTHON: an older one a workspace's environment was made from is named with that environment, and is not offered.
 *
 *   node scripts/toolchain-older-cdp.mjs [out-dir]
 *
 * Pictures of each state at 1440 and 480, light and dark. `### toolchain-older <check>=PASS|FAIL`, then `### toolchain-older=`.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { click, gone, has, text } from './cdp-hands.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('refusing: this starts Electron and deletes folders; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.TOOLCHAIN_OLDER_CDP_PORT ?? 9587);
const WIN = process.platform === 'win32', BEGAN = Date.now();
const OUT = resolve(process.argv[2] ?? 'ci-out/toolchain-older');
const failures = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### toolchain-older ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === null ? '' : `  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).replace(/\s+/g, ' ').slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'toolchain-older-')), home = join(root, 'home'), log = join(OUT, 'electron.log');
const workspace = join(home, 'work', 'riverside-studio'), data = join(home, '.genie', 'genie2-toolchain');
for (const d of [data, workspace, join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), GENIE_PAGE_PROBE: '1' };
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete env[name];
execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
seedWhatsNewSeen(join(home, '.genie'));
// A second workspace, asleep, with a site.
const asleep = join(home, 'work', 'harbour-docs'), runtime = join(home, '.genie', 'runtime'), spaces = JSON.parse(readFileSync(join(runtime, 'workspaces.json'), 'utf8'));
const docs = (version) => { mkdirSync(join(asleep, 'public'), { recursive: true }); writeFileSync(join(asleep, 'project.json'), JSON.stringify({ name: 'harbour-docs', repos: [], sites: { docsaaaaaaaaaaaa: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'docs', genName: 'docs.gen', hostServe: { mode: 'php', root: 'public', version } } } }, null, 2)); };
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([...spaces, { id: 'ws_harbour_docs', path: asleep, asleep: true, hibernatedName: 'harbour-docs' }]));

/** What the vendor serves, held to its sha256 (`sha`), unpacked to `to`. */
async function bring(url, sha, to, strip) {
    const answer = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
    const bytes = Buffer.from(await answer.arrayBuffer()), is = createHash('sha256').update(bytes).digest('hex');
    if (is !== sha.toLowerCase()) throw new Error(`${url}: its sha256 is ${is}, and it has to be ${sha}`);
    const file = join(root, 'archive'); writeFileSync(file, bytes); mkdirSync(to, { recursive: true });
    // Windows' own tar reads a zip; the one of Git, which may come first, does not.
    execFileSync(WIN ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'tar', ['-xf', file, '-C', to, ...(strip ? ['--strip-components=1'] : [])], { stdio: 'pipe', timeout: 300_000 });
    rmSync(file);
}
const json = async (url) => (await fetch(url, { signal: AbortSignal.timeout(60_000) })).json(), words = async (url) => (await fetch(url, { signal: AbortSignal.timeout(60_000) })).text();
const newest = (a, b) => b.split('.').map(Number).reduce((d, n, i) => d || n - Number(a.split('.')[i]), 0);
const dirOf = (lang, v) => join(data, `${lang}-versions`, v);
const program = { node: (v) => join(dirOf('node', v), WIN ? 'node.exe' : 'bin/node'), php: (v) => join(dirOf('php', v), WIN ? 'php-cgi.exe' : 'php-cgi'), python: (v) => join(dirOf('python', v), WIN ? 'python.exe' : 'bin/python3') };
/** LINUX: the maker's source, held to the sha256 its maker gives, built by `configure` and `make` and put in place by `place`. */
async function build(url, sha, configure, place) {
    const from = mkdtempSync(join(root, 'source-')), began = Date.now();
    await bring(url, sha, from, true);
    const run = (command, args) => execFileSync(command, args, { cwd: from, env: { ...process.env, CFLAGS: '-O1 -std=gnu17' }, stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
    run('./configure', configure); run('make', ['-s', `-j${availableParallelism()}`]); place(from, run);
    rmSync(from, { recursive: true, force: true });
    console.log(`built ${url.split('/').at(-1)} in ${Math.round((Date.now() - began) / 1000)} s`);
}

// THE VERSIONS. Node: the newest line with four patches.
const list = (await json('https://nodejs.org/dist/index.json')).filter((r) => r.lts).map((r) => r.version.slice(1)).sort(newest);
const line = [...new Set(list.map((v) => v.split('.')[0]))].find((major) => list.filter((v) => v.startsWith(`${major}.`)).length >= 4);
const NODE = list.filter((v) => v.startsWith(`${line}.`)).slice(0, 4);
for (const v of NODE) {
    const file = `node-v${v}-${WIN ? 'win' : 'linux'}-${process.arch}.${WIN ? 'zip' : 'tar.xz'}`;
    const sha = (await words(`https://nodejs.org/dist/v${v}/SHASUMS256.txt`)).split('\n').find((l) => l.endsWith(`  ${file}`))?.split(' ')[0];
    if (!sha) throw new Error(`nodejs.org names no sha256 for ${file}`);
    await bring(`https://nodejs.org/dist/v${v}/${file}`, sha, dirOf('node', v), true);
}
// PHP 8.1 gets no more patches, so Genie's own look brings none beside these. Its maker keeps the old ones with no sha256 beside them, so
// each is held to the one it had when this was written (that of 8.1.34 is its maker's own).
const PHP_SHA = { '8.1.34': '9cfe246cb144076c16f5913a3ef88a474c3dd7e60f0f0c8bb95faf68674016cc', '8.1.33': 'da7b4209072731b6099858030f7db98bc040ed670758a288a0a6208bc691feb2', '8.1.32': 'd664428e1dee993c5e484f947d93dc9f5346e7d874b0964a498128f22a467b51' };
const PHP = Object.keys(PHP_SHA);
for (const v of PHP) { if (WIN) await bring(`https://downloads.php.net/~windows/releases/archives/php-${v}-nts-Win32-vs16-x64.zip`, PHP_SHA[v], dirOf('php', v), false); else {
    const file = `php-${v}.tar.gz`, sha = (await json(`https://www.php.net/releases/index.php?json&version=${v}`)).source?.find((s) => s.filename === file)?.sha256;
    if (!sha) throw new Error(`php.net names no sha256 for ${file}`);
    await build(`https://www.php.net/distributions/${file}`, sha, ['-q', '--disable-all', '--disable-cli', '--disable-phpdbg', '--enable-cgi'], (from) => { mkdirSync(dirOf('php', v), { recursive: true }); copyFileSync(join(from, 'sapi', 'cgi', 'php-cgi'), program.php(v)); });
} }
writeFileSync(join(data, 'patch-failures.json'), JSON.stringify({ 'php:8.1.35': 'harbour.gen did not work on it (its PHP did not answer)' }));
let PYTHON = [];
if (WIN) {
    const all = [];
    for (let at = 'https://www.python.org/ftp/python/index-windows.json'; at;) { const page = await json(at); all.push(...page.versions); at = page.next ? new URL(page.next, at).href : null; }
    const mine = all.filter((v) => v.company === 'PythonCore' && /^3[.]14-64$/.test(v.tag) && /^3[.]14[.][0-9]+$/.test(v['sort-version']));
    PYTHON = [...new Set(mine.map((v) => v['sort-version']))].sort(newest).slice(0, 3);
    for (const v of PYTHON) { const one = mine.find((m) => m['sort-version'] === v); await bring(one.url, one.hash.sha256, dirOf('python', v), false); }
} else {
    const all = (await json('https://www.python.org/api/v2/downloads/release/?version=3&is_published=true&pre_release=false')).flatMap((one) => { const v = /^Python (3[.]14[.][0-9]+)$/.exec(one.name)?.[1]; return v ? [[v, one.resource_uri.split('/').filter(Boolean).at(-1)]] : []; });
    PYTHON = all.map(([v]) => v).sort(newest).slice(0, 3);
    for (const v of PYTHON) {
        const url = `https://www.python.org/ftp/python/${v}/Python-${v}.tgz`, sha = (await json(`https://www.python.org/api/v2/downloads/release_file/?release=${all.find(([one]) => one === v)[1]}`)).find((f) => f.url === url)?.sha256_sum;
        if (!sha) throw new Error(`python.org names no sha256 for ${url}`);
        await build(url, sha, ['-q', `--prefix=${dirOf('python', v)}`, '--with-ensurepip=install', '--disable-test-modules'], (_from, run) => { run('make', ['-s', 'install']); });
    }
}
execFileSync(program.python(PYTHON[1]), ['-m', 'venv', '--without-pip', join(workspace, 'repos', 'api', '.venv')], { stdio: 'pipe', timeout: 120_000, windowsHide: true });
for (const [lang, versions, args] of [['php', PHP, ['-n', '-v']], ['python', PYTHON, ['--version']], ['node', NODE, ['--version']]]) for (const v of versions) {
    const says = execFileSync(program[lang](v), args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    if (!says.includes(v)) throw new Error(`${program[lang](v)} is not ${v}: ${says.slice(0, 80)}`);
}
docs(`=${PHP[1]}`);
// Kept from an earlier Genie, and not run since this one started.
writeFileSync(join(runtime, 'processes.json'), JSON.stringify({ processes: [{ id: 'proc_nightly', workspaceId: spaces[0].id, name: 'nightly', command: `${program.node(NODE[3]).replace(home, WIN ? '%USERPROFILE%' : '~')} report.js`, cwd: workspace, restart: 'never', wanted: true, changedAt: Date.now(), schedule: { cron: '0 3 29 2 *', kind: 'command' } }] }));
console.log(`node ${NODE.join(' ')} (nodejs.org)  php ${PHP.join(' ')} (${WIN ? 'windows.php.net' : 'built from php.net'})  python ${PYTHON.join(' ')} (${WIN ? 'python.org' : 'built from python.org'})`);

const out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const using = [];
/** A program of that Node that goes on running, as an agent's or a terminal's. */
const use = async (v) => { const one = spawn(program.node(v), ['-e', 'setTimeout(() => {}, 900000)'], { stdio: 'ignore', windowsHide: true }); using.push(one); await sleep(1_500); return `node (process ${one.pid}) still runs from it`; };
let app = null, p = null;
const hostPid = () => { try { return JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    if (app === null) return true;
    const host = hostPid();
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
/** One picture of the state in each look; `what` is in view, and nothing in the page's panel stands out of it. */
async function pictures(name, what) {
    const wide = [];
    for (const width of [1440, 480]) for (const look of ['light', 'dark']) {
        await p.size(width, 900); await theme(look); await sleep(500);
        wide.push(...await p.evaluate((s, w) => { const e = document.querySelector(s); e?.scrollIntoView({ block: 'center' }); const right = e?.getBoundingClientRect().right ?? 0; return e === null ? [`nothing at ${w}`] : [...e.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > right + 1).map((x) => `${w} ${x.outerHTML.slice(0, 80)}`); }, what, width));
        await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}-${width}-${look}.png`));
    }
    await p.size(1440, 900); await theme('light'); await sleep(400);
    check(wide.length === 0, `${name}-whole-at-1440-and-480`, wide.join(' | '));
}
const off = (v) => p.evaluate((s) => { const b = document.querySelector(s); return b === null ? 'no button' : b.disabled; }, `button[aria-label="Remove ${v}"]`);
const row = (lang, v) => `[data-${lang}-version="${v}"]`, said = (lang, v) => text(p, `[data-patch-kept="${lang}:${v}"]`);
const BUTTON = '[data-remove-older]', QUESTION = '[data-remove-older-question]', YES = '[data-action="remove-older-confirm"]';
async function panel(lang) {
    if (await has(p, '[data-panel-close]', 1_000)) { await click(p, '[data-panel-close]'); await sleep(400); }
    if (!(await click(p, `[data-select-tool="${lang}"]`)) || !(await has(p, `[data-toolchain-panel="${lang}"]`, 10_000))) throw new Error(`the ${lang} panel did not open`);
}

try {
    const RUNS = await use(NODE[1]);
    app = spawn(createRequire(import.meta.url)('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p); await p.size(1440, 900); await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    if (!(await has(p, '[data-tool-card="php"]', 180_000))) throw new Error('the Toolchain never drew its cards');

    // 0. PHP: A SITE OF A SLEEPING WORKSPACE HOLDS ONE.
    await panel('php');
    check(await has(p, BUTTON, 120_000) && await text(p, BUTTON) === 'Remove 1 older version', '0a-the-one-a-sleeping-site-is-set-to-is-not-offered', await text(p, BUTTON));
    check(await said('php', PHP[1]) === 'Still here: docs.gen in harbour-docs is set to exactly this version.', '0b-its-row-names-the-site-and-its-workspace', await said('php', PHP[1]));
    check(await off(`PHP ${PHP[1]}`) === true && await off(`PHP ${PHP[2]}`) === false, '0c-its-own-remove-is-not-live-and-that-of-the-free-one-is');
    await pictures('0-php-held-by-a-sleeping-site', '[data-toolchain-panel="php"]');

    // 1. PHP: TWO GO WITH ONE YES.
    docs('8.1');
    await p.evaluate(() => window.genieTest.features.act({ kind: 'toolchain.check', force: true }).then(() => true));
    check(await until(async () => await text(p, BUTTON) === 'Remove 2 older versions', 120_000, 500) === true, '1a-one-button-for-both', await text(p, BUTTON));
    check(await text(p, '[data-patch-failed="php:8.1.35"]') === 'PHP 8.1.35 was taken away again: harbour.gen did not work on it (its PHP did not answer). PHP 8.1.34 stays in use.', '1b-a-patch-that-did-not-serve-is-said-with-the-reason', await text(p, '[data-patch-failed="php:8.1.35"]'));
    await pictures('1-php-older', '[data-toolchain-panel="php"]');
    check(await click(p, BUTTON) && await has(p, QUESTION, 5_000), '1c-it-asks-first');
    const asked = await p.evaluate((q) => [...document.querySelectorAll(`${q} [data-older-version]`)].map((e) => e.innerText.replace(/\s+/g, ' ')), QUESTION);
    check(asked.length === 2 && PHP.slice(1).every((v, i) => asked[i].startsWith(`PHP ${v}`) && asked[i].includes(dirOf('php', v)) && /[0-9.]+ MB/.test(asked[i])), '1d-it-names-both-with-folder-and-size', asked);
    check(existsSync(program.php(PHP[1])) && existsSync(program.php(PHP[2])), '1e-nothing-went-for-the-asking');
    await pictures('2-php-question', QUESTION);
    check(await click(p, YES), '1f-yes-pressed-with-the-mouse');
    check(await gone(p, row('php', PHP[1]), 60_000) && await gone(p, row('php', PHP[2]), 60_000), '1g-both-left-the-list');
    check(!existsSync(dirOf('php', PHP[1])) && !existsSync(dirOf('php', PHP[2])) && existsSync(program.php(PHP[0])) && await has(p, row('php', PHP[0])), '1h-both-left-the-disk-and-the-newest-stays');
    check(await gone(p, QUESTION) && await gone(p, BUTTON), '1i-the-question-is-gone-with-them');
    await pictures('3-php-removed', '[data-toolchain-panel="php"]');

    // 2. NODE: IN USE.
    await panel('node');
    check(await has(p, BUTTON, 30_000) && await text(p, BUTTON) === 'Remove 1 older version', '2a-the-one-in-use-is-not-offered', await text(p, BUTTON));
    check(await said('node', NODE[1]) === `Still here: ${RUNS}.`, '2b-its-row-says-what-uses-it', await said('node', NODE[1]));
    check(await off(`Node ${NODE[1]}`) === true && await off(`Node ${NODE[3]}`) === true && await off(`Node ${NODE[2]}`) === false, '2h-the-remove-of-both-is-not-live');
    check(await said('node', NODE[3]) === 'Still here: nightly in riverside-studio is set to use it.', '2g-a-task-that-has-not-run-keeps-its-version', await said('node', NODE[3]));
    await pictures('4-node-in-use', '[data-toolchain-panel="node"]');
    await click(p, BUTTON); await has(p, QUESTION, 5_000);
    const RUNS_TOO = await use(NODE[2]);
    check(await click(p, YES), '2c-yes-to-one-that-came-into-use-meanwhile');
    const WHY = `[data-version-refusals] [data-node-refusal="${NODE[2]}"]`;
    const why = await has(p, WHY, 60_000) ? await text(p, '[data-version-refusals]') : null;
    check(why !== null && why.includes(`Node ${NODE[2]} was not removed`) && why.includes(RUNS_TOO), '2d-it-stayed-and-the-page-says-why', why);
    check(existsSync(program.node(NODE[2])) && existsSync(program.node(NODE[1])) && existsSync(program.node(NODE[3])) && await said('node', NODE[2]) === `Still here: ${RUNS_TOO}.`, '2e-its-files-are-whole-and-its-row-says-it-too', await said('node', NODE[2]));
    check(await gone(p, BUTTON, 5_000), '2f-nothing-is-left-to-offer');
    await pictures('5-node-stayed', '[data-toolchain-panel="node"]');
    // Nothing runs from it any more, and one workspace's settings cannot be read: nobody knows, so its own Remove asks.
    using[1].kill(); writeFileSync(join(asleep, 'project.json'), '{ "sites": ');
    await p.evaluate(() => window.genieTest.features.act({ kind: 'toolchain.check', force: true }).then(() => true));
    const UNREAD = 'Still here: Genie could not read project.json in harbour-docs, so it does not know what is set to use it.', ONE = `button[aria-label="Remove Node ${NODE[2]}"]`, ASKS = `[data-remove-anyway="node:${NODE[2]}"]`;
    check(await until(async () => await said('node', NODE[2]) === UNREAD, 120_000, 500) === true && await gone(p, BUTTON, 5_000), '2i-what-could-not-be-read-is-said-and-it-is-not-offered', await said('node', NODE[2]));
    check(await click(p, ONE) && await has(p, ASKS, 5_000) && existsSync(program.node(NODE[2])), '2j-its-own-remove-asks-first', await text(p, ASKS));
    await pictures('5b-node-all-the-same', '[data-toolchain-panel="node"]');
    check(await click(p, '[data-action="remove-anyway-yes"]') && await gone(p, row('node', NODE[2]), 60_000) && !existsSync(dirOf('node', NODE[2])) && existsSync(program.node(NODE[3])), '2k-yes-takes-that-one-only');
    docs('8.1');
    await p.evaluate(() => window.genieTest.features.act({ kind: 'toolchain.check', force: true }).then(() => true));

    // 3. PYTHON: AN ENVIRONMENT.
    await panel('python');
    check(await has(p, BUTTON, 30_000) && await text(p, BUTTON) === 'Remove 1 older version', '3a-the-one-with-an-environment-is-not-offered', await text(p, BUTTON));
    check(await said('python', PYTHON[1]) === 'Still here: repos/api/.venv in riverside-studio is an environment made from it.', '3b-its-row-names-the-environment', await said('python', PYTHON[1]));
    await click(p, BUTTON); await has(p, QUESTION, 5_000);
    await pictures('6-python-question', '[data-toolchain-panel="python"]');
    check(await click(p, YES) && await gone(p, row('python', PYTHON[2]), 60_000) && !existsSync(dirOf('python', PYTHON[2])) && existsSync(program.python(PYTHON[1])), '3c-the-other-one-goes');

    // The line about other terminals, once they use these versions too. It writes this home's own shell files; on Windows it would be the machine's PATH.
    if (!WIN) {
        await p.evaluate((a) => window.genieTest.features.act(a).then(() => true), { kind: 'toolchain.machinePath', apply: true, consent: true });
        await click(p, '[data-panel-close]');
        check(await has(p, '[data-machine-path="on"]', 30_000), '4-terminals-outside-genie-use-them-too', await text(p, '[data-machine-path]'));
        await pictures('7-terminals-outside', '[data-machine-path="on"]');
    }
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    for (const one of using) one.kill();
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-older=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
