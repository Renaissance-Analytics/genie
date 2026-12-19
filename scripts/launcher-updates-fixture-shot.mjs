#!/usr/bin/env node
/**
 * THE LAUNCHER'S UPDATES PAGE WITH A FIXTURE, PHOTOGRAPHED (Tynn #1131). CI and test VMs only, never a desktop.
 *
 *   node scripts/launcher-updates-fixture-shot.mjs [out-dir]       (Linux: under xvfb-run when there is no display)
 *
 * The real Updates window needs a host whose PHP runs dozens of workers and sites; this renders the SAME page the launcher
 * hands its webview (native/launcher/ui/updates.html with base.css and theme-c.css put in place of its CSS marker and the
 * view in place of its data marker, as src/ui.rs `updates_html` does) in a Chromium window of the Updates window's own size
 * (520 x 640, and 520 x 569: 1080p at 175%), with a view in which PHP is used by 38 processes. A person's click opens
 * "Show all" in the second shot. Each shot is measured: whether the foot (Update all) is inside the window, and whether the
 * list scrolls instead of growing.
 *
 * Out: <out>/<name>.png and measure.json. Exit 0 every check passed, 1 one failed, 2 cannot run.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const OUT = resolve(process.argv[2] ?? 'ci-out/launcher-updates-fixture');
mkdirSync(OUT, { recursive: true });
const WIN = process.platform === 'win32';

const ui = (f) => readFileSync(resolve('native/launcher/ui', f), 'utf8').replace(/\r\n/g, '\n');
const NAMES = Array.from({ length: 38 }, (_, i) => (i % 3 === 0 ? `orbit-api queue worker ${i + 1}` : i % 3 === 1 ? `orbit-api.gen php-cgi ${i + 1}` : `ledger.gen artisan serve ${i + 1}`));
const REASON = `${NAMES.slice(0, -1).join(', ')} and ${NAMES[NAMES.length - 1]} are running on PHP right now, and they keep running the old PHP until they are restarted. Restart them after the update.`;
const VIEW = {
    tracks: [
        { track: 'host', current: '2026.12.18-1', channel: 'stable', state: 'ready', offer: { build: '2026.12.19-1', notes: '# Genie host 2026.12.19-1\n\nAgents keep their place across a host restart.', prerelease: false }, restartsHost: true },
        { track: 'client', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'browser', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'launcher', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
    ],
    tools: { host: true, checkedAt: 1, checking: false, rows: [
        { tool: 'php', label: 'PHP', installed: '8.4.14', to: '8.4.15', tone: 'security-update', advisory: 'A security fix', warning: REASON, affected: NAMES },
        { tool: 'node', label: 'Node', installed: '24.10.0', to: '24.11.1', tone: 'update-available' },
        { tool: 'composer', label: 'Composer', installed: '2.8.10', to: '2.8.12', tone: 'update-available' },
    ] },
    hostUpdate: {}, checking: false, checkedAt: 1, said: null, ready: 1,
};

const page = ui('updates.html')
    .replace('/*GENIE_CSS*/', `${ui('base.css')}\n${ui('theme-c.css')}`)
    .replace('/*GENIE_UPDATES*/null', JSON.stringify(VIEW).replace(/</g, '\\u003c'))
    // The launcher's webview has window.ipc (wry); this window is told what the page says instead.
    .replace('<script>\n(function', '<script>window.ipc={postMessage:function(m){(window.__said=window.__said||[]).push(JSON.parse(m))}};</script>\n<script>\n(function');
const work = mkdtempSync(join(tmpdir(), 'updates-fixture-'));
writeFileSync(join(work, 'updates.html'), page);

const SHOTS = [
    { name: 'updates-php-38-processes', width: 520, height: 640, open: false },
    { name: 'updates-php-38-processes-show-all', width: 520, height: 640, open: true },
    { name: 'updates-php-38-processes-short-screen', width: 520, height: 569, open: true },
];
writeFileSync(join(work, 'shots.json'), JSON.stringify(SHOTS));
writeFileSync(join(work, 'main.cjs'), `
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const [work, out] = process.argv.slice(-2);
const shots = JSON.parse(fs.readFileSync(path.join(work, 'shots.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One window per shot: closing one must not quit the app (Electron's default once every window is closed; the second
// shot's load ended ERR_FAILED, runs 1219-093655-a8b46f and 1219-093659-0bde7d).
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
    const measured = [];
    for (const s of shots) {
        const w = new BrowserWindow({ width: s.width, height: s.height, useContentSize: true, frame: false, resizable: false, show: true, backgroundColor: '#140a1f' });
        // As the launcher hands it to its webview (wry's with_html): the page itself.
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(fs.readFileSync(path.join(work, 'updates.html'), 'utf8')));
        await sleep(600);
        if (s.open) {
            // A person's click: on the Show all link's middle.
            const at = await w.webContents.executeJavaScript("(() => { const e = document.querySelector('#ulist [data-tool=\\"php\\"] [data-act-affected]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
            if (at) { for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x: at.x, y: at.y, button: 'left', clickCount: 1 }); }
            await sleep(400);
            s.clicked = Boolean(at);
        }
        const m = await w.webContents.executeJavaScript(\`(() => {
            const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
            const list = document.getElementById('ulist'), all = document.getElementById('all'), php = document.querySelector('#ulist [data-tool="php"]');
            const names = php && php.querySelector('[data-affected]');
            return { vw: innerWidth, vh: innerHeight, docHeight: document.documentElement.scrollHeight, foot: box(all), list: { client: list.clientHeight, scroll: list.scrollHeight }, phpRow: box(php), phpText: php ? php.textContent : null,
                names: names ? { count: names.children.length, client: names.clientHeight, scroll: names.scrollHeight } : null };
        })()\`);
        const img = await w.webContents.capturePage();
        fs.writeFileSync(path.join(out, s.name + '.png'), img.toPNG());
        measured.push({ ...s, ...m });
        w.destroy();
    }
    fs.writeFileSync(path.join(out, 'measure.json'), JSON.stringify(measured, null, 2));
    app.exit(0);
}).catch((e) => { console.error(e); app.exit(3); });
`);

const electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
const args = [join(work, 'main.cjs'), ...(WIN ? [] : ['--no-sandbox']), work, OUT];
const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const r = spawnSync(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1280x900x24', electron, ...args] : args, { stdio: 'inherit', timeout: 120_000 });
if (r.status !== 0) { console.error(`electron ended ${r.status ?? r.signal}`); process.exit(2); }

const measured = JSON.parse(readFileSync(join(OUT, 'measure.json'), 'utf8'));
let failed = 0;
const check = (ok, label, detail) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`); };
for (const m of measured) {
    console.log(`SCREENSHOT ${join(OUT, `${m.name}.png`)}`);
    check(m.docHeight <= m.vh, `${m.name}: the page is no taller than its window (${m.vh})`, { docHeight: m.docHeight });
    check(Boolean(m.foot) && m.foot.bottom <= m.vh && m.foot.top >= 0, `${m.name}: Update all is inside the window`, m.foot);
    check(Boolean(m.phpRow) && m.phpRow.bottom - m.phpRow.top <= (m.open ? 240 : 90), `${m.name}: the PHP row is bounded`, m.phpRow);
    if (!m.open) check(!NAMES.some((n) => (m.phpText ?? '').includes(n)) && /Used by 38 processes/.test(m.phpText ?? ''), `${m.name}: the row says how many, naming none`, (m.phpText ?? '').slice(0, 160));
    else check(m.clicked && m.names?.count === 38 && m.names.scroll > m.names.client, `${m.name}: Show all lists all 38 in a list that scrolls`, m.names);
}
console.log(failed === 0 ? '\nUPDATES FIXTURE OK' : `\nUPDATES FIXTURE: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
