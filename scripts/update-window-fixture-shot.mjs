#!/usr/bin/env node
/**
 * THE UPDATE'S OWN WORDS IN GENIE'S WINDOW, PHOTOGRAPHED WITH A FIXTURE (Tynn #1129). CI and test VMs only, never a desktop.
 *
 *   node scripts/update-window-fixture-shot.mjs [out-dir]       (Linux: under xvfb-run when there is no display)
 *
 * A real one needs published track releases of builds this tree is not, and a Tynn that refuses the host. This mounts the
 * REAL Shell (the renderer's own code and styles, built by vite as the app's page is) on a fixture's snapshot, features and
 * updates, in a Chromium window, and clicks its buttons:
 *   1. the title bar's failed update clicked, then Retry (the way into this window the issue describes): why it failed, then
 *      what is in the update, by part, from the tracks' own releases (core/update-notes.ts trackChangelog runs on them
 *      here), and "Open Updates", never a Download;
 *   2. Settings → Tynn with a window newer than its host and Tynn refusing the host (426): which part is old, both builds;
 *   3. the host draining for its update: the window is usable, the title bar says the install, no screen over it.
 *
 * Out: <out>/<name>.png and seen.json. Exit 0 every check passed, 1 one failed, 2 cannot run.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const OUT = resolve(process.argv[2] ?? 'ci-out/update-window-fixture');
mkdirSync(OUT, { recursive: true });
const WIN = process.platform === 'win32';

// Inside the tree, so the page's imports and Tailwind's sources resolve as the app's own page's do.
const work = mkdtempSync(join(resolve('.'), '.update-fixture-'));
process.on('exit', () => { rmSync(work, { recursive: true, force: true }); });
writeFileSync(join(work, 'index.html'), '<!doctype html><html class="dark"><head><meta charset="utf-8"></head><body><div id="root" style="height:100vh"></div><script type="module" src="./page.tsx"></script></body></html>');
writeFileSync(join(work, 'page.tsx'), `
import { initTheme } from '@particle-academy/react-fancy';
import { createRoot } from 'react-dom/client';
import { registerAppIcons } from '../src/renderer/icons.js';
import '../src/renderer/styles.css';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { trackChangelog } from '../src/core/update-notes.js';
import { tooOldReason } from '../src/core/tynn-too-old.js';

const OLD = '2026.12.18-1', NEW = '2026.12.18-2';
const body = (...lines: string[]) => '# Genie\\n\\n## What\\u0027s new\\n\\n' + lines.map((l) => '- ' + l).join('\\n') + '\\n\\n## Install\\n\\nx';
const releases = [
    { tag_name: 'host-v' + NEW, body: body('Agents keep their place when the host restarts.', 'A site that will not start says why.') },
    { tag_name: 'client-v' + NEW, body: body('The window stays open while the host updates.', 'Updates that fail say so until you try again.') },
    { tag_name: 'client-v' + OLD, body: body('A calmer title bar.') },
];
const changelog = trackChangelog(releases, [{ track: 'host', from: OLD }, { track: 'client', from: '2026.12.17-1' }], NEW);
const shot = new URLSearchParams(location.search).get('shot');
const base = { version: NEW, percent: null, error: null, checkedAt: 1, scope: { kind: 'full', why: 'a host update' }, launcher: { ready: 2 }, changelog };
let state: object = shot === 'notes' ? { ...base, phase: 'error', error: 'Genie\\u2019s launcher did not take the update: no launcher is listening.' } : shot === 'drain' ? { ...base, phase: 'installing', percent: 100, installing: { step: 'waiting', agents: 3, left: 2, waiting: [{ id: 'a1', name: 'builder' }] } } : { ...base, phase: 'available' };
const said: string[] = [];
(window as unknown as { __said: string[] }).__said = said;
// Which button to click arrives in the page's address, never pasted into code it runs (test/cdp-code-strings.test.ts). The
// element's own click: a synthetic mouse event over the title bar's drag region never arrives on Windows.
(window as unknown as { __press: (step: string) => boolean }).__press = (step) => {
    const e = document.querySelector<HTMLElement>(new URLSearchParams(location.search).get(step) ?? 'none');
    e?.click();
    return e !== null;
};
const heard = new Set<(s: object) => void>();
const updates = { state: async () => state, subscribe: (cb: (s: object) => void) => { heard.add(cb); return () => { heard.delete(cb); }; }, check: async () => { state = { ...base, phase: 'available', userInitiated: true }; for (const cb of heard) cb(state); return state; }, download: async () => { said.push('download'); return true; }, install: async () => { said.push('install'); return null; }, openLauncher: async () => { said.push('openLauncher'); return true; } };
const integrations = { tynnSignedIn: false, tynn: { host: 'https://tynn.ai', user: null, signInUrl: null, message: null, tooOld: { minGenie: '2.0.0-beta.69', reason: tooOldReason('2.0.0-beta.69') } }, github: {}, gated: [], lastSync: null, mcp: { url: null, verified: null } };
const features = { ...EMPTY_FEATURES, version: OLD, ...(shot === 'tynn' ? { integrations } : {}) };
const route = shot === 'tynn' ? 'genie://settings/tynn' : 'genie://dashboard';
initTheme();
registerAppIcons();
const no = () => {};
const props = { route, snapshot: { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'w', path: '/work/sample', agentsKnown: true }], deckItems: [] }, features,
    servable: ['dashboard', 'agent', 'settings', 'knowledge'], agentDetail: null, agentResolved: true, selectedRowId: null, chatThread: null, pinned: null,
    onNavigate: no, onOpenAgent: no, onAddAgent: no, onAddWorkspace: no, onOpenPalette: no, onSelectRow: no, onSend: no, onCloseChat: no,
    answeringApproval: null, onAnswerApproval: no, onAnswerDeckItem: no, updates, clientBuild: NEW, onTynnRecheck: no };
const S = Shell as unknown as (p: object) => JSX.Element;
createRoot(document.getElementById('root')!).render(<S {...props} />);
`);

const { build } = await import('vite');
const { default: tailwindcss } = await import('@tailwindcss/vite');
// The tree is the root, as for the app's page: Tailwind scans from it, and without src/renderer Genie's own colours are missing.
await build({ configFile: false, root: resolve('.'), base: './', logLevel: 'warn', plugins: [tailwindcss()], define: { __GENIE_VERSION__: '"fixture"' }, esbuild: { jsx: 'automatic' }, build: { outDir: join(work, 'dist'), emptyOutDir: true, rollupOptions: { input: join(work, 'index.html') } } });

const SHOTS = [
    { name: 'update-window-failed', shot: 'notes', action: '[data-action="launcher-updates"]', click: '[data-update-chip]', then: { name: 'update-window-track-notes', click: '[data-action="update-check"]' } },
    { name: 'tynn-refuses-the-older-host', shot: 'tynn', action: '[data-tynn-update]', click: null },
    { name: 'window-while-the-host-drains', shot: 'drain', click: null },
];
writeFileSync(join(work, 'shots.json'), JSON.stringify(SHOTS));
writeFileSync(join(work, 'main.cjs'), `
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const [work, out] = process.argv.slice(-2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('allow-file-access-from-files');
app.whenReady().then(async () => {
    const seen = [];
    for (const s of JSON.parse(fs.readFileSync(path.join(work, 'shots.json'), 'utf8'))) {
        const w = new BrowserWindow({ width: 1280, height: 820, useContentSize: true, frame: false, show: true, backgroundColor: '#0a0a0c', webPreferences: { webSecurity: false } });
        const errors = [];
        w.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(String(e.message).slice(0, 300)); });
        await w.loadFile(path.join(work, 'dist', path.basename(work), 'index.html'), { query: { shot: s.shot, click: s.click || '', then: s.then ? s.then.click : '', action: s.action || '' } });
        await sleep(2000);
        const press = async (code) => { const there = await w.webContents.executeJavaScript(code, true); await sleep(700); return there; };
        let clicked = s.click ? await press("window.__press('click')") : null;
        fs.writeFileSync(path.join(out, s.name + '.png'), (await w.webContents.capturePage()).toPNG());
        const before = await w.webContents.executeJavaScript("document.body.innerText.replace(/\\\\s+/g, ' ')");
        if (s.then) {
            clicked = clicked && await press("window.__press('then')");
            fs.writeFileSync(path.join(out, s.then.name + '.png'), (await w.webContents.capturePage()).toPNG());
        }
        const text = await w.webContents.executeJavaScript("document.body.innerText.replace(/\\\\s+/g, ' ')");
        const screen = await w.webContents.executeJavaScript("document.querySelector('[data-install-screen]') !== null");
        const action = s.action ? await press("window.__press('action')") : null;
        const said = await w.webContents.executeJavaScript('window.__said');
        seen.push({ ...s, clicked, before, text, screen, acted: action, said, errors });
        w.destroy();
    }
    fs.writeFileSync(path.join(out, 'seen.json'), JSON.stringify(seen, null, 2));
    app.exit(0);
}).catch((e) => { console.error(e); app.exit(3); });
`);

const electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
const args = [join(work, 'main.cjs'), ...(WIN ? [] : ['--no-sandbox']), work, OUT];
const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const r = spawnSync(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1400x900x24', electron, ...args] : args, { stdio: 'inherit', timeout: 180_000 });
if (r.status !== 0) { console.error(`electron ended ${r.status ?? r.signal}`); process.exit(2); }

let failed = 0;
const check = (ok, label, detail) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`); };
const seen = Object.fromEntries(JSON.parse(readFileSync(join(OUT, 'seen.json'), 'utf8')).map((s) => [s.shot, s]));
for (const n of SHOTS.flatMap((s) => [s.name, ...(s.then ? [s.then.name] : [])])) console.log(`SCREENSHOT ${join(OUT, `${n}.png`)}`);
const has = (s, ...words) => words.every((w) => s.text.includes(w));
check(seen.notes.before.includes('no launcher is listening') && seen.notes.before.includes('Retry'), 'the failure, clicked, says why and offers Retry', seen.notes.before.slice(-300));
check(seen.notes.clicked && has(seen.notes, 'Genie host 2026.12.18-2', 'Genie client 2026.12.18-2', 'Agents keep their place', 'The window stays open', 'A calmer title bar'), 'the update window shows each part’s notes, from its own release', seen.notes.text.slice(0, 700));
check(!/Download|No release notes/.test(seen.notes.text) && seen.notes.acted && seen.notes.said.join() === 'openLauncher', 'its button opens the launcher’s Updates; there is no Download', seen.notes.said);
check(has(seen.tynn, 'Update the Genie host to use Tynn', '2026.12.18-1', '2026.12.18-2', 'Open Updates') && !seen.tynn.text.includes('This Genie is too old'), 'Tynn refusing an older host: which part, both builds', seen.tynn.text.slice(0, 900));
check(seen.tynn.acted && seen.tynn.said.join() === 'openLauncher', 'and its button opens the launcher’s Updates', seen.tynn.said);
check(!seen.drain.screen && /Installing Genie 2026\.12\.18-2/.test(seen.drain.text), 'while the host drains: no screen over the window, and the title bar says it', seen.drain.text.slice(0, 300));
for (const s of Object.values(seen)) if (s.errors.length) console.log(`  console errors in ${s.shot}: ${JSON.stringify(s.errors.slice(0, 4))}`);
console.log(failed === 0 ? '\nUPDATE WINDOW FIXTURE OK' : `\nUPDATE WINDOW FIXTURE: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
