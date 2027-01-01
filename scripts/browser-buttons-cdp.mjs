#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: a site's own bar and the windows of the Genie browser show what they do. A real Genie in its own windows, on a
 * TEST MACHINE only; its genie-host is held still for the moment a picture is taken, so that no answer has come yet.
 *   node scripts/browser-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a panel's site is opened in the person's browser     2 why it was not     3 it is popped out     4 it is brought back
 *   5 the browser's window opens it     6 the site's own window meanwhile     7 why not, in the window's own line     8 the site's own window says it too
 *   9 (Linux, with a Caddy in BROWSER_BUTTONS_CADDY) asked in the panel, seen in the browser: the host asks for the password meanwhile
 * 7 also at 1024, and as the whole screen shows it: the page is a view over the window, so nothing of ours may lie under it.
 * `### browser-buttons <check>=PASS|FAIL`, then `### browser-buttons=`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { click, drawn, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { hold } from './hold-still.mjs';
import { quietDesktop } from './launcher-row-lib.mjs';
import { Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/browser-buttons'), WIN = process.platform === 'win32', CADDY = WIN ? undefined : process.env.BROWSER_BUTTONS_CADDY;
const HOST_PORT = 9492, BROWSER_PORT = HOST_PORT + 100, SITE = 'storefront.gen';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### browser-buttons ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null, still = null, placed = null;
const over = async () => {
    const g = live; live = null;
    letGo();
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    if (placed) try { rmSync(placed); } catch { /* gone */ }
    console.log(`### browser-buttons=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-17-min-cap'); void over(); }, 17 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

function letGo() { const pid = still; still = null; if (pid !== null) try { hold(pid, false); } catch (error) { say(`the host was not let go: ${error.message}`); } }

const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.matches(':disabled'), says: b.innerText.replace(/\s+/g, ' ').trim() } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off, free = (s) => s !== null && !s.off && !s.busy, opens = (s) => works(s) && s.says === 'Opening…';
/** All of it in the window, nothing in it cut off, and, in a window of the browser, over the page's box. */
const fits = (p, sel) => p.evaluate((s) => {
    const e = document.querySelector(s); if (!e) return null;
    const b = e.getBoundingClientRect(), page = document.querySelector('[data-browser-page]')?.getBoundingClientRect();
    return { fits: b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth + 1, above: page === undefined || (b.bottom <= page.top + 1 && page.height > 0), says: e.innerText.replace(/\s+/g, ' ').trim() };
}, sel);
async function atBoth(p, name, look) {
    const seen = [];
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
        await p.size(width, height); await sleep(600);
        seen.push(await look()); await p.shot(join(OUT, `${name}-${width}.png`));
    }
    return seen;
}
/** The whole screen: a picture of a page alone does not have the site's view that lies over it. */
function snap(file) {
    if (WIN) {
        const ps = 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $m.Save($env:SHOT,[System.Drawing.Imaging.ImageFormat]::Png)';
        const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, SHOT: join(OUT, file) }, timeout: 60_000 });
        return say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr.slice(0, 200)}`);
    }
    const r = spawnSync('grim', [join(OUT, file)], { encoding: 'utf8', timeout: 20_000 });
    say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr}`);
}
const STACK = (what) => `
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
'@
$h = [IntPtr]::Zero
while (($h = [W.U]::FindWindowEx([IntPtr]::Zero, $h, 'Chrome_WidgetWin_1', [NullString]::Value)) -ne [IntPtr]::Zero) {
  if (-not [W.U]::IsWindowVisible($h) -or [W.U]::GetWindowTextLength($h) -eq 0) { continue }
  ${what === 'back' ? "if ([W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 9); \"$h brought back\" }" : "if (-not [W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 6); \"$h, on top, minimised\"; break }"}
}
`;
/** Windows gives a page that another window covers no presses and no pictures: the ones on top go until this one is seen. */
async function reveal(page) {
    if (!WIN) return;
    const visible = () => page.evaluate('document.visibilityState === "visible"');
    for (let n = 0; n < 7 && !(await visible()); n += 1) {
        const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(STACK(n === 0 ? 'back' : 'top'), 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
        console.log(`  windows: ${(r.stdout || r.stderr || String(r.error)).trim().replace(/\s*\n\s*/g, '; ').slice(0, 300)}`);
        await until(visible, 5_000);
    }
    if (!(await visible())) throw new Error('a window of the browser stays covered, so nothing pressed there would count');
}

const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${BROWSER_PORT}/json/list`)).json(); } catch { return []; } };
/** The browser's own windows; `single`: the one with a panel's site alone. */
const frameOf = (single) => async () => (await targets()).find((t) => t.type === 'page' && /browser\.html/.test(t.url) && /single=1/.test(t.url) === single) ?? null;
async function frame(single, ms = 90_000) {
    const t = await until(frameOf(single), ms);
    if (!t) return null;
    const page = await Page.connect(t.webSocketDebuggerUrl);
    await until(() => page.evaluate('document.readyState === "complete" && document.querySelector("[data-browser-page]") !== null'), 30_000);
    return page;
}

const server = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta charset="utf-8"><title>Storefront</title><style>body{font:18px sans-serif;margin:32px;background:#f3efe6;color:#2b2620}</style><h1>Storefront</h1><p>Open from nine to five.</p>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
server.unref();

const YOURS = '[data-site-action="open-in-your-browser"]', POP = '[data-site-action="pop"]', BACK = '[data-site-action="pop-back"]', OPEN = '[data-browser-nav="open-in-your-browser"]';
const WHY = '[data-action-refused]', LINE = '[data-browser-error], [data-browser-refusal]', AWAY = '[data-action="browser-refusal-dismiss"]', PROMPT = '[data-elevation-prompt]', CANCEL = '[data-action="elevation-cancel"]';

try {
    say(`the desktop's own notices: ${quietDesktop().said}`);
    const sites = { storefrontaaaaaaa: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'storefront', genName: SITE, hostPort: server.address().port } };
    const g = live = await twoGenies({ out: OUT, say, host: { port: HOST_PORT, seed: ({ workspace }) => writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'sample-project', sites }, null, 2)}\n`) } });
    await g.host.start();
    let p = g.host.page;
    const hostPid = () => JSON.parse(readFileSync(join(g.host.runtime, 'host.json'), 'utf8')).pid;
    /** Pressed while the host stands still: `seen` is there, and `then` looks closer. The host goes on after it, whatever happened. */
    const whileStill = async (name, press, seen, then = async () => {}) => {
        const pid = still = hostPid(); hold(pid, true);
        try {
            const pressed = await press(), there = pressed && await seen();
            check(!!there, name, `pressed ${pressed}  ${words(there)}`);
            await then();
        } finally { letGo(); }
    };
    const act = (action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
    const inPanel = async () => {
        await uncover(g.host, p);
        await closeWhatsNew((e) => p.evaluate(e));
        const up = await until(async () => {
            const s = (await p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => (d.hosting?.sites ?? []).map((x) => ({ id: x.id, host: x.host, state: x.state }))))).find((x) => x.host === SITE);
            if (s && ['running', 'external'].includes(s.state)) return s;
            if (s && s.state !== 'starting') await act({ kind: 'hosting.startSite', siteId: s.id });
            return null;
        }, 90_000, 1_000);
        await p.evaluate((h) => { window.location.hash = h; return true; }, `#genie://workspace/${WORKSPACE}?view=tab:sitetab`);
        return up !== null && Boolean(await has(p, YOURS, 60_000));
    };
    const door = () => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => { const f = d.hosting?.frontDoor; return f ? { running: f.running, reason: f.reason ?? null, trusted: f.trusted ?? null } : null; }));

    await p.evaluate((workspace, value) => (window.genieTest ?? window.genie).workspaces.setSetting(workspace, 'workspace_tabs', value), WORKSPACE, JSON.stringify({ tabs: [{ id: 'sitetab', name: 'Storefront', layout: 'single', cells: [{ kind: 'site', ref: SITE }] }] }));
    if (!check(await inPanel(), '0-CONTROL-the-site-is-in-its-panel')) throw new Error('no panel');
    say(`the front door: ${words(await door())}`);
    await sleep(3_000);

    // IN ITS PANEL.
    await whileStill('1-the-panels-site-is-opened', async () => { const first = await click(p, YOURS); await p.evaluate((s) => { document.querySelector(s)?.click(); return true; }, YOURS); return first; }, () => is(p, YOURS, opens), async () => {
        check(free(await at(p, POP)), '1b-it-can-be-popped-out-meanwhile', words(await at(p, POP)));
        await p.shot(join(OUT, '1-the-panels-site-is-opened.png'));
    });
    check(await drawn(p, WHY) && await is(p, YOURS, free) !== null, '2-why-not-is-said-at-its-button', await text(p, WHY));
    const why = await fits(p, WHY);
    check(why?.fits && /a part of Genie is missing/i.test(why.says), '2b-whole', words(why));
    await p.shot(join(OUT, '2-why-it-was-not.png')); snap('2-the-whole-screen.png');
    check(await click(p, `${WHY} [data-action="refusal-dismiss"]`) && await gone(p, WHY), '2c-put-away');

    await whileStill('3-it-is-popped-out', () => click(p, POP), () => is(p, POP, works), async () => {
        check(!(await has(p, BACK, 500)), '3b-and-stays-in-its-panel-until-it-is');
        await p.shot(join(OUT, '3-it-is-popped-out.png'));
    });
    let own = await frame(true);
    check(own !== null && await has(p, BACK), '3c-it-has-its-own-window');
    await uncover(g.host, p);
    await whileStill('4-it-is-brought-back', () => click(p, BACK), () => is(p, BACK, works), () => p.shot(join(OUT, '4-it-is-brought-back.png')));
    check(await has(p, YOURS, 20_000) && await until(async () => (await frameOf(true)()) === null, 20_000) === true, '4b-it-is-in-its-panel-and-its-window-is-gone');
    own?.close();

    // THE BROWSER'S WINDOWS: the site in one of its own, and the browser itself.
    await click(p, POP);
    own = await frame(true);
    await p.evaluate((host) => window.genie.browserWindow.open(host).then(() => true), SITE);
    let browser = await frame(false);
    if (!check(own !== null && browser !== null && await has(browser, OPEN, 40_000) && await has(own, YOURS, 40_000), '5a-CONTROL-both-windows-are-there')) throw new Error('no windows');
    await browser.size(1440, 900); await own.size(1440, 900);
    await reveal(browser);
    await whileStill('5-the-browser-opens-it', () => click(browser, OPEN), () => is(browser, OPEN, opens), async () => {
        await browser.shot(join(OUT, '5-the-browser-opens-it.png'));
        await reveal(own);
        const other = await is(own, YOURS, opens, 5_000);
        check(other !== null, '6-the-sites-own-window-shows-it-too', words(other));
        await own.shot(join(OUT, '6-the-sites-own-window-meanwhile.png'));
    });
    check(await has(browser, LINE) && await is(browser, OPEN, free) !== null, '7-why-not-is-said-in-the-windows-line', await text(browser, LINE));
    check(await is(own, YOURS, free) !== null && !(await has(own, LINE, 500)), '7b-and-only-where-it-was-asked', words(await at(own, YOURS)));
    await reveal(browser);
    const line = await atBoth(browser, '7-why-not-in-the-window', () => fits(browser, LINE));
    check(line.every((s) => s?.fits && s.above && /a part of Genie is missing/i.test(s.says)), '7c-whole-and-over-the-page-at-both-widths', words(line));
    await browser.send('Emulation.clearDeviceMetricsOverride'); await sleep(1_500);
    const real = await fits(browser, LINE);
    check(real?.fits && real.above, '7d-and-in-the-window-as-it-is', words(real));
    snap('7-the-whole-screen.png');
    check(await click(browser, AWAY) && await gone(browser, LINE), '7e-put-away');

    await reveal(own);
    check(await click(own, YOURS) && await has(own, LINE), '8-the-sites-own-window-says-why-not-too', await text(own, LINE));
    const alone = await atBoth(own, '8-why-not-in-the-sites-own-window', () => fits(own, LINE));
    check(alone.every((s) => s?.fits && s.above), '8b-whole-and-over-the-page-at-both-widths', words(alone));
    check(!(await has(browser, LINE, 500)), '8c-and-only-there');
    // The press closes the window it is made in, which then answers nothing any more: that it is gone is what counts.
    void click(own, POP).catch(() => {});
    check(await until(async () => (await frameOf(true)()) === null, 20_000) === true, '8d-back-to-the-panel');
    own.close(); browser.close();

    // ASKED IN ONE OF GENIE'S WINDOWS, SEEN IN THE OTHER: with a front door the host asks for the password first, and works until it has it.
    if (!CADDY) say(`NOTE ${WIN ? 'on Windows the computer’s own prompt asks, which nobody answers here' : 'no Caddy was given'}: 9 is held by its unit tests`);
    else {
        const electron = createRequire(join(process.cwd(), 'package.json'))('electron'), runtime = join(dirname(electron), 'resources', 'runtime');
        mkdirSync(runtime, { recursive: true });
        placed = join(runtime, 'caddy'); copyFileSync(CADDY, placed); chmodSync(placed, 0o755);
        const ports = spawnSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=0'], { encoding: 'utf8' });
        say(`a front door: ${(ports.stdout || ports.stderr).trim()}`);
        await g.host.restart(); p = g.host.page;
        check(await inPanel(), '9a-CONTROL-the-site-is-in-its-panel-again');
        const now = await until(async () => { const d = await door(); return d?.running && d.trusted === false ? d : null; }, 60_000);
        check(now !== null, '9b-CONTROL-a-front-door-whose-certificate-is-not-trusted', words(await door()));
        await p.evaluate((host) => window.genie.browserWindow.open(host).then(() => true), SITE);
        browser = await frame(false);
        if (!check(browser !== null && await has(browser, OPEN, 40_000), '9c-CONTROL-the-browser-is-there')) throw new Error('no browser');
        await browser.size(1440, 900);
        check(!(await has(p, PROMPT, 1_000)) && free(await at(browser, OPEN)), '9d-CONTROL-nothing-is-asked-yet', words(await at(browser, OPEN)));
        check(await click(p, YOURS) && await has(p, PROMPT, 30_000), '9e-the-host-asks-first', await text(p, PROMPT));
        check(await is(browser, OPEN, opens) !== null, '9-asked-in-the-panel-seen-in-the-browser', words(await at(browser, OPEN)));
        await browser.shot(join(OUT, '9-asked-in-the-panel.png'));
        check(await click(p, CANCEL) && await drawn(p, WHY) && await is(browser, OPEN, free) !== null, '9f-over-in-both', words([await text(p, WHY), await at(browser, OPEN)]));
        check(!(await has(browser, LINE, 500)), '9g-why-not-only-where-it-was-asked');
        await click(p, `${WHY} [data-action="refusal-dismiss"]`);
        check(await click(browser, OPEN) && await has(p, PROMPT, 30_000) && await is(p, YOURS, opens) !== null, '9h-asked-in-the-browser-seen-in-the-panel', words(await at(p, YOURS)));
        check(await click(p, CANCEL) && await has(browser, LINE) && await is(p, YOURS, free) !== null, '9i-over-in-both', words([await text(browser, LINE), await at(p, YOURS)]));
        browser.close();
    }
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    letGo();
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
    snap('at-the-failure-the-screen.png');
}
await over();
