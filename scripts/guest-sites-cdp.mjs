#!/usr/bin/env node
/**
 * Tynn #1261: a share link's guest and the sites of the machine it is on; two real Genies over the relay, on a
 * TEST MACHINE only (Linux in full; Windows the main path and its own Save window).
 *   node scripts/guest-sites-cdp.mjs <out> [folder of a built older Genie, as the host]
 * One state a picture. `### guest-sites <check>=PASS|FAIL`, then `### guest-sites=PASS|FAIL`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Page, twoGenies, until, HOST_WORKSTATION } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), APP = process.argv[3] ? resolve(process.argv[3]) : undefined, OLD = APP !== undefined;
const BROWSER = 9582;
/** Windows, or asked for: only the main path, by a link with control of the whole workstation. */
const WIN = process.platform === 'win32', MAIN_PATH = WIN || process.env.MAIN_PATH === '1';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### guest-sites ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

// ── THE SITES: real servers on this machine, which the host's Genie serves under their .gen names ──
const { WebSocketServer } = createRequire(import.meta.url)('ws');
const big = randomBytes(24 * 1024 * 1024), bigHash = createHash('sha256').update(big).digest('hex');
const asked = { tracker: 0, payroll: 0, downloads: [] };
const sockets = new Set();
const page = (title) => `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:17px sans-serif;margin:48px;color:#1d2733;background:#f6f8fa}li{margin:10px 0}</style>
<h1>${title}</h1><p>Served by the other machine.</p><ul><li id="script">Script: not run</li><li id="live">WebSocket: not connected</li><li id="file">Large file: not read</li></ul><p><a id="save" href="/report.bin?save" download="report.bin">Download the report (24 MB)</a></p><script src="/app.js"></script>`;
const APPJS = `document.getElementById('script').textContent = 'Script: ran';
const ws = new WebSocket('wss://' + location.host + '/live'); let n = 0;
ws.onopen = () => ws.send('hello'); ws.onmessage = (e) => { n += 1; document.getElementById('live').textContent = 'WebSocket: ' + e.data; };
ws.onclose = () => { document.getElementById('live').textContent = 'WebSocket: closed'; };
fetch('/report.bin').then((r) => r.arrayBuffer()).then(async (b) => { const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join(''); const el = document.getElementById('file'); el.dataset.sha = h; el.textContent = 'Large file: ' + b.byteLength / 1048576 + ' MB read, whole'; }, (e) => { document.getElementById('file').textContent = 'Large file: ' + e; });`;
async function site(name, title) {
    const server = createServer((req, res) => {
        asked[name] += 1;
        if (req.url === '/app.js') { res.setHeader('content-type', 'text/javascript'); res.end(APPJS); return; }
        if (req.url.startsWith('/report.bin')) {
            const save = req.url.includes('save'), was = { save, whole: false };
            if (save) { was.at = Date.now(); asked.downloads.push(was); }
            res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': big.length, ...(save ? { 'content-disposition': 'attachment; filename="report.bin"' } : {}) });
            res.on('finish', () => { was.whole = true; });
            res.end(big); return;
        }
        res.setHeader('content-type', 'text/html'); res.end(page(title));
    });
    new WebSocketServer({ server }).on('connection', (s) => { sockets.add(s); let k = 0; const t = setInterval(() => s.send(`live, message ${++k}`), 1000); s.on('error', () => {}); s.on('close', () => { clearInterval(t); sockets.delete(s); }); s.on('message', (m) => s.send(`the site heard ${m}`)); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    server.unref();
    return server.address().port;
}
const ports = { tracker: await site('tracker', 'Tracker'), payroll: await site('payroll', 'Payroll') };
const manifest = (name, sites) => JSON.stringify({ name, sites: Object.fromEntries(sites.map(([s, port], i) => [`${s}${'a'.repeat(16)}`.slice(0, 15) + i, { repo: '', runMode: 'host', kind: 'http', enabled: true, name: s, genName: `${s}.gen`, hostPort: port }])) }, null, 2);

let live = null;
const finish = async () => {
    const g = live; live = null; if (!g) return;
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
    if (g.state.unknown.size) console.log(`--- the stand-in Tynn answered 404 to: ${[...g.state.unknown].slice(0, 12).join(', ')}`);
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((e) => check(false, 'z-the-end', e.message)); console.log(`### guest-sites=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`); process.exit(failures.length ? 1 : 0); };
setTimeout(() => { check(false, 'the-16-min-cap'); void over(); }, 16 * 60_000).unref();

// ── A PERSON'S HANDS ──
async function click(p, selector) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    // Pressed where it stands still: a page that is still filling moves its buttons down, and the press lands beside them.
    let was = '';
    const at = await until(async () => {
        const now = await p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, selector);
        const still = now !== null && was === `${now.x},${now.y}`;
        was = now === null ? '' : `${now.x},${now.y}`;
        return still ? now : null;
    }, 20_000);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${BROWSER}/json/list`)).json(); } catch { return []; } };
let chromePage = null;
async function chrome() {
    if (chromePage) return chromePage;
    const t = await until(async () => (await targets()).find((x) => x.type === 'page' && /browser\.html/.test(x.url) && !/single/.test(x.url)), 60_000);
    if (!t) return null;
    return chromePage = await Page.connect(t.webSocketDebuggerUrl);
}
const sitePage = async (host) => { const t = (await targets()).find((x) => x.type === 'page' && x.url.startsWith(`https://${host}/`)); return t ? Page.connect(t.webSocketDebuggerUrl) : null; };
const siteSays = async (host) => { const p = await sitePage(host).catch(() => null); if (!p) return null; try { return await p.evaluate(() => ({ title: document.title, text: document.body.innerText, sha: document.getElementById('file')?.dataset.sha ?? null })); } catch { return null; } finally { p.close(); } };
const browserSays = async () => { const c = await chrome(); return c ? c.evaluate(() => ({ error: document.querySelector('[data-browser-error]')?.textContent ?? null, notice: document.querySelector('[data-browser-notice]')?.textContent ?? null, address: document.querySelector('[data-browser-address]')?.value ?? null })) : null; };
async function goTo(host) {
    const c = await chrome();
    if (!(await click(c, '[data-browser-address]'))) return false;
    await c.evaluate(() => { document.querySelector('[data-browser-address]').select(); return true; });
    await c.send('Input.insertText', { text: host });
    for (const type of ['rawKeyDown', 'char', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'char' ? { text: '\r' } : {}) });
    return true;
}
const refusedWith = (words, ms = 40_000) => until(async () => { const b = await browserSays(); return b?.error && words.test(b.error) ? b.error : null; }, ms, 400);
/** The Genie browser's window as it is on the screen (its page is a view of its own, which no one page's shot holds). */
async function photo(file) {
    await sleep(900);
    if (WIN) {
        const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $m.Save($env:SHOT)";
        const shot = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, SHOT: join(OUT, file) }, timeout: 60_000 });
        say(`  ${file}: the whole screen, exit ${shot.status} ${shot.stderr.slice(0, 200)}`);
        const own = await chrome(); if (own) await own.shot(join(OUT, file.replace('.png', '-frame.png')));
        return;
    }
    spawnSync('makoctl', ['dismiss', '--all'], { timeout: 5_000 }); // The desktop's own notices cover a corner.
    const hypr = (...a) => spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 });
    let list = []; try { list = JSON.parse(hypr('-j', 'clients').stdout); } catch { /* none */ }
    const c = await chrome(), title = await c?.evaluate('document.title').catch(() => '');
    const w = list.find((x) => /browser/i.test(`${x.title} ${x.initialTitle}`)) ?? list.find((x) => title && x.title === title);
    if (w) {
        const at = `address:${w.address}`, said = [];
        const seen = () => { try { return JSON.parse(hypr('-j', 'clients').stdout).find((x) => x.address === w.address) ?? w; } catch { return w; } };
        const right = (x) => x.floating !== false && x.size[0] === 1200 && x.size[1] === 700;
        // This Hyprland reads `dispatch` as Lua; its answers are logged. A window already that size is left as it is.
        const lua = (f) => { const r = hypr('dispatch', f); said.push(String(r.stdout || r.stderr).trim().slice(0, 60)); };
        for (let n = 0; n < 4 && !right(seen()); n += 1) {
            if (seen().floating === false) lua(`hl.dsp.window.float({ action = "set", window = "${at}" })`);
            await sleep(700); if (right(seen())) break;
            lua(`hl.dsp.window.resize({ x = 1200, y = 700, window = "${at}" })`); await sleep(700);
            lua(`hl.dsp.window.move({ x = 40, y = 40, window = "${at}" })`); await sleep(700);
        }
        lua(`hl.dsp.window.alter_zorder({ mode = "top", window = "${at}" })`);
        say(`  ${file}: window placed: ${said.join(' | ')}`);
        await sleep(700);
        const now = seen();
        const r = spawnSync('grim', ['-g', `${now.at[0]},${now.at[1]} ${now.size[0]}x${now.size[1]}`, join(OUT, file)], { encoding: 'utf8', timeout: 20_000 });
        if (r.status === 0) { say(`  ${file}: the window on the screen, ${now.size.join('x')}`); return; }
        say(`  ${file}: grim ${r.status} ${r.stderr}`);
    } else say(`  ${file}: no browser window on the screen; windows: ${list.map((x) => x.title).join(' | ')}`);
    if (c) await c.shot(join(OUT, file));
}
const LIST = () => { const m = document.querySelector('[data-workspace-runtime="sites"]'); return m ? { sites: [...m.querySelectorAll('[data-site]')].map((r) => ({ id: r.getAttribute('data-site'), text: r.textContent, buttons: [...r.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent) })), refusal: m.querySelector('[data-shared-sites-refusal]')?.textContent ?? null, others: [...m.querySelectorAll('button')].filter((b) => !b.closest('[data-site]')).map((b) => b.textContent), all: document.body.innerText } : null; };
async function sitesWindow(p) {
    // Asked for ONCE, as a person does: an address asked for right after the let-in must be kept.
    await p.evaluate(() => { window.location.hash = '#genie://workspace/sample?view=settings'; return true; });
    if (!(await click(p, '[data-action="ws-open-sites"]'))) { say(`  no Sites button: ${await p.evaluate(() => `${window.location.hash} | ${document.body.innerText.slice(0, 200)}`)}`); return null; }
    return until(async () => { const l = await p.evaluate(LIST); return l && (l.sites.length > 0 || l.refusal) ? l : null; }, 20_000);
}
/** Windows' own Save window, watched for from before the download is pressed (scripts/press-save-window.ps1 says how). */
async function saveWindow() {
    const file = join(dirname(fileURLToPath(import.meta.url)), 'press-save-window.ps1'), go = join(OUT, 'save-window.go'), lines = [];
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, go], { stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) { let rest = ''; stream.on('data', (d) => { rest += d; const all = rest.split(/\r?\n/); rest = all.pop(); for (const l of all) if (l.trim()) { lines.push(l.trim()); say(`  save window: ${l.trim().slice(0, 240)}`); } }); }
    const at = (word) => { const l = lines.find((x) => x.startsWith(`${word} `)); return l ? Number(l.split(' ')[1]) : null; };
    const ready = await until(() => at('READY'), 60_000, 50);
    return { ready, at, press: () => writeFileSync(go, 'go'), end: () => child.kill() };
}
const isLive = async () => sockets.size > 0 && /WebSocket: live/.test((await siteSays('tracker.gen'))?.text ?? '');
/** The other machine's window while it is not connected: what it says, and whether its Retry can be seen and pressed. */
const connecting = (p) => p.evaluate(() => {
    const b = document.querySelector('[data-action="retry-connect"]'), at = b?.getBoundingClientRect();
    return {
        state: document.querySelector('[data-relay-connecting]')?.getAttribute('data-relay-connecting') ?? null,
        says: document.querySelector('[data-problem="connect"] p')?.textContent ?? null,
        retry: b !== null && b.textContent.trim() === 'Retry' && !b.disabled && at.width > 0 && b.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)),
    };
});
/**
 * The link revoked with the site open: the page says so on a reload and nothing arrives. The window of that machine says why, and
 * asks no more by itself (Tynn #1587): Retry is the person's, and gives nothing while the access is gone. Once it is back, Retry
 * connects and a reload opens the site.
 */
async function lostAndBack(g, remote, n, wasOpen, shots) {
    g.revoke();
    const gone = await until(() => sockets.size === 0, 60_000);
    check(wasOpen && gone === true, `${n}-the-link-revoked-ends-the-open-stream`);
    await until(async () => /WebSocket: closed/.test((await siteSays('tracker.gen'))?.text ?? ''), 10_000);
    const before = asked.tracker;
    await click(await chrome(), '[data-browser-nav="reload"]');
    const words = await refusedWith(/is not connected/, 20_000); await sleep(3_000);
    check(wasOpen && words === `tracker.gen did not open: ${hostname()} is not connected. Connect to it again, then open the site again.` && asked.tracker === before, `${n}b-then-it-says-the-connection-is-gone`, JSON.stringify({ browser: await browserSays(), askedSince: asked.tracker - before }));
    await photo(shots[0]);
    const why = await until(async () => { const s = await connecting(remote); return s.state === 'failed' && s.retry ? s : null; }, 20_000);
    check(why?.says === 'Tynn no longer allows this connection.', `${n}d-its-window-says-why-with-a-retry`, JSON.stringify(why ?? await connecting(remote)));
    await remote.shot(join(OUT, shots[2]));
    // Watched from before the press: it dials, and ends with a no.
    await remote.evaluate(() => { const seen = window.rowDialled = []; const look = () => { const s = document.querySelector('[data-relay-connecting]')?.getAttribute('data-relay-connecting') ?? 'connected'; if (seen.at(-1) !== s) seen.push(s); }; look(); window.rowWatch = new MutationObserver(look); window.rowWatch.observe(document.body, { subtree: true, childList: true, attributes: true }); return true; });
    const dialled = () => remote.evaluate(() => window.rowDialled);
    const pressed = await click(remote, '[data-action="retry-connect"]');
    const still = await until(async () => { const seen = await dialled(), s = await connecting(remote); return seen.length > 2 && s.state === 'failed' && s.retry ? { seen, ...s } : null; }, 30_000);
    await click(await chrome(), '[data-browser-nav="reload"]'); await sleep(3_000);
    const seen = await dialled();
    check(pressed && still !== null && !seen.includes('connected') && asked.tracker === before && (await browserSays())?.error === words, `${n}e-retry-gives-nothing-while-the-access-is-gone`, JSON.stringify({ pressed, seen, window: still ?? await connecting(remote), askedSince: asked.tracker - before }));
    await remote.shot(join(OUT, shots[3]));
    g.state.active = true;
    // The access is back, and nobody has pressed anything: the window stays as it is.
    await sleep(10_000);
    const untouched = await dialled(), waits = await connecting(remote);
    check(untouched.length === seen.length && waits.state === 'failed' && waits.retry && asked.tracker === before, `${n}g-with-the-access-back-it-does-not-dial-by-itself`, JSON.stringify({ seen: untouched, window: waits }));
    check(await click(remote, '[data-action="retry-connect"]'), `${n}f-CONTROL-retry-is-pressed-with-the-access-back`);
    // The person at the host lets it in when asked.
    const back = await until(async () => {
        await g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (b && !b.disabled) b.click(); return true; });
        await click(await chrome(), '[data-browser-nav="reload"]');
        for (let i = 0; i < 6; i += 1) { await sleep(1_000); if (await isLive()) return true; }
        return null;
    }, 120_000, 500);
    check(back === true && (await browserSays())?.error === null, `${n}c-connected-again-a-reload-opens-it`, JSON.stringify({ browser: await browserSays(), askedSince: asked.tracker - before }));
    await photo(shots[1]);
    await remote.shot(join(OUT, shots[4]));
}
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
const hostSites = (p) => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((s) => ({ id: s.id, host: s.host, state: s.state, workspaceId: s.workspaceId }))));
const closeRemote = async (g) => { for (const t of (await g.viewer.targets()).filter((x) => decodeURIComponent(String(x.url)).includes('remote=relay:'))) { try { const p = await Page.connect(t.webSocketDebuggerUrl); await p.evaluate('window.close(); true').catch(() => {}); p.close(); } catch { /* gone */ } } await sleep(3_000); };
/** What a changed client could do: a connection that never says who it is, and a site asked for on it. */
const RAW = (id, address) => (window.genieTest ?? window.genie).tynnNetwork.open(id).then((o) => (o.ok ? (window.genieTest ?? window.genie).tynnNetwork.openBrowser(o.channel, address, [], { title: 'the other machine', machine: 'the other machine' }).then((r) => JSON.stringify(r)) : JSON.stringify(o)));

try {
    const tail = (WIN ? spawnSync('powershell', ['-NoProfile', '-Command', '(Get-Command tailscale -ErrorAction SilentlyContinue).Source; (Get-Service Tailscale -ErrorAction SilentlyContinue).Status; (Get-Process tailscale* -ErrorAction SilentlyContinue).Name'], { encoding: 'utf8' }) : spawnSync('sh', ['-c', 'command -v tailscale; pgrep -a tailscaled'], { encoding: 'utf8' })).stdout.trim();
    const addresses = Object.entries(networkInterfaces()).flatMap(([n, a]) => (a ?? []).map((x) => [n, x.address]));
    check(tail === '' && !addresses.some(([n, a]) => /tailscale/i.test(n) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a)), '0-neither-machine-is-on-tailscale', `program or service: ${tail || 'none'}; interfaces: ${[...new Set(addresses.map(([n]) => n))].join(', ')}`);
    const g = live = await twoGenies({ out: OUT, say, ...(MAIN_PATH ? { grant: { cap: 'control', scope: ['host:all'] } } : {}), viewer: { seed: ({ home }) => { for (const f of ['Desktop', 'Downloads', 'Documents']) mkdirSync(join(home, f), { recursive: true }); } }, host: { app: APP, seed: ({ runtime, workspace }) => {
        writeFileSync(join(workspace, 'project.json'), manifest('sample-project', [['tracker', ports.tracker]]));
        const other = join(dirname(workspace), 'second-project'); mkdirSync(other, { recursive: true });
        writeFileSync(join(other, 'project.json'), manifest('second-project', [['payroll', ports.payroll]]));
        const file = join(runtime, 'workspaces.json');
        writeFileSync(file, JSON.stringify([...JSON.parse(readFileSync(file, 'utf8')), { id: 'second', path: other }]));
    } } });
    await g.host.start(); await g.viewer.start();
    say(`the host runs ${g.host.version}, the viewer ${g.viewer.version}`);
    const up = await until(async () => {
        const all = (await hostSites(g.host.page)).filter((s) => ['tracker.gen', 'payroll.gen'].includes(s.host));
        for (const s of all) if (!['running', 'external', 'starting'].includes(s.state)) await act(g.host.page, { kind: 'hosting.startSite', siteId: s.id });
        return all.length === 2 && all.every((s) => ['running', 'external'].includes(s.state)) ? all : null;
    }, 90_000, 1000);
    check(up !== null, '0-CONTROL-both-sites-run-on-the-host', JSON.stringify(up ?? await hostSites(g.host.page)));
    const trackerId = up?.find((s) => s.host === 'tracker.gen')?.id;

    if (MAIN_PATH) {
        const far = await g.connect();
        await far.evaluate(() => { window.location.hash = '#genie://hosting'; return true; });
        check(await until(() => far.evaluate((id) => Boolean(document.querySelector(`[data-site="${id}"] [data-site-action="open"]`)), trackerId), 30_000) === true, 'w1-the-sites-of-the-other-machine-show-with-open');
        await far.shot(join(OUT, '1-the-sites-of-the-other-machine.png'));
        check(await click(far, `[data-site="${trackerId}"] [data-site-action="open"]`), 'w2-open-is-pressed');
        const opened = await until(async () => { const s = await siteSays('tracker.gen'); return s && /Script: ran/.test(s.text) && /WebSocket: live/.test(s.text) && s.sha ? s : null; }, 120_000, 1000);
        check(opened !== null && opened.sha === bigHash, 'w3-the-site-opens-script-websocket-and-24-MB-whole', JSON.stringify(opened ?? { page: await siteSays('tracker.gen'), browser: await browserSays() }));
        check((await browserSays())?.error === null, 'w4-the-browser-shows-no-error', JSON.stringify(await browserSays()));
        const secure = await sitePage('tracker.gen');
        check(await secure?.evaluate('window.isSecureContext && location.protocol === "https:"') === true, 'w5-over-https-with-the-other-machines-certificate');
        await photo('2-the-site-open.png');
        if (secure) {
            const dialog = await saveWindow();
            check(dialog.ready !== null, 'w6a-the-watch-for-the-save-window-runs');
            await click(secure, '#save'); const pressed = Date.now(); secure.close();
            check(await until(() => asked.downloads.some((d) => d.whole), 60_000) === true, 'w6-a-download-is-sent-whole', JSON.stringify(asked.downloads));
            const seen = await until(() => dialog.at('SEEN'), 60_000, 50), sent = asked.downloads[0]?.at ?? null;
            const times = `the site was asked ${sent === null ? 'never' : `${sent - pressed} ms`} after the press; the Save window came ${seen === null ? 'never' : `${seen - pressed} ms after the press, ${seen - sent} ms after the site was asked`}`;
            say(`  ${times}`);
            check(seen !== null, 'w7a-the-save-window-comes', seen === null ? `NO SAVE WINDOW came within a minute; ${times}` : times);
            await photo('3-saving-the-download.png');
            if (seen !== null) {
                dialog.press();
                await until(() => dialog.at('CLOSED') ?? dialog.at('OPEN'), 30_000, 50);
                check(dialog.at('CLOSED') !== null, 'w7b-save-is-pressed', dialog.at('CLOSED') !== null ? `${dialog.at('CLOSED') - dialog.at('PRESSED')} ms from the press to the window gone` : 'THE SAVE WINDOW WAS THERE AND STAYED OPEN: Save was not pressed');
            }
            const saved = ['Desktop', 'Downloads', 'Documents'].flatMap((f) => ['report.bin', 'report'].map((n) => join(g.viewer.home, f, n)));
            const file = seen === null ? null : await until(() => saved.find((f) => existsSync(f) && readFileSync(f).length === big.length) ?? null, 30_000);
            check(file !== null && createHash('sha256').update(readFileSync(file)).digest('hex') === bigHash, 'w7-the-saved-file-is-the-same-file', file ? file.split(/[\\/]/).slice(-2).join('/') : seen === null ? 'no file: there was no Save window' : dialog.at('CLOSED') === null ? 'no file: Save was not pressed' : 'SAVE WAS PRESSED AND NO FILE CAME');
            dialog.end();
            check(await (await chrome()).evaluate(() => document.querySelector('[data-browser-nav="open-in-your-browser"]') === null), 'w8-no-open-in-your-browser-for-another-machines-site');
        }
        await lostAndBack(g, far, 'w9', await isLive(), ['4-the-connection-is-gone.png', '5-connected-again.png', '4b-its-window-says-why.png', '4c-retry-gives-nothing.png', '5b-its-window-connected-again.png']);
        await over();
    }

    // 1. NOT LET IN YET.
    const remote = await g.dial();
    if (!OLD) {
        const raw = await remote.evaluate(RAW, HOST_WORKSTATION, 'https://tracker.gen/');
        const said = await refusedWith(/has not let this connection in/);
        check(said !== null && asked.tracker === 0, '1-not-let-in-yet-opens-nothing', `asked: ${raw}; the browser: ${JSON.stringify(await browserSays())}; the site was asked ${asked.tracker} times`);
        await photo('1-not-let-in-yet.png');
    }
    check(await g.allow(), '2-the-host-lets-them-in');
    const listed = await sitesWindow(remote);

    if (OLD) {
        check(listed?.refusal === `The Genie on ${hostname()} needs the update before its sites open here.` && listed.sites.length === 0, '3-an-older-host-the-sites-window-names-what-to-update', JSON.stringify({ ...listed, all: undefined }));
        await remote.shot(join(OUT, '1-older-host-sites-window.png'));
        remote.close(); await closeRemote(g);
        g.state.grant = { cap: 'control', scope: ['host:all'] };
        const wide = await g.dial(); await g.allow();
        await wide.evaluate(() => { window.location.hash = '#genie://hosting'; return true; });
        check(await click(wide, `[data-site="${trackerId}"] [data-site-action="open"]`), '3b-an-older-host-open-is-pressed');
        const said = await refusedWith(/needs the update/);
        check(said !== null && said.includes(hostname()) && !/ERR_|features\.act/.test(said), '4-an-older-host-the-browser-says-its-words-and-what-to-update', JSON.stringify(await browserSays()));
        check(asked.tracker === 0, '5-nothing-reached-the-site', `${asked.tracker}`);
        await photo('2-older-host-browser.png');
        await over();
    }

    // The browser still shows the refusal of the connection nobody let in; a reload asks on the one that was.
    await click(await chrome(), '[data-browser-nav="reload"]');
    check(await until(isLive, 60_000) === true && (await browserSays())?.error === null, '2b-let-in-a-reload-opens-the-site', JSON.stringify(await browserSays()));
    await photo('1b-let-in-a-reload.png');
    // 2. ITS OWN WORKSPACE'S SITE.
    const row = listed?.sites ?? [];
    check(row.length === 1 && row[0].text.includes('tracker.gen') && JSON.stringify(row[0].buttons) === '["Open"]' && listed.others.length === 0, '3-the-sites-window-offers-open-and-nothing-else', JSON.stringify({ ...listed, all: undefined }));
    check(!/payroll|features\.act/.test(listed?.all ?? 'payroll'), '3b-nothing-of-the-other-workspace-shows');
    await remote.shot(join(OUT, '2-sites-window-of-a-guest.png'));
    check(await click(remote, '[data-workspace-runtime="sites"] [data-site-action="open"]'), '4a-open-is-pressed');
    const whole = await until(async () => { const s = await siteSays('tracker.gen'); return s && /Script: ran/.test(s.text) && /WebSocket: live/.test(s.text) && s.sha ? s : null; }, 120_000, 1000);
    check(whole !== null && whole.sha === bigHash, '4-the-site-opens-script-websocket-and-24-MB-whole', JSON.stringify(whole ?? { page: await siteSays('tracker.gen'), browser: await browserSays() }));
    await photo('3-the-site-open.png');
    // 3. ANOTHER WORKSPACE'S SITE, AND A NAME OF GENIE'S OWN.
    await goTo('payroll.gen');
    const other = await refusedWith(/payroll\.gen/);
    check(other !== null && /not a site/i.test(other) && !/ERR_/.test(other) && asked.payroll === 0, '6-another-workspaces-site-is-refused-in-the-hosts-words', other ?? JSON.stringify(await browserSays()));
    await photo('4-another-workspaces-site.png');
    await goTo('mail.gen');
    const mail = await refusedWith(/mail\.gen/);
    check(mail !== null && mail.replaceAll('mail.gen', 'X') === other?.replaceAll('payroll.gen', 'X'), '7-genies-own-name-is-refused-in-the-same-words', mail ?? JSON.stringify(await browserSays()));

    // 4. VIEW ONLY: the open page's WebSocket ends, the next open is refused.
    await goTo('tracker.gen');
    const shown = await until(async () => sockets.size > 0 && /WebSocket: live/.test((await siteSays('tracker.gen'))?.text ?? ''), 60_000) === true;
    check(shown, '8a-CONTROL-the-site-is-open-again');
    const label = await until(() => g.host.page.evaluate(() => document.querySelector('[data-connected-mode]')?.getAttribute('data-connected-mode') ?? null), 10_000);
    const set = await act(g.host.page, { kind: 'remote.setMode', label, mode: 'view' });
    const ended = await until(() => sockets.size === 0, 15_000);
    check(shown && ended === true, '8-set-to-view-only-the-open-stream-ends', `${label}: ${set}; sockets left ${sockets.size}`);
    await click(await chrome(), '[data-browser-nav="reload"]');
    const view = await refusedWith(/view only/i);
    check(view !== null, '9-set-to-view-only-opens-nothing-and-says-why', view ?? JSON.stringify(await browserSays()));
    await photo('5-set-to-view-only.png');
    const looking = await until(async () => { const l = await remote.evaluate(LIST); return l && l.sites.every((s) => s.buttons.length === 0) ? l : null; }, 15_000);
    check(looking !== null && looking.sites.length === 1 && /view only/i.test(looking.refusal ?? ''), '10-its-sites-window-has-no-button-and-says-why', JSON.stringify({ ...(looking ?? await remote.evaluate(LIST)), all: undefined }));
    await remote.shot(join(OUT, '6-sites-window-set-to-view-only.png'));
    await act(g.host.page, { kind: 'remote.setMode', label, mode: 'control' });

    // 5. THE SITE STOPPED.
    const stop = await act(g.host.page, { kind: 'hosting.stopSite', siteId: trackerId });
    const none = await until(async () => { const l = await remote.evaluate(LIST); return l && l.sites.length === 1 && l.sites[0].buttons.length === 0 && !l.refusal ? l : null; }, 20_000);
    check(none !== null, '11-a-stopped-site-has-no-open', `${stop}; ${JSON.stringify({ ...(none ?? await remote.evaluate(LIST)), all: undefined })}`);
    await remote.shot(join(OUT, '7-sites-window-site-stopped.png'));
    await click(await chrome(), '[data-browser-nav="reload"]');
    const stopped = await refusedWith(/tracker\.gen.*(not running|stopped|not up)/i);
    check(stopped !== null, '12-a-stopped-site-is-said', stopped ?? JSON.stringify(await browserSays()));
    await photo('8-the-site-is-stopped.png');
    await act(g.host.page, { kind: 'hosting.startSite', siteId: trackerId });
    await until(async () => (await hostSites(g.host.page)).some((s) => s.id === trackerId && ['running', 'external'].includes(s.state)), 30_000);

    // 6. REVOKED.
    await click(await chrome(), '[data-browser-nav="reload"]');
    const wasOpen = await until(async () => sockets.size > 0 && /WebSocket: live/.test((await siteSays('tracker.gen'))?.text ?? ''), 60_000) === true;
    check(wasOpen, '13a-CONTROL-the-site-is-open-again');
    await lostAndBack(g, remote, '14', wasOpen, ['9-the-connection-is-gone.png', '9b-connected-again.png', '9c-its-window-says-why.png', '9d-retry-gives-nothing.png', '9e-its-window-connected-again.png']);
    remote.close(); await closeRemote(g);

    // 7. A READ-ONLY LINK.
    g.state.active = true; g.state.grant = { cap: 'readonly', scope: ['workspace:sample'] };
    const reader = await g.dial(); await g.allow();
    // Its workspace has no settings page, so no Sites window either; a site asked for all the same is refused by the host.
    const offered = await reader.evaluate(() => document.querySelectorAll('[data-action="ws-open-sites"], [data-site-action]').length);
    const askedBefore = asked.tracker;
    const answer = await reader.evaluate(() => window.genieTestRemote.bridge.browserWindow.open('https://tracker.gen/').then((r) => JSON.stringify(r), (e) => String(e)));
    // The tab still holds the page from before; a reload asks the other machine.
    await click(await chrome(), '[data-browser-nav="reload"]');
    const reads = await refusedWith(/^tracker\.gen did not open: .*has read-only access to /);
    check(offered === 0 && reads !== null && asked.tracker === askedBefore, '15-a-read-only-link-has-no-button-and-is-refused-in-words', JSON.stringify({ offered, answer, browser: await browserSays() }));
    await photo('10b-read-only-link-browser.png');
    await reader.shot(join(OUT, '10-read-only-link.png'));
    reader.close(); await closeRemote(g);

    // 8. CONTROL OF THE WHOLE WORKSTATION.
    g.state.grant = { cap: 'control', scope: ['host:all'] };
    const all = await g.dial(); await g.allow();
    await all.evaluate(() => { window.location.hash = '#genie://hosting'; return true; });
    const both = await until(() => all.evaluate(() => { const r = [...document.querySelectorAll('[data-site]')]; const said = r.map((x) => x.textContent); return r.length >= 2 && r.every((x) => x.querySelector('[data-site-action="open"]')) && ['sample-project', 'second-project'].every((n) => said.some((t) => t.includes(n))) ? said : null; }), 30_000);
    check(both !== null, '16-the-whole-workstation-shows-every-site-with-open', JSON.stringify(both));
    const payrollId = up?.find((s) => s.host === 'payroll.gen')?.id;
    await click(all, `[data-site="${payrollId}"] [data-site-action="open"]`);
    const pay = await until(async () => { const s = await siteSays('payroll.gen'); return s && /WebSocket: live/.test(s.text) && s.sha === bigHash ? s : null; }, 120_000, 1000);
    check(pay !== null, '17-the-whole-workstation-opens-the-other-workspaces-site', JSON.stringify(pay ?? await browserSays()));
    await photo('11-whole-workstation-the-other-site.png');
    const p = await sitePage('payroll.gen');
    if (p) {
        await click(p, '#save'); p.close();
        const done = await until(() => asked.downloads.some((d) => d.whole), 60_000);
        check(done === true, '18-a-download-is-sent-whole', JSON.stringify(asked.downloads));
        await sleep(1_500);
        spawnSync('grim', [join(OUT, '12-saving-the-download.png')]);
    }

} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
