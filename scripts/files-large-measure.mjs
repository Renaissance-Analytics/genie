#!/usr/bin/env node
/**
 * WHAT A LARGE FILE COSTS IN FILES (Tynn #1528), in the real window with real key presses, on a test machine. For each file, in a
 * Genie of its own: how long until it can be typed in, how long one key and one Enter take until the page has drawn, how often the
 * page was laid out for it, the most memory the page's process held, and whether Save wrote what is on the page.
 *
 *   node scripts/files-large-measure.mjs [out-dir] [size,size,...] [wrap]     sizes: 20k 30k 40k 50k 58k 60k 80k 100k 150k 200k 300k 500k 1m 2m 3m 8m, default 300k,1m,3m
 *
 * A size with `-short` after it has lines of 20 characters, not 80; with `-rows` too, and each line is another one. The keys at the start are
 * one edit; those at the end come after them, so the marks then compare a text changed at its top and at its bottom. `wrap`: with word wrap on, and in the middle of the file too.
 *
 * It is no row of the gate: it judges no time. One line per measurement, `MEASURED <file> <what> :: <json>`; exit 1 when something
 * could not be measured, or a save did not write the text. The sizes from which typing is slow (src/core/large-file.ts) come from it.
 *
 * REAL KEYS ONLY. `Input.insertText` puts text in as an input method does, and that alone takes the browser 10 s at the end of 3 MB.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { click } from './cdp-hands.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' && process.env.CI !== 'true') { console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/files-large');
const WRAP = process.argv[4] === 'wrap';
const CHARS = { '20k': 20_000, '30k': 30_000, '40k': 40_000, '50k': 50_000, '58k': 58_000, '60k': 60_000, '80k': 80_000, '100k': 100_000, '150k': 150_000, '200k': 200_000, '300k': 300_000, '500k': 500_000, '1m': 1_000_000, '2m': 2_000_000, '3m': 3_000_000, '8m': 8_000_000 };
const sizes = (process.argv[3] ?? '300k,1m,3m').split(',');
const LINE = 'abcdefghij klmnopqrst uvwxyz 0123456789 abcdefghij klmnopqrst uvwxyz 0123456789\n';
const bare = (size) => size.replace(/-(short|rows)$/, ''), lineOf = (size) => (size.endsWith('-short') ? 'abcdefghij klmnopqr\n' : LINE);
const textOf = (size) => (size.endsWith('-rows') ? Array.from({ length: CHARS[bare(size)] / 20 }, (_, i) => `row ${String(i + 1).padStart(6, '0')} abcdefgh\n`).join('') : lineOf(size).repeat(Math.floor(CHARS[bare(size)] / lineOf(size).length)));
const AREA = '[data-file-column] textarea', SAVE = '[data-action="save-file"]', FILE = 'big.txt';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const middle = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
const electron = createRequire(import.meta.url)('electron');
mkdirSync(OUT, { recursive: true });
let failed = 0;

/** The most memory a page's process of this Genie holds, in MB, asked of the system: a busy page does not answer. */
function memory(appPid) {
    let peak = 0, helper = null, timer = null;
    const note = (bytes) => { peak = Math.max(peak, Math.round(bytes / 1048576)); };
    if (WIN) {
        const script = `while ($true) { $c = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${Number(appPid)}" | Where-Object { $_.CommandLine -match '--type=renderer' }); for ($i = 0; $i -lt 20; $i++) { $c | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { $p.WorkingSet64 } }; Start-Sleep -Milliseconds 100 } }`;
        helper = spawn('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        helper.stdout.on('data', (d) => { for (const n of String(d).split(/\s+/)) if (/^\d{6,}$/.test(n)) note(Number(n)); });
    } else {
        timer = setInterval(() => {
            for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
                try {
                    if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer') || readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ')[2] !== String(appPid)) continue;
                    note(Number(/VmRSS:\s*(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) * 1024);
                } catch { /* gone */ }
            }
        }, 100);
    }
    return { peak: () => peak, again: () => { peak = 0; }, stop: () => { clearInterval(timer); helper?.kill(); } };
}

async function measure(size, port) {
    const say = (what, detail) => console.log(`MEASURED ${size} ${what} :: ${JSON.stringify(detail)}`);
    const began = Date.now(), root = mkdtempSync(join(tmpdir(), 'files-large-')), workspace = join(root, 'workspace'), home = join(root, '.genie');
    for (const dir of [workspace, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    seedWhatsNewSeen(home);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: home, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_PAGE_PROBE: '1' };
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: workspace, env });
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 30_000 });
    writeFileSync(join(workspace, FILE), textOf(size));
    const log = openSync(join(OUT, `${size}.log`), 'a'), args = ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${join(root, 'profile')}`];
    if (!WIN) args.push('--no-sandbox', ...(['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE) ? [`--ozone-platform=${process.env.XDG_SESSION_TYPE}`] : []));
    const app = spawn(electron, args, { env, detached: !WIN, stdio: ['ignore', log, log] }), held = memory(app.pid);
    let page = null;
    try {
        const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()), 120_000, 500);
        if (!target) throw new Error('the window never came');
        page = await Page.connect(target.webSocketDebuggerUrl);
        await waitForPageProbe(page);
        await page.size(1440, 900);
        await closeWhatsNew((e) => page.evaluate(e));
        await page.send('Performance.enable');
        await page.evaluate((path) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: 'tynn', workspacePath: path }).then(() => true), workspace);
        const drawn = () => page.send('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(true), 0))))', awaitPromise: true }, 240_000);
        const counted = async () => Object.fromEntries((await page.send('Performance.getMetrics', {}, 120_000)).result.metrics.map((m) => [m.name, m.value]));
        const press = async (times, key, code, number, text) => {
            const all = [], before = await counted();
            held.again();
            for (let n = 0; n < times; n += 1) {
                const at = performance.now();
                await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number, text }, 240_000);
                await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number }, 240_000);
                await drawn();
                all.push(Math.round(performance.now() - at));
            }
            const after = await counted(), each = (name) => (after[name] - before[name]) / times;
            return { middleMs: middle(all), ms: all, layouts: each('LayoutCount'), layoutMs: Math.round(each('LayoutDuration') * 1000), scriptMs: Math.round(each('ScriptDuration') * 1000), peakMB: held.peak() };
        };
        const length = () => page.evaluate((s) => document.querySelector(s)?.value.length ?? 0, AREA);

        const opened = Date.now();
        await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://workspace/tynn?files=${FILE}`);
        const chars = await until(length, 180_000, 100);
        if (!chars) throw new Error('the file did not open in 180 s');
        await drawn();
        say('open', { chars, ms: Date.now() - opened, peakMB: held.peak(), elements: await page.evaluate(() => document.querySelectorAll('*').length) });
        await page.shot(join(OUT, `${size}-open.png`));
        if (WRAP) {
            if (!await click(page, '[data-action="word-wrap"]')) throw new Error('word wrap takes no click');
            if (!await until(() => page.evaluate(() => document.querySelector('[data-action="word-wrap"]').getAttribute('aria-pressed') === 'true'), 60_000, 100)) throw new Error('word wrap did not come on');
            await drawn();
            await sleep(2_000);
            say('wrapped', { lines: await page.evaluate((s) => document.querySelector(s).value.split('\n').length, AREA), elements: await page.evaluate(() => document.querySelectorAll('*').length) });
        }
        const put = async (at) => {
            await page.evaluate((s, n) => { const area = document.querySelector(s); area.focus(); area.setSelectionRange(n, n); return true; }, AREA, at);
            await drawn();
            await sleep(1_000);
        };
        for (const [where, at] of [['start', 0], ...(WRAP ? [['middle', Math.floor(chars / 2)]] : []), ['end', chars + (WRAP ? 16 : 8)]]) {
            await put(at);
            const result = await press(8, 'x', 'KeyX', 88, 'x');
            const typed = await page.evaluate((s, n) => document.querySelector(s).value.slice(n, n + 8), AREA, at);
            if (typed !== 'xxxxxxxx') throw new Error(`the keys at the ${where} are not in the text: ${JSON.stringify(typed)}`);
            say(`key-at-the-${where}`, result);
        }
        say('enter-at-the-end', await press(4, 'Enter', 'Enter', 13, '\r'));
        if (WRAP) {
            await put(Math.floor(chars / 2));
            say('enter-in-the-middle', await press(4, 'Enter', 'Enter', 13, '\r'));
        }
        if (await length() < chars + (WRAP ? 32 : 20)) throw new Error('Enter is not in the text');
        say('the-line-under-it', { says: await page.evaluate(() => document.querySelector('[data-file-large]')?.textContent ?? null) });
        await page.shot(join(OUT, `${size}-typed.png`));

        const text = await page.evaluate((s) => document.querySelector(s).value, AREA), want = createHash('sha256').update(text).digest('hex');
        held.again();
        const at = Date.now(), pressed = await click(page, SAVE);
        const wrote = await until(() => createHash('sha256').update(readFileSync(join(workspace, FILE))).digest('hex') === want, 60_000, 100);
        const answered = await until(() => page.evaluate((s) => document.querySelector(s) === null, SAVE), 30_000, 100);
        say('save', { pressed, wrote: wrote === true, answered: answered === true, ms: Date.now() - at, peakMB: held.peak() });
        if (!pressed || !wrote || !answered) failed += 1;
        await page.shot(join(OUT, `${size}-saved.png`));
    } catch (error) {
        failed += 1;
        say('NOT-MEASURED', { why: error instanceof Error ? error.message : String(error), peakMB: held.peak() });
        try { await page?.shot(join(OUT, `${size}-stopped.png`)); } catch { /* gone */ }
    } finally {
        held.stop();
        page?.close();
        let host = null;
        try { host = JSON.parse(readFileSync(join(home, 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { /* none */ }
        if (WIN) await endOwnRun({ app, hostPid: host, since: began });
        else for (const signal of ['SIGTERM', 'SIGKILL']) {
            try { process.kill(-app.pid, signal); } catch { /* gone */ }
            if (host !== null) try { process.kill(host, signal); } catch { /* gone */ }
            await sleep(3_000);
        }
    }
}

const unknown = sizes.filter((s) => !(bare(s) in CHARS));
if (unknown.length > 0) { console.error(`no such size: ${unknown.join(', ')}`); process.exit(64); }
let port = 9641;
for (const size of sizes) await measure(size, port++);
console.log(`MEASURED ${sizes.length} files, ${failed} not to the end`);
process.exit(failed === 0 ? 0 : 1);
