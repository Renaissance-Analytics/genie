/**
 * SEVERAL GENIE BROWSER WINDOWS, EACH ON ITS OWN MACHINE (Tynn #1078), on a TEST MACHINE: two real Genies, real clicks,
 * pictures of the whole screen. A new window from its button; a switch in one leaves the other; a click in Genie goes to
 * the window that shows this computer; and Disconnect asks once about the pages with unsaved text, one of it typed in a
 * frame of another site, closes the rest, and ends the login there.
 *
 *   GENIE_TEST_MACHINE=1 node scripts/browser-windows-cdp.mjs <out>
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { leftClickAt, moveCursor, pressKey, quietDesktop } from './launcher-row-lib.mjs';
import { HOST_WORKSTATION, Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), WIN = process.platform === 'win32';
const HOST_PORT = 9487, VIEWER_PORT = 9488, BROWSER_PORT = 9588;
const HERE = 'local', THERE = `relay:${HOST_WORKSTATION}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### browser-windows ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 2_000)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

// ── THE SITES ──
const asked = {};
async function site(id, title, body = '') {
    const mine = asked[id] = { times: 0, cookies: [] };
    const server = createServer((req, res) => {
        if (req.url !== '/') { res.writeHead(404); res.end(); return; }
        mine.times += 1;
        mine.cookies.push(req.headers.cookie ?? '');
        res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `served-by=${id}; Path=/` });
        res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:17px sans-serif;margin:32px;color:#1d2733;background:#f6f8fa}textarea{font:inherit;width:90%;height:90px}iframe{width:92%;height:260px;border:1px solid #9aa7b4}</style><h1>${title}</h1>${body}`);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    server.unref();
    return server.address().port;
}
const FIELD = '<p>Your note</p><textarea id="note"></textarea>';
const ports = {
    trackerThere: await site('there', 'Tracker, the other machine'), payroll: await site('payroll', 'Payroll', FIELD),
    editor: await site('editor', 'Editor', '<iframe src="https://comment.gen/"></iframe>'), comment: await site('comment', 'Comment', FIELD),
    trackerHere: await site('here', 'Tracker, this computer'), notes: await site('notes', 'Notes'),
};
const manifest = (name, sites) => JSON.stringify({ name, sites: Object.fromEntries(sites.map(([s, port], i) => [`${s}${'a'.repeat(16)}`.slice(0, 15) + i, { repo: '', runMode: 'host', kind: 'http', enabled: true, name: s, genName: `${s}.gen`, hostPort: port }])) }, null, 2);

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
        check(await g.end().catch((e) => { say(e.message); return false; }), 'z-everything-started-is-ended');
    }
    console.log(`### browser-windows=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

// ── A PERSON'S HANDS ──
async function click(p, selector) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    const at = await until(() => p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, selector), 20_000);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const key = async (p, name, code) => { for (const type of ['rawKeyDown', ...(name === 'Enter' ? ['char'] : []), 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, ...(type === 'char' ? { text: '\r' } : {}) }); };
const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${BROWSER_PORT}/json/list`)).json(); } catch { return []; } };
const pageOf = (host) => async () => (await targets()).find((t) => t.type === 'page' && t.url.startsWith(`https://${host}/`)) ?? null;

/** The browser's windows, in the order they were opened: each one's frame. */
const windows = [];
async function newWindow() {
    const t = await until(async () => (await targets()).find((x) => x.type === 'page' && /browser\.html/.test(x.url) && !windows.some((w) => w.id === x.id)), 60_000);
    if (!t) return null;
    const w = { id: t.id, page: await Page.connect(t.webSocketDebuggerUrl) };
    windows.push(w);
    return w;
}
const SAYS = () => {
    const picker = document.querySelector('[data-browser-machine]'), t = (sel) => document.querySelector(sel)?.textContent ?? null;
    return {
        chosen: picker?.getAttribute('data-browser-machine') ?? null, rows: [...(picker?.querySelectorAll('option') ?? [])].map((o) => o.value),
        tabs: [...document.querySelectorAll('[data-browser-tab]')].map((e) => ({ id: e.getAttribute('data-browser-tab'), front: e.hasAttribute('data-current'), title: e.querySelector('[data-browser-tab-title]')?.textContent ?? '' })),
        error: t('[data-browser-error]'), refusal: t('[data-browser-refusal]'), notice: t('[data-browser-notice]'),
    };
};
const says = (w) => w.page.evaluate(SAYS);
const saysThat = (w, test, ms = 30_000) => until(async () => { const s = await says(w); return test(s) ? s : null; }, ms, 300);
const text = async () => JSON.stringify(await Promise.all(windows.map((w) => says(w).catch(() => 'gone'))));
const titles = (s) => s.tabs.map((t) => t.title).join(' | ');
/** By the keyboard, as a person can: the closed list takes the arrow keys. */
async function choose(w, to) {
    const now = await says(w), from = now.rows.indexOf(now.chosen), at = now.rows.indexOf(to);
    if (at < 0) return false;
    await w.page.evaluate(() => { document.querySelector('[data-browser-machine] select').focus(); return true; });
    for (let i = from; i !== at; i += at > from ? 1 : -1) await key(w.page, at > from ? 'ArrowDown' : 'ArrowUp', at > from ? 40 : 38);
    return (await saysThat(w, (s) => s.chosen === to, 10_000)) !== null;
}
/** A new tab, and `address` typed in it. */
async function goTo(w, address, title) {
    if ((await says(w)).tabs.length > 0) {
        await click(w.page, '[data-browser-new-tab]');
        // Typed before the new tab is there, the address would go to the page in front.
        if (!(await saysThat(w, (s) => s.tabs.every((t) => !t.front), 10_000))) { say(`  no new tab for ${address}`); return false; }
    }
    await click(w.page, '[data-browser-address]');
    await w.page.evaluate(() => { document.querySelector('[data-browser-address]').select(); return true; });
    await w.page.send('Input.insertText', { text: address });
    await key(w.page, 'Enter', 13);
    return title === undefined ? null : (await saysThat(w, (s) => s.tabs.some((t) => t.front && t.title === title), 40_000)) !== null;
}
/** Typed into the note on the page of `host`, or, with `frame`, into the note of that site's frame inside it. */
async function type(host, words, frame) {
    const at = await until(pageOf(host), 20_000), page = await Page.connect(at.webSocketDebuggerUrl);
    let field = page;
    if (frame) {
        const inside = await until(async () => (await targets()).find((t) => t.type === 'iframe' && t.url.startsWith(`https://${frame}/`)), 20_000);
        if (!inside) { say(`  no frame of ${frame}`); page.close(); return null; }
        field = await Page.connect(inside.webSocketDebuggerUrl);
        // The note's own place inside the frame, clicked on the page it is in: the click goes where a person's does. The
        // window is small, so the frame is scrolled into sight first; a frame not drawn yet hears nothing, so again.
        let reached = null;
        for (let n = 1; n <= 5 && !reached; n += 1) {
            const box = await page.evaluate(() => { const f = document.querySelector('iframe'); f.scrollIntoView({ block: 'end' }); const b = f.getBoundingClientRect(); return { x: b.left, y: b.top, seen: innerHeight }; });
            await sleep(700);
            const note = await field.evaluate(() => { const b = document.getElementById('note').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
            const at = { x: box.x + note.x, y: box.y + note.y };
            for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: t, ...at, button: t === 'mouseMoved' ? 'none' : 'left', clickCount: t === 'mouseMoved' ? 0 : 1 });
            reached = await until(() => field.evaluate(() => document.activeElement?.id === 'note'), 3_000);
            say(`  click ${n} at ${Math.round(at.x)},${Math.round(at.y)} of a page ${box.seen} high ${reached ? 'reached' : 'did not reach'} the frame's note`);
        }
    } else await click(page, '#note');
    await field.send('Input.insertText', { text: words });
    const held = await field.evaluate(() => document.getElementById('note').value);
    // Inside a frame Genie's two scripts run beside the page's own, so what they heard can be read.
    if (frame) say(`  the frame's own record: ${JSON.stringify(await field.evaluate(() => { const t = globalThis.genieTypedText; return t ? { touched: [...t.touched].map((f) => f.id), changed: [...t.touched].map((f) => t.text(f) !== t.before.get(f)) } : 'never watched'; }))}`);
    if (field !== page) field.close();
    page.close();
    return held;
}
const noteOf = async (host, type_ = 'page') => { const t = (await targets()).find((x) => x.type === type_ && x.url.startsWith(`https://${host}/`)); if (!t) return null; const p = await Page.connect(t.webSocketDebuggerUrl); try { return await p.evaluate(() => document.getElementById('note')?.value ?? null); } finally { p.close(); } };

// ── THE SCREEN ──
const hypr = (...a) => spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 }).stdout;
const isBrowser = (c) => /genie browser/i.test(`${c.title} ${c.initialTitle}`);
const clients = () => { try { return JSON.parse(hypr('-j', 'clients')).filter(isBrowser); } catch { return []; } };
const WIN32 = `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{public delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int w,int t,uint f);}'
$script:n = 0
function Each($do) { [W]::EnumWindows({ param($h,$l) $s = New-Object Text.StringBuilder 200; [void][W]::GetWindowText($h,$s,200); if ([W]::IsWindowVisible($h) -and "$s" -ne '' -and "$s" -ne 'Program Manager') { & $do $h "$s" }; $true }, [IntPtr]::Zero) | Out-Null }
`;
function win32(code) {
    const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(WIN32 + code, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) say(`  the screen was not read: ${r.status} ${r.stderr.slice(0, 200)}`);
    return r.stdout.trim();
}
/** How many of the browser's windows are on the screen; its question is one more. */
const onScreen = () => (WIN ? Number(win32(`Each { param($h,$t) if ($t -like 'Genie browser*') { $script:n++ } }; $script:n`)) : clients().length);
/** The two windows a little apart, the second lower and over the first, so each shows its picker and its page's title. */
async function apart() {
    if (WIN) {
        win32(`Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; $w = [int]($b.Width * 0.7); $t = [int]($b.Height * 0.62); $script:all = @()
Each { param($h,$t0) if ($t0 -like 'Genie browser*') { $script:all += $h } elseif (-not [W]::IsIconic($h)) { [void][W]::ShowWindow($h,7) } }
# The window list has the one in front first: that is the second.
if ($script:all.Count -ge 2) { [void][W]::SetWindowPos($script:all[1],[IntPtr]::Zero,0,0,$w,$t,0x0040); [void][W]::SetWindowPos($script:all[0],[IntPtr]::Zero,$b.Width - $w,$b.Height - $t,$w,$t,0x0040) }`);
        await sleep(1_200);
        return;
    }
    const screen = JSON.parse(hypr('-j', 'monitors'))[0], W = Math.floor(screen.width / screen.scale), H = Math.floor(screen.height / screen.scale), width = Math.floor(W * 0.68), height = Math.floor((H - 60) * 0.62);
    for (let n = 0; n < 2; n += 1) {
        for (const [i, address] of mine.entries()) {
            const c = clients().find((x) => x.address === address), at = `address:${address}`;
            if (!c) continue;
            if (c.floating === false) { hypr('dispatch', `hl.dsp.window.float({ action = "set", window = "${at}" })`); await sleep(500); }
            hypr('dispatch', `hl.dsp.window.resize({ x = ${width}, y = ${height}, window = "${at}" })`); await sleep(400);
            hypr('dispatch', `hl.dsp.window.move({ x = ${i === 0 ? 10 : W - width - 10}, y = ${i === 0 ? 40 : H - height - 10}, window = "${at}" })`);
            hypr('dispatch', `hl.dsp.window.alter_zorder({ mode = "top", window = "${at}" })`); await sleep(400);
        }
    }
    await sleep(800);
}
/** Linux: the browser's windows by their address, the first opened first; the question is any other of its windows. */
const mine = [];
const seen = () => { if (!WIN) for (const c of clients()) if (!mine.includes(c.address)) mine.push(c.address); };
/** Linux: what Hyprland says as it happens (a window opened, closed, or given the keyboard), so an order can be read. */
const happened = [];
if (!WIN) connect(join(process.env.XDG_RUNTIME_DIR ?? '', 'hypr', process.env.HYPRLAND_INSTANCE_SIGNATURE ?? '', '.socket2.sock'))
    .on('data', (d) => { for (const l of String(d).split('\n')) if (/^(openwindow|closewindow|activewindowv2)>>/.test(l)) happened.push(l.slice(0, 120)); })
    .on('error', (e) => say(`  Hyprland's events: ${e.message}`)).unref();
/** Is the question the window in front, before this row touches it? */
function inFront() {
    if (WIN) return win32(`Each { param($h,$t) $c = New-Object Text.StringBuilder 200; [void][W]::GetClassName($h,$c,200); if ($t -like 'Genie browser*' -and "$c" -notlike 'Chrome_*') { $script:said = "$([W]::GetForegroundWindow() -eq $h)" } }; $script:said`) === 'True';
    const q = clients().find((c) => !mine.includes(c.address));
    return q !== undefined && q.focusHistoryID === 0;
}
/** The question answered: Linux by a click on its button (keys sent by wtype do not reach it), Windows by the keyboard. */
async function answer(close, picture) {
    if (WIN) {
        if (close) { pressKey('{LEFT}'); await sleep(400); }
        if (picture) snap(picture);
        pressKey('{ENTER}');
        return;
    }
    const q = clients().find((c) => !mine.includes(c.address));
    if (!q) { say('  no question to answer'); return; }
    const x = Math.round(q.at[0] + q.size[0] * (close ? 0.25 : 0.75)), y = q.at[1] + q.size[1] - 23;
    if (picture) { moveCursor(x, y); await sleep(400); snap(picture); }
    say(`  answered at ${x},${y}: ${leftClickAt(x, y)}`);
}
/** The question given the keyboard, as a person's click on it does; and in front, as `why` says it was not. */
async function toTheQuestion() {
    if (WIN) {
        say(`  the question: ${win32(`Each { param($h,$t) $c = New-Object Text.StringBuilder 200; [void][W]::GetClassName($h,$c,200); if ($t -like 'Genie browser*' -and "$c" -notlike 'Chrome_*') { $script:said = "$c, in front: $([W]::SetForegroundWindow($h))" } }; $script:said`)}`);
        await sleep(600);
        return;
    }
    const q = clients().find((c) => !mine.includes(c.address));
    say(`  the question: ${q ? `${q.at} ${q.size}, focus ${q.focusHistoryID}` : 'none'}; the windows: ${JSON.stringify(clients().filter((c) => mine.includes(c.address)).map((c) => ({ at: c.at, focus: c.focusHistoryID })))}`);
    if (!q) return;
    hypr('dispatch', `hl.dsp.focus({ window = "address:${q.address}" })`);
    hypr('dispatch', `hl.dsp.window.alter_zorder({ mode = "top", window = "address:${q.address}" })`);
    await sleep(600);
    say(`  the keyboard is on: ${hypr('-j', 'activewindow').match(/"address": "([^"]+)"/)?.[1] === q.address ? 'the question' : 'another window'}`);
}
function snap(file) {
    if (WIN) {
        const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $m.Save($env:SHOT)";
        const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, SHOT: join(OUT, file) }, timeout: 60_000 });
        return say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr.slice(0, 200)}`);
    }
    const r = spawnSync('grim', [join(OUT, file)], { encoding: 'utf8', timeout: 20_000 });
    say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr}`);
}

const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
const sitesOf = (p) => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((s) => ({ id: s.id, host: s.host, state: s.state }))));
const running = (p, hosts) => until(async () => {
    const all = (await sitesOf(p)).filter((s) => hosts.includes(s.host));
    for (const s of all) if (!['running', 'external', 'starting'].includes(s.state)) await act(p, { kind: 'hosting.startSite', siteId: s.id });
    return all.length === hosts.length && all.every((s) => ['running', 'external'].includes(s.state)) ? all : null;
}, 90_000, 1000);

try {
    say(`the desktop's own notices: ${quietDesktop().said}`);
    const g = live = await twoGenies({
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] },
        host: { port: HOST_PORT, seed: ({ workspace }) => writeFileSync(join(workspace, 'project.json'), manifest('sample-project', [['tracker', ports.trackerThere], ['payroll', ports.payroll], ['editor', ports.editor], ['comment', ports.comment]])) },
        viewer: { port: VIEWER_PORT, seed: ({ workspace, runtime }) => {
            writeFileSync(join(workspace, 'project.json'), manifest('own-project', [['tracker', ports.trackerHere], ['notes', ports.notes]]));
            writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'own', path: workspace }]));
        } },
    });
    await g.host.start(); await g.viewer.start();
    check(await running(g.host.page, ['tracker.gen', 'payroll.gen', 'editor.gen', 'comment.gen']) !== null && await running(g.viewer.page, ['tracker.gen', 'notes.gen']) !== null, '0-CONTROL-the-sites-are-served', JSON.stringify([await sitesOf(g.host.page), await sitesOf(g.viewer.page)]));
    const fromGenie = (address) => g.viewer.page.evaluate((a) => window.genie.browserWindow.open(a).then((r) => JSON.stringify(r)), address);

    // 1. TWO WINDOWS, TWO MACHINES.
    await fromGenie(undefined);
    const first = await newWindow();
    seen();
    check(first !== null && await goTo(first, 'tracker.gen', 'Tracker, this computer'), '1-the-first-window-is-on-this-computer', await text());
    let remote = await g.dial(); await g.allow();
    await saysThat(first, (s) => s.rows.includes(THERE), 60_000);
    await click(first.page, '[data-browser-new-window]');
    const second = await newWindow();
    check(second !== null && (await saysThat(second, (s) => s.chosen === HERE && s.tabs.length === 0)) !== null, '2-its-button-opens-another-on-the-same-machine', await text());
    // As Genie placed it, nothing moved by this row.
    await sleep(1_200); seen(); snap('0-a-new-window-beside-the-one-that-asked.png');
    check(await choose(second, THERE) && await goTo(second, 'tracker.gen', 'Tracker, the other machine'), '3-the-second-is-on-the-other-machine', await text());
    const one = await says(first);
    check(one.chosen === HERE && titles(one) === 'Tracker, this computer', '4-the-first-did-not-move', await text());
    await apart(); snap('1-two-windows-two-machines.png');

    // 2. A SWITCH IN ONE IS ITS OWN.
    check(await choose(second, HERE) && (await says(first)).chosen === HERE && titles(await says(second)) === 'Tracker, the other machine', '5-a-switch-keeps-its-tabs', await text());
    snap('2-the-second-switched-to-this-computer.png');
    check(await choose(second, THERE) && (await says(first)).chosen === HERE, '6-and-back-with-the-first-as-it-was', await text());

    // 3. A CLICK IN GENIE: the second was used last, but the first shows this computer.
    await fromGenie('https://notes.gen/');
    const landed = await saysThat(first, (s) => s.tabs.some((t) => t.front && t.title === 'Notes'), 40_000);
    const kept = await says(second);
    check(landed !== null && kept.chosen === THERE && titles(kept) === 'Tracker, the other machine' && (await targets()).filter((t) => /browser\.html/.test(t.url)).length === 2, '7-a-click-in-Genie-goes-to-the-window-on-this-computer', await text());
    await sleep(900); snap('3-a-click-in-Genie-went-to-the-first.png');

    // 4. UNSAVED TEXT: on a page, and in a frame of another site inside a page. A page that did not open has none.
    await goTo(second, 'payroll.gen', 'Payroll');
    const typed = await type('payroll.gen', 'Pay the sample invoice');
    await goTo(second, 'editor.gen', 'Editor');
    const inFrame = await type('editor.gen', 'A comment in a frame', 'comment.gen');
    await goTo(second, 'nowhere.gen');
    const lost = await saysThat(second, (s) => /^nowhere\.gen did not open/.test(s.error ?? s.refusal ?? ''), 40_000);
    check(typed === 'Pay the sample invoice' && inFrame === 'A comment in a frame' && lost !== null && lost.tabs.length === 4, '8-CONTROL-text-in-two-pages-and-one-that-did-not-open', `${typed} / ${inFrame} ${await text()}`);

    // 5. DISCONNECT: one question, about those two.
    const before = onScreen(), from = happened.length;
    await click(remote, '[data-action="disconnect-host"]');
    const asking = await saysThat(second, (s) => s.tabs.length === 2, 30_000);
    const question = await until(() => onScreen() === before + 1, 20_000);
    // As it came up first; then with the question in front.
    await sleep(1_200); snap('4-one-question-as-it-came.png');
    const front = inFront();
    if (!WIN) say(`  the browser's windows are ${mine.join(', ')}; since the click: ${happened.slice(from).join(' | ')}`);
    await toTheQuestion(); snap('4-one-question-for-both.png');
    check(asking !== null && titles(asking) === 'Payroll | Editor', '9-the-others-closed-the-typed-ones-stay', await text());
    check(question === true, '10-one-question-is-on-the-screen', `${before} before, ${onScreen()} now`);
    check(front, '10b-the-question-came-in-front-of-its-window');
    check((await says(first)).tabs.length === 2, '11-this-computers-pages-are-left-alone', await text());

    // 6. KEEP THEM OPEN: the text stays, over a new connection too.
    await answer(false);
    const gone = await until(() => onScreen() === before, 20_000);
    check(gone === true && await noteOf('payroll.gen') === 'Pay the sample invoice' && await noteOf('comment.gen', 'iframe') === 'A comment in a frame', '12-kept-both-with-their-text', `${await noteOf('payroll.gen')} / ${await noteOf('comment.gen', 'iframe')}`);
    snap('5-kept.png');
    await remote.evaluate('window.close(); true').catch(() => {}); remote.close();
    await until(async () => !(await g.viewer.targets()).some((t) => /remote=relay:/.test(decodeURIComponent(String(t.url)))), 30_000);
    remote = await g.dial(); await g.allow();
    const again = await until(async () => (await says(second)).notice === null && (await says(second)).rows.includes(THERE), 60_000);
    await sleep(3_000);
    check(again === true && await noteOf('payroll.gen') === 'Pay the sample invoice' && await noteOf('comment.gen', 'iframe') === 'A comment in a frame', '13-connected-again-the-text-is-still-there', await text());

    // 7. DISCONNECT AGAIN, AND CLOSE THEM: the login there has ended. This time its window has the keyboard already.
    const held = WIN ? 'not set on Windows' : (hypr('dispatch', `hl.dsp.focus({ window = "address:${mine[1]}" })`), await sleep(600), hypr('-j', 'activewindow').includes(mine[1]));
    const fromHere = happened.length;
    await click(remote, '[data-action="disconnect-host"]');
    const twice = await until(() => onScreen() === before + 1, 30_000);
    await sleep(1_200);
    const frontAgain = inFront();
    say(`  its window had the keyboard: ${held}; since then: ${happened.slice(fromHere).join(' | ')}`);
    snap('6-the-second-question-as-it-came.png'); await toTheQuestion();
    await answer(true, '6-close-them-chosen.png');
    const closed = await saysThat(second, (s) => s.tabs.length === 0, 20_000);
    check(frontAgain, '14b-the-second-question-came-in-front-too');
    check(twice === true && closed !== null && (await says(first)).tabs.length === 2, '14-asked-again-and-closed-on-the-persons-word', await text());
    await sleep(900); snap('6b-the-pages-are-gone.png');
    await remote.evaluate('window.close(); true').catch(() => {}); remote.close();
    await until(async () => !(await g.viewer.targets()).some((t) => /remote=relay:/.test(decodeURIComponent(String(t.url)))), 30_000);
    remote = await g.dial(); await g.allow();
    await saysThat(second, (s) => s.rows.includes(THERE), 60_000);
    const sent = asked.payroll.cookies.length;
    const signedOut = await choose(second, THERE) && await goTo(second, 'payroll.gen', 'Payroll');
    check(signedOut && asked.payroll.cookies.length === sent + 1 && asked.payroll.cookies.at(-1) === '', '15-the-login-there-ended', JSON.stringify(asked.payroll.cookies));
    // CONTROL: a login that has not ended is sent, so an empty one above says something.
    await click(second.page, '[data-browser-nav="reload"]');
    check(await until(() => asked.payroll.cookies.at(-1) === 'served-by=payroll', 20_000) === true, '16-CONTROL-a-login-that-lives-is-sent', JSON.stringify(asked.payroll.cookies));
    snap('7-connected-again.png');
    remote.close();
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
