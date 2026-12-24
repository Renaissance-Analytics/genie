#!/usr/bin/env node
/**
 * Tynn #1078: the Genie browser's workstation picker; two real Genies over the relay, on a TEST MACHINE only, Linux and
 * Windows; and the same machine reached by its address and a PIN. Both machines serve a tracker.gen of their own: two sites, never one in place of the other.
 *   node scripts/browser-workstation-cdp.mjs <out>
 * One state a picture. `### browser-workstation <check>=PASS|FAIL`, then `### browser-workstation=PASS|FAIL`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { quietDesktop } from './launcher-row-lib.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_WORKSTATION, Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), BROWSER = 9582, WIN = process.platform === 'win32';
const HERE = 'local', THERE = `relay:${HOST_WORKSTATION}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### browser-workstation ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

// ── THE SITES: a real server for each; each sets a cookie of its own, and keeps what cookies it was sent ──
const asked = {};
async function site(id, title) {
    const mine = asked[id] = { times: 0, cookies: new Set() };
    const server = createServer((req, res) => {
        if (req.url !== '/') { res.writeHead(404); res.end(); return; }
        mine.times += 1;
        mine.cookies.add(req.headers.cookie ?? '');
        res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `served-by=${id}; Path=/` });
        res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:17px sans-serif;margin:48px;color:#1d2733;background:#f6f8fa}</style><h1>${title}</h1><p id="kept"></p>
<script>const k = JSON.parse(localStorage.getItem('kept') || '[]'); if (!k.includes('${id}')) k.push('${id}'); localStorage.setItem('kept', JSON.stringify(k)); document.getElementById('kept').textContent = 'Kept in this browser: ' + k.join(', ');</script>`);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    server.unref();
    return server.address().port;
}
const ports = { trackerThere: await site('there', 'Tracker, the other machine'), payroll: await site('payroll', 'Payroll'), trackerHere: await site('here', 'Tracker, this computer'), notes: await site('notes', 'Notes'), dev: await site('dev', 'Dev server') };
const manifest = (name, sites) => JSON.stringify({ name, sites: Object.fromEntries(sites.map(([s, port], i) => [`${s}${'a'.repeat(16)}`.slice(0, 15) + i, { repo: '', runMode: 'host', kind: 'http', enabled: true, name: s, genName: `${s}.gen`, hostPort: port }])) }, null, 2);

/**
 * THE OTHER MACHINE LISTENS FOR AN ADDRESS: Genie takes such connections on its tailnet address or the loopback, as the
 * `tailscale` program says. A stand-in says the loopback, so nothing here needs a tailnet. Test machines only.
 */
const ADDRESS = 'ws://127.0.0.1:7421/genie';
const TAILNET = JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['127.0.0.1'] }, Peer: {} });
let standIn = null;
function standInTailscale() {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') throw new Error('refused: test machines only');
    if (!WIN) {
        standIn = mkdtempSync(join(tmpdir(), 'tailscale-stand-in-'));
        const file = join(standIn, 'tailscale');
        writeFileSync(file, `#!/bin/sh\n[ "$1" = status ] || exit 1\necho '${TAILNET}'\n`); chmodSync(file, 0o755);
        process.env.PATH = `${standIn}${delimiter}${process.env.PATH ?? ''}`;
        return;
    }
    const exe = 'C:/Program Files/Tailscale/tailscale.exe', source = join(OUT, 'tailscale.cs');
    // The row runs as the signed-in person, who may write there only when the job, an administrator, made the folder for them.
    if (existsSync(exe)) throw new Error('refused: this machine has a Tailscale of its own');
    mkdirSync(dirname(exe), { recursive: true }); standIn = dirname(exe);
    writeFileSync(source, `class T { static int Main(string[] a) { if (a.Length == 0 || a[0] != "status") return 1; System.Console.WriteLine(${JSON.stringify(TAILNET)}); return 0; } }`);
    const made = spawnSync('C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe', ['/nologo', `/out:${exe.replaceAll('/', String.fromCharCode(92))}`, source], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(`the stand-in was not made: ${made.stdout} ${made.stderr}`);
}

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
        check(await g.end().catch((e) => { say(e.message); return false; }), 'z-everything-started-is-ended');
    }
    if (standIn) rmSync(standIn, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    console.log(`### browser-workstation=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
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
const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${BROWSER}/json/list`)).json(); } catch { return []; } };
const frames = async () => (await targets()).filter((x) => x.type === 'page' && /browser\.html/.test(x.url));
let chromePage = null;
async function chrome() {
    if (chromePage) return chromePage;
    const t = await until(async () => (await frames())[0], 60_000);
    return t ? (chromePage = await Page.connect(t.webSocketDebuggerUrl)) : null;
}
/** What the window says: the picker's rows and choice, the sites row, the tabs with their machine, and any words. */
const SAYS = () => {
    const picker = document.querySelector('[data-browser-machine]'), t = (sel) => document.querySelector(sel)?.textContent ?? null;
    return {
        chosen: picker?.getAttribute('data-browser-machine') ?? null, rows: [...(picker?.querySelectorAll('option') ?? [])].map((o) => ({ key: o.value, text: o.textContent })),
        sites: [...document.querySelectorAll('[data-browser-site]')].map((e) => e.getAttribute('data-browser-site')),
        tabs: [...document.querySelectorAll('[data-browser-tab]')].map((e) => ({ id: e.getAttribute('data-browser-tab'), front: e.hasAttribute('data-current'), machine: e.querySelector('[data-browser-tab-machine]')?.getAttribute('data-browser-tab-machine') ?? null, text: e.textContent, whole: (() => { const b = e.getBoundingClientRect(), n = e.querySelector('[data-browser-tab-title]')?.getBoundingClientRect(), m = e.querySelector('[data-browser-tab-machine]'), r = m?.getBoundingClientRect(); return n !== undefined && n.left >= b.left && (!r || (r.left >= n.right && r.right <= b.right + 1 && (m.textContent !== 'This computer' || m.scrollWidth <= m.clientWidth))); })() })),
        error: t('[data-browser-error]'), refusal: t('[data-browser-refusal]'), notice: t('[data-browser-notice]'), welcome: t('[data-browser-welcome]'), address: document.querySelector('[data-browser-address]')?.value ?? null,
    };
};
const says = async () => { const c = await chrome(); return c ? c.evaluate(SAYS) : null; };
const saysThat = (test, ms = 30_000) => until(async () => { const s = await says(); return s && test(s) ? s : null; }, ms, 300);
const text = async () => JSON.stringify(await says());
/** By the keyboard, as a person can: the closed list takes the arrow keys. */
async function choose(to) {
    const c = await chrome(), now = await says(), from = now.rows.findIndex((r) => r.key === now.chosen), at = now.rows.findIndex((r) => r.key === to);
    if (at < 0) return false;
    await c.evaluate(() => { document.querySelector('[data-browser-machine] select').focus(); return true; });
    for (let i = from; i !== at; i += at > from ? 1 : -1) await key(c, at > from ? 'ArrowDown' : 'ArrowUp', at > from ? 40 : 38);
    return (await saysThat((s) => s.chosen === to, 10_000)) !== null;
}
async function goTo(address) {
    const c = await chrome();
    if (!(await click(c, '[data-browser-address]'))) return false;
    await c.evaluate(() => { document.querySelector('[data-browser-address]').select(); return true; });
    await c.send('Input.insertText', { text: address });
    await key(c, 'Enter', 13);
    return true;
}
/** Every open page of `host`, by what it shows. */
async function pages(host) {
    const all = [];
    for (const t of (await targets()).filter((x) => x.type === 'page' && x.url.startsWith(`https://${host}/`))) {
        try { const p = await Page.connect(t.webSocketDebuggerUrl); all.push(await p.evaluate(() => ({ title: document.title, kept: document.getElementById('kept')?.textContent ?? null, cookie: document.cookie }))); p.close(); } catch { /* gone */ }
    }
    return all;
}
const showing = (host, title) => until(async () => (await pages(host)).find((p) => p.title === title) ?? null, 60_000, 500);

// ── PICTURES: the window as it is on the screen (its page, and the picker's open list, are in no one page's shot) ──
const hypr = (...a) => spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 });
const browserOnScreen = () => { try { return JSON.parse(hypr('-j', 'clients').stdout).find((x) => /genie browser/i.test(`${x.title} ${x.initialTitle}`)) ?? null; } catch { return null; } };
/** A Windows test machine: the other windows are put away and the browser is brought up, as a person would for a look at it. */
const FRONT = `Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{public delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);}'
[W]::EnumWindows({ param($h,$l) $s = New-Object Text.StringBuilder 200; [void][W]::GetWindowText($h,$s,200); $t = "$s"; if ([W]::IsWindowVisible($h) -and $t -ne '' -and $t -ne 'Program Manager') { if ($t -like 'Genie browser*') { if ([W]::IsIconic($h)) { [void][W]::ShowWindow($h,9) }; [void][W]::SetForegroundWindow($h); "front: $t" } elseif (-not [W]::IsIconic($h)) { [void][W]::ShowWindow($h,7); "away: $t" } }; $true }, [IntPtr]::Zero) | Out-Null`;
function frontOnWindows() {
    const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(FRONT, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) say(`  the windows were not placed: ${r.status} ${r.stderr.slice(0, 200)}`);
}
async function place() {
    if (WIN) { frontOnWindows(); await sleep(600); return; }
    spawnSync('makoctl', ['dismiss', '--all'], { timeout: 5_000 });
    const lua = (f) => hypr('dispatch', f);
    for (let n = 0; n < 4; n += 1) {
        const w = browserOnScreen();
        if (!w) { say('  no browser window on the screen'); return; }
        const at = `address:${w.address}`;
        if (w.floating !== false && w.size[0] === 1200 && w.size[1] === 700) { lua(`hl.dsp.window.alter_zorder({ mode = "top", window = "${at}" })`); break; }
        if (w.floating === false) lua(`hl.dsp.window.float({ action = "set", window = "${at}" })`);
        await sleep(700); lua(`hl.dsp.window.resize({ x = 1200, y = 700, window = "${at}" })`);
        await sleep(700); lua(`hl.dsp.window.move({ x = 40, y = 40, window = "${at}" })`); await sleep(700);
    }
    await sleep(600);
}
function snap(file) {
    if (WIN) {
        const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $m.Save($env:SHOT)";
        const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, SHOT: join(OUT, file) }, timeout: 60_000 });
        return say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr.slice(0, 200)}`);
    }
    const w = browserOnScreen();
    const r = spawnSync('grim', [...(w ? ['-g', `${w.at[0]},${w.at[1]} ${w.size[0]}x${w.size[1]}`] : []), join(OUT, file)], { encoding: 'utf8', timeout: 20_000 });
    say(`  ${file}: ${w ? w.size.join('x') : 'the whole screen'}, exit ${r.status} ${r.stderr}`);
}
/** Beside it the frame alone, whole: a notice of the desktop's own can lie over a corner. */
async function photo(file) { await sleep(900); await place(); snap(file); await (await chrome()).shot(join(OUT, file.replace('.png', '-frame.png'))); }

/** Whether the closed picker shows all of its words: their width in its own font, against the room it leaves them. */
const WHOLE = () => {
    const e = document.querySelector('[data-browser-machine] select'), c = getComputedStyle(e), pen = document.createElement('canvas').getContext('2d');
    pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    const text = e.selectedOptions[0].textContent;
    return { text, needs: Math.ceil(pen.measureText(text).width), has: Math.floor(e.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) };
};
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
const sitesOf = (p) => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((s) => ({ id: s.id, host: s.host, state: s.state }))));
const running = (p, hosts) => until(async () => {
    const all = (await sitesOf(p)).filter((s) => hosts.includes(s.host));
    for (const s of all) if (!['running', 'external', 'starting'].includes(s.state)) await act(p, { kind: 'hosting.startSite', siteId: s.id });
    return all.length === hosts.length && all.every((s) => ['running', 'external'].includes(s.state)) ? all : null;
}, 90_000, 1000);
const closeRemote = async (g) => { for (const t of (await g.viewer.targets()).filter((x) => /remote=(relay|ws):/.test(decodeURIComponent(String(x.url))))) { try { const p = await Page.connect(t.webSocketDebuggerUrl); await p.evaluate('window.close(); true').catch(() => {}); p.close(); } catch { /* gone */ } } };

try {
    standInTailscale();
    say(`the desktop's own notices: ${quietDesktop().said}`);
    const g = live = await twoGenies({
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] },
        host: { seed: ({ workspace }) => writeFileSync(join(workspace, 'project.json'), manifest('sample-project', [['tracker', ports.trackerThere], ['payroll', ports.payroll]])) },
        viewer: { seed: ({ workspace, runtime }) => {
            writeFileSync(join(workspace, 'project.json'), manifest('own-project', [['tracker', ports.trackerHere], ['notes', ports.notes]]));
            writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'own', path: workspace }]));
        } },
    });
    await g.host.start(); await g.viewer.start();
    check(await running(g.host.page, ['tracker.gen', 'payroll.gen']) !== null && await running(g.viewer.page, ['tracker.gen', 'notes.gen']) !== null, '0-CONTROL-both-machines-serve-a-tracker', JSON.stringify([await sitesOf(g.host.page), await sitesOf(g.viewer.page)]));

    // 1. CONNECTED TO NONE.
    await g.viewer.page.evaluate(() => window.genie.browserWindow.open(undefined).then((r) => JSON.stringify(r)));
    const alone = await saysThat((s) => s.chosen === HERE && s.sites.includes('notes.gen'));
    check(alone?.rows.length === 1 && /This computer/.test(alone.rows[0].text), '1-connected-to-none-it-says-this-computer', await text());
    await photo('1-connected-to-none.png');

    // 2. CONNECTED: IN THE LIST BY ITSELF.
    const remote = await g.connect();
    const both = await saysThat((s) => s.rows.length === 2);
    const name = both?.rows[1]?.text.replace(/^\S+ /, '') ?? '';
    const header = await remote.evaluate(() => document.body.innerText);
    check(both?.rows[1].key === THERE && both.chosen === HERE && name !== '' && header.includes(name), '2-a-connected-workstation-is-in-the-list-by-the-name-its-window-shows', JSON.stringify({ rows: both?.rows, name }));
    check(both !== null && !both.sites.includes('payroll.gen') && both.sites.includes('notes.gen'), '2b-and-the-sites-row-is-still-this-computers', JSON.stringify(both?.sites));
    await photo('2-picker-closed.png');
    await click(await chrome(), '[data-browser-machine] select');
    await sleep(1_200); snap('3-picker-open.png');
    await key(await chrome(), 'Escape', 27); await sleep(500);

    // 3. CHOSEN.
    check(await choose(THERE), '3-it-is-chosen', await text());
    const theirs = await saysThat((s) => s.sites.includes('payroll.gen'));
    check(theirs !== null && theirs.sites.includes('tracker.gen') && !theirs.sites.includes('notes.gen'), '4-the-sites-row-shows-that-machines-sites', await text());
    await photo('4-after-choosing.png');
    const port = String(ports.dev);
    await goTo(`localhost:${port}`);
    const words = await saysThat((s) => /localhost/.test(`${s.error} ${s.refusal}`));
    check(words !== null && /is this computer\. Choose This computer to open it\./.test(`${words.error} ${words.refusal}`) && words.tabs.length === 0 && asked.dev.times === 0, '5-localhost-is-said-to-be-this-computer-and-not-opened', await text());
    await photo('5-localhost-with-another-machine-chosen.png');
    await goTo('tracker.gen');
    const far = await showing('tracker.gen', 'Tracker, the other machine');
    check(far !== null && asked.there.times === 1 && asked.here.times === 0, '6-a-typed-name-opens-on-the-chosen-machine', JSON.stringify({ far, there: asked.there.times, here: asked.here.times, browser: await says() }));

    // 4. THE SAME NAME HERE IS ANOTHER SITE.
    check(await choose(HERE), '7-this-computer-is-chosen-again', await text());
    await goTo('tracker.gen');
    const near = await showing('tracker.gen', 'Tracker, this computer');
    const two = await saysThat((s) => s.tabs.length === 2);
    check(near !== null && asked.here.times === 1 && asked.there.times === 1 && two !== null && two.tabs.map((t) => t.machine).join() === `${THERE},${HERE}`, '8-tracker-gen-here-is-a-second-tab-and-another-site', JSON.stringify({ near, tabs: two?.tabs, there: asked.there.times, here: asked.here.times }));
    check(two !== null && two.tabs[0].text.includes(name) && two.tabs[1].text.includes('This computer') && two.tabs.every((t) => t.whole), '9-each-tab-says-which-machine', JSON.stringify(two?.tabs));
    await photo('6-two-tabs-of-two-machines.png');
    await click(await chrome(), '[data-browser-nav="reload"]');
    await until(() => asked.here.times === 2, 20_000);
    await click(await chrome(), `[data-browser-tab="${two?.tabs[0].id}"]`);
    check(await saysThat((s) => s.chosen === THERE && s.tabs[0].front && s.sites.includes('payroll.gen')) !== null, '10-coming-to-a-tab-sets-the-picker-to-its-machine', await text());
    await photo('7-back-on-the-other-machines-tab.png');
    await click(await chrome(), '[data-browser-nav="reload"]');
    await until(() => asked.there.times === 2, 20_000);
    const open = await pages('tracker.gen');
    check(open.length === 2 && open.every((p) => (p.title.includes('this computer') ? p.cookie === 'served-by=here' && p.kept.endsWith(': here') : p.cookie === 'served-by=there' && p.kept.endsWith(': there'))) && [...asked.here.cookies].join() === ',served-by=here' && [...asked.there.cookies].join() === ',served-by=there', '11-no-cookie-or-storage-is-shared', JSON.stringify({ open, sentHere: [...asked.here.cookies], sentThere: [...asked.there.cookies] }));
    check((await frames()).length === 1, '12-it-is-one-window', String((await frames()).length));

    // 5. DISCONNECTED WITH ITS TAB OPEN.
    remote.close(); await closeRemote(g);
    const gone = await saysThat((s) => /not connected/.test(s.rows[1]?.text ?? ''), 60_000);
    check(gone !== null && gone.tabs.length === 2, '13-disconnected-it-stays-as-not-connected-while-its-tab-is-open', await text());
    const cut = await (await chrome()).evaluate(WHOLE);
    check(/\(not connected\)$/.test(cut.text) && cut.needs <= cut.has, '13b-the-closed-picker-shows-all-of-it', JSON.stringify(cut));
    await photo('8-not-connected.png');
    const before = { ...asked, there: asked.there.times, here: asked.here.times };
    await goTo('payroll.gen');
    const lost = await saysThat((s) => /is not connected/.test(`${s.error} ${s.refusal}`), 15_000);
    check(lost !== null && asked.payroll.times === 0 && asked.here.times === before.here, '14-a-name-typed-there-is-refused-in-words-and-opens-nothing', await text());
    await click(await chrome(), `[data-browser-tab="${two?.tabs[1].id}"]`);
    await saysThat((s) => s.chosen === HERE);
    await click(await chrome(), `[data-browser-close="${two?.tabs[0].id}"]`);
    check(await saysThat((s) => s.rows.length === 1 && s.tabs.length === 1) !== null, '15-its-last-tab-closed-it-goes-from-the-list', await text());

    // 6. A VIEW LINK.
    g.state.grant = { cap: 'readonly', scope: ['host:all'] };
    const reader = await g.dial(); await g.allow();
    check(await saysThat((s) => s.rows.length === 2, 60_000) !== null && await choose(THERE), '16-a-view-link-is-in-the-list', await text());
    const view = await saysThat((s) => /read-only|view only/i.test(s.notice ?? ''), 20_000);
    check(view !== null && view.sites.length === 0, '17-and-says-why-no-site-of-it-opens', await text());
    await photo('9-a-view-link.png');
    await goTo('payroll.gen');
    const no = await saysThat((s) => /^payroll\.gen did not open: /.test(s.error ?? s.refusal ?? ''), 40_000);
    check(no !== null && asked.payroll.times === 0, '18-a-typed-name-is-refused-in-the-hosts-words', await text());
    reader.close(); await closeRemote(g);

    // 7. THE SAME MACHINE BY ITS ADDRESS AND A PIN, with nothing of Tynn between them.
    // The page just refused is still a tab of that machine, which keeps it listed (13): closed, as a person closes it.
    const home = await choose(HERE);
    const left = await saysThat((s) => s.chosen === HERE && s.tabs.some((t) => t.machine === THERE));
    await click(await chrome(), `[data-browser-close="${left?.tabs.find((t) => t.machine === THERE).id}"]`);
    check(home && await saysThat((s) => s.rows.length === 1, 60_000) !== null, '19-CONTROL-connected-to-none-again', await text());
    await g.viewer.page.evaluate((u) => window.genie.remoteWindows.open(u), ADDRESS);
    const direct = await until(async () => (await g.viewer.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=${ADDRESS}`)), 60_000);
    const there = await Page.connect(direct.webSocketDebuggerUrl);
    await waitForPageProbe(there); await there.size(1440, 900);
    await act(g.host.page, { kind: 'remote.issuePin' });
    const pin = await until(() => g.host.page.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote?.pin?.code ?? null)), 20_000);
    const field = async (name, value) => { await click(there, `[data-form="connect-remote"] input[name="${name}"]`); await there.evaluate((n) => { document.querySelector(`[data-form="connect-remote"] input[name="${n}"]`).select(); return true; }, name); await there.send('Input.insertText', { text: value }); };
    await field('host', ADDRESS); await field('pin', String(pin)); await field('label', 'my desk');
    await click(there, '[data-form="connect-remote"] button[type="submit"]');
    const let2 = await g.allow();
    const byAddress = await saysThat((s) => s.rows.length === 2 && s.rows[1].key.startsWith('direct:'), 60_000);
    check(pin !== null && let2 && byAddress !== null && byAddress.rows[1].text === `● ${name}` && byAddress.chosen === HERE, '20-by-its-address-and-a-pin-it-is-in-the-list', `${await text()} ${await there.evaluate(() => document.body.innerText.slice(0, 200))}`);
    const DIRECT = byAddress?.rows[1].key ?? '';
    check(await choose(DIRECT) && await saysThat((s) => s.sites.includes('payroll.gen') && !s.sites.includes('notes.gen')) !== null, '21-chosen-its-sites-are-that-machines', await text());
    await photo('10-by-its-address.png');
    await goTo('payroll.gen');
    check(await showing('payroll.gen', 'Payroll') !== null && asked.payroll.times === 1, '22-its-site-opens-over-that-connection', JSON.stringify({ asked: asked.payroll.times, browser: await says() }));
    await photo('11-its-site.png');
    await act(g.host.page, { kind: 'remote.setMode', label: 'my desk', mode: 'view' });
    await goTo('tracker.gen');
    const looks = await saysThat((s) => /tracker\.gen did not open: .*view only/.test(s.error ?? s.refusal ?? ''), 40_000);
    check(looks !== null, '23-set-to-view-only-there-it-is-refused-in-its-words', await text());
    await photo('12-set-to-view-only.png');
    there.close();
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
