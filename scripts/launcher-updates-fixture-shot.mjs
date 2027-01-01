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
 * THE HOST-UPDATE SCREENS WITH MANY AGENTS (Tynn #1153): "Updating the host" and "Back on the version that worked" at 15 and
 * 30 agents, redrawn once a second as the launcher does. The list is scrolled to its end by the mouse wheel and must still be
 * there 2.5 s later, its last agent in view, with the progress bar and the buttons inside the window.
 *
 * AFTER A HOST UPDATE THAT WENT BACK (Tynn #1232), at 14 and 30 agents: with a newer build ready the window opens on the list,
 * the old failure one line of the host's row; its own screen has both its buttons whole and in the window; See updates,
 * clicked as a person does, opens the list with the reason and Retry on the row.
 *
 * THE LAUNCHER FIRST (Tynn #1234): everything ready, the launcher at the top; Update all at work, the launcher updating and the
 * rest waiting; and a launcher that was kept, why and Retry on its row, while the host goes on. With nothing to update there
 * is no update button, and it says Up to date.
 *
 * WHOM THE UPDATE WAITS FOR (Tynn #1535), with idle and working agents together: only those are named, the others are a count, in the
 * wait and after it.
 *
 * WHAT THE HOST IS AT WHILE IT STOPS (Tynn #1684): a sentence of its own, there only while it stops, with everything still in the window.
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

const agentsOf = (n) => Array.from({ length: n }, (_, i) => `${['researcher', 'builder', 'reviewer', 'writer', 'tester'][i % 5]}-${i + 1}`);
const STATES = ['back', 'back', 'starting', 'back', 'not-started'];
const hostView = (phase, n) => ({ ...VIEW, hostUpdate: {
    phase, from: '2026.12.18-1', to: '2026.12.18-2', at: 7,
    said: phase === 'rolled-back' ? `The new host did not answer in time, so Genie went back to 2026.12.18-1. ${n - 2 * Math.floor(n / 5)} of your ${n} agents are back, ${Math.floor(n / 5)} are starting, ${Math.floor(n / 5)} did not start. The host's log: /tmp/genie-host.log` : null,
    agents: { count: n, names: agentsOf(n), states: agentsOf(n).map((name, i) => ({ name, state: STATES[i % 5] })) },
} });
// As a host that says whom it waits for: `waiting` agents of the `n` (Tynn #1535).
const waitView = (phase, n, waiting) => { const v = hostView(phase, n), { count, names } = v.hostUpdate.agents; return { ...v, hostUpdate: { ...v.hostUpdate, agents: { count, names, waiting: names.slice(1, 1 + waiting), ready: n - waiting } } }; };
// The same after a host update that went back: a newer build ready, or the failed one still on offer (Tynn #1232).
const FAILED = '2026.12.18-2';
const wentBack = (n, newer) => {
    const v = hostView('rolled-back', n);
    const why = v.hostUpdate.said;
    const [host, ...rest] = VIEW.tracks;
    const row = newer ? { ...host, earlier: { why, at: 1, build: FAILED } } : { ...host, offer: { ...host.offer, build: FAILED }, applyFailed: { why, at: 1, build: FAILED } };
    return { ...v, tracks: [row, ...rest], hostUpdate: { ...v.hostUpdate, newer } };
};
// The launcher first (Tynn #1234): each track ready, with what the launcher says of its part (`step`, `applyFailed`).
const LABELS = ['launcher', 'host', 'client', 'browser'];
const firstView = (atWork, over = {}) => ({ ...VIEW, ready: 4, atWork, tools: { ...VIEW.tools, rows: VIEW.tools.rows.slice(0, 1) },
    tracks: LABELS.map((track) => ({ track, current: '2026.12.18-1', channel: 'stable', state: 'ready', offer: { build: '2026.12.19-1', notes: null, prerelease: false }, ...(track === 'host' ? { restartsHost: true } : {}), ...over[track] })) });
const waits = { step: 'waiting' };
const NO_FIXES = 'PHP 8.1 is no longer supported and gets no security fixes; move to 8.4.27, 8.5.12';
const KEPT = 'The new launcher 2026.12.19-1 did not take over within 30 s, so it was ended and this one kept.';
const pageOf = (view) => ui('updates.html')
    .replace('/*GENIE_CSS*/', `${ui('base.css')}\n${ui('theme-c.css')}`)
    .replace('/*GENIE_UPDATES*/null', JSON.stringify(view).replace(/</g, '\\u003c'))
    // The launcher's webview has window.ipc (wry); this window is told what the page says instead.
    .replace('<script>\n(function', '<script>window.ipc={postMessage:function(m){(window.__said=window.__said||[]).push(JSON.parse(m))}};</script>\n<script>\n(function');
const SAVING = 'Saving a copy of the agents’ mail. On a busy disk this can take a minute.';
const saying = (n, waiting = 0) => { const v = waitView('stopping', n, waiting); return { ...v, hostUpdate: { ...v.hostUpdate, said: SAVING } }; };
const work = mkdtempSync(join(tmpdir(), 'updates-fixture-'));

const SHOTS = [
    { name: 'updates-php-38-processes', width: 520, height: 640, open: false },
    { name: 'updates-php-38-processes-show-all', width: 520, height: 640, open: true },
    { name: 'updates-php-38-processes-short-screen', width: 520, height: 569, open: true },
    ...[14, 30].flatMap((n) => [
        { name: `went-back-newer-ready-${n}-agents`, width: 520, height: 640, open: false, went: 'newer', view: wentBack(n, true) },
        { name: `went-back-see-updates-${n}-agents`, width: 520, height: 569, open: false, went: 'dismissed', press: 'back-list', view: wentBack(n, false) },
    ]),
    { name: 'updates-agents-own-programs', width: 520, height: 640, open: false, says: ['Agents pause briefly for the host, Claude Code and Codex.', 'its agents pause briefly'], view: { ...VIEW, tools: { ...VIEW.tools, rows: [
        { tool: 'claude-code', label: 'Claude Code', installed: '2.1.310', to: '2.1.358', tone: 'update-available' },
        { tool: 'codex', label: 'Codex', installed: '0.167.0', to: '0.168.0', tone: 'security-update', advisory: 'A security fix' },
        ...VIEW.tools.rows.slice(1),
    ] } } },
    { name: 'host-swapping-older-host', width: 520, height: 640, open: false, says: ['Your agents pick up right where they left off.', 'Paused safely'], view: hostView('swapping', 3) },
    { name: 'launcher-first-all-ready', width: 520, height: 640, open: false, first: ['Update', 'Update', 'Update', 'Update', 'Update all'], view: firstView(false) },
    { name: 'launcher-first-updating', width: 520, height: 640, open: false, first: ['Updating…', 'Waiting…', 'Waiting…', 'Waiting…', 'Updating…'], view: firstView(true, { launcher: { step: 'updating' }, host: waits, client: waits, browser: waits }) },
    { name: 'launcher-first-kept', width: 520, height: 640, open: false, first: ['Retry', 'Waiting…', 'Updating…', 'Waiting…', 'Updating…'], why: KEPT, view: firstView(true, { launcher: { applyFailed: { why: KEPT, at: 1, build: '2026.12.19-1' } }, host: waits, client: { step: 'updating' }, browser: waits }) },
    { name: 'launcher-first-up-to-date', width: 520, height: 640, open: false, current: true, view: { ...firstView(false, Object.fromEntries(LABELS.map((t) => [t, { state: 'up-to-date', offer: null }]))), ready: 0, tools: { host: true, checkedAt: 1, checking: false, rows: [] } } },
    { name: 'tool-notice-nowhere-to-go', width: 520, height: 640, open: false, notice: NO_FIXES, view: { ...VIEW, tools: { ...VIEW.tools, rows: [{ tool: 'php', label: 'PHP', installed: '8.1.33', to: null, tone: 'security-update', advisory: NO_FIXES }] } } },
    { name: 'host-waits-for-1-of-14', width: 520, height: 640, open: false, waits: { rows: ['builder-2'], ready: '13 other agents are ready.' }, view: waitView('draining', 14, 1) },
    { name: 'host-waits-for-3-of-30-short', width: 520, height: 569, open: false, waits: { rows: ['builder-2', 'reviewer-3', 'writer-4'], ready: '27 other agents are ready.' }, view: waitView('draining', 30, 3) },
    { name: 'host-waits-for-nobody', width: 520, height: 640, open: false, waits: { rows: [], ready: '14 agents are ready.' }, view: waitView('draining', 14, 0) },
    { name: 'host-stopping-14', width: 520, height: 640, open: false, waits: { rows: [], ready: 'All 14 agents are stopped at a safe point.', said: null }, view: waitView('stopping', 14, 0) },
    { name: 'host-stopping-says-14', width: 520, height: 640, open: false, waits: { rows: [], ready: 'All 14 agents are stopped at a safe point.', said: SAVING }, view: saying(14) },
    { name: 'host-stopping-says-30-short', width: 520, height: 569, open: false, waits: { rows: ['builder-2', 'reviewer-3', 'writer-4'], ready: 'All 27 agents are stopped at a safe point.', said: SAVING }, view: saying(30, 3) },
    { name: 'host-swapping-14', width: 520, height: 640, open: false, waits: { rows: [], ready: 'All 14 agents are stopped at a safe point.' }, view: waitView('swapping', 14, 0) },
    { name: 'host-starting-14', width: 520, height: 640, open: false, waits: { rows: [], ready: '14 agents are coming back.' }, view: waitView('starting', 14, 0) },
    ...[14, 15, 30].flatMap((n) => [640, 569].flatMap((height) => [
        { name: `host-updating-${n}-agents-${height}`, width: 520, height, agents: n, list: 'host-agents', view: hostView('draining', n) },
        { name: `host-went-back-${n}-agents-${height}`, width: 520, height, agents: n, list: 'back-agents', view: hostView('rolled-back', n) },
    ])),
];
SHOTS.forEach((s, i) => { s.page = `updates-${i}.html`; writeFileSync(join(work, s.page), pageOf(s.view ?? VIEW)); });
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
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(fs.readFileSync(path.join(work, s.page), 'utf8')));
        await sleep(600);
        if (s.press) {
            const at = await w.webContents.executeJavaScript("(() => { const e = document.getElementById('" + s.press + "'); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
            for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
            await sleep(400);
        }
        if (s.open) {
            // A person's click: on the Show all link's middle.
            const at = await w.webContents.executeJavaScript("(() => { const e = document.querySelector('#ulist [data-tool=\\"php\\"] [data-act-affected]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
            if (at) { for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x: at.x, y: at.y, button: 'left', clickCount: 1 }); }
            await sleep(400);
            s.clicked = Boolean(at);
        }
        if (s.list) {
            // As the launcher does: the same view again, once a second. The list scrolled by the wheel, then left alone.
            await w.webContents.executeJavaScript("setInterval(() => window.render(JSON.parse(" + JSON.stringify(JSON.stringify(s.view)) + ")), 1000); true");
            fs.writeFileSync(path.join(out, s.name + '-top.png'), (await w.webContents.capturePage()).toPNG());
            const at = await w.webContents.executeJavaScript("(() => { const r = document.getElementById('" + s.list + "').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
            for (let i = 0; i < 30; i++) { w.webContents.sendInputEvent({ type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -120, canScroll: true }); await sleep(10); }
            await sleep(700);
            const scrolled = await w.webContents.executeJavaScript("document.getElementById('" + s.list + "').scrollTop");
            await sleep(2500);
            const seen = await w.webContents.executeJavaScript(\`(() => {
                const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }; };
                const list = document.getElementById('\${s.list}'), body = list.parentElement;
                return { vh: innerHeight, docHeight: document.documentElement.scrollHeight, body: { client: body.clientHeight, scroll: body.scrollHeight }, list: { ...box(list), scrollTop: list.scrollTop, client: list.clientHeight, scroll: list.scrollHeight, rows: list.children.length }, last: box(list.lastElementChild),
                    hero: box(body.querySelector('.hero')), heroWant: parseFloat(getComputedStyle(body.querySelector('.hero')).height), bar: box(body.querySelector('.bar')), foot: box(body.querySelector('.foot')), button: box(body.querySelector('.foot button')), buttons: [...body.querySelectorAll('.foot .btn')].map((b) => ({ ...box(b), text: b.textContent, fits: b.scrollWidth <= b.clientWidth })), said: box(body.querySelector('p')) };
            })()\`);
            fs.writeFileSync(path.join(out, s.name + '.png'), (await w.webContents.capturePage()).toPNG());
            measured.push({ ...s, view: undefined, scrolled, ...seen });
            w.destroy();
            continue;
        }
        const m = await w.webContents.executeJavaScript(\`(() => {
            const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
            const list = document.getElementById('ulist'), all = document.getElementById('all'), php = document.querySelector('#ulist [data-tool="php"]');
            const names = php && php.querySelector('[data-affected]');
            const host = document.querySelector('#ulist [data-track="host"]'), earlier = host && host.querySelector('.earlier');
            const tracks = [...document.querySelectorAll('#ulist [data-track]')].map((r) => { const b = r.querySelector('button'), y = r.querySelector('.why'); return { track: r.getAttribute('data-track'), button: b && b.textContent, off: b && b.disabled, fits: !b || b.scrollWidth <= b.clientWidth, why: y && y.textContent }; });
            const pill = document.getElementById('ready-pill');
            const waited = { rows: [...document.querySelectorAll('#host-agents li .grow')].map((g) => g.firstChild.textContent), ready: document.getElementById('host-ready')?.textContent ?? null, said: (() => { const e = document.getElementById('host-said'); return e?.textContent || null; })(), bar: box(document.getElementById('host-bar')), foot: box(document.querySelector('#s-host .foot')) };
            return { waited, tracks, pill: pill.closest('[hidden]') ? null : pill.textContent, all: { text: all.textContent, off: all.disabled, shown: all.getClientRects().length > 0 }, screen: ['s-list', 's-host', 's-error', 's-back'].filter((i) => !document.getElementById(i).hidden), hostRow: host && { ...box(host), button: host.querySelector('button') && host.querySelector('button').textContent, why: host.querySelector('.why') ? host.querySelector('.why').textContent : null, earlier: earlier && { text: earlier.textContent, fits: earlier.scrollWidth <= earlier.clientWidth, height: box(earlier).bottom - box(earlier).top } },
                text: [...document.querySelectorAll('.body')].filter((b) => !b.hidden).map((b) => b.textContent).join(' '), vw: innerWidth, vh: innerHeight, docHeight: document.documentElement.scrollHeight, foot: box(all), list: { client: list.clientHeight, scroll: list.scrollHeight }, phpRow: box(php), phpText: php ? php.textContent : null, phpButton: Boolean(php && php.querySelector('button')),
                names: names ? { count: names.children.length, client: names.clientHeight, scroll: names.scrollHeight } : null };
        })()\`);
        const img = await w.webContents.capturePage();
        fs.writeFileSync(path.join(out, s.name + '.png'), img.toPNG());
        measured.push({ ...s, view: undefined, ...m });
        w.destroy();
    }
    fs.writeFileSync(path.join(out, 'measure.json'), JSON.stringify(measured, null, 2));
    app.exit(0);
}).catch((e) => { console.error(e); app.exit(3); });
`);

const electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
const args = [join(work, 'main.cjs'), ...(WIN ? [] : ['--no-sandbox']), work, OUT];
const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const r = spawnSync(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1280x900x24', electron, ...args] : args, { stdio: 'inherit', timeout: 240_000 });
if (r.status !== 0) { console.error(`electron ended ${r.status ?? r.signal}`); process.exit(2); }

const measured = JSON.parse(readFileSync(join(OUT, 'measure.json'), 'utf8'));
let failed = 0;
const check = (ok, label, detail) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`); };
for (const m of measured) {
    console.log(`SCREENSHOT ${join(OUT, `${m.name}.png`)}`);
    if (m.agents) {
        const inside = (b) => Boolean(b) && b.top >= 0 && b.bottom <= m.vh;
        check(m.docHeight <= m.vh && m.body.scroll <= m.body.client, `${m.name}: the screen is no taller than its window`, { docHeight: m.docHeight, vh: m.vh, body: m.body });
        check(m.list.rows === m.agents && m.list.scroll > m.list.client && m.list.client >= 90, `${m.name}: all ${m.agents} agents are in a list that scrolls, with room for two rows`, m.list);
        check(m.scrolled > 0 && m.list.scrollTop === m.scrolled && m.list.scrollTop >= m.list.scroll - m.list.client - 1, `${m.name}: the list stays where it was scrolled to, through the redraws`, { scrolled: m.scrolled, after: m.list.scrollTop });
        check(m.last.bottom <= m.list.bottom + 1 && m.last.top >= m.list.top, `${m.name}: the last agent can be read`, { last: m.last, list: m.list });
        check(inside(m.foot) && m.foot.top >= m.list.bottom, `${m.name}: the foot is in the window, under the list`, m.foot);
        if (m.list && m.name.startsWith('host-went-back')) check(m.buttons.length === 2 && m.buttons.every((b) => inside(b) && b.height >= 30 && b.fits), `${m.name}: See updates and Open Genie are both whole and in the window`, m.buttons);
        if (m.button) check(inside(m.button) && m.button.height >= 30, `${m.name}: its button is whole and in the window`, m.button);
        if (m.bar) check(inside(m.bar) && m.bar.height === 8, `${m.name}: the progress bar is whole and in the window`, m.bar);
        continue;
    }
    check(m.docHeight <= m.vh, `${m.name}: the page is no taller than its window (${m.vh})`, { docHeight: m.docHeight });
    if (m.says) {
        check(m.says.every((words) => m.text.includes(words)) && !/keep working|Only the host/.test(m.text), `${m.name}: says what pauses the agents`, m.text.replace(/ +/g, ' ').slice(0, 300));
        continue;
    }
    if (m.waits) {
        check(m.screen.join() === 's-host' && JSON.stringify(m.waited.rows) === JSON.stringify(m.waits.rows) && m.waited.ready === m.waits.ready, `${m.name}: names only whom the update waits for, and counts the others`, m.waited);
        check(m.waited.said === (m.waits.said ?? null), `${m.name}: says what the host is at only while it stops`, m.waited.said);
        check(m.waited.foot.bottom <= m.vh, `${m.name}: the foot is in the window`, m.waited.foot);
        continue;
    }
    if (m.current) {
        check(!m.all.shown && m.pill === 'Up to date' && m.tracks.length === 4 && m.tracks.every((t) => t.button === null), `${m.name}: nothing to update: no update button anywhere, and it says Up to date`, { pill: m.pill, all: m.all, tracks: m.tracks });
        continue;
    }
    check(Boolean(m.foot) && m.foot.bottom <= m.vh && m.foot.top >= 0, `${m.name}: Update all is inside the window`, m.foot);
    if (m.notice) {
        check(!m.phpButton && (m.phpText ?? '').includes(m.notice) && !/newer|→/.test(m.phpText ?? ''), `${m.name}: a notice with no version to go to is its words, with no button`, { text: m.phpText, button: m.phpButton });
        continue;
    }
    if (m.first) {
        check(m.tracks.map((t) => t.track).join() === LABELS.join(), `${m.name}: the launcher is at the top`, m.tracks.map((t) => t.track));
        const working = m.all.text === 'Updating…';
        check([...m.tracks.map((t) => t.button), m.all.text].join() === m.first.join() && m.all.off === working && m.tracks.every((t) => t.fits && t.off === /…$/.test(t.button)), `${m.name}: each row says where it is, and what is at work cannot be clicked`, { tracks: m.tracks, all: m.all });
        check((m.tracks[0].why ?? null) === (m.why ?? null), `${m.name}: the launcher's row says why, when it was kept`, m.tracks[0]);
    }
    if (m.went) check(m.screen.join() === 's-list', `${m.name}: the window is on the list`, m.screen);
    if (m.went === 'newer') check(m.hostRow?.button === 'Update' && m.hostRow.why === null && m.hostRow.earlier?.text === `The update to ${FAILED} did not work` && m.hostRow.earlier.fits && m.hostRow.earlier.height <= 22, `${m.name}: the newer update's own button, the old failure one line`, m.hostRow);
    if (m.went === 'dismissed') check(m.hostRow?.button === 'Retry' && /went back/.test(m.hostRow.why ?? '') && !m.hostRow.earlier, `${m.name}: the reason and Retry on the host's row`, m.hostRow);
    check(Boolean(m.phpRow) && m.phpRow.bottom - m.phpRow.top <= (m.open ? 240 : 90), `${m.name}: the PHP row is bounded`, m.phpRow);
    if (!m.open) check(!NAMES.some((n) => (m.phpText ?? '').includes(n)) && /Used by 38 processes/.test(m.phpText ?? ''), `${m.name}: the row says how many, naming none`, (m.phpText ?? '').slice(0, 160));
    else check(m.clicked && m.names?.count === 38 && m.names.scroll > m.names.client, `${m.name}: Show all lists all 38 in a list that scrolls`, m.names);
}
const bars = ['host-stopping-14', 'host-stopping-says-14', 'host-swapping-14'].map((name) => measured.find((m) => m.name === name)?.waited.bar?.top);
check(bars.every((top) => top > 0 && top === bars[0]), 'the progress bar stays where it is when the host says what it is at', bars);
console.log(failed === 0 ? '\nUPDATES FIXTURE OK' : `\nUPDATES FIXTURE: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
